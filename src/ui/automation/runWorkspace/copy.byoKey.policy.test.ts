import { describe, expect, it } from 'vitest';

import { AGENT_BROWSER_PROVIDER_SOURCES_V1 } from '@/lib/automation/agent/agentLocalPlanner';

import { STATUS_COPY, statusMessage } from './copy';

/**
 * AX8 — the BYO-key setup framing, pinned the way `copy.policy.test.ts` pins
 * ADR 0014's codes.
 *
 * A mistyped key produces a 401, which collapses onto `provider-unavailable`
 * (ADR 0046 §3's closed taxonomy), and the companion-era sentence for that
 * code told an OpenAI BYO-key operator that *Gemini* was *temporarily*
 * unavailable and to *wait* — wrong company, wrong cause, advice that cannot
 * help. These tests pin the replacement copy's honesty: right recipient, no
 * transience claim, no wait advice, and no claim the app cannot back (401 and
 * a 500 are indistinguishable here, so "the most common cause" is the most
 * the copy may say).
 */
const BYO_KEY_FRAMED_CODES = [
  'provider-unavailable',
  'provider-request-failed',
  'timeout',
] as const;

describe('BYO-key status copy', () => {
  it('gives every framed code real prose rather than the de-hyphenated fallback', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      for (const code of BYO_KEY_FRAMED_CODES) {
        const message = statusMessage(code, { runSource: source });
        expect(message).not.toBe(code.replace(/[_-]/g, ' '));
        expect(message.endsWith('.')).toBe(true);
        expect(message.length).toBeGreaterThan(code.length);
      }
    }
  });

  it('names the recipient that actually refused the bytes, never the other company', () => {
    for (const code of BYO_KEY_FRAMED_CODES) {
      const openai = statusMessage(code, { runSource: 'openai-browser' });
      expect(openai).toMatch(/OpenAI/);
      expect(openai).not.toMatch(/Gemini/);
      expect(statusMessage(code, { runSource: 'gemini-browser' })).toMatch(
        /Google Gemini/,
      );
    }
  });

  it('frames a refused request as a setup question, not a transient outage', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      const message = statusMessage('provider-unavailable', {
        runSource: source,
      });
      expect(message).toMatch(/stored key/);
      expect(message).toMatch(/most common cause/);
      expect(message).toMatch(/Forget it, paste it again/);
      expect(message).not.toMatch(/Wait a moment/i);
      expect(message).not.toMatch(/\b(?:temporarily|temporary|transient)\b/i);
      expect(message).not.toMatch(/companion/i);
      // 401, 403, 404, 5xx, and an offline fetch all reach this code — the
      // copy must never assert the key IS wrong, only point at it first.
      expect(message).not.toMatch(/key is (?:wrong|invalid|bad)/i);
    }
  });

  it('keeps the other framed codes free of companion-era advice', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      for (const code of ['provider-request-failed', 'timeout'] as const) {
        const message = statusMessage(code, { runSource: source });
        expect(message).not.toMatch(/companion/i);
        expect(message).not.toMatch(/Wait a moment/i);
        expect(message).toMatch(/no further request will be made automatically/);
      }
    }
  });

  /**
   * Guard B (`AgentRunCompareDialog.test.tsx:349`) extended, not weakened, to
   * the new copy surface: the identical currency-and-billing pin over every
   * BYO-key sentence. Cost disclosure in this app is counts, never money.
   */
  it('shows no currency figures anywhere in the BYO-key copy', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      for (const code of BYO_KEY_FRAMED_CODES) {
        expect(statusMessage(code, { runSource: source })).not.toMatch(
          /[$€£]|billing/i,
        );
      }
    }
  });

  it('leaves every non-BYO-key source byte-identical to the shipped copy', () => {
    for (const code of BYO_KEY_FRAMED_CODES) {
      // The companion path: exactly the `STATUS_COPY` sentence, unchanged.
      expect(statusMessage(code, { runSource: 'gemini' })).toBe(
        STATUS_COPY[code],
      );
      // No source at all: the shipped fallthrough, unchanged.
      expect(statusMessage(code)).toBe(STATUS_COPY[code]);
      // The local planner has its own sibling table; none of these codes is in
      // it, so it too falls through to the shipped sentence, unchanged.
      expect(statusMessage(code, { runSource: 'local-planner' })).toBe(
        STATUS_COPY[code],
      );
    }
  });
});
