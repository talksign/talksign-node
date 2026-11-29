// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EchoPlayer, clipSegments } from '../src/player/index';
import { EchoStream } from '../src/index';
import { clip, realtime, tick } from './helpers';
import type { RealtimeResponse, SignRequest } from '../src/types';

// jsdom has no media engine: stub the element so it is "loaded" at once and play() resolves.
beforeEach(() => {
  const P = HTMLMediaElement.prototype;
  vi.spyOn(P, 'load').mockImplementation(() => undefined);
  vi.spyOn(P, 'pause').mockImplementation(() => undefined);
  vi.spyOn(P, 'play').mockImplementation(function (this: HTMLMediaElement) {
    return Promise.resolve();
  });
  Object.defineProperty(P, 'readyState', { configurable: true, get: () => 4 });
});

const FADE = 5;
const src = (v: HTMLVideoElement) => v.getAttribute('src');
function front(p: EchoPlayer) {
  return p.videos.find((v) => v.style.zIndex === '2')!;
}
function endFront(p: EchoPlayer) {
  front(p).dispatchEvent(new Event('ended'));
}

describe('clipSegments', () => {
  it('in → main[active range] → out at in_out_speed', () => {
    const segs = clipSegments(clip('HELLO'), 'HELLO');
    expect(segs.map((s) => s.src)).toEqual([
      'https://cdn.test/HELLO.in.mp4', 'https://cdn.test/HELLO.mp4', 'https://cdn.test/HELLO.out.mp4',
    ]);
    expect(segs[0]!.rate).toBe(1.5);
    expect(segs[1]).toMatchObject({ start: 0.5, end: 1.5 });
  });
  it('whole clip when there are no transitions; nothing when url is null', () => {
    expect(clipSegments(clip('A', false))).toEqual([{ src: 'https://cdn.test/A.mp4', caption: undefined }]);
    expect(clipSegments({ ...clip('A'), url: null })).toEqual([]);
  });
});

