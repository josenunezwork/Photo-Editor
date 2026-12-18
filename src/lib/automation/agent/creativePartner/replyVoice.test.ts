import { describe, expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from './replyLine';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

/** One voice for every Ask reply: what happened to the photo, two short sentences at most, never the request. */
const SAMPLE_REQUEST = 'please make the lockers look a bit more like a sunny afternoon in July';
const MAX_LENGTH = 110;

/** Reply keys of ASK_COPY; the rest of that table is labels, consent, spend and Send-card wording, which this rule leaves alone. */
const ASK_REPLY_KEYS = ['photoEditsOnly', 'previousDraftStillReady', 'onDeviceVersionUnavailable', 'onDeviceVersionUnavailableNoEngine', 'replyUndone', 'keptInThisTab'] as const;

function sentenceEnds(text: string): number {
  return (text.match(/[.!?](?=\s|$)/gu) ?? []).length;
}
const NUMERIC_ARGS: Readonly<Record<string, readonly unknown[]>> = {
  croppedAspect: [4, 3], croppedSquarePixels: [800], croppedInstagram: [4, 5], squareProductFrame: [800, 10],
};
/** Static strings, and each function called with short label-sized arguments (the words a reply is built around, not a request). */
function collect(table: Readonly<Record<string, unknown>>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(table)) {
    if (typeof value === 'string') out.push([key, value]);
    else if (typeof value === 'function') {
      const tries = [NUMERIC_ARGS[key] ?? ['warmer'], [true], [false], ['subject', 'warmer'], ['more', ['warmth']], [['warmth']], ['red', 'richer', 'a little'], [null]];
      for (const args of tries) {
        try {
          const result = (value as (...a: unknown[]) => unknown)(...args);
          if (typeof result === 'string') out.push([`${key}(${args.map(String).join(',')})`, result]);
          break;
        } catch { /* wrong argument shape: try the next one */ }
      }
    }
  }
  return out;
}

describe('one voice for every Ask reply', () => {
  const replies = [
    ...collect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1),
    ...ASK_REPLY_KEYS.map((key): [string, string] => [key, ASK_COPY[key] as string]),
    ['requestNotApplied', ASK_COPY.requestNotApplied('The size is too small.')] as [string, string],
  ];
  it('walks a real set of replies', () => expect(replies.length).toBeGreaterThan(60));
  it.each(replies)('%s is short, never says EV or Esc cancels', (_key, text) => {
    expect(text.length, text).toBeLessThanOrEqual(MAX_LENGTH);
    expect(sentenceEnds(text), text).toBeLessThanOrEqual(2);
    expect(text).not.toMatch(/\bEV\b/u);
    expect(text).not.toContain('Esc cancels');
    expect(text).not.toContain(SAMPLE_REQUEST);
  });
  it('never quotes the request in a reply that carries the words of one', () => {
    const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
    for (const text of [copy.skipped([SAMPLE_REQUEST]), copy.skippedNeedsEngine([SAMPLE_REQUEST]), copy.appliedPartialBudget('Warmer', [SAMPLE_REQUEST]), copy.earlierKeepRemoved(SAMPLE_REQUEST)]) {
      expect(text).not.toContain(SAMPLE_REQUEST);
      expect(text).not.toContain('“');
    }
  });
  it('uses the exact rewrites', () => {
    expect(ASK_COPY.requestNotApplied('Too small.')).toBe('Not applied: Too small. Your draft is unchanged.');
    expect(ASK_COPY.onDeviceVersionUnavailable).toBe('Couldn’t do that on this photo. Nothing changed.');
    expect(ASK_COPY.replyUndone).toBe('Undone.');
    expect(ASK_COPY.photoEditsOnly).toBe('I only edit photos. Try “brighter” or “white background”.');
    expect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject).toBe('Click the product you want to keep.');
  });
});
