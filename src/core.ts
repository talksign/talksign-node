import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  APIUserAbortError,
  TalksignError,
  parseRetryAfter,
} from './errors';
import { VERSION } from './version';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** Secret key (`sk-live-…`). Defaults to `process.env.TALKSIGN_API_KEY`. Never put it in a web page. */
  apiKey?: string | null;
  /**
   * Short-lived browser token (`tst_…`, minted on your server with `client.tokens.create()`), or a
   * function that fetches a fresh one from your server. A function is called lazily and again when the
   * token expires (401 `token_expired`). Works in browsers without `dangerouslyAllowBrowser`.
   */
  token?: string | (() => string | Promise<string>);
  /** API host, without `/v1`. Defaults to `process.env.TALKSIGN_BASE_URL` or https://api.talksign.co. */
  baseURL?: string;
  /** Per-request timeout in ms (default 60 000). */
  timeout?: number;
  /** Retries for 429 / 5xx / network errors (default 2). */
  maxRetries?: number;
  /** Custom fetch (defaults to the global fetch). */
  fetch?: Fetch;
  /** Extra headers sent with every request. */
  defaultHeaders?: Record<string, string>;
  /** Optional dated API version sent as `Talksign-Version`. */
  talksignVersion?: string;
  /**
   * Allow a secret `sk-` key in a browser. Your key becomes visible to anyone who
   * opens the page. Prefer a server-side proxy (see README).
   */
  dangerouslyAllowBrowser?: boolean;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  /** Overrides the auto-generated Idempotency-Key on POST. */
  idempotencyKey?: string;
}

export interface FinalRequest extends RequestOptions {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Return the raw Response (binary endpoints). */
  raw?: boolean;
}

export const DEFAULT_BASE_URL = 'https://api.talksign.co';
const DEFAULT_TIMEOUT = 60_000;
const MAX_RETRY_AFTER_S = 60;

function env(name: string): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (globalThis as any).process;
    const v = p?.env?.[name];
    return typeof v === 'string' && v ? v : undefined;
  } catch {
    return undefined;
  }
}

/** True in a real browser page or web worker (not Node, Deno, Bun or jsdom tests that opt out). */
export function isBrowser(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.process?.versions?.node && !g.__TALKSIGN_FORCE_BROWSER__) return false;
  if (g.Deno || g.Bun) return false;
  return typeof g.window !== 'undefined' && typeof g.document !== 'undefined'
    || (typeof g.WorkerGlobalScope !== 'undefined' && g.self instanceof g.WorkerGlobalScope);
}

function isNode(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  return Boolean(g.process?.versions?.node) && !g.Bun && !g.Deno;
}

