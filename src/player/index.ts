/**
 * `talksign/player`: browser player for an EchoStream.
 *
 * Two stacked <video> elements: one plays while the other preloads the next segment, then they
 * swap with a short crossfade. Between sentences the avatar's idle loop plays.
 * No framework, no dependencies.
 */
import type { EchoStream } from '../echo/stream';
import type { Clip, IdleClip } from '../types';

export interface EchoPlayerOptions {
  /** Crossfade between segments in ms (default 150). */
  crossfadeMs?: number;
  /** Show captions: `'gloss'` (the sign word), `'text'` (the sentence) or false (default). */
  captions?: false | 'gloss' | 'text';
  /** CSS object-fit for the videos (default `contain`). */
  fit?: 'contain' | 'cover';
  /** Background colour behind the videos. */
  background?: string;
  /**
   * Image shown from the very first paint until the avatar video has a frame (URL or data: URL, e.g. a
   * still of the avatar). Optional: without it the idle loop's first frame appears as soon as it decodes.
   */
  poster?: string;
  /** The avatar's idle loop, if already known (e.g. from `avatars.get`): starts loading at construction. */
  idle?: IdleClip | string;
  /** Called on playback problems (a clip failed to load); playback skips ahead. */
  onError?: (err: unknown) => void;
}

/** One thing the player plays: a whole clip, or an in / main-range / out part of a word. */
export interface Segment {
  src: string;
  start?: number;
  end?: number;
  rate?: number;
  caption?: string;
  loop?: boolean;
}

/** Turns one playlist clip into its in → main[active range] → out segments. */
export function clipSegments(clip: Clip, caption?: string): Segment[] {
  if (!clip.url) return [];
  const rate = clip.in_out_speed || 1;
  if (clip.in_url && clip.out_url) {
    return [
      { src: clip.in_url, rate, caption },
      { src: clip.url, start: clip.active_start_s ?? undefined, end: clip.active_end_s ?? undefined, caption },
      { src: clip.out_url, rate, caption },
    ];
  }
  return [{ src: clip.url, caption }];
}

type Slot = { el: HTMLVideoElement; seg: Segment | null; ready: Promise<void> | null; done: boolean };

export class EchoPlayer {
  readonly root: HTMLDivElement;
  readonly videos: [HTMLVideoElement, HTMLVideoElement];
  readonly captionEl: HTMLDivElement | null;
  /** `idle` while looping the rest pose (or nothing loaded yet), `signing` while playing clips. */
  state: 'idle' | 'signing' = 'idle';

  private readonly opts: Required<Omit<EchoPlayerOptions, 'onError' | 'background' | 'poster' | 'idle'>> &
    Pick<EchoPlayerOptions, 'onError'>;
  private slots: [Slot, Slot];
  private front = 0;
  private queue: Segment[] = [];
  private idleClip: IdleClip | null = null;
  private sentenceText = '';
  private unsubs: (() => void)[] = [];
  private advancing = false;
  private destroyed = false;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  /** True from a swap until its crossfade ends: the back slot is still visible (fading out). */
  private fading = false;

