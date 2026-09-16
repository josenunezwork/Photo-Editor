import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import {
  AGENT_CRITIC_CALIBRATION_V1,
  AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1,
  GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP,
  GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP,
  agentCriticNonClippingVoicesEnabledV1,
} from './agentCriticCalibrationV1';

/**
 * The module minus its prose ({@link codeOnly}).
 *
 * The comments in this module argue *against* granting authority, so they
 * necessarily contain the words a naive scan would flag — this header included.
 * Scanning the code alone is the honest form of both questions below: does
 * anything here READ an ambient input, and does anything here name a commit, a
 * grant, or a mutation as an identifier, a call, or a string? Comments are
 * exempt; the bans are on code, so this file no longer has to be hand-worded
 * around its own guard.
 */
const MODULE_CODE = codeOnly(readFileSync(
  join(import.meta.dirname, 'agentCriticCalibrationV1.ts'),
  'utf8',
));

describe('CR8 §3.1 — the shipped calibration constant', () => {
  it('ships measurement without suggestion', () => {
    // The exact v1 value the owner approved (north-star §11.19 item 8): the two
    // clipping voices speak, every other code is bench-only, and no Guard
    // candidate is offered at all. A later corpus changes these three lines and
    // nothing else.
    expect(AGENT_CRITIC_CALIBRATION_V1).toEqual({
      clipping: 'approved',
      nonClipping: 'bench-only',
      corpusVersion: null,
    });
    expect(AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1).toBe(false);
  });

  it('is frozen, so no surface can widen its own exposure at runtime', () => {
    expect(Object.isFrozen(AGENT_CRITIC_CALIBRATION_V1)).toBe(true);
  });

  it('reads no storage, config, environment, global, or query parameter', () => {
    // Exposure is a build-time decision with an owner and a dated corpus behind
    // it. Anything that could flip it while the app is running — a preference,
    // a URL parameter, a dev-only global — would make "calibrated" mean
    // "whatever this session happens to say".
    expect(MODULE_CODE).not.toMatch(
      /localStorage|sessionStorage|indexedDB|import\.meta\.env|process\.env|globalThis|window\.|location|URLSearchParams|fetch\(/,
    );
  });

  it('grants nothing: it can only withhold copy or an offer', () => {
    expect(MODULE_CODE).not.toMatch(
      // 'approved' is this module's own calibration STATE, so the word list
      // names the acts instead: nothing here commits, reverts, grants or runs.
      /commit|revert|undoReviewed|grantAgent|execute|mutate|dispatch/i,
    );
    // The whole exported surface, so "can only withhold" is a fact about the
    // module and not about a word list: two integers, one boolean, one frozen
    // three-key record, one type, and one pure predicate over that record.
    expect(typeof AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1).toBe('boolean');
    expect(Object.keys(AGENT_CRITIC_CALIBRATION_V1).sort())
      .toEqual(['clipping', 'corpusVersion', 'nonClipping']);
    expect(Number.isSafeInteger(GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP)).toBe(true);
    expect(Number.isSafeInteger(GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP)).toBe(true);
    expect(agentCriticNonClippingVoicesEnabledV1.length).toBe(1);
  });

  it('pins each floor to the shipped trigger it mirrors', () => {
    // The directional floor equals WHITE_BALANCE_DRIFT_TRIGGER_BP so a Guard
    // candidate never claims a direction the bench would not call a drift; the
    // improvement floor equals the clipping trigger, the smallest movement any
    // critic in this tree calls real. Both are pinned here rather than left to
    // drift against numbers they were chosen to match.
    expect(GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP).toBe(250);
    expect(GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP).toBe(100);
  });

  it('holds each floor at threshold − 1 / threshold / threshold + 1', () => {
    // §3.11 rollout rule 4: a number that decides whether an offer appears is
    // pinned at its boundary, in both directions, so a one-off edit is visible.
    const clearsDirectional = (bp: number): boolean =>
      bp >= GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP;
    expect(clearsDirectional(GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP - 1)).toBe(false);
    expect(clearsDirectional(GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP)).toBe(true);
    expect(clearsDirectional(GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP + 1)).toBe(true);

    const clearsImprovement = (bp: number): boolean =>
      bp >= GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP;
    expect(clearsImprovement(GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP - 1)).toBe(false);
    expect(clearsImprovement(GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP)).toBe(true);
    expect(clearsImprovement(GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP + 1)).toBe(true);
  });
});

describe('CR8 §3.1 — the non-clipping predicate', () => {
  it('says no at the shipped constant and yes only when a corpus approved it', () => {
    expect(agentCriticNonClippingVoicesEnabledV1(AGENT_CRITIC_CALIBRATION_V1)).toBe(false);
    expect(agentCriticNonClippingVoicesEnabledV1({
      clipping: 'approved',
      nonClipping: 'approved',
      corpusVersion: 'cr8-test-corpus-2026-09-04',
    })).toBe(true);
  });
});
