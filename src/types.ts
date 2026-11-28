/** Types for the Talksign /v1 API (mirrors the public OpenAPI spec at /v1/openapi.json). */

export type SignLanguage = 'asl' | 'bsl' | (string & {});

/** `usage` block on every paid response. */
export interface Usage {
  type: string;
  durationSeconds: number;
  costUsd: number;
  walletRemainingUsd: number | null;
}

/** `{ success, data, usage }` envelope used by the speech-to-sign / speech-to-speech endpoints. */
export interface Envelope<T> {
  success: boolean;
  data: T;
  usage?: Usage;
}

export interface SignRequest {
  /** Text (or transcribed speech) to sign. Max 5,000 characters. */
  text: string;
  language?: SignLanguage;
  /** Preset id (`arthur`, `amara`) or one of your custom avatar ids. */
  avatar?: string;
  model?: 'echo-2.0' | (string & {});
  /** Optional length hint in seconds (max 3600). */
  durationSeconds?: number;
  config?: Record<string, unknown>;
}

/** Audio input for realtime: transcribed, then signed (billed on audio length). */
export interface RealtimeAudioRequest {
  audio: Blob;
  /** File name sent with the audio part (default `audio.wav`). */
  filename?: string;
  spokenLanguage?: string;
  language?: SignLanguage;
  avatar?: string;
}

export interface Transition {
  effect: string;
  duration_ms: number;
}

/**
 * One word of a realtime playlist. Play `in_url` (at `in_out_speed`), then `url` from
 * `active_start_s` to `active_end_s`, then `out_url`. When in/out are null, play `url` in full.
 */
export interface Clip {
  gloss: string;
  group: number | string | null;
  letter: string | null;
  url: string | null;
  alphaUrl: string | null;
  tier: string;
  transition?: Transition;
  in_url: string | null;
  out_url: string | null;
  in_alpha_url: string | null;
  out_alpha_url: string | null;
  active_start_s: number | null;
  active_end_s: number | null;
  in_out_speed: number | null;
}

export interface IdleClip {
  url: string;
  expires_at: string;
}

export interface RealtimeData {
  language: string;
  avatar: string;
  text: string;
  glosses: string[];
  playlist: Clip[];
  idle: IdleClip | null;
  expires_at: string;
  transition: Transition | Record<string, unknown>;
  has_missing: boolean;
  notice?: string;
  requested_avatar?: string;
  input?: 'audio';
  transcript?: string;
}
export type RealtimeResponse = Envelope<RealtimeData>;

export interface StudioData {
  videoUrl: string;
  video_url: string;
  download_url: string | null;
  expires_at: string | null;
  requestId: string | null;
  durationSeconds: number;
  avatar: string;
  language: string;
  notice?: string;
  requested_avatar?: string;
}
export type StudioResponse = Envelope<StudioData>;

export interface GlossRequest {
  text: string;
  language?: SignLanguage;
}
export interface GlossData {
  text: string;
  language: string;
  gloss: string;
  glosses: string[];
  proper_nouns: string[];
}
export type GlossResponse = Envelope<GlossData>;

export interface Avatar {
  id: string;
  name: string;
  is_preset: boolean;
  languages: string[];
  status: 'pending' | 'processing' | 'ready' | 'failed' | 'rejected_quality';
  quality_reasons?: { code: string; message: string }[];
  moderationStatus?: 'pending' | 'approved' | 'rejected';
  progress?: number;
  progress_label?: string | null;
  estimated_ready_at?: string | null;
  preview_url?: string | null;
  paused?: boolean;
  preparing_languages?: string[];
  /** The avatar's idle loop (short-lived signed URL) or null. Show it before the first sentence. */
  idle?: IdleClip | null;
  coming_soon?: boolean;
}

export interface TokenCreateParams {
  /** Lifetime in seconds (60–3600, default 600). */
  expires_in?: number;
  /** Exact origins allowed to use the token (recommended in production). Omit = any origin. */
  allowed_origins?: string[];
  /** Default both. */
  scopes?: ('sign:realtime' | 'avatars:read')[];
}

