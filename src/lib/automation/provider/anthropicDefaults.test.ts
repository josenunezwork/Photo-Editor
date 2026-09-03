import { describe, expect, it } from 'vitest';

import {
  ANTHROPIC_AUTOMATION_DEFAULT_MODEL,
  ANTHROPIC_COUNCIL_ROUTES_V1,
  ANTHROPIC_COUNCIL_TIERS_V1,
  COUNCIL_CRITIQUE_TIER_V1,
  COUNCIL_ROLE_IDS_V1,
  COUNCIL_ROLE_TIERS_V1,
  anthropicCouncilRouteForRoleV1,
} from './anthropicDefaults';
// Test-only import. Production provider code must NOT depend on the Studio —
// the provider layer sits below it — so this edge exists solely to catch the
// two role lists drifting apart.
import { CREATIVE_COUNCIL_ROLES_V1 } from '@/lib/automation/studio/council/creativeCouncil';

describe('anthropic council routing', () => {
  it('mirrors the Creative Studio role list exactly', () => {
    expect([...COUNCIL_ROLE_IDS_V1]).toEqual([...CREATIVE_COUNCIL_ROLES_V1]);
    expect(Object.keys(COUNCIL_ROLE_TIERS_V1).sort()).toEqual([...COUNCIL_ROLE_IDS_V1].sort());
  });

  it('declares one route per tier, each naming a distinct model', () => {
    expect(Object.keys(ANTHROPIC_COUNCIL_ROUTES_V1).sort()).toEqual([...ANTHROPIC_COUNCIL_TIERS_V1].sort());
    const models = ANTHROPIC_COUNCIL_TIERS_V1.map((tier) => ANTHROPIC_COUNCIL_ROUTES_V1[tier].model);
    expect(new Set(models).size).toBe(models.length);
    for (const tier of ANTHROPIC_COUNCIL_TIERS_V1) {
      const route = ANTHROPIC_COUNCIL_ROUTES_V1[tier];
      expect(route.tier).toBe(tier);
      expect(route.model.startsWith('claude-')).toBe(true);
      expect(Number.isSafeInteger(route.maxOutputTokens) && route.maxOutputTokens > 0).toBe(true);
    }
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.reasoning.model).toBe(ANTHROPIC_AUTOMATION_DEFAULT_MODEL);
  });

  /**
   * `max_tokens` bounds thinking PLUS response text on the models that think by
   * default, so a reasoning route needs materially more room than a production
   * route. A flat ceiling would truncate the reasoning route mid-answer.
   */
  it('gives the reasoning tier the largest completion budget', () => {
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.reasoning.maxOutputTokens)
      .toBeGreaterThan(ANTHROPIC_COUNCIL_ROUTES_V1.balanced.maxOutputTokens);
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.balanced.maxOutputTokens)
      .toBeGreaterThan(ANTHROPIC_COUNCIL_ROUTES_V1.fast.maxOutputTokens);
  });

  /**
   * The fast tier's model rejects `output_config.effort` outright — sending a
   * "harmless" default there is a 400, not a no-op — so its route must declare
   * no effort at all and the transport must omit the field.
   */
  it('declares no effort on the tier whose model does not accept one', () => {
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.fast.effort).toBeNull();
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.reasoning.effort).toBe('high');
    expect(ANTHROPIC_COUNCIL_ROUTES_V1.balanced.effort).toBe('medium');
  });

  it('routes the art director to reasoning, production to fast, and every critique to reasoning', () => {
    expect(anthropicCouncilRouteForRoleV1('art-director').tier).toBe('reasoning');
    expect(anthropicCouncilRouteForRoleV1('production').tier).toBe('fast');
    expect(anthropicCouncilRouteForRoleV1('layout-type').tier).toBe('balanced');
    for (const role of COUNCIL_ROLE_IDS_V1) {
      expect(anthropicCouncilRouteForRoleV1(role, { critique: true }).tier).toBe(COUNCIL_CRITIQUE_TIER_V1);
    }
    expect(COUNCIL_CRITIQUE_TIER_V1).toBe('reasoning');
  });

  it('freezes the routing data so a caller cannot retune it in place', () => {
    expect(Object.isFrozen(ANTHROPIC_COUNCIL_ROUTES_V1)).toBe(true);
    expect(Object.isFrozen(ANTHROPIC_COUNCIL_ROUTES_V1.fast)).toBe(true);
    expect(Object.isFrozen(COUNCIL_ROLE_TIERS_V1)).toBe(true);
  });
});
