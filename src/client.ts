import { APIClient, type ClientOptions } from './core';
import { EchoStream, type EchoStreamOptions } from './echo/stream';
import * as R from './resources/index';

/** Live Echo 2.0 helpers. */
export class Echo {
  constructor(private readonly client: Talksign) {}

  /** Opens a live stream: push agent text, get ordered sign clips (one realtime call per sentence). */
  stream(opts: EchoStreamOptions = {}): EchoStream {
    return new EchoStream(this.client.speechToSign, opts, this.client.avatars);
  }
}

/**
 * Talksign API client.
 *
 * ```ts
 * const client = new Talksign(); // reads TALKSIGN_API_KEY
 * const { data } = await client.speechToSign.realtime({ text: 'Hello!' });
 * ```
 */
export class Talksign extends APIClient {
  readonly speechToSign = new R.SpeechToSign(this);
  readonly avatars = new R.Avatars(this);
  readonly signToSpeech = new R.SignToSpeech(this);
  readonly speechToSpeech = new R.SpeechToSpeech(this);
  readonly voice = new R.VoiceResource(this);
  readonly jobs = new R.Jobs(this);
  readonly uploads = new R.Uploads(this);
  readonly meetings = new R.Meetings(this);
  readonly models = new R.Models(this);
  readonly balance = new R.BalanceResource(this);
  readonly usage = new R.UsageResource(this);
  readonly tokens = new R.Tokens(this);
  readonly echo = new Echo(this);

  constructor(opts: ClientOptions = {}) {
    super(opts);
  }
}
