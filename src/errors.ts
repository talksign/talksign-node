/** Error body sent by the Talksign API: `{ error: { code, message, type, param }, request_id }`. */
export interface ErrorBody {
  error?: { code?: string; message?: string; type?: string; param?: string | null };
  request_id?: string;
  message?: string;
  [key: string]: unknown;
}

/** Base class for every error thrown by this SDK. */
export class TalksignError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The API answered with a non-2xx status. */
export class APIError extends TalksignError {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly param: string | null | undefined;
  readonly requestId: string | undefined;
  readonly headers: Headers | undefined;
  readonly body: unknown;

  constructor(status: number | undefined, body: unknown, message: string | undefined, headers: Headers | undefined) {
    const b = (body && typeof body === 'object' ? body : {}) as ErrorBody;
    const msg = message ?? b.error?.message ?? b.message ?? (status ? `Request failed with status ${status}` : 'Request failed');
    super(status ? `${status} ${msg}` : msg);
    this.status = status;
    this.body = body;
    this.headers = headers;
    this.code = b.error?.code;
    this.type = b.error?.type;
    this.param = b.error?.param;
    this.requestId = b.request_id ?? headers?.get('x-request-id') ?? undefined;
  }

  /** Builds the subclass that matches the HTTP status. */
  static from(status: number, body: unknown, headers: Headers): APIError {
    switch (status) {
      case 400:
      case 409:
      case 413:
      case 422:
        return new BadRequestError(status, body, undefined, headers);
      case 401:
        return new AuthenticationError(status, body, undefined, headers);
      case 402:
        return new InsufficientBalanceError(status, body, undefined, headers);
      case 403:
        return new PermissionDeniedError(status, body, undefined, headers);
      case 404:
        return new NotFoundError(status, body, undefined, headers);
      case 429:
        return new RateLimitError(status, body, undefined, headers);
      default:
        return new APIError(status, body, undefined, headers);
    }
  }
}

/** 400 / 409 / 413 / 422: the request was invalid (see `code`, `param`). */
export class BadRequestError extends APIError {}
/** 401: missing, malformed or revoked API key. */
export class AuthenticationError extends APIError {}
/** 402: not enough wallet funds (`insufficient_credits`), or an avatar slot / card problem. */
export class InsufficientBalanceError extends APIError {}
/** 403: scope, IP allow-list or permission problem. */
export class PermissionDeniedError extends APIError {}
/** 404: the resource or endpoint does not exist. */
export class NotFoundError extends APIError {}
/** 429: rate limited. `retryAfter` is in seconds when the server sent it. */
export class RateLimitError extends APIError {
  get retryAfter(): number | undefined {
    return parseRetryAfter(this.headers?.get('retry-after') ?? null) ?? undefined;
  }
}
/** The request never got an answer (DNS, socket, CORS...). */
export class APIConnectionError extends APIError {
  constructor(message = 'Connection error.', readonly cause?: unknown) {
    super(undefined, undefined, message, undefined);
  }
}
/** The request took longer than `timeout`. */
export class APITimeoutError extends APIConnectionError {
  constructor(message = 'Request timed out.') {
    super(message);
  }
}
/** The caller aborted the request (signal or `EchoStream.interrupt()`). */
export class APIUserAbortError extends TalksignError {
  constructor(message = 'Request was aborted.') {
    super(message);
  }
}

/** Seconds from a Retry-After header (delta-seconds or HTTP date). */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, n);
  const t = Date.parse(value);
  return Number.isFinite(t) ? Math.max(0, (t - now) / 1000) : null;
}
