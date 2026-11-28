import { describe, expect, it } from 'vitest';
import { SentenceSplitter, splitSentences } from '../src/echo/splitter';

describe('SentenceSplitter', () => {
  it('cuts on . ! ? … and newlines', () => {
    expect(splitSentences('Hello there. How are you? Great! Well… ok\nNext line')).toEqual([
      'Hello there.', 'How are you?', 'Great!', 'Well…', 'ok', 'Next line',
    ]);
  });

  it('waits for whitespace after a terminator (decimals, streaming)', () => {
    const s = new SentenceSplitter();
    expect(s.push('It costs 3.')).toEqual([]);
    expect(s.push('5 dollars. Then')).toEqual(['It costs 3.5 dollars.']);
    expect(s.pending).toBe(' Then');
    expect(s.flush()).toBe('Then');
    expect(s.flush()).toBeNull();
  });

  it('handles token-by-token input', () => {
    const s = new SentenceSplitter();
    const out: string[] = [];
    for (const t of ['Hi', ' the', 're', '.', ' Bye', '!', ' ']) out.push(...s.push(t));
    expect(out).toEqual(['Hi there.', 'Bye!']);
  });

  it('keeps closing quotes with the sentence', () => {
    expect(splitSentences('He said "stop." Then left.')).toEqual(['He said "stop."', 'Then left.']);
  });

  it('forces a cut at a space after maxChars', () => {
    const s = new SentenceSplitter({ maxChars: 30 });
    const out = s.push('one two three four five six seven eight nine ten eleven');
    expect(out.length).toBeGreaterThanOrEqual(1);
    for (const o of out) expect(o.length).toBeLessThanOrEqual(30);
    expect([...out, s.flush()].join(' ')).toBe('one two three four five six seven eight nine ten eleven');
  });

  it('hard-cuts a long word without spaces', () => {
    const s = new SentenceSplitter({ maxChars: 20 });
    expect(s.push('x'.repeat(45))).toEqual(['x'.repeat(20), 'x'.repeat(20)]);
    expect(s.flush()).toBe('x'.repeat(5));
  });

  it('reset drops pending text', () => {
    const s = new SentenceSplitter();
    s.push('half a sent');
    s.reset();
    expect(s.flush()).toBeNull();
  });
});
