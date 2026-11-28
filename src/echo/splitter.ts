/**
 * Streaming sentence splitter for agent text (LLM tokens / TTS text).
 *
 * Cuts after `. ! ? …` (and their CJK forms) when followed by whitespace, and on newlines.
 * A sentence longer than `maxChars` is cut at the last space before the limit.
 * Time-based cuts (no new text for a while) are done by the caller via `flush()`.
 */
export interface SplitterOptions {
  /** Force a cut after this many characters (default 120). */
  maxChars?: number;
}

const END = /[.!?…。！？]+["'”’)\]]*(?=\s)|\n+/g;

export class SentenceSplitter {
  private buf = '';
  readonly maxChars: number;

  constructor(opts: SplitterOptions = {}) {
    this.maxChars = Math.max(20, opts.maxChars ?? 120);
  }

  /** Text waiting for the end of its sentence. */
  get pending(): string {
    return this.buf;
  }

  /** Adds a chunk; returns every sentence it completed (trimmed, non-empty). */
  push(chunk: string): string[] {
    if (!chunk) return [];
    this.buf += chunk;
    const out: string[] = [];
    for (;;) {
      END.lastIndex = 0;
      const m = END.exec(this.buf);
      if (m) {
        const cut = m.index + m[0].length;
        if (cut <= this.maxChars || this.longCut() === null) {
          this.emit(out, this.buf.slice(0, cut));
          this.buf = this.buf.slice(cut);
          continue;
        }
      }
      if (this.buf.length > this.maxChars) {
        const at = this.longCut();
        const cut = at ?? this.maxChars;
        this.emit(out, this.buf.slice(0, cut));
        this.buf = this.buf.slice(cut);
        continue;
      }
      break;
    }
    return out;
  }

  /** Returns whatever is buffered as a final sentence (or null) and clears the buffer. */
  flush(): string | null {
    const s = this.buf.trim();
    this.buf = '';
    return s || null;
  }

  /** Drops buffered text. */
  reset(): void {
    this.buf = '';
  }

  private longCut(): number | null {
    if (this.buf.length <= this.maxChars) return null;
    const head = this.buf.slice(0, this.maxChars + 1);
    const sp = head.lastIndexOf(' ');
    return sp > 0 ? sp + 1 : null;
  }

  private emit(out: string[], s: string) {
    const t = s.replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
}

/** Splits a complete text into sentences. */
export function splitSentences(text: string, opts?: SplitterOptions): string[] {
  const s = new SentenceSplitter(opts);
  const out = s.push(text);
  const rest = s.flush();
  if (rest) out.push(rest);
  return out;
}
