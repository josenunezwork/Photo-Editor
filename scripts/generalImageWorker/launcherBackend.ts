import type { GeneralImageRoutingConfiguration } from './providerRouting';
import { isAbsolute } from 'node:path';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { createClaudeCliGeneralImageProviderBackend, type ClaudeCliRouteConfiguration } from './claudeCliProvider';
import { createCodexCliGeneralImageProviderBackend, type CodexCliRouteConfiguration } from './codexCliProvider';
import { createAgyCliGeneralImageProviderBackend, type AgyCliRouteConfiguration } from './agyCliProvider';
import { AGY_CLI_EFFORTS } from './agyCliProcess';
import { CLAUDE_CLI_EFFORTS } from './claudeCliProcess';
import { CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_EFFORTS, CODEX_CLI_SERVICE_TIERS, type CodexCliServiceTier } from './codexCliProcess';
import { createGeminiFullFrameImageService, createGeminiOriginalReferenceImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { createGeminiVariantRanker } from './geminiVariantRanker';
import { createImageEditBestOfService, IMAGE_EDIT_BEST_OF_MAX_ARMS } from './imageEditBestOf';
import { createGeneralImageMixedBackend } from './mixedBackend';
import type { GeneralImageWorkerBackend } from './service';

/** Who answers planner and critic turns: a metered API (a key is read) or a local signed-in CLI (no key is read). */
export const GENERAL_IMAGE_PLANNER_PROVIDERS = ['openai', 'gemini', 'claude-cli', 'codex-cli', 'agy-cli'] as const;
export type GeneralImagePlannerProvider = typeof GENERAL_IMAGE_PLANNER_PROVIDERS[number];
export function generalImagePlannerUsesCli(provider: GeneralImagePlannerProvider): provider is 'claude-cli' | 'codex-cli' | 'agy-cli' { return provider === 'claude-cli' || provider === 'codex-cli' || provider === 'agy-cli'; }
/** Planner/critic speed tier; defaults to `fast` unless explicitly set to `default`. */
export const GENERAL_IMAGE_MODEL_SERVICE_TIERS = CODEX_CLI_SERVICE_TIERS;
export type GeneralImageModelServiceTier = CodexCliServiceTier;
export const GENERAL_IMAGE_DEFAULT_MODEL_SERVICE_TIER: GeneralImageModelServiceTier = CODEX_CLI_DEFAULT_SERVICE_TIER;
/** Per-turn timeout bounds (in seconds) for CLI planner/critic providers; default remains 300 s. */
export const GENERAL_IMAGE_DEFAULT_PLANNER_TURN_TIMEOUT_SEC = 300;
export const GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC = 10;
export const GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC = 900;

export interface GeneralImageLauncherBackendConfiguration {
  readonly plannerProvider: GeneralImagePlannerProvider;
  /** CLI planners only: the absolute executable path (required for claude-cli; codex-cli has a default). */
  readonly plannerExecutable?: string;
  /** CLI planners only: the size and sha256 (and, for codex-cli, the exact --version line) of a build approved for this run in place of the built-in pin. */
  readonly plannerExecutableProfile?: Readonly<{ bytes: number; sha256: string; versionLine?: string }>;
  /** CLI planners only: upper bound in seconds for a single planner/critic turn (default 300, range 10..900). */
  readonly plannerTurnTimeoutSec?: number;
  /** Planner/critic service tier (default: 'fast'). */
  readonly modelServiceTier?: GeneralImageModelServiceTier;
  readonly imageProvider: 'openai' | 'gemini';
  readonly imageCost: number | null;
  /** Opt-in parallel best-of-N arms (default off / undefined; requires admitted Gemini image service). */
  readonly imageBestOf?: number;
  readonly originalReference?: boolean;
  readonly model?: string;
  readonly reasoningEffort?: GeneralImageRoutingConfiguration['reasoningEffort'];
  readonly maxRepairCallsPerTask: number;
  readonly maxConcurrentModelCalls: number;
}

export function generalImageLauncherBackendConfiguration(args: readonly string[]): GeneralImageLauncherBackendConfiguration {
  const stringArgument = (name: string): string | null => {
    const index = args.indexOf(name); if (index < 0) return null;
    const value = args[index + 1]; if (!value || value.startsWith('-')) throw new Error('Invalid ' + name + ' value.'); return value;
  };
  const boundedNumber = (name: string, fallback: number, maximum: number): number => {
    const raw = stringArgument(name); const value = raw === null ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('Invalid ' + name + ' value.'); return value;
  };
  const plannerProvider = (stringArgument('--planner-provider') ?? 'openai') as GeneralImagePlannerProvider;
  if (!GENERAL_IMAGE_PLANNER_PROVIDERS.includes(plannerProvider)) throw new Error('Invalid --planner-provider value; select ' + GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ') + '.');
  const cliPlanner = generalImagePlannerUsesCli(plannerProvider);
  const plannerExecutable = stringArgument('--planner-executable');
  if (plannerExecutable !== null && (!cliPlanner || !isAbsolute(plannerExecutable))) throw new Error('--planner-executable needs an absolute path and a CLI planner provider.');
  if (plannerProvider === 'claude-cli' && plannerExecutable === null) throw new Error('--planner-provider claude-cli needs --planner-executable.');
  const rawProfile = stringArgument('--planner-executable-profile');
  const profileMatch = rawProfile === null ? null : /^([1-9]\d{0,11}):([a-f0-9]{64})(?::([\x20-\x7e]{1,80}))?$/.exec(rawProfile);
  const needsVersionLine = plannerProvider === 'codex-cli' || plannerProvider === 'agy-cli';
  if (rawProfile !== null && (!cliPlanner || !profileMatch || needsVersionLine !== (profileMatch[3] !== undefined))) throw new Error('--planner-executable-profile takes <bytes>:<sha256> for claude-cli and <bytes>:<sha256>:<version line> for codex-cli and agy-cli.');
  const plannerExecutableProfile = profileMatch ? { bytes: Number(profileMatch[1]), sha256: profileMatch[2]!, ...(profileMatch[3] === undefined ? {} : { versionLine: profileMatch[3] }) } : null;
  const plannerModel = stringArgument('--planner-model');
  const routineModel = stringArgument('--routine-model');
  if (plannerModel !== null && routineModel !== null && plannerModel !== routineModel) throw new Error('Cannot set both --planner-model and --routine-model to different values.');
  const selectedModel = plannerModel ?? routineModel ?? undefined;
  const imageProvider = stringArgument('--image-provider') ?? 'openai';
  if (imageProvider !== 'openai' && imageProvider !== 'gemini') throw new Error('Invalid --image-provider value.');
  const rawCost = stringArgument('--image-cost-micros'); const imageCost = rawCost === null ? null : Number(rawCost);
  if (imageCost !== null && (!Number.isSafeInteger(imageCost) || imageCost < 1 || imageCost > 100_000_000 || imageProvider === 'gemini' && imageCost < GEMINI_IMAGE_MIN_RESERVATION_MICROS)) throw new Error('Invalid --image-cost-micros value.');
  if (plannerProvider !== 'openai' && imageProvider === 'openai' && imageCost !== null) throw new Error('The OpenAI image service needs --planner-provider openai; select --image-provider gemini or omit --image-cost-micros.');
  const originalReference = stringArgument('--image-original-reference') ?? 'disabled';
  if (!['disabled', 'enabled'].includes(originalReference) || originalReference === 'enabled' && (imageProvider !== 'gemini' || imageCost === null)) throw new Error('Original reference requires an admitted Gemini image service.');
  const rawBestOf = stringArgument('--image-best-of');
  const imageBestOf = rawBestOf === null ? null : Number(rawBestOf);
  if (imageBestOf !== null && (!Number.isSafeInteger(imageBestOf) || imageBestOf < 1 || imageBestOf > IMAGE_EDIT_BEST_OF_MAX_ARMS)) throw new Error('Invalid --image-best-of value.');
  if (imageBestOf !== null && imageBestOf >= 2 && (imageProvider !== 'gemini' || imageCost === null || originalReference === 'enabled')) throw new Error('Best-of image edit requires an admitted Gemini image service.');
  const allowedEfforts: readonly string[] | null = plannerProvider === 'openai'
    ? ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max']
    : plannerProvider === 'codex-cli'
      ? CODEX_CLI_EFFORTS
      : plannerProvider === 'claude-cli'
        ? CLAUDE_CLI_EFFORTS
        : plannerProvider === 'agy-cli'
          ? AGY_CLI_EFFORTS
          : null;
  const reasoningEffort: Record<string, string> = {};
  for (const route of ['routine', 'repair', 'critic', 'expert-critic']) {
    const value = stringArgument(`--${route}-reasoning-effort`);
    if (value === null) continue;
    if (allowedEfforts === null || !allowedEfforts.includes(value)) {
      throw new Error(`Invalid --${route}-reasoning-effort value for ${plannerProvider}.`);
    }
    reasoningEffort[route] = value;
  }
  const rawTurnTimeoutSec = stringArgument('--planner-turn-timeout-sec');
  const plannerTurnTimeoutSec = rawTurnTimeoutSec === null ? null : Number(rawTurnTimeoutSec);
  if (plannerTurnTimeoutSec !== null && (!cliPlanner || !Number.isSafeInteger(plannerTurnTimeoutSec) || plannerTurnTimeoutSec < GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC || plannerTurnTimeoutSec > GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)) {
    throw new Error(`Invalid --planner-turn-timeout-sec value; requires a CLI planner provider and an integer from ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)} to ${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)}.`);
  }
  const rawServiceTier = stringArgument('--model-service-tier');
  if (rawServiceTier !== null && !(GENERAL_IMAGE_MODEL_SERVICE_TIERS as readonly string[]).includes(rawServiceTier)) throw new Error('Invalid --model-service-tier value; select ' + GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(', ') + '.');
  const modelServiceTier = rawServiceTier === null ? null : rawServiceTier as GeneralImageModelServiceTier;
  const configuration: GeneralImageLauncherBackendConfiguration = {
    ...(Object.keys(reasoningEffort).length ? { reasoningEffort: reasoningEffort as GeneralImageRoutingConfiguration['reasoningEffort'] } : {}),
    plannerProvider, ...(plannerExecutable === null ? {} : { plannerExecutable }), ...(plannerExecutableProfile === null ? {} : { plannerExecutableProfile }), ...(plannerTurnTimeoutSec === null ? {} : { plannerTurnTimeoutSec }), ...(modelServiceTier === null ? {} : { modelServiceTier }), imageProvider, imageCost, ...(imageBestOf !== null && imageBestOf >= 2 ? { imageBestOf } : {}), ...(originalReference === 'enabled' ? { originalReference: true } : {}), model: selectedModel,
    maxRepairCallsPerTask: boundedNumber('--model-repair-calls', 24, 24),
    maxConcurrentModelCalls: boundedNumber('--model-concurrency', 4, 8),
  };
  if (plannerProvider === 'gemini') createGeminiRoutingPolicy(configuration);
  return configuration;
}

/** Only the selected model recipient receives credentials (a CLI planner receives none); image recipients are selected independently. */
export function createGeneralImageLauncherBackend(configuration: GeneralImageLauncherBackendConfiguration, environment: Readonly<{ OPENAI_API_KEY?: string; GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string }>, workerId: string, fetcher?: typeof fetch): GeneralImageWorkerBackend {
  if (configuration.plannerProvider !== 'openai' && configuration.imageProvider === 'openai' && configuration.imageCost !== null) throw new Error('The OpenAI image service needs the OpenAI planner.');
  if (configuration.originalReference && (configuration.imageProvider !== 'gemini' || configuration.imageCost === null)) throw new Error('Original reference requires an admitted Gemini image service.');
  if (configuration.imageBestOf !== undefined && (!Number.isSafeInteger(configuration.imageBestOf) || configuration.imageBestOf < 2 || configuration.imageBestOf > IMAGE_EDIT_BEST_OF_MAX_ARMS || configuration.imageProvider !== 'gemini' || configuration.imageCost === null || configuration.originalReference)) throw new Error('Best-of image edit requires an admitted Gemini image service.');
  const common = { workerId, fetcher, model: configuration.model, reasoningEffort: configuration.reasoningEffort, maxRepairCallsPerTask: configuration.maxRepairCallsPerTask, maxConcurrentModelCalls: configuration.maxConcurrentModelCalls };
  // Apply --planner-model / --routine-model and any explicit per-route --<route>-reasoning-effort overrides to CLI routes.
  const effortConfig = configuration.reasoningEffort;
  const cliRoutes = configuration.model === undefined && effortConfig === undefined
    ? undefined
    : Object.fromEntries((['routine', 'repair', 'critic', 'expert-critic'] as const).flatMap(route => {
        const entry: { model?: string; effort?: string } = {};
        if (configuration.model !== undefined) entry.model = configuration.model;
        const routeEffort = effortConfig?.[route];
        if (routeEffort !== undefined) entry.effort = routeEffort;
        return Object.keys(entry).length > 0 ? [[route, entry]] : [];
      })) as ClaudeCliRouteConfiguration & CodexCliRouteConfiguration & AgyCliRouteConfiguration;
  const approved = configuration.plannerExecutableProfile;
  const turnTimeoutMs = configuration.plannerTurnTimeoutSec === undefined ? undefined : configuration.plannerTurnTimeoutSec * 1000;
  const cli = { workerId, ...(cliRoutes ? { routes: cliRoutes } : {}), ...(turnTimeoutMs === undefined ? {} : { turnTimeoutMs }), maxRepairCallsPerTask: configuration.maxRepairCallsPerTask, maxConcurrentModelCalls: configuration.maxConcurrentModelCalls, onUnavailable: (reason: string) => { process.stderr.write(reason + '\n'); } };
  const planner = configuration.plannerProvider === 'claude-cli'
    ? createClaudeCliGeneralImageProviderBackend({ ...cli, executablePath: configuration.plannerExecutable ?? '', ...(approved ? { executableProfile: { version: 'approved at launch', bytes: approved.bytes, sha256: approved.sha256 } } : {}) })
    : configuration.plannerProvider === 'codex-cli'
    ? createCodexCliGeneralImageProviderBackend({ ...cli, ...(configuration.modelServiceTier ? { serviceTier: configuration.modelServiceTier } : {}), ...(configuration.plannerExecutable ? { executablePath: configuration.plannerExecutable } : {}), ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}) })
    : configuration.plannerProvider === 'agy-cli'
    ? createAgyCliGeneralImageProviderBackend({ ...cli, ...(configuration.plannerExecutable ? { executablePath: configuration.plannerExecutable } : {}), ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}) })
    : configuration.plannerProvider === 'gemini'
    ? createGeminiGeneralImageProviderBackend({ ...common, environment: { GEMINI_API_KEY: environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() } })
    : createGeneralImageProviderBackend({ ...common, environment: { OPENAI_API_KEY: environment.OPENAI_API_KEY }, imageService: configuration.imageProvider === 'openai' && configuration.imageCost !== null ? { maxCostMicrosPerCall: configuration.imageCost } : null });
  if (configuration.imageProvider !== 'gemini' || configuration.imageCost === null) return planner;
  const key = environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() || '';
  const unavailableImageService = { status: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); }, imageEdit: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); } };
  const imageRequestTimeout = turnTimeoutMs !== undefined && turnTimeoutMs > 300_000 ? { requestTimeoutMs: turnTimeoutMs } : {};
  const geminiService = key
    ? (configuration.originalReference
      ? createGeminiOriginalReferenceImageService({ apiKey: key, maxCostMicrosPerCall: configuration.imageCost, fetcher, ...imageRequestTimeout })
      : (() => {
          const base = createGeminiFullFrameImageService({ apiKey: key, maxCostMicrosPerCall: configuration.imageCost, fetcher, imageSize: 'auto', focusWindow: 'auto', allowApprovedReference: true, ...imageRequestTimeout });
          return configuration.imageBestOf !== undefined
            ? createImageEditBestOfService({ arm: base, arms: configuration.imageBestOf, ranker: createGeminiVariantRanker({ apiKey: key, fetcher }) })
            : base;
        })())
    : unavailableImageService;
  return createGeneralImageMixedBackend({ planner, imageService: geminiService });
}
