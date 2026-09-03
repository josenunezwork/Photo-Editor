import { describe, expect, it } from 'vitest';

import { AGENT_BROWSER_PROVIDER_SOURCES_V1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_TURN_STREAM_STAGES } from '@/lib/automation/agent/agentRunProtocol';

import {
  STATUS_COPY,
  STREAM_STAGE_COPY,
  statusMessage,
  streamStageMessage,
} from './copy';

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

/**
 * AX12 — the seam extended to the normalizer and stream codes AX8's audit
 * found still naming Gemini inline on a BYO-key run: `invalid-response`,
 * `invalid-plan`, `stale-response`, `provider-turn-requested`, and the
 * mid-turn `STREAM_STAGE_COPY` sentences. Same honesty pins as above: the
 * right company per source, and every non-BYO source byte-identical to what
 * shipped.
 */
const BYO_KEY_NORMALIZER_CODES = [
  'invalid-response',
  'invalid-plan',
  'stale-response',
  'provider-turn-requested',
] as const;

describe('BYO-key normalizer status copy (AX12)', () => {
  it('names the recipient that actually answered, never the other company', () => {
    for (const code of BYO_KEY_NORMALIZER_CODES) {
      const openai = statusMessage(code, { runSource: 'openai-browser' });
      expect(openai).toMatch(/OpenAI/);
      expect(openai).not.toMatch(/Gemini/);
      expect(statusMessage(code, { runSource: 'gemini-browser' })).toMatch(
        /Google Gemini/,
      );
    }
  });

  it('gives every framed code real prose with the shipped recovery step', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      for (const code of BYO_KEY_NORMALIZER_CODES) {
        const message = statusMessage(code, { runSource: source });
        expect(message).not.toBe(code.replace(/[_-]/g, ' '));
        expect(message).not.toMatch(/companion/i);
        if (code !== 'provider-turn-requested')
          expect(message).toMatch(/prepare a new exact preview/i);
      }
    }
  });

  it('leaves every non-BYO-key source byte-identical to the shipped copy', () => {
    for (const code of BYO_KEY_NORMALIZER_CODES) {
      expect(statusMessage(code, { runSource: 'gemini' })).toBe(
        STATUS_COPY[code],
      );
      expect(statusMessage(code)).toBe(STATUS_COPY[code]);
      // The local planner's own sibling table covers all four of these codes
      // and names no company at all — its turn never leaves the browser.
      const local = statusMessage(code, { runSource: 'local-planner' });
      expect(local).not.toBe(STATUS_COPY[code]);
      expect(local).not.toMatch(/Gemini|OpenAI|Google/);
    }
  });

  it('shows no currency figures in any of the extended copy', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      for (const code of BYO_KEY_NORMALIZER_CODES) {
        expect(statusMessage(code, { runSource: source })).not.toMatch(
          /[$€£]|billing/i,
        );
      }
    }
  });
});

/**
 * IMP62 B2 — the recipient-falsehood tier left behind by AX8/AX12: Stop and
 * the needs-user-input terminal outcome. Both make a data-recipient claim, so
 * each sentence must name the route that owns the run instead of falling
 * through to the companion-era Gemini/Google copy.
 */
const BYO_KEY_RECIPIENT_FALSEHOOD_CODES = [
  'stop-requested',
  'agent-needs-user-input',
] as const;

const BYO_KEY_RECIPIENT_CASES = [
  {
    forbiddenRecipient: /Gemini|Google/u,
    recipient: 'OpenAI',
    runSource: 'openai-browser',
  },
  {
    forbiddenRecipient: /OpenAI/u,
    recipient: 'Google Gemini',
    runSource: 'gemini-browser',
  },
] as const;

describe('BYO-key recipient-falsehood status copy (IMP62 B2)', () => {
  for (const {
    forbiddenRecipient,
    recipient,
    runSource,
  } of BYO_KEY_RECIPIENT_CASES) {
    it.each(BYO_KEY_RECIPIENT_FALSEHOOD_CODES)(
      `names ${recipient}, never the other provider, for %s`,
      (code) => {
        const message = statusMessage(code, { runSource });
        expect(message).toContain(recipient);
        expect(message).not.toMatch(forbiddenRecipient);
      },
    );
  }

  it.each(BYO_KEY_RECIPIENT_FALSEHOOD_CODES)(
    'leaves the companion and source-less %s sentence byte-identical',
    (code) => {
      expect(statusMessage(code, { runSource: 'gemini' })).toBe(
        statusMessage(code),
      );
    },
  );
});

describe('BYO-key stream-stage copy (AX12)', () => {
  it('names OpenAI, never Gemini, through an OpenAI turn’s stream stages', () => {
    for (const stage of AGENT_TURN_STREAM_STAGES) {
      const message = streamStageMessage(stage, { runSource: 'openai-browser' });
      expect(message).not.toMatch(/Gemini/);
      if (stage !== 'validating') expect(message).toMatch(/OpenAI/);
    }
  });

  it('keeps the validating stage on-device for every source — no company at all', () => {
    for (const runSource of [
      undefined,
      'gemini',
      'local-planner',
      ...AGENT_BROWSER_PROVIDER_SOURCES_V1,
    ] as const) {
      expect(streamStageMessage('validating', { runSource })).toBe(
        STREAM_STAGE_COPY.validating,
      );
    }
  });

  it('leaves every non-OpenAI source byte-identical to the shipped stream copy', () => {
    for (const stage of AGENT_TURN_STREAM_STAGES) {
      expect(streamStageMessage(stage)).toBe(STREAM_STAGE_COPY[stage]);
      expect(streamStageMessage(stage, { runSource: 'gemini' })).toBe(
        STREAM_STAGE_COPY[stage],
      );
      expect(streamStageMessage(stage, { runSource: 'local-planner' })).toBe(
        STREAM_STAGE_COPY[stage],
      );
      // The short label for gemini-browser is the same word the shipped copy
      // already used, so the BYO path reproduces it byte-identically.
      expect(streamStageMessage(stage, { runSource: 'gemini-browser' })).toBe(
        STREAM_STAGE_COPY[stage],
      );
    }
  });
});