export interface BrowserToken {
  object: 'token';
  token: string;
  expires_at: string;
  expires_in: number;
  scopes: string[];
  allowed_origins: string[] | null;
}
export type AvatarListResponse = Envelope<{ system_avatars: Avatar[]; custom_avatars: Avatar[]; total: number }>;
export type AvatarResponse = Envelope<Avatar>;
export interface AvatarCreateResponse extends Envelope<Avatar> {
  warnings?: { code: string; message: string }[];
}
export interface AvatarCreateParams {
  file: Blob;
  filename?: string;
  name?: string;
  /** Treat quality warnings as errors. */
  strict?: boolean;
}
export interface AvatarQualityResult {
  ok: boolean;
  checks: { code: string; pass: boolean | null; severity: 'hard' | 'soft'; async?: boolean; message: string }[];
  warnings: { code: string; message: string }[];
}

export interface SpeechToSpeechRequest {
  text: string;
  toLang: string;
  fromLang?: string;
  model?: string;
  durationSeconds?: number;
}
export type SpeechToSpeechResponse = Envelope<{ translatedText: string; fromLang: string | null; toLang: string }>;

export interface ModelOption {
  id: string;
  label: string;
  description: string;
}
export type ModelsResponse = Envelope<Record<string, { default: string; options: ModelOption[] }>>;

export type JobType = 'sign_video' | 'captions' | 'sign_morph';
export type JobStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';
export interface Job {
  id: string;
  object: 'job';
  type: JobType;
  status: JobStatus;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  result?: Record<string, unknown> | null;
  error?: { code: string; message: string } | null;
  usage?: { type: string; durationSeconds: number | null; costUsd: number } | null;
}
export type JobCreateParams =
  | ({ type: 'sign_video' } & SignRequest)
  | {
      type: 'captions';
      video_upload_id: string;
      captions?: { start: number; end: number; text: string }[];
      language?: string;
      burn_in?: boolean;
      resolution?: '720p' | '1080p';
    }
  /** Multipart form for file inputs (audio / video / photo). */
  | FormData;

export interface List<T> {
  object: 'list';
  data: T[];
  has_more: boolean;
}
export interface ListParams {
  limit?: number;
  starting_after?: string;
}

export interface Upload {
  id: string;
  object: 'upload';
  upload_url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expires_at: string;
}

export interface Meeting {
  id: string;
  object: 'meeting';
  status: 'requested' | 'joining' | 'waiting_room' | 'live' | 'ended' | 'failed';
  platform: 'meet' | 'zoom' | 'teams';
  meeting_url: string;
  avatar: string;
  background: string | null;
  created_at: string;
  joined_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  paused: boolean;
  billed_seconds: number;
  cost_usd: number | null;
  reserved_usd: number;
}
export interface MeetingCreateParams {
  meeting_url: string;
  disclosure_accepted: true;
  avatar?: 'arthur' | 'amara';
  background?: string | null;
}

export interface VoiceRequest {
  text: string;
  voice?: string;
}
export interface Voice {
  id: string;
  name: string;
  default: boolean;
}
export interface VoiceJSONResponse {
  data: { audio_base64: string; content_type: string; characters: number };
  usage: Usage;
}

export interface UsageRecord {
  id: string;
  object: 'usage_record';
  created_at: string;
  endpoint: string;
  status: number;
  product: string | null;
  quantity: number | null;
  unit: string | null;
  cost_usd: number;
  api_key_id: string | null;
}
export interface UsageListParams extends ListParams {
  /** Inclusive start (ISO 8601, unix seconds or a Date). */
  from?: string | number | Date;
  /** Exclusive end. */
  to?: string | number | Date;
}

export interface Balance {
  object: 'balance';
  currency: 'usd';
  available_usd: number;
  reserved_usd: number;
  credit_lots_usd: number;
  lots: { remaining_usd: number; expires_at: string; label?: string }[];
}

export interface WarmupResponse {
  warm: boolean;
  ms: number;
}
