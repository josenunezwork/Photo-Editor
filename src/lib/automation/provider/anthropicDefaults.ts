/**
 * Anthropic routing data for the Designer Team council (DT5).
 *
 * Data-only on purpose, exactly like `providerDefaults.ts`: a caller can
 * describe which tier a role runs at without importing a transport, an
 * endpoint, or credential-handling code. Nothing here performs a request.
 *
 * Two facts about the current Messages API are baked into the tiers and are the
 * reason this table exists rather than a bare model constant:
 *
 * 1. `max_tokens` bounds thinking **plus** response text on the models that
 *    think by default, so a reasoning tier needs a materially larger ceiling
 *    than a production tier — the same `max_output_tokens` for both would
 *    silently truncate the reasoning route mid-answer.
 * 2. `output_config.effort` is not universal. Haiku 4.5 rejects it, so the fast
 *    tier declares `effort: null` and the transport omits the field entirely.
 *    Sending a "harmless" default there is a 400, not a no-op.
 *
 * Sampling parameters and `thinking.budget_tokens` are absent by construction:
 * both are removed on the current models and return 400. Adaptive thinking is
 * the models' own default, so the transport sends no `thinking` field at all.
 */

/** Capability tiers, ordered cheapest-last for readability, not for fallback. */
export const ANTHROPIC_COUNCIL_TIERS_V1 = ['reasoning', 'balanced', 'fast'] as const;
export type AnthropicCouncilTierV1 = (typeof ANTHROPIC_COUNCIL_TIERS_V1)[number];

/** The subset of `output_config.effort` levels this lane admits. */
export type AnthropicEffortV1 = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AnthropicCouncilRouteV1 {
  readonly tier: AnthropicCouncilTierV1;
  readonly model: string;
  /** Bounded completion budget; shares its ceiling with thinking on 5-series models. */
  readonly maxOutputTokens: number;
  /** `null` where the model does not accept `output_config.effort` at all. */
  readonly effort: AnthropicEffortV1 | null;
}

/**
 * The default when no route is named. Opus-tier rather than a cheaper model:
 * picking the cheap tier for an unrouted caller is a silent quality downgrade,
 * and a caller that wants cheap can say so by naming a tier.
 */
export const ANTHROPIC_AUTOMATION_DEFAULT_MODEL = 'claude-opus-5';

export const ANTHROPIC_COUNCIL_ROUTES_V1: Readonly<Record<AnthropicCouncilTierV1, AnthropicCouncilRouteV1>> = Object.freeze({
  reasoning: Object.freeze({
    tier: 'reasoning',
    model: ANTHROPIC_AUTOMATION_DEFAULT_MODEL,
    maxOutputTokens: 16_000,
    effort: 'high',
  } as const),
  balanced: Object.freeze({
    tier: 'balanced',
    model: 'claude-sonnet-5',
    maxOutputTokens: 8_000,
    effort: 'medium',
  } as const),
  fast: Object.freeze({
    tier: 'fast',
    model: 'claude-haiku-4-5',
    maxOutputTokens: 4_096,
    // Haiku 4.5 rejects `output_config.effort`; see the file header.
    effort: null,
  } as const),
});

/**
 * The five Creative Studio council roles, re-declared here as plain literals.
 *
 * They are NOT imported from `studio/council/creativeCouncil.ts`: the provider
 * layer sits below the Studio and must not depend on it (`AGENTS.md` —
 * `src/lib/automation` is UI-neutral, and the Studio is the caller, not the
 * dependency). `anthropicDefaults.test.ts` imports both and asserts they agree,
 * so drift is caught in tests without creating the production edge.
 */
export const COUNCIL_ROLE_IDS_V1 = [
  'art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production',
] as const;
export type CouncilRoleIdV1 = (typeof COUNCIL_ROLE_IDS_V1)[number];

/**
 * Role → tier. The art director owns the direction, so it reasons; production
 * assembles a decided direction, so it can be fast; the middle three weigh
 * measured findings against a brief and sit between the two.
 */
export const COUNCIL_ROLE_TIERS_V1: Readonly<Record<CouncilRoleIdV1, AnthropicCouncilTierV1>> = Object.freeze({
  'art-director': 'reasoning',
  'layout-type': 'balanced',
  'image-color': 'balanced',
  'brand-accessibility': 'balanced',
  production: 'fast',
});

/**
 * A critique round argues over DT3's measured findings and must reconcile them
 * with the render, which is the hardest thing any role does — so critique runs
 * at the reasoning tier regardless of which role is critiquing.
 */
export const COUNCIL_CRITIQUE_TIER_V1: AnthropicCouncilTierV1 = 'reasoning';

export function anthropicCouncilRouteForRoleV1(
  role: CouncilRoleIdV1,
  options: { readonly critique?: boolean } = {},
): AnthropicCouncilRouteV1 {
  const tier = options.critique === true ? COUNCIL_CRITIQUE_TIER_V1 : COUNCIL_ROLE_TIERS_V1[role];
  return ANTHROPIC_COUNCIL_ROUTES_V1[tier];
}
