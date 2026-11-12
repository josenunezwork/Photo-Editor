import { describe, expect, it } from 'vitest';
import { ASK_COPY, ASK_STARTERS, ASK_TREATMENT_COPY } from './askCopy';

/**
 * The first-run body promises what Ask can change. `ASK_TREATMENT_COPY` is keyed by the runtime's
 * own operation union, so `tsc` already fences the set of treatments; this fences the sentence
 * built from it, which a hand-written list would otherwise outlive.
 */
describe('Ask first-run copy policy', () => {
  it('names every treatment the runtime can apply in the empty-conversation body', () => {
    const named = Object.values(ASK_TREATMENT_COPY);
    expect(named.length).toBeGreaterThan(0);
    for (const treatment of named) expect(ASK_COPY.conversationEmptyBody).toContain(treatment);
  });

  it('keeps each starter short, distinct and unable to exceed the brief limit', () => {
    expect(new Set(ASK_STARTERS.map(starter => starter.id)).size).toBe(ASK_STARTERS.length);
    expect(new Set(ASK_STARTERS.map(starter => starter.label)).size).toBe(ASK_STARTERS.length);
    for (const starter of ASK_STARTERS) {
      expect(starter.label.length).toBeLessThanOrEqual(20);
      expect(starter.text.trim().length).toBeGreaterThan(0);
      expect(starter.text.length).toBeLessThan(200);
    }
  });
});
