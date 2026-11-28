import type { RequestOptions } from '../core';
import { TalksignError } from '../errors';
import type { Clip, IdleClip, RealtimeResponse, SignRequest, Usage } from '../types';
import { SentenceSplitter } from './splitter';

/** What EchoStream needs from the client (lets tests and proxies plug in their own). */
export interface RealtimeCaller {
  realtime(params: SignRequest, opts?: RequestOptions): Promise<RealtimeResponse>;
}

export interface EchoStreamOptions {
  /** Preset (`arthur`, `amara`) or custom avatar id. Default `arthur`. */
  avatar?: string;
  /** Sign language. Default `asl`. */
  language?: string;
  /** Force a sentence cut after this many characters (default 120). */
  maxChars?: number;
  /** Cut the pending text when no new text arrives for this long, in ms (default 1200; 0 disables). */
  idleFlushMs?: number;
  /** Sentences fetched ahead of the one being played (default 1). */
  prefetch?: number;
  /** Extra fields for every realtime call (e.g. `model`, `config`). */
  request?: Omit<SignRequest, 'text' | 'avatar' | 'language'>;
}

export interface SentenceEvent {
  type: 'sentence';
  index: number;
  text: string;
  glosses: string[];
  avatar: string;
  usage?: Usage;
  notice?: string;
  hasMissing: boolean;
}
export interface ClipEvent {
  type: 'clip';
  sentenceIndex: number;
  clipIndex: number;
  /** True for the last clip of the sentence. */
  last: boolean;
  clip: Clip;
}
export interface IdleEvent {
  type: 'idle';
  /** The avatar's rest-pose loop, or null when the server sent none yet. */
  idle: IdleClip | null;
}
export interface InterruptedEvent {
  type: 'interrupted';
}
export interface ErrorEvent {
  type: 'error';
  error: unknown;
  sentenceIndex: number;
  text: string;
}
export interface DoneEvent {
  type: 'done';
}
export type EchoEvent = SentenceEvent | ClipEvent | IdleEvent | InterruptedEvent | ErrorEvent | DoneEvent;
export type EchoEventType = EchoEvent['type'];
type EventOf<K extends EchoEventType> = Extract<EchoEvent, { type: K }>;

interface Entry {
  index: number;
  text: string;
  ctrl: AbortController;
  promise: Promise<RealtimeResponse> | null;
}

/**
 * Live Echo 2.0 stream: push agent text as it arrives; get ordered sign clips back.
 *
 * Each sentence is one `POST /v1/speech-to-sign/realtime` call; the next sentence is fetched while
 * the current one is emitted, and events always come out in sentence order.
 */
export class EchoStream implements AsyncIterable<EchoEvent> {
  readonly avatar: string;
  readonly language: string;
  /** Latest idle loop from the server (null until the first answer). */
  idle: IdleClip | null = null;

  private readonly splitter: SentenceSplitter;
  private readonly idleFlushMs: number;
  private readonly prefetch: number;
  private readonly extra: EchoStreamOptions['request'];
  private queue: Entry[] = [];
  private nextIndex = 0;
  private pumping = false;
  private closed = false;
  private finished = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<EchoEventType, Set<(e: EchoEvent) => void>>();
  private iterBuffers = new Set<{ events: EchoEvent[]; wake: (() => void) | null }>();
  private drainWaiters: (() => void)[] = [];

  constructor(private readonly caller: RealtimeCaller, opts: EchoStreamOptions = {}) {
    this.avatar = opts.avatar ?? 'arthur';
    this.language = opts.language ?? 'asl';
    this.splitter = new SentenceSplitter({ maxChars: opts.maxChars });
    this.idleFlushMs = opts.idleFlushMs ?? 1200;
    this.prefetch = Math.max(0, opts.prefetch ?? 1);
    this.extra = opts.request;
  }

  /** Adds agent text (any chunk size). Complete sentences are sent right away. */
  pushText(chunk: string): void {
    this.assertOpen();
    for (const s of this.splitter.push(chunk)) this.enqueue(s);
    this.armFlushTimer();
  }

  /** Sends the buffered partial sentence now (e.g. at the end of the agent's turn). */
  flush(): void {
    this.assertOpen();
    this.clearFlushTimer();
    const s = this.splitter.flush();
    if (s) this.enqueue(s);
  }

  /** Stops signing now: aborts in-flight calls, drops queued text and goes back to idle. */
  interrupt(): void {
    if (this.finished) return;
    this.clearFlushTimer();
    this.splitter.reset();
    const dropped = this.queue;
    this.queue = [];
    for (const e of dropped) e.ctrl.abort();
    this.emit({ type: 'interrupted' });
    this.emit({ type: 'idle', idle: this.idle });
    this.resolveDrain();
  }

