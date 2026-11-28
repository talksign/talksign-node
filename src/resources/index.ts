import type { APIClient, RequestOptions } from '../core';
import { TalksignError } from '../errors';
import type * as T from '../types';

abstract class Resource {
  constructor(protected readonly client: APIClient) {}
}

const enc = encodeURIComponent;

function toQueryTime(v: string | number | Date | undefined): string | undefined {
  if (v === undefined) return undefined;
  return v instanceof Date ? v.toISOString() : String(v);
}

export class SpeechToSign extends Resource {
  /** Realtime playlist of short signed clip URLs for `text` (or `audio`). */
  realtime(params: T.SignRequest | T.RealtimeAudioRequest, opts?: RequestOptions): Promise<T.RealtimeResponse> {
    if ('audio' in params && params.audio) {
      const form = new FormData();
      form.append('audio', params.audio, params.filename ?? 'audio.wav');
      if (params.spokenLanguage) form.append('spokenLanguage', params.spokenLanguage);
      if (params.language) form.append('language', params.language);
      if (params.avatar) form.append('avatar', params.avatar);
      return this.client.request({ method: 'POST', path: '/speech-to-sign/realtime', body: form, ...opts });
    }
    return this.client.request({ method: 'POST', path: '/speech-to-sign/realtime', body: params, ...opts });
  }

  /** Auto route: realtime by default, studio when `mode` is `studio` / `render`. */
  create(
    params: T.SignRequest & { mode?: 'realtime' | 'studio' | 'render' },
    opts?: RequestOptions,
  ): Promise<T.RealtimeResponse | T.StudioResponse> {
    return this.client.request({ method: 'POST', path: '/speech-to-sign', body: params, ...opts });
  }

  /** One stitched MP4. With `{ async: true }` it is queued as a job instead (202 Job). */
  studio(params: T.SignRequest, opts?: RequestOptions & { async?: false }): Promise<T.StudioResponse>;
  studio(params: T.SignRequest, opts: RequestOptions & { async: true }): Promise<T.Job>;
  studio(params: T.SignRequest, opts: RequestOptions & { async?: boolean } = {}): Promise<T.StudioResponse | T.Job> {
    const { async, ...rest } = opts;
    return this.client.request({
      method: 'POST',
      path: '/speech-to-sign/studio',
      query: async ? { async: 'true' } : undefined,
      body: params,
      ...rest,
    });
  }

  /** Sign-language gloss tokens for `text`. */
  gloss(params: T.GlossRequest, opts?: RequestOptions): Promise<T.GlossResponse> {
    return this.client.request({ method: 'POST', path: '/speech-to-sign/gloss', body: params, ...opts });
  }

  /** Downloads a studio-rendered MP4 (raw Response; pass `range` for partial content). */
  video(requestId: string, opts: RequestOptions & { range?: string } = {}): Promise<Response> {
    const { range, headers, ...rest } = opts;
    return this.client.request({
      method: 'GET',
      path: `/speech-to-sign/video/${enc(requestId)}`,
      raw: true,
      headers: { Accept: 'video/mp4', ...(range ? { Range: range } : {}), ...headers },
      ...rest,
    });
  }
}

export class Avatars extends Resource {
  /** Every avatar you can use, each with `idle` (signed idle-loop URL or null). Free. */
  list(opts: RequestOptions & { language?: string } = {}): Promise<T.AvatarListResponse> {
    const { language, ...rest } = opts;
    return this.client.request({ method: 'GET', path: '/avatars', query: language ? { language } : undefined, ...rest });
  }
  /** One avatar (preset id like `arthur` or your custom id), with `idle`. Free. */
  get(id: string, opts: RequestOptions & { language?: string } = {}): Promise<T.AvatarResponse> {
    const { language, ...rest } = opts;
    return this.client.request({ method: 'GET', path: `/avatars/${enc(id)}`, query: language ? { language } : undefined, ...rest });
  }
  /** Uploads a custom avatar photo/video (adds a paid yearly slot; see the docs). */
  create(params: T.AvatarCreateParams, opts?: RequestOptions): Promise<T.AvatarCreateResponse> {
    const form = new FormData();
    form.append('file', params.file, params.filename ?? 'avatar.jpg');
    if (params.name) form.append('name', params.name);
    if (params.strict !== undefined) form.append('strict', String(params.strict));
    return this.client.request({ method: 'POST', path: '/avatars', body: form, ...opts });
  }
  /** Free quality pre-check; nothing is stored. */
  validate(params: { file: Blob; filename?: string }, opts?: RequestOptions): Promise<T.AvatarQualityResult> {
    const form = new FormData();
    form.append('file', params.file, params.filename ?? 'avatar.jpg');
    return this.client.request({ method: 'POST', path: '/avatars/validate', body: form, ...opts });
  }
  delete(id: string, opts?: RequestOptions): Promise<Record<string, unknown>> {
    return this.client.request({ method: 'DELETE', path: `/avatars/${enc(id)}`, ...opts });
  }
}

export class SignToSpeech extends Resource {
  /** Not available in the API yet: the server answers 501 `not_available` (thrown as APIError). */
  create(body: Record<string, unknown> | FormData = {}, opts?: RequestOptions): Promise<never> {
    return this.client.request({ method: 'POST', path: '/sign-to-speech', body, maxRetries: 0, ...opts });
  }
}

