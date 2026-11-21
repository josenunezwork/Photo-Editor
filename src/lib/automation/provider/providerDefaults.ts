/**
 * Provider defaults are deliberately data-only: browser-facing manifest code may
 * describe the external CLI's preferred model without importing a provider
 * transport, endpoint, or credential handling code.
 */

/**
 * The newest Gemini model, read from the Gemini model list and docs on
 * 2026-11-17. Every Gemini role defaults to it (owner direction: each role runs
 * the provider's latest model); older ids remain accepted where a caller names
 * one. `scripts/gemini-model-literal.test.ts` keeps this the only shipping home
 * of the bare string apart from the companion plugin's deliberate copy.
 */
export const GEMINI_4_CARBON_MODEL = 'gemini-4-carbon';
export const GEMINI_LATEST_MODEL = GEMINI_4_CARBON_MODEL;

export const GEMINI_AUTOMATION_DEFAULT_MODEL = GEMINI_LATEST_MODEL;

/** Earlier values of the default, still recognised in records saved while they were current. */
export const GEMINI_AUTOMATION_EARLIER_DEFAULT_MODELS: readonly string[] = Object.freeze(['gemini-3.5-flash-lite']);

/** True for the current default or a default a saved record may still name. */
export function isGeminiAutomationDefaultModel(model: unknown): model is string {
  return model === GEMINI_AUTOMATION_DEFAULT_MODEL || (typeof model === 'string' && GEMINI_AUTOMATION_EARLIER_DEFAULT_MODELS.includes(model));
}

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
export const GEMINI_AGENT_RUN_MODEL = GEMINI_LATEST_MODEL;

/**
 * The hosted turn proxy runs a bundled copy of this file and is redeployed on its own schedule,
 * so a proxy still on the earlier Agent Run model is accepted until it is regenerated.
 */
export const GEMINI_AGENT_RUN_EARLIER_MODELS: readonly string[] = Object.freeze(['gemini-3.6-flash']);

/**
 * Local AI Treatment deliberately exposes intent-level profiles rather than
 * provider model identifiers. Keeping this data-only lets the browser describe
 * local companion capability without importing credentials or transport code.
 */
export const GEMINI_PLANNING_PROFILES = ['fast', 'reasoning'] as const;
export type GeminiPlanningProfile = typeof GEMINI_PLANNING_PROFILES[number];

// The newest model thinks at low, medium or high only; `minimal` stays parseable for older models.
export const GEMINI_THINKING_LEVELS = ['minimal', 'low', 'medium'] as const;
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
  fast: { maxOutputTokens: 2048, maxRounds: 3, model: GEMINI_AUTOMATION_DEFAULT_MODEL, thinkingLevel: 'low' },
  reasoning: { maxOutputTokens: 8192, maxRounds: 6, model: GEMINI_AGENT_RUN_MODEL, thinkingLevel: 'medium' },
};

/**
 * Routes a stored planning receipt may name: the current one first, then each
 * earlier default, so receipts saved before a model change still export.
 */
export const GEMINI_PLANNING_PROFILE_ROUTE_HISTORY: Readonly<Record<GeminiPlanningProfile, readonly GeminiPlanningRoute[]>> = {
  fast: [GEMINI_PLANNING_PROFILE_ROUTES.fast, { maxOutputTokens: 2048, maxRounds: 3, model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' }],
  reasoning: [GEMINI_PLANNING_PROFILE_ROUTES.reasoning, { maxOutputTokens: 8192, maxRounds: 6, model: 'gemini-3.6-flash', thinkingLevel: 'medium' }],
};

/** The current or earlier route a recorded model, thinking level and budget belong to, or null. */
export function recognizedGeminiPlanningRoute(profile: GeminiPlanningProfile, recorded: Readonly<{ model: unknown; thinkingLevel: unknown; maxRounds: unknown; maxOutputTokens: unknown }>): GeminiPlanningRoute | null {
  return GEMINI_PLANNING_PROFILE_ROUTE_HISTORY[profile].find(route => route.model === recorded.model && route.thinkingLevel === recorded.thinkingLevel
    && route.maxRounds === recorded.maxRounds && route.maxOutputTokens === recorded.maxOutputTokens) ?? null;
}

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
