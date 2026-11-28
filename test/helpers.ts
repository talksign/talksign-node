import type { Clip, RealtimeResponse } from '../src/types';

export interface Call {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (call: Call) => Response | Promise<Response>;

/** Offline fetch: records calls and answers from a queue of handlers (last one repeats). */
export function mockFetch(...handlers: Handler[]) {
  const calls: Call[] = [];
  const fn = async (url: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    let body: unknown = init.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep */
      }
    }
    const call = { url, init, headers, body };
    calls.push(call);
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)]!;
    return h(call);
  };
  return Object.assign(fn, { calls });
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const TEST_KEY = 'sk-live-test_offline_dummy';
export const BASE = 'http://talksign.test';

export function clip(gloss: string, withTransitions = true): Clip {
  return {
    gloss,
    group: null,
    letter: null,
    url: `https://cdn.test/${gloss}.mp4`,
    alphaUrl: null,
    tier: 'exact',
    transition: { effect: 'crossfade', duration_ms: 150 },
    in_url: withTransitions ? `https://cdn.test/${gloss}.in.mp4` : null,
    out_url: withTransitions ? `https://cdn.test/${gloss}.out.mp4` : null,
    in_alpha_url: null,
    out_alpha_url: null,
    active_start_s: withTransitions ? 0.5 : null,
    active_end_s: withTransitions ? 1.5 : null,
    in_out_speed: withTransitions ? 1.5 : null,
  };
}

export function realtime(text: string): RealtimeResponse {
  const glosses = text.replace(/[^\w\s]/g, '').toUpperCase().split(/\s+/).filter(Boolean);
  return {
    success: true,
    data: {
      language: 'asl',
      avatar: 'arthur',
      text,
      glosses,
      playlist: glosses.map((g) => clip(g)),
      idle: { url: 'https://cdn.test/_IDLE.mp4', expires_at: '2026-11-29T00:00:00.000Z' },
      expires_at: '2026-11-29T00:00:00.000Z',
      transition: { effect: 'crossfade', duration_ms: 150 },
      has_missing: false,
    },
    usage: { type: 'speech-to-sign/realtime', durationSeconds: 2, costUsd: 0.02, walletRemainingUsd: 9.98 },
  };
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
