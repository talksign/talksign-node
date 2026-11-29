# Talksign JavaScript / TypeScript SDK

Official SDK for the [Talksign Developer API](https://developer.talksign.co/docs): turn speech or text into
sign language video with **Echo 2.0**, stream live signing for AI voice agents, and play it in the browser.

- TypeScript, zero runtime dependencies (uses the global `fetch`)
- Node 18+, browsers, Deno, Bun and edge runtimes; ESM + CommonJS
- Typed responses, typed errors, automatic retries and `Idempotency-Key`s
- `client.echo.stream()` for live signing, `talksign/player` to show it in a page

```sh
npm install talksign
```

## Quickstart (Node)

```ts
import Talksign from 'talksign';

const client = new Talksign(); // reads TALKSIGN_API_KEY

const { data, usage } = await client.speechToSign.realtime({
  text: 'Hello, how are you?',
  avatar: 'arthur', // or 'amara', or your custom avatar id
  language: 'asl', // or 'bsl'
});

for (const clip of data.playlist) console.log(clip.gloss, clip.url);
console.log(`charged $${usage?.costUsd}`);
```

Each clip is one word. For seamless signing play `in_url` (at `in_out_speed`), then `url` from
`active_start_s` to `active_end_s`, then `out_url`; loop `data.idle.url` between sentences.
Clip URLs are short-lived signed links (valid until `data.expires_at`). `talksign/player` does all of this for you.

## Live signing for agents (`echo.stream`)

Push your agent's text as it streams; the SDK cuts it into sentences, makes one
`POST /v1/speech-to-sign/realtime` call per sentence (fetching the next one while the current plays),
and gives you clips **in order**.

```ts
const stream = client.echo.stream({ avatar: 'arthur', language: 'asl' });

stream.on('sentence', (e) => console.log('signing:', e.text, e.usage?.costUsd));
stream.on('clip', (e) => player.play(e.clip));      // your own player, or EchoPlayer below
stream.on('idle', (e) => player.loop(e.idle?.url));  // rest pose between answers
stream.on('error', (e) => console.error(e.error));   // one sentence failed; the stream continues

for await (const token of llm.streamText()) stream.pushText(token);
stream.flush();       // end of the agent's turn: send any partial sentence now

stream.interrupt();   // user barged in: abort calls, drop the queue, back to idle
await stream.close(); // flush, wait for queued sentences, emit 'done'
```

Or iterate every event: `for await (const ev of stream) { ... }` (`sentence`, `clip`, `idle`, `interrupted`, `error`, `done`).

Sentences are cut on `. ! ? …` and newlines, after ~120 characters, or after 1.2 s without new text
(`maxChars`, `idleFlushMs`, `prefetch` are options). More options:

- `firstChunkChars` (default 40): the first piece of each reply may be cut at a comma / clause once it has 40
  characters, so the avatar starts sooner. `0` turns it off.
- `chunking: 'full'`: buffer everything until `flush()` / `close()` and sign it in one call (default `'sentence'`).
- `fetchIdle` (default true): fetch the avatar's idle loop at start with one free `GET /v1/avatars/{id}`, so a
  player shows the avatar before the first sentence (`idle` event with `reason: 'ready'`, or `await stream.idleReady`).

Every avatar from `client.avatars.list()` / `client.avatars.get(id)` carries `idle: { url, expires_at } | null`.

## In the browser (`talksign/player`)

**Never put your `sk-live-…` key in a web page.** Anyone could copy it and spend your wallet. Use a
**short-lived token** instead (recommended), or your own proxy.

1. **Short-lived tokens (recommended).** Your server mints a token with the secret key; the page uses only the token.
   A token can call the realtime and avatar endpoints only, bills your wallet, expires (default 10 min, max 60) and
   ends when the key is revoked.

   ```ts
   // your server (secret key)
   app.post('/talksign-token', requireUser, async (_req, res) => {
     const t = await client.tokens.create({ expires_in: 600, allowed_origins: ['https://app.example.com'] });
     res.json({ token: t.token });
   });
   ```

   ```ts
   // browser (token only; no dangerouslyAllowBrowser needed)
   import Talksign from 'talksign';
   import { EchoPlayer } from 'talksign/player';

   const client = new Talksign({
     // a function: fetched when needed and again when the token expires
     token: async () => (await (await fetch('/talksign-token', { method: 'POST' })).json()).token,
   });
   const stream = client.echo.stream({ avatar: 'arthur' }); // the idle loop shows at once (free)
   const player = new EchoPlayer(document.getElementById('signer')!, { captions: 'gloss' });
   player.attach(stream);

   stream.pushText('Welcome! How can I help you today?');
   stream.flush();
   ```

   Set `allowed_origins` in production: the token then only works from your site.

2. **Server-side proxy.** Your server forwards `/v1/speech-to-sign/realtime` to Talksign with the key added; the
   browser client uses `new Talksign({ apiKey: null, baseURL: '/talksign' })`. See
   [`examples/proxy-server.ts`](examples/proxy-server.ts).

If you really must use a secret key in a browser (internal demo on localhost), pass `dangerouslyAllowBrowser: true`.

`EchoPlayer` builds two stacked `<video>` elements inside your container: one plays while the other preloads
the next part (only once the previous crossfade has finished), then they swap with a ~150 ms crossfade. Between sentences it loops the avatar's idle clip.
Options: `crossfadeMs`, `captions: 'gloss' | 'text' | false`, `fit: 'contain' | 'cover'`, `background`, `poster`
(image shown from the first paint until the video has a frame), `idle` (idle clip URL, if known: loads at
construction), `onError`. Each video is revealed on its first decodable frame (`loadeddata`), so the idle loop
appears as soon as its first frame arrives instead of after a blank fade.
Methods: `attach(stream)`, `enqueueClip(clip)`, `interrupt()`, `destroy()`. No framework needed (works in React,
Vue, Svelte… by giving it a container element).

## Resources

| Resource | Methods |
|---|---|
| `speechToSign` | `realtime({ text } \| { audio })`, `create({ mode })`, `studio(params, { async })`, `gloss`, `video(requestId)` |
| `avatars` | `list`, `get`, `create({ file, name })`, `validate({ file })`, `delete` |
| `echo` | `stream({ avatar, language })` → `EchoStream` |
| `speechToSpeech` | `create({ text, toLang, fromLang })` |
| `signToSpeech` | `create()` — not available yet (the API answers 501 `not_available`) |
| `voice` | `create({ text, voice })` → MP3 `ArrayBuffer`, `createJSON`, `voices()` |
| `jobs` | `create`, `get`, `list`, `cancel`, `wait(id)` |
| `uploads` | `create({ content_type, size_bytes })` |
| `meetings` | `create`, `get`, `stop` |
| `models` | `list`, `warmup` |
| `balance` | `retrieve` |
| `usage` | `list({ from, to, limit, starting_after })` |

Every method takes optional request options as its last argument: `{ signal, timeout, maxRetries, headers, idempotencyKey }`.

## Configuration

```ts
new Talksign({
  apiKey: process.env.TALKSIGN_API_KEY, // default
  baseURL: 'https://api.talksign.co',    // default (or TALKSIGN_BASE_URL)
  timeout: 60_000,                       // ms per attempt
  maxRetries: 2,                         // 429, 5xx, timeouts and network errors
  talksignVersion: '2026-11-22',         // optional dated API version
  fetch: customFetch,                    // optional
});
```

Retries use exponential backoff (0.5 s, 1 s, 2 s… with jitter) and honour `Retry-After`. Every POST gets an
automatic `Idempotency-Key` that is reused across its retries, so a retried call is never charged twice.

## Errors

```ts
import { APIError, AuthenticationError, InsufficientBalanceError, RateLimitError } from 'talksign';

try {
  await client.speechToSign.realtime({ text: 'Hi' });
} catch (err) {
  if (err instanceof InsufficientBalanceError) console.log('Top up your wallet');
  else if (err instanceof APIError) console.log(err.status, err.code, err.requestId);
  else throw err;
}
```

| Class | When |
|---|---|
| `TalksignError` | base class |
| `APIError` | any non-2xx (`status`, `code`, `type`, `param`, `requestId`) |
| `BadRequestError` | 400, 409, 413, 422 |
| `AuthenticationError` | 401 |
| `InsufficientBalanceError` | 402 |
| `PermissionDeniedError` | 403 |
| `NotFoundError` | 404 |
| `RateLimitError` | 429 (`retryAfter` seconds) |
| `APIConnectionError` / `APITimeoutError` | no answer / timeout |
| `APIUserAbortError` | aborted by your `signal` |

## Development

```sh
npm install
npm run typecheck && npm test && npm run build
```

Tests are fully offline (mocked `fetch`, jsdom for the player).

## License

Apache-2.0. Copyright 2026 Talksign.