  /** Flushes pending text, waits for every queued sentence, then emits `done`. */
  async close(): Promise<void> {
    if (this.finished) return;
    if (!this.closed) {
      this.flush();
      this.closed = true;
    }
    await this.drained();
    if (this.finished) return;
    this.finished = true;
    this.emit({ type: 'done' });
    for (const b of this.iterBuffers) b.wake?.();
  }

  /** Alias of `close()` (same name as the Python SDK's `aclose`). */
  aclose(): Promise<void> {
    return this.close();
  }

  /** Resolves when nothing is queued or in flight. */
  drained(): Promise<void> {
    if (this.queue.length === 0 && !this.pumping) return Promise.resolve();
    return new Promise((r) => this.drainWaiters.push(r));
  }

  /** Subscribes to one event type; returns an unsubscribe function. */
  on<K extends EchoEventType>(type: K, fn: (e: EventOf<K>) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn as (e: EchoEvent) => void);
    return () => this.off(type, fn);
  }

  off<K extends EchoEventType>(type: K, fn: (e: EventOf<K>) => void): void {
    this.listeners.get(type)?.delete(fn as (e: EchoEvent) => void);
  }

  /** Every event in order until `done`. Start iterating before pushing text to see every event. */
  [Symbol.asyncIterator](): AsyncIterator<EchoEvent> {
    const buf: { events: EchoEvent[]; wake: (() => void) | null } = { events: [], wake: null };
    this.iterBuffers.add(buf);
    const finish = (): IteratorResult<EchoEvent> => {
      this.iterBuffers.delete(buf);
      return { value: undefined, done: true };
    };
    return {
      next: async () => {
        for (;;) {
          const ev = buf.events.shift();
          if (ev) return { value: ev, done: false };
          if (this.finished) return finish();
          await new Promise<void>((r) => (buf.wake = r));
          buf.wake = null;
        }
      },
      return: async () => finish(),
    };
  }

  // --- internals ---

  private assertOpen() {
    if (this.closed || this.finished) throw new TalksignError('EchoStream is closed.');
  }

  private enqueue(text: string) {
    this.queue.push({ index: this.nextIndex++, text, ctrl: new AbortController(), promise: null });
    this.startWindow();
    void this.pump();
  }

  private start(e: Entry) {
    if (e.promise) return;
    e.promise = this.caller.realtime(
      { ...this.extra, text: e.text, avatar: this.avatar, language: this.language },
      { signal: e.ctrl.signal },
    );
    // Avoid unhandled-rejection noise for prefetched calls that get aborted.
    e.promise.catch(() => undefined);
  }

  /** Starts the head sentence's call plus `prefetch` more. */
  private startWindow() {
    for (const e of this.queue.slice(0, 1 + this.prefetch)) this.start(e);
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        this.startWindow();
        const head = this.queue[0]!;
        let res: RealtimeResponse | null = null;
        let err: unknown = null;
        try {
          res = await head.promise!;
        } catch (e) {
          err = e;
        }
        if (this.queue[0] !== head) continue; // interrupted while waiting
        this.queue.shift();
        if (err) {
          this.emit({ type: 'error', error: err, sentenceIndex: head.index, text: head.text });
        } else if (res) {
          this.emitSentence(head, res);
        }
        if (this.queue.length === 0) this.emit({ type: 'idle', idle: this.idle });
      }
    } finally {
      this.pumping = false;
      this.resolveDrain();
    }
  }

  private emitSentence(head: Entry, res: RealtimeResponse) {
    const d = res.data;
    if (d.idle) this.idle = d.idle;
    this.emit({
      type: 'sentence',
      index: head.index,
      text: d.text ?? head.text,
      glosses: d.glosses ?? [],
      avatar: d.avatar ?? this.avatar,
      usage: res.usage,
      notice: d.notice,
      hasMissing: Boolean(d.has_missing),
    });
    const clips = (d.playlist ?? []).filter((c) => c.url);
    clips.forEach((clip, i) =>
      this.emit({ type: 'clip', sentenceIndex: head.index, clipIndex: i, last: i === clips.length - 1, clip }),
    );
  }

  private resolveDrain() {
    if (this.queue.length || this.pumping) return;
    const w = this.drainWaiters;
    this.drainWaiters = [];
    for (const r of w) r();
  }

  private emit(e: EchoEvent) {
    for (const b of this.iterBuffers) {
      b.events.push(e);
      b.wake?.();
    }
    for (const fn of this.listeners.get(e.type) ?? []) {
      try {
        fn(e);
      } catch {
        /* a listener error must not break the stream */
      }
    }
  }

  private armFlushTimer() {
    this.clearFlushTimer();
    if (!this.idleFlushMs || !this.splitter.pending.trim()) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.closed || this.finished) return;
      const s = this.splitter.flush();
      if (s) this.enqueue(s);
    }, this.idleFlushMs);
  }

  private clearFlushTimer() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }
}