  constructor(container: HTMLElement, opts: EchoPlayerOptions = {}) {
    this.opts = {
      crossfadeMs: opts.crossfadeMs ?? 150,
      captions: opts.captions ?? false,
      fit: opts.fit ?? 'contain',
      onError: opts.onError,
    };
    const doc = container.ownerDocument;
    this.root = doc.createElement('div');
    this.root.className = 'talksign-player';
    Object.assign(this.root.style, {
      position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: opts.background ?? 'transparent',
    });
    if (opts.poster) {
      // Under the videos: visible at once, covered as soon as the first video frame is shown.
      Object.assign(this.root.style, {
        backgroundImage: `url(${JSON.stringify(opts.poster)})`, backgroundRepeat: 'no-repeat',
        backgroundPosition: 'center', backgroundSize: this.opts.fit,
      });
    }
    const mk = (): HTMLVideoElement => {
      const v = doc.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('muted', '');
      v.preload = 'auto';
      if (opts.poster) v.poster = opts.poster;
      v.crossOrigin = 'anonymous';
      Object.assign(v.style, {
        position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: this.opts.fit,
        opacity: '0', transition: `opacity ${this.opts.crossfadeMs}ms linear`,
      });
      v.addEventListener('ended', () => this.onSegmentEnd(v));
      v.addEventListener('timeupdate', () => {
        const seg = this.slotOf(v)?.seg;
        if (seg?.end !== undefined && v.currentTime >= seg.end) this.onSegmentEnd(v);
      });
      v.addEventListener('error', () => {
        this.opts.onError?.(v.error ?? new Error('video error'));
        this.onSegmentEnd(v);
      });
      this.root.appendChild(v);
      return v;
    };
    this.videos = [mk(), mk()];
    this.slots = [
      { el: this.videos[0], seg: null, ready: null, done: false },
      { el: this.videos[1], seg: null, ready: null, done: false },
    ];
    this.captionEl = null;
    if (this.opts.captions) {
      const c = doc.createElement('div');
      c.className = 'talksign-captions';
      c.setAttribute('aria-live', 'polite');
      Object.assign(c.style, {
        position: 'absolute', left: '0', right: '0', bottom: '6%', textAlign: 'center', color: '#fff',
        font: '600 18px/1.3 system-ui, sans-serif', textShadow: '0 1px 3px rgba(0,0,0,.8)', pointerEvents: 'none',
      });
      this.root.appendChild(c);
      this.captionEl = c;
    }
    container.appendChild(this.root);
    if (opts.idle) this.setIdle(typeof opts.idle === 'string' ? { url: opts.idle, expires_at: '' } : opts.idle);
  }

  /** Plays everything the stream emits. Returns a function that detaches it. */
  attach(stream: EchoStream): () => void {
    const offs = [
      stream.on('sentence', (e) => {
        this.sentenceText = e.text;
      }),
      stream.on('clip', (e) => this.enqueueClip(e.clip)),
      stream.on('idle', (e) => {
        if (e.idle) this.setIdle(e.idle);
      }),
      stream.on('interrupted', () => this.interrupt()),
    ];
    if (stream.idle) this.setIdle(stream.idle);
    const detach = () => offs.forEach((f) => f());
    this.unsubs.push(detach);
    return detach;
  }

  /** Adds one playlist clip to the queue. */
  enqueueClip(clip: Clip): void {
    const caption = this.opts.captions === 'text' ? this.sentenceText : clip.letter ?? clip.gloss;
    this.enqueue(clipSegments(clip, caption));
  }

  /** Adds raw segments to the queue. */
  enqueue(segs: Segment[]): void {
    if (this.destroyed || !segs.length) return;
    this.queue.push(...segs);
    if (this.state === 'idle') this.advance();
    else this.preloadNext();
  }

  /** Sets the rest-pose loop (played when nothing is queued). */
  setIdle(idle: IdleClip): void {
    const changed = this.idleClip?.url !== idle.url;
    this.idleClip = idle;
    if (changed && this.state === 'idle' && !this.queue.length) this.showIdle();
  }

  /** Drops queued clips and fades back to the idle loop. */
  interrupt(): void {
    this.queue = [];
    this.state = 'idle';
    this.showIdle();
  }

  /** Segments still waiting to play. */
  get queued(): number {
    return this.queue.length;
  }

  /** The segment on screen now. */
  get current(): Segment | null {
    return this.slots[this.front].seg;
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubs.forEach((f) => f());
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    for (const v of this.videos) {
      try {
        v.pause();
      } catch {
        /* ignore */
      }
      v.removeAttribute('src');
    }
    this.root.remove();
  }

  // --- internals ---