export class SpeechToSpeech extends Resource {
  create(params: T.SpeechToSpeechRequest, opts?: RequestOptions): Promise<T.SpeechToSpeechResponse> {
    return this.client.request({ method: 'POST', path: '/speech-to-speech', body: params, ...opts });
  }
}

export class VoiceResource extends Resource {
  /** MP3 speech for `text`. Resolves to the audio bytes. */
  async create(params: T.VoiceRequest, opts?: RequestOptions): Promise<ArrayBuffer> {
    const res = await this.client.request<Response>({
      method: 'POST',
      path: '/voice',
      body: { ...params, response_format: 'mp3' },
      raw: true,
      headers: { Accept: 'audio/mpeg' },
      ...opts,
    });
    return res.arrayBuffer();
  }
  /** Same as `create` but JSON with base64 audio and `usage`. */
  createJSON(params: T.VoiceRequest, opts?: RequestOptions): Promise<T.VoiceJSONResponse> {
    return this.client.request({ method: 'POST', path: '/voice', body: { ...params, response_format: 'json' }, ...opts });
  }
  voices(opts?: RequestOptions): Promise<T.List<T.Voice>> {
    return this.client.request({ method: 'GET', path: '/voice/voices', ...opts });
  }
}

const TERMINAL: T.JobStatus[] = ['succeeded', 'failed', 'canceled'];

export class Jobs extends Resource {
  create(params: T.JobCreateParams, opts?: RequestOptions): Promise<T.Job> {
    return this.client.request({ method: 'POST', path: '/jobs', body: params, ...opts });
  }
  get(id: string, opts?: RequestOptions): Promise<T.Job> {
    return this.client.request({ method: 'GET', path: `/jobs/${enc(id)}`, ...opts });
  }
  list(params: T.ListParams = {}, opts?: RequestOptions): Promise<T.List<T.Job>> {
    return this.client.request({ method: 'GET', path: '/jobs', query: { ...params }, ...opts });
  }
  cancel(id: string, opts?: RequestOptions): Promise<T.Job> {
    return this.client.request({ method: 'POST', path: `/jobs/${enc(id)}/cancel`, ...opts });
  }
  /** Polls until the job succeeds, fails or is canceled (default every 2 s, 30 min max). */
  async wait(
    id: string,
    { pollInterval = 2000, timeout = 30 * 60_000, signal }: { pollInterval?: number; timeout?: number; signal?: AbortSignal } = {},
  ): Promise<T.Job> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const job = await this.get(id, { signal });
      if (TERMINAL.includes(job.status)) return job;
      if (Date.now() + pollInterval > deadline) throw new TalksignError(`Timed out waiting for job ${id} (status ${job.status}).`);
      await new Promise((r) => setTimeout(r, pollInterval));
    }
  }
}

export class Uploads extends Resource {
  /** Signed PUT link for a source video (≤ 500 MB); pass `id` as `video_upload_id` to jobs.create. */
  create(params: { content_type: 'video/mp4' | 'video/quicktime' | 'video/webm'; size_bytes: number }, opts?: RequestOptions): Promise<T.Upload> {
    return this.client.request({ method: 'POST', path: '/uploads', body: params, ...opts });
  }
}

export class Meetings extends Resource {
  create(params: T.MeetingCreateParams, opts?: RequestOptions): Promise<T.Meeting> {
    return this.client.request({ method: 'POST', path: '/meetings', body: params, ...opts });
  }
  get(id: string, opts?: RequestOptions): Promise<T.Meeting> {
    return this.client.request({ method: 'GET', path: `/meetings/${enc(id)}`, ...opts });
  }
  stop(id: string, opts?: RequestOptions): Promise<T.Meeting> {
    return this.client.request({ method: 'POST', path: `/meetings/${enc(id)}/stop`, ...opts });
  }
}

export class Models extends Resource {
  list(opts?: RequestOptions): Promise<T.ModelsResponse> {
    return this.client.request({ method: 'GET', path: '/models', ...opts });
  }
  /** Wakes the signing engine (free, 6/min per key). */
  warmup(opts?: RequestOptions): Promise<T.WarmupResponse> {
    return this.client.request({ method: 'POST', path: '/warmup', ...opts });
  }
}

export class BalanceResource extends Resource {
  retrieve(opts?: RequestOptions): Promise<T.Balance> {
    return this.client.request({ method: 'GET', path: '/balance', ...opts });
  }
}

export class UsageResource extends Resource {
  list(params: T.UsageListParams = {}, opts?: RequestOptions): Promise<T.List<T.UsageRecord>> {
    const { from, to, ...rest } = params;
    return this.client.request({
      method: 'GET',
      path: '/usage',
      query: { ...rest, from: toQueryTime(from), to: toQueryTime(to) },
      ...opts,
    });
  }
}

export class Tokens extends Resource {
  /**
   * Mints a short-lived browser token (`tst_…`) on your server. Hand it to a web page: it can only call
   * the realtime and avatar endpoints, bills your wallet, and ends when the key is revoked. Free.
   */
  create(params: T.TokenCreateParams = {}, opts?: RequestOptions): Promise<T.BrowserToken> {
    return this.client.request({ method: 'POST', path: '/tokens', body: params, ...opts });
  }
}
