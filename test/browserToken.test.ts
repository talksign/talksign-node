// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import Talksign, { TalksignError } from '../src/index';
import { BASE, TEST_KEY, json, mockFetch } from './helpers';

const IDLE = { url: 'https://cdn.test/_IDLE.mp4', expires_at: '2026-12-01T00:00:00.000Z' };
const g = globalThis as unknown as { __TALKSIGN_FORCE_BROWSER__?: boolean };
afterEach(() => {
  delete g.__TALKSIGN_FORCE_BROWSER__;
});
const api = () => mockFetch(() => json(200, { success: true, data: { id: 'arthur', idle: IDLE } }));

describe('browser tokens', () => {
  it('browser: a token works without dangerouslyAllowBrowser; a secret key still refused', async () => {
    g.__TALKSIGN_FORCE_BROWSER__ = true;
    const f = api();
    const c = new Talksign({ token: 'tst_abc.def', baseURL: BASE, fetch: f });
    await c.avatars.get('arthur');
    expect(f.calls[0]!.headers.authorization).toBe('Bearer tst_abc.def');
    expect(() => new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f })).toThrow(/dangerouslyAllowBrowser/);
    expect(() => new Talksign({ token: TEST_KEY, baseURL: BASE, fetch: f })).toThrow(TalksignError);
  });

});