  private slotOf(v: HTMLVideoElement): Slot | undefined {
    return this.slots.find((s) => s.el === v);
  }

  private get back(): Slot {
    return this.slots[1 - this.front];
  }

  private load(slot: Slot, seg: Segment): void {
    slot.seg = seg;
    slot.done = false;
    const v = slot.el;
    v.loop = Boolean(seg.loop);
    v.defaultPlaybackRate = seg.rate ?? 1;
    v.playbackRate = seg.rate ?? 1;
    if (v.getAttribute('src') !== seg.src) {
      v.src = seg.src;
      try {
        v.load();
      } catch {
        /* jsdom / old browsers */
      }
    }
    slot.ready = new Promise<void>((resolve) => {
      // Reveal once a frame can be painted (HAVE_CURRENT_DATA), not at metadata: no blank flash, and the idle
      // loop's first frame shows while the rest of the file is still downloading.
      const seek = () => {
        try {
          v.currentTime = seg.start ?? 0;
        } catch {
          /* ignore */
        }
        if (v.readyState >= 2) return resolve();
        const done = () => {
          v.removeEventListener('loadeddata', done);
          v.removeEventListener('seeked', done);
          v.removeEventListener('error', done);
          resolve();
        };
        v.addEventListener('loadeddata', done);
        v.addEventListener('seeked', done);
        v.addEventListener('error', done);
      };
      if (v.readyState >= 1) seek();
      else v.addEventListener('loadedmetadata', seek, { once: true });
    });
  }

  private preloadNext(): void {
    const next = this.queue[0];
    // Never load into the slot that is still fading out (visible glitch); the fade timer preloads after.
    if (!next || this.state !== 'signing' || this.fading) return;
    const back = this.back;
    if (back.seg !== next) this.load(back, next);
  }

  /** Swaps the back slot to the front with a crossfade and plays it. */
  private swapIn(seg: Segment): void {
    const back = this.back;
    if (back.seg !== seg) this.load(back, seg);
    const prev = this.slots[this.front];
    this.front = 1 - this.front;
    this.fading = true;
    const el = back.el;
    el.style.zIndex = '2';
    prev.el.style.zIndex = '1';
    const start = () => {
      if (this.slots[this.front] !== back || back.seg !== seg) return;
      const p = el.play?.();
      if (p && typeof p.catch === 'function') p.catch((e: unknown) => this.opts.onError?.(e));
      el.style.opacity = '1';
      if (this.fadeTimer) clearTimeout(this.fadeTimer);
      this.fadeTimer = setTimeout(() => {
        if (this.slots[this.front] !== back) return;
        this.fading = false;
        prev.el.style.opacity = '0';
        try {
          prev.el.pause();
        } catch {
          /* ignore */
        }
        this.preloadNext();
      }, this.opts.crossfadeMs);
    };
    if (this.captionEl) this.captionEl.textContent = seg.caption ?? '';
    void (back.ready ?? Promise.resolve()).then(start);
  }

  private advance(): void {
    if (this.destroyed || this.advancing) return;
    this.advancing = true;
    try {
      const seg = this.queue.shift();
      if (!seg) {
        this.state = 'idle';
        this.showIdle();
        return;
      }
      this.state = 'signing';
      this.swapIn(seg);
    } finally {
      this.advancing = false;
    }
  }

  private onSegmentEnd(v: HTMLVideoElement): void {
    const slot = this.slots[this.front];
    if (slot.el !== v || !slot.seg || slot.seg.loop || slot.done) return;
    slot.done = true; // timeupdate and ended may both fire: advance once
    this.advance();
  }

  private showIdle(): void {
    if (this.captionEl) this.captionEl.textContent = '';
    if (!this.idleClip) return;
    const cur = this.slots[this.front].seg;
    if (cur?.src === this.idleClip.url && cur.loop) return;
    this.swapIn({ src: this.idleClip.url, loop: true });
  }
}
