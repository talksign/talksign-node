// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import Talksign, { TalksignError } from '../src/index';
import { TEST_KEY, json, mockFetch } from './helpers';

// jsdom runs inside Node; this flag makes the SDK treat it as a real browser page.
const g = globalThis as unknown as { __TALKSIGN_FORCE_BROWSER__?: boolean };

afterEach(() => {
  delete g.__TALKSIGN_FORCE_BROWSER__;
});

describe('browser safety', () => {
  it('refuses a secret key in a browser', () => {
    g.__TALKSIGN_FORCE_BROWSER__ = true;
    expect(() => new Talksign({ apiKey: TEST_KEY, fetch: mockFetch(() => json(200, {})) })).toThrow(/dangerouslyAllowBrowser/);
    expect(() => new Talksign({ apiKey: TEST_KEY, fetch: mockFetch(() => json(200, {})) })).toThrow(TalksignError);
  });

  it('allows it with dangerouslyAllowBrowser', () => {
    g.__TALKSIGN_FORCE_BROWSER__ = true;
    expect(() => new Talksign({ apiKey: TEST_KEY, dangerouslyAllowBrowser: true, fetch: mockFetch(() => json(200, {})) })).not.toThrow();
  });

  it('proxy mode: no key, no Authorization header, no user-agent', async () => {
    g.__TALKSIGN_FORCE_BROWSER__ = true;
    const f = mockFetch(() => json(200, { success: true, data: {} }));
    const c = new Talksign({ apiKey: null, baseURL: 'https://my-app.test/talksign', fetch: f });
    await c.models.list();
    expect(f.calls[0]!.url).toBe('https://my-app.test/talksign/v1/models');
    expect(f.calls[0]!.headers.authorization).toBeUndefined();
    expect(f.calls[0]!.headers['user-agent']).toBeUndefined();
  });
});
