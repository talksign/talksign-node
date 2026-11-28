import { afterEach, describe, expect, it } from 'vitest';
import Talksign, { SentenceSplitter, TalksignError, type EchoEvent, type SignRequest } from '../src/index';
import { BASE, TEST_KEY, json, mockFetch, realtime, tick } from './helpers';

const IDLE = { url: 'https://cdn.test/_IDLE.mp4', expires_at: '2026-12-01T00:00:00.000Z' };
const g = globalThis as unknown as { __TALKSIGN_FORCE_BROWSER__?: boolean };
afterEach(() => {
  delete g.__TALKSIGN_FORCE_BROWSER__;
});

/** Answers GET /avatars/{id} with an idle clip and POST realtime with clips. */
function api() {
  return mockFetch((c) =>
    c.url.includes('/avatars/')
      ? json(200, { success: true, data: { id: 'arthur', idle: IDLE } })
      : json(200, realtime((c.body as SignRequest).text)),
  );
}

describe('0.2.0', () => {
  it('tokens.create posts to /v1/tokens with the secret key', async () => {
    const f = mockFetch(() => json(201, { object: 'token', token: 'tst_a.b', expires_at: 'x', expires_in: 300, scopes: [], allowed_origins: null }));
    const c = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f });
    const t = await c.tokens.create({ expires_in: 300, allowed_origins: ['https://app.example.com'] });
    expect(t.token).toBe('tst_a.b');
    expect(f.calls[0]!.url).toBe(`${BASE}/v1/tokens`);
    expect(f.calls[0]!.body).toEqual({ expires_in: 300, allowed_origins: ['https://app.example.com'] });
    expect(f.calls[0]!.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
  });

  it('token function: fetched lazily once, refreshed on 401 token_expired', async () => {
    let n = 0;
    const provider = async () => `tst_t${++n}.sig`;
    let first = true;
    const f = mockFetch((c) => {
      if (first && c.headers.authorization === 'Bearer tst_t1.sig') {
        first = false;
        return json(401, { error: { code: 'token_expired', message: 'expired', type: 'authentication_error' } });
      }
      return json(200, { success: true, data: { id: 'arthur', idle: IDLE } });
    });
    const c = new Talksign({ token: provider, baseURL: BASE, fetch: f, maxRetries: 0 });
    await c.avatars.get('arthur');
    expect(n).toBe(2);
    expect(f.calls.map((x) => x.headers.authorization)).toEqual(['Bearer tst_t1.sig', 'Bearer tst_t2.sig']);
    await c.avatars.get('arthur');
    expect(n).toBe(2);
  });

  it('avatars.get passes language; stream fetches the idle loop at start', async () => {
    const f = api();
    const c = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f });
    const s = c.echo.stream({ language: 'asl' });
    const events: EchoEvent[] = [];
    s.on('idle', (e) => events.push(e));
    expect(await s.idleReady).toEqual(IDLE);
    expect(f.calls[0]!.url).toBe(`${BASE}/v1/avatars/arthur?language=asl`);
    expect(events).toEqual([{ type: 'idle', idle: IDLE, reason: 'ready' }]);
    expect(s.idle).toEqual(IDLE);
    await s.close();
  });

  it('idle fetch failure is harmless; fetchIdle false skips it', async () => {
    const f = mockFetch((c) => (c.url.includes('/avatars/') ? json(500, {}) : json(200, realtime((c.body as SignRequest).text))));
    const c = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f, maxRetries: 0 });
    const s = c.echo.stream();
    expect(await s.idleReady).toBeNull();
    s.pushText('Hi.');
    await s.close();
    const s2 = c.echo.stream({ fetchIdle: false });
    expect(await s2.idleReady).toBeNull();
    expect(f.calls.filter((x) => x.url.includes('/avatars/')).length).toBe(1);
  });

  it('chunking full: one call at flush/close', async () => {
    const f = api();
    const c = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f });
    const s = c.echo.stream({ chunking: 'full', fetchIdle: false, idleFlushMs: 5 });
    s.pushText('Hello there. How are ');
    s.pushText('you today? Fine.');
    await tick(20);
    expect(f.calls.length).toBe(0);
    await s.close();
    expect(f.calls.map((x) => (x.body as SignRequest).text)).toEqual(['Hello there. How are you today? Fine.']);
    expect(() => c.echo.stream({ chunking: 'words' as 'full' })).toThrow(TalksignError);
  });

  it('first chunk is cut at a clause after 40 chars (default)', async () => {
    const f = api();
    const c = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f });
    const s = c.echo.stream({ fetchIdle: false });
    s.pushText('Thanks for waiting so patiently with me today, here is what I found ');
    await tick(0);
    expect(f.calls.map((x) => (x.body as SignRequest).text)).toEqual(['Thanks for waiting so patiently with me today,']);
    s.pushText('for you, and more, and more. Next one, ok.');
    await s.close();
    expect(f.calls.map((x) => (x.body as SignRequest).text).slice(1)).toEqual([
      'here is what I found for you, and more, and more.',
      'Next one, ok.',
    ]);
  });

  it('splitter firstChunkChars: off by default, only the first piece of a turn', () => {
    expect(new SentenceSplitter().push('Short, text, with, commas, and, more, and, more, words')).toEqual([]);
    const s = new SentenceSplitter({ firstChunkChars: 10 });
    expect(s.push('One, two, three and four, five')).toEqual(['One, two, three and four,']);
    expect(s.push(' six, seven')).toEqual([]);
    expect(s.flush()).toBe('five six, seven');
    expect(s.push('Again, a b c d e f, g')).toEqual(['Again, a b c d e f,']);
    expect(new SentenceSplitter({ firstChunkChars: 5 }).push('It costs 1,000 dollars')).toEqual([]);
  });
});