describe('EchoPlayer', () => {
  it('builds two stacked muted inline videos in the container', () => {
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { captions: 'gloss' });
    expect(box.querySelectorAll('video')).toHaveLength(2);
    for (const v of p.videos) {
      expect(v.muted).toBe(true);
      expect(v.hasAttribute('playsinline')).toBe(true);
      expect(v.style.position).toBe('absolute');
    }
    expect(p.captionEl).not.toBeNull();
    p.destroy();
    expect(box.querySelector('video')).toBeNull();
  });

  it('plays segments in order, preloading the next into the hidden video, then loops idle', async () => {
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { crossfadeMs: FADE, captions: 'gloss' });
    p.setIdle({ url: 'https://cdn.test/_IDLE.mp4', expires_at: '' });
    await tick();
    expect(src(front(p))).toBe('https://cdn.test/_IDLE.mp4');
    expect(front(p).loop).toBe(true);

    p.enqueueClip(clip('HI'));
    await tick();
    expect(p.state).toBe('signing');
    expect(src(front(p))).toBe('https://cdn.test/HI.in.mp4');
    expect(front(p).playbackRate).toBe(1.5);
    expect(p.captionEl!.textContent).toBe('HI');
    await tick(FADE + 5);
    // after the crossfade the other video holds the next segment, preloaded
    const hidden = p.videos.find((v) => v !== front(p))!;
    expect(src(hidden)).toBe('https://cdn.test/HI.mp4');
    expect(hidden.style.opacity).toBe('0');
    expect(front(p).style.opacity).toBe('1');

    endFront(p);
    await tick();
    expect(src(front(p))).toBe('https://cdn.test/HI.mp4');
    expect(front(p).currentTime).toBe(0.5);
    // main clip stops at active_end_s via timeupdate
    const main = front(p);
    main.currentTime = 1.6;
    main.dispatchEvent(new Event('timeupdate'));
    main.dispatchEvent(new Event('ended')); // a second end signal must not skip a segment
    await tick();
    expect(src(front(p))).toBe('https://cdn.test/HI.out.mp4');
    await tick(FADE + 5);
    endFront(p);
    await tick();
    expect(p.state).toBe('idle');
    expect(src(front(p))).toBe('https://cdn.test/_IDLE.mp4');
    expect(p.captionEl!.textContent).toBe('');
    p.destroy();
  });

  it('never preloads into the video that is still fading out', async () => {
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { crossfadeMs: FADE, captions: 'gloss' });
    p.setIdle({ url: 'https://cdn.test/_IDLE.mp4', expires_at: '' });
    await tick(FADE + 5);
    p.enqueueClip(clip('HI'));
    await tick();
    const fadingOut = p.videos.find((v) => v !== front(p))!;
    expect(src(fadingOut)).toBe('https://cdn.test/_IDLE.mp4');
    p.enqueueClip(clip('YOU')); // arrives mid-crossfade
    await tick();
    expect(src(fadingOut)).toBe('https://cdn.test/_IDLE.mp4'); // untouched while visible
    await tick(FADE + 5);
    expect(src(fadingOut)).toBe('https://cdn.test/HI.mp4'); // preloaded once the fade ended
    p.destroy();
  });

  it('plays an attached EchoStream and returns to idle on interrupt', async () => {
    const answers: (() => void)[] = [];
    const caller = {
      realtime: (params: SignRequest) =>
        new Promise<RealtimeResponse>((r) => answers.push(() => r(realtime(params.text)))),
    };
    const stream = new EchoStream(caller);
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { crossfadeMs: FADE, captions: 'text' });
    p.attach(stream);
    stream.pushText('Hello you. ');
    await tick();
    answers[0]!();
    await tick();
    expect(p.state).toBe('signing');
    expect(src(front(p))).toBe('https://cdn.test/HELLO.in.mp4');
    expect(p.captionEl!.textContent).toBe('Hello you.');
    expect(p.queued).toBe(5); // HELLO main/out + YOU in/main/out

    stream.interrupt();
    await tick();
    expect(p.queued).toBe(0);
    expect(p.state).toBe('idle');
    expect(src(front(p))).toBe('https://cdn.test/_IDLE.mp4');
    p.destroy();
  });

  it('a broken clip is reported and skipped', async () => {
    const onError = vi.fn();
    const p = new EchoPlayer(document.createElement('div'), { crossfadeMs: FADE, onError });
    p.enqueue([{ src: 'https://cdn.test/bad.mp4' }, { src: 'https://cdn.test/good.mp4' }]);
    await tick();
    front(p).dispatchEvent(new Event('error'));
    await tick();
    expect(onError).toHaveBeenCalled();
    expect(src(front(p))).toBe('https://cdn.test/good.mp4');
    p.destroy();
  });
});

describe('EchoPlayer first paint', () => {
  it('shows the poster at once and starts loading a known idle loop at construction', () => {
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { poster: 'https://cdn.test/arthur.jpg', idle: 'https://cdn.test/_IDLE.mp4' });
    expect(p.root.style.backgroundImage).toContain('https://cdn.test/arthur.jpg');
    expect(p.videos.every((v) => v.poster === 'https://cdn.test/arthur.jpg')).toBe(true);
    expect(p.videos.some((v) => v.getAttribute('src') === 'https://cdn.test/_IDLE.mp4')).toBe(true);
    p.destroy();
  });

  it('reveals the idle loop on its first decodable frame (loadeddata), not before', async () => {
    let state = 1; // HAVE_METADATA only
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => state });
    const box = document.createElement('div');
    const p = new EchoPlayer(box, { crossfadeMs: FADE, idle: 'https://cdn.test/_IDLE.mp4' });
    const v = p.videos.find((x) => x.getAttribute('src') === 'https://cdn.test/_IDLE.mp4')!;
    await tick();
    expect(v.style.opacity).toBe('0');
    state = 2;
    v.dispatchEvent(new Event('loadeddata'));
    await tick();
    expect(v.style.opacity).toBe('1');
    p.destroy();
  });
});
