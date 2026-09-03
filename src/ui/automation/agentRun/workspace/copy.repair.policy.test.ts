import { describe, expect, it } from 'vitest';

import {
  AGENT_REPAIR_TERMINAL_COPY,
  AGENT_REPAIR_TERMINAL_OUTCOMES,
} from '@/lib/automation/agent/review/agentRepairLoop';
import { STATUS_COPY, statusMessage } from './copy';

/**
 * ADR 0026 defines six distinct terminal repair outcomes, and the whole point of
 * keeping them distinct is that a loop whose failures all look alike cannot be
 * tuned. `statusMessage` falls through to `code.replace(/[_-]/g, " ")`, so an
 * outcome the run emits without a `STATUS_COPY` entry reaches the operator as
 * the literal string "repair non converging" in the status banner and receipt
 * tail. That is worse than collapsing the outcomes, because it looks deliberate.
 *
 * There are deliberately two copy tables: `AGENT_REPAIR_TERMINAL_COPY` is the
 * terse canonical statement that lives next to the decision logic and anchors
 * enum exhaustiveness, and `STATUS_COPY` is the operator-facing prose. Two
 * tables for one closed vocabulary drift, so the key sets are pinned together
 * here rather than trusted to stay in step.
 */
const repairStatusCode = (outcome: string) => `repair-${outcome}`;

describe('ADR 0026 repair outcome status copy', () => {
  it('gives every terminal outcome real prose rather than the de-hyphenated fallback', () => {
    for (const outcome of AGENT_REPAIR_TERMINAL_OUTCOMES) {
      const code = repairStatusCode(outcome);
      const message = statusMessage(code);
      expect(STATUS_COPY[code]).toBeTruthy();
      expect(message).not.toBe(code.replace(/[_-]/g, ' '));
      expect(message.endsWith('.')).toBe(true);
      expect(message.length).toBeGreaterThan(code.length);
    }
  });

  it('covers the reverted-attempt code the run journals, not only the terminal ones', () => {
    const message = statusMessage('repair-attempt-reverted');
    expect(STATUS_COPY['repair-attempt-reverted']).toBeTruthy();
    expect(message).not.toBe('repair attempt reverted');
  });

  it('keeps the decision-layer table and the operator-facing table describing the same six outcomes', () => {
    const canonical = [...AGENT_REPAIR_TERMINAL_OUTCOMES].sort();
    const decisionLayer = Object.keys(AGENT_REPAIR_TERMINAL_COPY).sort();
    const operatorFacing = Object.keys(STATUS_COPY)
      .filter(
        (code) =>
          code.startsWith('repair-') && code !== 'repair-attempt-reverted',
      )
      .map((code) => code.slice('repair-'.length))
      .sort();

    expect(decisionLayer).toEqual(canonical);
    expect(operatorFacing).toEqual(canonical);
  });

  it('distinguishes the outcomes from each other in words, not just by code', () => {
    // Six identical-sounding sentences would satisfy the checks above while
    // losing exactly what ADR 0026 §4 protects.
    const messages = AGENT_REPAIR_TERMINAL_OUTCOMES.map((outcome) =>
      statusMessage(repairStatusCode(outcome)),
    );
    expect(new Set(messages).size).toBe(AGENT_REPAIR_TERMINAL_OUTCOMES.length);
  });

  it('says a non-converging run stopped rather than implying it ran out of attempts', () => {
    // The two are different diagnoses and lead to different operator actions:
    // one says the approach is wrong, the other says it needed more room.
    expect(statusMessage('repair-non-converging')).toMatch(/closer/i);
    expect(statusMessage('repair-retry-budget-exhausted')).toMatch(
      /attempts/i,
    );
  });

  it('tells the operator the document state after a revert that could not be proven', () => {
    // The one outcome where the document may not be where the run says it is.
    expect(statusMessage('repair-revert-failed')).toMatch(/check the document/i);
  });
});