export function uuid(): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new APIUserAbortError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new APIUserAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export class APIClient {
  readonly apiKey: string | null;
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  protected readonly fetchImpl: Fetch;
  private readonly defaultHeaders: Record<string, string>;
  private readonly talksignVersion: string | undefined;

  private readonly tokenProvider: (() => string | Promise<string>) | null;
  private currentToken: string | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(opts: ClientOptions = {}) {
    const tok = opts.token;
    const apiKey = typeof tok === 'string' ? tok : tok ? null : opts.apiKey === undefined ? env('TALKSIGN_API_KEY') ?? null : opts.apiKey;
    this.tokenProvider = typeof tok === 'function' ? tok : null;
    if (typeof tok === 'string' && !tok.startsWith('tst_')) {
      throw new TalksignError('`token` must be a short-lived token (tst_…) from POST /v1/tokens. Secret keys go in `apiKey`, on your server.');
    }
    const browser = isBrowser();
    if (!apiKey && !browser && !this.tokenProvider) {
      throw new TalksignError(
        'Missing API key. Pass `apiKey` to new Talksign() or set the TALKSIGN_API_KEY environment variable.',
      );
    }
    if (browser && apiKey && apiKey.startsWith('sk-') && !opts.dangerouslyAllowBrowser) {
      throw new TalksignError(
        "It looks like you're running in a browser with a secret Talksign key (sk-…). This would expose your key " +
          'to anyone who opens the page. Call Talksign from your server, or point `baseURL` at your own proxy and ' +
          'omit `apiKey`. If you understand the risk, pass `dangerouslyAllowBrowser: true`.',
      );
    }
    this.apiKey = apiKey ?? null;
    this.baseURL = (opts.baseURL ?? env('TALKSIGN_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeout = opts.timeout ?? DEFAULT_TIMEOUT;
    this.maxRetries = opts.maxRetries ?? 2;
    this.defaultHeaders = opts.defaultHeaders ?? {};
    this.talksignVersion = opts.talksignVersion;
    const f = opts.fetch ?? (globalThis.fetch ? globalThis.fetch.bind(globalThis) : undefined);
    if (!f) throw new TalksignError('No global fetch found. Use Node >= 18 or pass `fetch` in the options.');
    this.fetchImpl = f as Fetch;
  }

  buildURL(path: string, query?: FinalRequest['query']): string {
    const url = `${this.baseURL}/v1${path.startsWith('/') ? path : `/${path}`}`;
    if (!query) return url;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) params.set(k, String(v));
    const qs = params.toString();
    return qs ? `${url}?${qs}` : url;
  }

  private headersFor(req: FinalRequest, idempotencyKey: string | undefined, isForm: boolean): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json', ...this.defaultHeaders };
    const bearer = this.currentToken ?? this.apiKey;
    if (bearer) h.Authorization = `Bearer ${bearer}`;
    if (req.body !== undefined && !isForm) h['Content-Type'] = 'application/json';
    if (idempotencyKey) h['Idempotency-Key'] = idempotencyKey;
    if (this.talksignVersion) h['Talksign-Version'] = this.talksignVersion;
    if (isNode() && !isBrowser()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p = (globalThis as any).process;
      h['User-Agent'] = `talksign-node/${VERSION} node/${p.version} ${p.platform}`;
    }
    h['X-Talksign-Client'] = `talksign-js/${VERSION}`;
    return { ...h, ...(req.headers ?? {}) };
  }

  /** Fetches (once at a time) a fresh token from the `token` function. */
  private async refreshToken(): Promise<void> {
    if (!this.tokenProvider) return;
    if (!this.tokenPromise) {
      this.tokenPromise = Promise.resolve(this.tokenProvider()).finally(() => {
        this.tokenPromise = null;
      });
    }
    const t = await this.tokenPromise;
    if (typeof t !== 'string' || !t) throw new TalksignError('The `token` function returned no token.');
    this.currentToken = t;
  }

  async request<T>(req: FinalRequest): Promise<T> {
    const maxRetries = req.maxRetries ?? this.maxRetries;
    const idempotencyKey = req.method === 'POST' ? req.idempotencyKey ?? `ts-${uuid()}` : undefined;
    const isForm = typeof FormData !== 'undefined' && req.body instanceof FormData;
    const url = this.buildURL(req.path, req.query);
    if (this.tokenProvider && !this.currentToken) await this.refreshToken();
    let headers = this.headersFor(req, idempotencyKey, isForm);
    let renewed = false;
    const body = req.body === undefined ? undefined : isForm ? (req.body as FormData) : JSON.stringify(req.body);

    for (let attempt = 0; ; attempt++) {
      if (req.signal?.aborted) throw new APIUserAbortError();
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      req.signal?.addEventListener('abort', onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, req.timeout ?? this.timeout);

      let res: Response;
      try {
        res = await this.fetchImpl(url, { method: req.method, headers, body, signal: ctrl.signal });
      } catch (err) {
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        if (req.signal?.aborted) throw new APIUserAbortError();
        const e = timedOut ? new APITimeoutError() : new APIConnectionError(undefined, err);
        if (attempt < maxRetries) {
          await sleep(backoffMs(attempt, null), req.signal);
          continue;
        }
        throw e;
      }
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);

      if (res.ok) {
        if (req.raw) return res as unknown as T;
        if (res.status === 204) return undefined as T;
        const text = await res.text();
        if (!text) return undefined as T;
        try {
          return JSON.parse(text) as T;
        } catch {
          return text as unknown as T;
        }
      }

      const errText = await res.text().catch(() => '');
      let errBody: unknown = errText;
      try {
        errBody = errText ? JSON.parse(errText) : undefined;
      } catch {
        /* keep text */
      }
      const code = (errBody as { error?: { code?: string } } | undefined)?.error?.code;
      if (res.status === 401 && code === 'token_expired' && this.tokenProvider && !renewed) {
        renewed = true;
        await this.refreshToken();
        headers = this.headersFor(req, idempotencyKey, isForm);
        attempt--;
        continue;
      }
      if (attempt < maxRetries && shouldRetry(res, errBody)) {
        await sleep(backoffMs(attempt, parseRetryAfter(res.headers.get('retry-after'))), req.signal);
        continue;
      }
      throw APIError.from(res.status, errBody, res.headers);
    }
  }
}

function shouldRetry(res: Response, body: unknown): boolean {
  const explicit = res.headers.get('x-should-retry');
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  if (res.status === 409) {
    // Only the "same Idempotency-Key still running" conflict is worth waiting for.
    const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
    return code === 'idempotency_in_progress';
  }
  return res.status === 408 || res.status === 429 || (res.status >= 500 && res.status !== 501);
}

/** Exponential backoff: 0.5 s, 1 s, 2 s… (max 8 s, ±25 % jitter); Retry-After wins when ≤ 60 s. */
export function backoffMs(attempt: number, retryAfterS: number | null): number {
  if (retryAfterS !== null && retryAfterS <= MAX_RETRY_AFTER_S) return Math.round(retryAfterS * 1000);
  const base = Math.min(500 * 2 ** attempt, 8000);
  return Math.round(base * (1 - Math.random() * 0.25));
}
