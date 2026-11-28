import { afterEach, describe, expect, it, vi } from 'vitest';
import Talksign, {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  InsufficientBalanceError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  TalksignError,
} from '../src/index';
import { backoffMs } from '../src/core';
import { BASE, TEST_KEY, json, mockFetch, realtime } from './helpers';

const errBody = (code: string, type: string, message = 'nope') => ({ error: { code, message, type, param: null }, request_id: 'req_abc12345' });

function client(fetch: ReturnType<typeof mockFetch>, extra: Record<string, unknown> = {}) {
  return new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch, maxRetries: 2, ...extra });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('client setup', () => {
  it('reads TALKSIGN_API_KEY and defaults to the public host', () => {
    vi.stubEnv('TALKSIGN_API_KEY', TEST_KEY);
    vi.stubEnv('TALKSIGN_BASE_URL', '');
    const c = new Talksign({ fetch: mockFetch(() => json(200, {})) });
    expect(c.apiKey).toBe(TEST_KEY);
    expect(c.baseURL).toBe('https://api.talksign.co');
    expect(c.maxRetries).toBe(2);
  });

  it('throws without a key in Node', () => {
    vi.stubEnv('TALKSIGN_API_KEY', '');
    expect(() => new Talksign({ fetch: mockFetch(() => json(200, {})) })).toThrow(TalksignError);
  });

  it('sends auth, user-agent and JSON headers to /v1', async () => {
    const f = mockFetch(() => json(200, realtime('Hi.')));
    const res = await client(f).speechToSign.realtime({ text: 'Hi.', avatar: 'amara' });
    expect(res.data.playlist[0]!.gloss).toBe('HI');
    const c = f.calls[0]!;
    expect(c.url).toBe(`${BASE}/v1/speech-to-sign/realtime`);
    expect(c.init.method).toBe('POST');
    expect(c.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(c.headers['content-type']).toBe('application/json');
    expect(c.headers['user-agent']).toMatch(/^talksign-node\/\d/);
    expect(c.headers['idempotency-key']).toMatch(/^ts-/);
    expect(c.body).toEqual({ text: 'Hi.', avatar: 'amara' });
  });
});

describe('resources', () => {
  const ok = () => mockFetch(() => json(200, { success: true, data: {} }));

  it.each([
    ['speechToSign.create', (c: Talksign) => c.speechToSign.create({ text: 'a', mode: 'studio' }), 'POST', '/v1/speech-to-sign'],
    ['speechToSign.studio', (c: Talksign) => c.speechToSign.studio({ text: 'a' }), 'POST', '/v1/speech-to-sign/studio'],
    ['speechToSign.studio async', (c: Talksign) => c.speechToSign.studio({ text: 'a' }, { async: true }), 'POST', '/v1/speech-to-sign/studio?async=true'],
    ['speechToSign.gloss', (c: Talksign) => c.speechToSign.gloss({ text: 'a' }), 'POST', '/v1/speech-to-sign/gloss'],
    ['avatars.list', (c: Talksign) => c.avatars.list(), 'GET', '/v1/avatars'],
    ['avatars.get', (c: Talksign) => c.avatars.get('av 1'), 'GET', '/v1/avatars/av%201'],
    ['avatars.delete', (c: Talksign) => c.avatars.delete('av1'), 'DELETE', '/v1/avatars/av1'],
    ['speechToSpeech.create', (c: Talksign) => c.speechToSpeech.create({ text: 'a', toLang: 'es' }), 'POST', '/v1/speech-to-speech'],
    ['voice.voices', (c: Talksign) => c.voice.voices(), 'GET', '/v1/voice/voices'],
    ['voice.createJSON', (c: Talksign) => c.voice.createJSON({ text: 'a' }), 'POST', '/v1/voice'],
    ['jobs.create', (c: Talksign) => c.jobs.create({ type: 'sign_video', text: 'a' }), 'POST', '/v1/jobs'],
    ['jobs.get', (c: Talksign) => c.jobs.get('job_1'), 'GET', '/v1/jobs/job_1'],
    ['jobs.list', (c: Talksign) => c.jobs.list({ limit: 5 }), 'GET', '/v1/jobs?limit=5'],
    ['jobs.cancel', (c: Talksign) => c.jobs.cancel('job_1'), 'POST', '/v1/jobs/job_1/cancel'],
    ['uploads.create', (c: Talksign) => c.uploads.create({ content_type: 'video/mp4', size_bytes: 10 }), 'POST', '/v1/uploads'],
    ['meetings.create', (c: Talksign) => c.meetings.create({ meeting_url: 'https://meet.test/x', disclosure_accepted: true }), 'POST', '/v1/meetings'],
    ['meetings.stop', (c: Talksign) => c.meetings.stop('m1'), 'POST', '/v1/meetings/m1/stop'],
    ['models.list', (c: Talksign) => c.models.list(), 'GET', '/v1/models'],
    ['models.warmup', (c: Talksign) => c.models.warmup(), 'POST', '/v1/warmup'],
    ['balance.retrieve', (c: Talksign) => c.balance.retrieve(), 'GET', '/v1/balance'],
    ['usage.list', (c: Talksign) => c.usage.list({ from: new Date('2026-11-01T00:00:00Z'), limit: 2 }), 'GET', '/v1/usage?limit=2&from=2026-11-01T00%3A00%3A00.000Z'],
  ])('%s', async (_n, call, method, path) => {
    const f = ok();
    await call(client(f));
    expect(f.calls[0]!.init.method).toBe(method);
    expect(f.calls[0]!.url).toBe(BASE + path);
    if (method !== 'POST') expect(f.calls[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('sends multipart for audio realtime and avatar upload', async () => {
    const f = ok();
    const c = client(f);
    await c.speechToSign.realtime({ audio: new Blob(['x'], { type: 'audio/wav' }), language: 'bsl' });
    await c.avatars.create({ file: new Blob(['x'], { type: 'image/jpeg' }), name: 'Me', strict: true });
    for (const call of f.calls) {
      expect(call.init.body).toBeInstanceOf(FormData);
      expect(call.headers['content-type']).toBeUndefined();
    }
    expect((f.calls[0]!.init.body as FormData).get('language')).toBe('bsl');
    expect((f.calls[1]!.init.body as FormData).get('strict')).toBe('true');
  });

  it('voice.create returns MP3 bytes', async () => {
    const f = mockFetch(() => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    const buf = await client(f).voice.create({ text: 'hi' });
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([1, 2, 3]));
    expect(f.calls[0]!.body).toEqual({ text: 'hi', response_format: 'mp3' });
  });

  it('speechToSign.video returns the raw response with Range', async () => {
    const f = mockFetch(() => new Response('abc', { status: 206 }));
    const res = await client(f).speechToSign.video('req_1', { range: 'bytes=0-2' });
    expect(res.status).toBe(206);
    expect(f.calls[0]!.headers.range).toBe('bytes=0-2');
  });

  it('jobs.wait polls until a terminal status', async () => {
    const f = mockFetch(
      () => json(200, { id: 'job_1', status: 'queued' }),
      () => json(200, { id: 'job_1', status: 'processing' }),
      () => json(200, { id: 'job_1', status: 'succeeded', result: { download_url: 'https://x' } }),
    );
    const job = await client(f).jobs.wait('job_1', { pollInterval: 1 });
    expect(job.status).toBe('succeeded');
    expect(f.calls).toHaveLength(3);
  });

  it('signToSpeech answers 501 not_available without retrying', async () => {
    const f = mockFetch(() => json(501, errBody('not_available', 'api_error')));
    await expect(client(f).signToSpeech.create()).rejects.toBeInstanceOf(APIError);
    expect(f.calls).toHaveLength(1);
  });
});

describe('errors', () => {
  it.each([
    [400, 'invalid_request', BadRequestError],
    [401, 'invalid_api_key', AuthenticationError],
    [402, 'insufficient_credits', InsufficientBalanceError],
    [403, 'insufficient_scope', PermissionDeniedError],
    [404, 'not_found', NotFoundError],
    [413, 'text_too_long', BadRequestError],
    [422, 'idempotency_key_reused', BadRequestError],
  ])('%i → %s', async (status, code, Cls) => {
    const f = mockFetch(() => json(status, errBody(code, 'x', 'bad thing'), { 'x-request-id': 'req_hdr' }));
    const err = await client(f).balance.retrieve().catch((e) => e);
    expect(err).toBeInstanceOf(Cls);
    expect(err).toBeInstanceOf(APIError);
    expect(err).toBeInstanceOf(TalksignError);
    expect(err.status).toBe(status);
    expect(err.code).toBe(code);
    expect(err.requestId).toBe('req_abc12345');
    expect(err.message).toContain('bad thing');
    expect(f.calls).toHaveLength(1); // 4xx is never retried
  });
});

describe('retries', () => {
  it('retries 5xx with the same Idempotency-Key, then succeeds', async () => {
    const f = mockFetch(
      () => json(503, errBody('service_unavailable', 'api_error')),
      () => json(500, errBody('internal_error', 'api_error')),
      () => json(200, realtime('Ok.')),
    );
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const res = await client(f, { timeout: 5000 }).speechToSign.realtime({ text: 'Ok.' });
    vi.restoreAllMocks();
    expect(res.success).toBe(true);
    expect(f.calls).toHaveLength(3);
    const keys = new Set(f.calls.map((c) => c.headers['idempotency-key']));
    expect(keys.size).toBe(1);
  });

  it('honours Retry-After on 429 and gives up after maxRetries', async () => {
    const f = mockFetch(() => json(429, errBody('rate_limit_exceeded', 'rate_limit_error'), { 'retry-after': '0' }));
    const err = await client(f).models.list().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(0);
    expect(f.calls).toHaveLength(3);
  });

  it('retries 409 idempotency_in_progress but not other conflicts', async () => {
    const a = mockFetch(() => json(409, errBody('avatar_unavailable', 'invalid_request_error')));
    await expect(client(a).speechToSign.realtime({ text: 'x' })).rejects.toBeInstanceOf(BadRequestError);
    expect(a.calls).toHaveLength(1);
    const b = mockFetch(() => json(409, errBody('idempotency_in_progress', 'invalid_request_error'), { 'retry-after': '0' }), () => json(200, realtime('x')));
    await client(b).speechToSign.realtime({ text: 'x' });
    expect(b.calls).toHaveLength(2);
  });

  it('retries network errors and reports APIConnectionError', async () => {
    const f = mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const err = await client(f, { maxRetries: 1 }).models.list().catch((e) => e);
    vi.restoreAllMocks();
    expect(err).toBeInstanceOf(APIConnectionError);
    expect(f.calls).toHaveLength(2);
  });

  it('times out', async () => {
    const f = mockFetch(
      (c) =>
        new Promise<Response>((_r, reject) => {
          c.init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const err = await client(f, { timeout: 20, maxRetries: 0 }).models.list().catch((e) => e);
    expect(err).toBeInstanceOf(APITimeoutError);
  });

  it('backoff grows exponentially and caps; Retry-After wins', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(backoffMs(0, null)).toBe(500);
    expect(backoffMs(2, null)).toBe(2000);
    expect(backoffMs(10, null)).toBe(8000);
    expect(backoffMs(0, 3)).toBe(3000);
    expect(backoffMs(0, 3600)).toBe(500);
    vi.restoreAllMocks();
  });
});
