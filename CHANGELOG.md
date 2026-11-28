# Changelog

## 0.1.0 (unreleased)

- First version of the Talksign JavaScript / TypeScript SDK.
- `Talksign` client for the `/v1` API: speech-to-sign (realtime, studio, gloss, video), avatars, speech-to-speech,
  voice, jobs, uploads, meetings, models, balance, usage; sign-to-speech stub.
- Typed errors, retries with backoff and `Retry-After`, automatic `Idempotency-Key` on POST.
- `client.echo.stream()` live signing (`EchoStream`) with sentence splitter, prefetch and interrupt.
- `talksign/player`: `EchoPlayer` browser player with two stacked videos, crossfade, idle loop and captions.
- Browser guard: secret keys refused in browsers unless `dangerouslyAllowBrowser: true`.
