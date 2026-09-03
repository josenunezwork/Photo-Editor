import { describe, expect, it } from 'vitest';

import { STATUS_COPY, statusMessage } from './copy';

/**
 * IMP18 lane F review fix. `statusMessage` falls through to
 * `code.replace(/[_-]/g, " ")`, so a code with no `STATUS_COPY` entry renders
 * in the run status banner and the receipt tail as a de-hyphenated machine
 * code. These four codes are the entire user-facing signal ADR 0014 produces —
 * including the one that stands in for "the policy required this review" — so
 * a missing entry is a silently broken feature, not a cosmetic gap.
 */
const ADR_0014_STATUS_CODES = [
  'agent-operation-policy-review-required',
  'agent-operation-policy-unreadable',
  'agent-operation-policy-blocked',
  'repeated-policy-blocked-proposal',
] as const;

describe('ADR 0014 operation-policy status copy', () => {
  it('gives every policy status code real prose rather than the de-hyphenated fallback', () => {
    for (const code of ADR_0014_STATUS_CODES) {
      const message = statusMessage(code);
      expect(STATUS_COPY[code]).toBeTruthy();
      expect(message).not.toBe(code.replace(/[_-]/g, ' '));
      // A standalone sentence shown on its own ends with a period (AGENTS.md
      // §Copy conventions).
      expect(message.endsWith('.')).toBe(true);
      expect(message.length).toBeGreaterThan(code.length);
    }
  });

  it('names the policy as the reason, so a live session grant never reads as having silently failed', () => {
    expect(statusMessage('agent-operation-policy-review-required')).toMatch(
      /Agent Operation Policy/,
    );
    expect(statusMessage('agent-operation-policy-review-required')).toMatch(
      /deferred/,
    );
    // A block is not a mutation: the copy says so in words.
    expect(statusMessage('agent-operation-policy-blocked')).toMatch(
      /no budget was used/i,
    );
    // The degraded read blocks nothing and rewrites nothing.
    expect(statusMessage('agent-operation-policy-unreadable')).toMatch(
      /nothing is blocked/i,
    );
    expect(statusMessage('agent-operation-policy-unreadable')).toMatch(
      /left untouched/i,
    );
  });
});

describe('IMP61E provider-cliff status copy', () => {
  it('gives the plan declaration cap real operator-facing prose', () => {
    const code = 'agent-plan-declaration-capped';
    const message = statusMessage(code);

    expect(STATUS_COPY[code]).toBeTruthy();
    expect(message).not.toBe(code.replace(/[_-]/g, ' '));
    expect(message).toMatch(/Plan Mode is unavailable for this build/);
    expect(message).toMatch(/ordinary review settings and budgets/);
    expect(message).toMatch(/did not change the document/);
    expect(message).not.toMatch(/one at a time/);
    expect(message.endsWith('.')).toBe(true);
    expect(message.length).toBeGreaterThan(code.length);
  });

  it('makes a rate-limited stop actionable without promising a retry', () => {
    const message = statusMessage('rate-limited');

    expect(message).toMatch(
      /^This request did not change the document\. It was rate-limited/,
    );
    expect(message).toMatch(/run stopped/);
    expect(message).toMatch(/no further request will be made automatically/);
    expect(message).toMatch(/check the selected provider or service limits/i);
    expect(message).toMatch(
      /prepare a new exact preview when you are ready to try again/,
    );
    expect(message).not.toMatch(/provider is rate-limited/i);
    expect(message).not.toMatch(
      /\b(?:right now|temporary|temporarily|transient|wait a little|wait a moment)\b/i,
    );
    expect(message).not.toMatch(/(?:continue|resume) (?:this|the) run/i);
    expect(message).not.toMatch(/will (?:automatically )?retry/i);
    expect(message.endsWith('.')).toBe(true);
  });
});
