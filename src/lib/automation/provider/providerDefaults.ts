/**
 * Provider defaults are deliberately data-only: browser-facing manifest code may
 * describe the external CLI's preferred model without importing a provider
 * transport, endpoint, or credential handling code.
 */
export const GEMINI_AUTOMATION_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/**
 * The OpenAI-shaped compatibility harness's default model.
 *
 * It lives here, beside the two Gemini names, for the reason this file's header
 * gives: a browser-facing surface may need to *say* which model a run would use
 * without importing a provider transport. It moved out of `responsesProtocol.ts`
 * on 2026-09-05, when that module was evicted from install precache into
 * `agent-provider-lazy/` (north-star §11.38): the Automation panel renders this
 * string in `data-automation-openai-model` during an ordinary synchronous
 * render, and no surface should have to `await` a literal. Every consumer that
 * needs only the name imports it from here; the protocol module imports it too,
 * so the string still has exactly one definition.
 */
export const OPENAI_AUTOMATION_DEFAULT_MODEL = 'gpt-6.2-sol';

/**
 * The Agent Run / reasoning-profile model. Single-sourced here so the browser
 * manifest, the local companion, and the Node canaries cannot drift apart on a
 * model rename; `scripts/gemini-model-literal.test.ts` proves this file is the
 * only non-test home for the bare string.
 */
export const GEMINI_AGENT_RUN_MODEL = 'gemini-3.6-flash';

/**
 * Local AI Treatment deliberately exposes intent-level profiles rather than
 * provider model identifiers. Keeping this data-only lets the browser describe
 * local companion capability without importing credentials or transport code.
 */
export const GEMINI_PLANNING_PROFILES = ['fast', 'reasoning'] as const;
export type GeminiPlanningProfile = typeof GEMINI_PLANNING_PROFILES[number];

export const GEMINI_THINKING_LEVELS = ['minimal', 'medium'] as const;
export type GeminiThinkingLevel = typeof GEMINI_THINKING_LEVELS[number];

export interface GeminiPlanningRoute {
  /** Total provider requests, including the initial proposal and corrections. */
  maxRounds: number;
  maxOutputTokens: number;
  model: string;
  thinkingLevel: GeminiThinkingLevel;
}

export const GEMINI_PLANNING_PROFILE_ROUTES: Readonly<Record<GeminiPlanningProfile, GeminiPlanningRoute>> = {
  // Fast gets two corrections after its initial proposal; reasoning gets five.
  // These are explicit product budgets, never a response-driven escalation.
  fast: { maxOutputTokens: 2048, maxRounds: 3, model: GEMINI_AUTOMATION_DEFAULT_MODEL, thinkingLevel: 'minimal' },
  reasoning: { maxOutputTokens: 8192, maxRounds: 6, model: GEMINI_AGENT_RUN_MODEL, thinkingLevel: 'medium' },
};

/** Normalize absent profile input before it can influence routing. */
function normalizeGeminiPlanningProfile(value: unknown): GeminiPlanningProfile {
  return typeof value === 'string' && (GEMINI_PLANNING_PROFILES as readonly string[]).includes(value)
    ? value as GeminiPlanningProfile
    : 'fast';
}

/** Resolve the browser-safe intent profile to its local provider route. */
export function resolveGeminiPlanningProfile(profile: GeminiPlanningProfile | undefined): GeminiPlanningRoute {
  const normalized = normalizeGeminiPlanningProfile(profile);
  return GEMINI_PLANNING_PROFILE_ROUTES[normalized];
}

/** Safe, credential-free status metadata for the loopback companion. */
export const GEMINI_PLANNING_PROFILE_STATUS: Readonly<Record<GeminiPlanningProfile, Pick<GeminiPlanningRoute, 'model' | 'thinkingLevel'>>> = {
  fast: { model: GEMINI_PLANNING_PROFILE_ROUTES.fast.model, thinkingLevel: GEMINI_PLANNING_PROFILE_ROUTES.fast.thinkingLevel },
  reasoning: { model: GEMINI_PLANNING_PROFILE_ROUTES.reasoning.model, thinkingLevel: GEMINI_PLANNING_PROFILE_ROUTES.reasoning.thinkingLevel },
};
