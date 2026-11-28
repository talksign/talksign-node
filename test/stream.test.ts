import { describe, expect, it } from 'vitest';
import Talksign, { EchoStream, InsufficientBalanceError, type EchoEvent, type RealtimeResponse, type SignRequest } from '../src/index';
import type { RequestOptions } from '../src/core';
import { BASE, TEST_KEY, json, mockFetch, realtime, tick } from './helpers';

/** Fake realtime caller with per-call control over when each answer arrives. */
function fakeCaller() {
  const calls: { params: SignRequest; signal?: AbortSignal; resolve: () => void; reject: (e: unknown) => void }[] = [];
  return {
    calls,
    realtime(params: SignRequest, opts?: RequestOptions): Promise<RealtimeResponse> {
      return new Promise((resolve, reject) => {
        const entry = { params, signal: opts?.signal, resolve: () => resolve(realtime(params.text)), reject };
        opts?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        calls.push(entry);
      });
    },
  };
}

const summary = (events: EchoEvent[]) =>
  events.map((e) => (e.type === 'sentence' ? `S${e.index}:${e.text}` : e.type === 'clip' ? `C${e.sentenceIndex}.${e.clipIndex}` : e.type));

describe('EchoStream', () => {
  it('one realtime call per sentence, with avatar/language, events in order', async () => {
    const f = mockFetch((c) => json(200, realtime((c.body as SignRequest).text)));
    const client = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f });
    const stream = client.echo.stream({ avatar: 'amara', language: 'bsl', fetchIdle: false });
    const events: EchoEvent[] = [];
    const iter = (async () => {
      for await (const e of stream) events.push(e);
    })();
    stream.pushText('Hello there. How');
    stream.pushText(' are you?');
    await stream.close();
    await iter;
    expect(f.calls.map((c) => c.body)).toEqual([
      { text: 'Hello there.', avatar: 'amara', language: 'bsl' },
      { text: 'How are you?', avatar: 'amara', language: 'bsl' },
    ]);
    expect(f.calls.every((c) => c.url === `${BASE}/v1/speech-to-sign/realtime`)).toBe(true);
    expect(summary(events)).toEqual([
      'S0:Hello there.', 'C0.0', 'C0.1', 'S1:How are you?', 'C1.0', 'C1.1', 'C1.2', 'idle', 'done',
    ]);
    expect(stream.idle?.url).toBe('https://cdn.test/_IDLE.mp4');
  });

  it('prefetches the next sentence and keeps order when answers arrive out of order', async () => {
    const caller = fakeCaller();
    const stream = new EchoStream(caller, { prefetch: 1 });
    const events: EchoEvent[] = [];
    for (const t of ['sentence', 'clip', 'idle'] as const) stream.on(t, (e) => events.push(e));
    stream.pushText('One. Two. Three. ');
    await tick();
    expect(caller.calls.map((c) => c.params.text)).toEqual(['One.', 'Two.']); // current + 1 prefetched
    caller.calls[1]!.resolve(); // second answers first
    await tick();
    expect(events).toEqual([]);
    caller.calls[0]!.resolve();
    await tick();
    expect(caller.calls.map((c) => c.params.text)).toEqual(['One.', 'Two.', 'Three.']);
    caller.calls[2]!.resolve();
    await stream.drained();
    expect(summary(events)).toEqual(['S0:One.', 'C0.0', 'S1:Two.', 'C1.0', 'S2:Three.', 'C2.0', 'idle']);
  });

  it('interrupt aborts in-flight calls, clears the queue and goes idle', async () => {
    const caller = fakeCaller();
    const stream = new EchoStream(caller);
    const events: EchoEvent[] = [];
    for (const t of ['sentence', 'clip', 'idle', 'interrupted', 'error'] as const) stream.on(t, (e) => events.push(e));
    stream.pushText('First one. Second one. Third one. Partial');
    await tick();
    const inflight = caller.calls.slice();
    expect(inflight).toHaveLength(2);
    stream.interrupt();
    expect(inflight.every((c) => c.signal?.aborted)).toBe(true);
    await stream.drained();
    expect(summary(events)).toEqual(['interrupted', 'idle']);
    // Pending partial text was dropped too; the stream keeps working afterwards.
    stream.pushText('After. ');
    await tick();
    expect(caller.calls.map((c) => c.params.text).slice(2)).toEqual(['After.']);
    caller.calls[2]!.resolve();
    await stream.drained();
    expect(summary(events).slice(2)).toEqual(['S3:After.', 'C3.0', 'idle']);
  });

  it('flushes pending text after the idle timeout', async () => {
    const caller = fakeCaller();
    const stream = new EchoStream(caller, { idleFlushMs: 20 });
    stream.pushText('no terminator yet');
    await tick(5);
    expect(caller.calls).toHaveLength(0);
    await tick(40);
    expect(caller.calls.map((c) => c.params.text)).toEqual(['no terminator yet']);
    caller.calls[0]!.resolve();
    await stream.close();
  });

  it('an error for one sentence is reported and the next still plays', async () => {
    let n = 0;
    const f = mockFetch((c) =>
      n++ === 0
        ? json(402, { error: { code: 'insufficient_credits', message: 'top up', type: 'billing_error' }, request_id: 'req_x' })
        : json(200, realtime((c.body as SignRequest).text)),
    );
    const client = new Talksign({ apiKey: TEST_KEY, baseURL: BASE, fetch: f, maxRetries: 0 });
    const stream = client.echo.stream({ prefetch: 0, fetchIdle: false });
    const events: EchoEvent[] = [];
    for (const t of ['sentence', 'error'] as const) stream.on(t, (e) => events.push(e));
    stream.pushText('Bad. Good. ');
    await stream.close();
    expect(events[0]!.type).toBe('error');
    expect((events[0] as { error: unknown }).error).toBeInstanceOf(InsufficientBalanceError);
    expect(summary(events.slice(1))).toEqual(['S1:Good.']);
  });

  it('rejects text after close; close is idempotent', async () => {
    const stream = new EchoStream(fakeCaller());
    await stream.close();
    await stream.close();
    expect(() => stream.pushText('x')).toThrow(/closed/);
  });

  it('on() returns an unsubscribe function', async () => {
    const caller = fakeCaller();
    const stream = new EchoStream(caller);
    let count = 0;
    const off = stream.on('idle', () => count++);
    stream.interrupt();
    off();
    stream.interrupt();
    expect(count).toBe(1);
  });
});
