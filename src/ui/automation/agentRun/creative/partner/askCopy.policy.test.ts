import { describe, expect, it } from 'vitest';
import { ASK_COPY, ASK_TREATMENT_COPY } from './askCopy';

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

  it('keeps the primer title distinct from the composer prompt', () => {
    expect(ASK_COPY.conversationEmptyTitle).not.toBe(ASK_COPY.initialPlaceholder);
    expect(ASK_COPY.conversationEmptyTitle).not.toBe(ASK_COPY.initialLabel);
  });
});
