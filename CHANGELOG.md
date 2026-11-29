# Changelog

## 0.2.1 (unreleased)

- `EchoPlayer({ poster })`: an image (URL or data: URL) shown from the first paint until the avatar video has a
  frame. `EchoPlayer({ idle })`: an already-known idle clip starts loading at construction.
- `EchoPlayer` reveals a video on its first decodable frame (`loadeddata` / `seeked`) instead of at
  `loadedmetadata`: no transparent flash, and the idle loop's first frame shows while the file still downloads.

## 0.2.0 (unreleased)

- Browser tokens: `client.tokens.create({ expires_in, allowed_origins, scopes })` on your server;
  `new Talksign({ token })` in the browser (a `tst_…` string or a function that fetches one; refreshed on
  `token_expired`). No `dangerouslyAllowBrowser` needed.
- Avatars carry `idle`; `avatars.list/get` take `{ language }`.
- `echo.stream()` fetches the avatar's idle loop at start (free; `idle` event `reason: 'ready'`, `stream.idleReady`),
  so `EchoPlayer` shows the avatar before the first sentence. `fetchIdle: false` turns it off.
- `echo.stream({ chunking: 'full' })`: buffer until flush/close, one call. Default stays `'sentence'`.
- `echo.stream({ firstChunkChars: 40 })` (default on): first piece of a reply cut at a comma/clause, so signing
  starts sooner. `SentenceSplitter({ firstChunkChars })`.
- `IdleEvent.reason` (`ready` | `drained` | `interrupt`); `EchoStream.busy`.
- `EchoPlayer`: never preloads into the video that is still fading out (visible glitch when a clip arrived
  mid-crossfade).

## 0.1.0 (unreleased)

- First version of the Talksign JavaScript / TypeScript SDK.
- `Talksign` client for the `/v1` API: speech-to-sign (realtime, studio, gloss, video), avatars, speech-to-speech,
  voice, jobs, uploads, meetings, models, balance, usage; sign-to-speech stub.
- Typed errors, retries with backoff and `Retry-After`, automatic `Idempotency-Key` on POST.
- `client.echo.stream()` live signing (`EchoStream`) with sentence splitter, prefetch and interrupt.
- `talksign/player`: `EchoPlayer` browser player with two stacked videos, crossfade, idle loop and captions.
- Browser guard: secret keys refused in browsers unless `dangerouslyAllowBrowser: true`.
