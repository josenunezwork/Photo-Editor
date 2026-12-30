import { isGeneralImageEngineRestart, type GeneralImageEnginePinSide, type GeneralImageEngineRestart } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageRoutingConfiguration } from './providerRouting';
import { isAbsolute } from 'node:path';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { createClaudeCliGeneralImageProviderBackend, type ClaudeCliRouteConfiguration } from './claudeCliProvider';
import { createCodexCliGeneralImageProviderBackend, type CodexCliRouteConfiguration } from './codexCliProvider';
import {
  AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT,
  createAgyCliGeneralImageProviderBackend,
  type AgyCliRouteConfiguration,
  type AgyCliTurnDiagnostic,
} from './agyCliProvider';
import { AGY_IMAGE_NOMINAL_CEILING_MICROS, createAgyImageService, type AgyImageService } from './agyImageService';
import { createPicturesReport } from './picturesReport';
import { AGY_CLI_EFFORTS } from './agyCliProcess';
import { CLAUDE_CLI_EFFORTS } from './claudeCliProcess';
import { CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_EFFORTS, CODEX_CLI_SERVICE_TIERS, type CodexCliServiceTier } from './codexCliProcess';
import { createGeminiFullFrameImageService, createGeminiInteractions, createGeminiRoutedImageService, GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS, GEMINI_IMAGE_LITE_MODEL, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS } from './geminiImageService';
import { createAnsweredModelGuard } from './answeredModel';
import { createGeminiDirectPicture } from './geminiDirectPicture';
import type { GeminiRegionalMaskMode } from './geminiHardMask';
import { createOpenAIImageService } from './openAIImageService';
import { withPaidResponseArchive } from './paidResponseArchive';
import { createGeneralImageHybridBackend } from './hybridBackend';
import { createGeneralImageMixedBackend, type GeneralImageImageService } from './mixedBackend';
import { createImageProviderFallback } from './imageProviderFallback';
import type { GeneralImageProvider } from '@/lib/automation/generalImage/imageProviderRefusal';
import type { GeneralImageWorkerBackend } from './service';

/** Who answers planner and critic turns: a metered API (a key is read) or a local signed-in CLI (no key is read). */
export const GENERAL_IMAGE_PLANNER_PROVIDERS = ['openai', 'gemini', 'claude-cli', 'codex-cli', 'agy-cli'] as const;
/** The planner (and, unless split, critic) a run uses when none is given (owner, 2026-12-05: agy Gemini 4 Hydrogen low). */
export const GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER = 'agy-cli' satisfies (typeof GENERAL_IMAGE_PLANNER_PROVIDERS)[number];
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
  readonly plannerExecutableProfile?: Readonly<{ bytes: number; sha256: string; versionLine?: string; followsInstall?: true }>;
  /** Optional critic provider for `critic` and `expert-critic` routes; defaults to `plannerProvider` when omitted. */
  readonly criticProvider?: GeneralImagePlannerProvider;
  /** Optional critic model for `critic` and `expert-critic` routes; defaults to `model` when same provider or the critic provider's default otherwise. */
  readonly criticModel?: string;
  /** CLI critics only: the absolute executable path (required when `--critic-provider claude-cli` differs from planner). */
  readonly criticExecutable?: string;
  /** CLI critics only: approved executable profile `<bytes>:<sha256>[:<version line>]` for the critic CLI. */
  readonly criticExecutableProfile?: Readonly<{ bytes: number; sha256: string; versionLine?: string; followsInstall?: true }>;
  /** Sides whose fixed pin the saved settings can drop on their own (see acceptInstalledSides); set by the engine launcher. */
  readonly acceptInstalled?: readonly GeneralImageEnginePinSide[];
  /** CLI planners/critics only: upper bound in seconds for a single planner/critic turn (default 300, range 10..900). */
  readonly plannerTurnTimeoutSec?: number;
  /** Planner/critic service tier (default: 'fast'). */
  readonly modelServiceTier?: GeneralImageModelServiceTier;
  readonly imageProvider: GeneralImageProvider;
  readonly imageProviders?: readonly GeneralImageProvider[];
  /** The agy that makes images, when the run's planner or critic does not name it: an absolute path, and the build approved for this run. */
  readonly agyImageExecutable?: string;
  /** The desktop app's file with the person's choice of what makes pictures, read again before every agy picture. */
  readonly agyImageChoiceFile?: string;
  readonly agyImageExecutableProfile?: Readonly<{ bytes: number; sha256: string; versionLine?: string; followsInstall?: true }>;
  readonly imageCost: number | null;
  /**
   * Gemini image model routing. 'nano-banana-3' (default, owner 2026-12-08) sends every call to Nano Banana 3;
   * 'nano-banana-2.1' keeps a saved configuration on the previous default. 'lite-first' (opt-in) sends routine 1K
   * regional removals, clean plates and harmonising to Nano Banana 2 Lite first and everything else, plus the one retry,
   * to the default. Live A/B 2026-12-06 (lane igwire): Lite was ~40% faster but its truth error on planted marks was
   * higher in every run (5.0-7.3 vs 3.9-4.5 MAE against 2.1), so Lite stays opt-in until a prompt or blend change closes that gap.
   */
  readonly geminiImageModel?: 'lite-first' | 'nano-banana-3' | 'nano-banana-2.1';
  /** Nano Banana 3 regional request shape (see GeminiImageServiceOptions.regionalMask); omitted = the service default. */
  readonly geminiRegionalMask?: GeminiRegionalMaskMode;
  readonly model?: string;
  readonly operationPlanEffort?: 'low' | 'medium';
  readonly reasoningEffort?: GeneralImageRoutingConfiguration['reasoningEffort'];
  readonly maxRepairCallsPerTask: number;
  readonly maxConcurrentModelCalls: number;
}

export function parseImageProviderOrder(value: string): readonly GeneralImageProvider[] {
  const providers = value.split(',').map(provider => provider.trim());
  if (!providers.every(provider => provider === 'openai' || provider === 'gemini' || provider === 'agy') || new Set(providers).size !== providers.length) {
    throw new Error('Invalid --image-providers value. List gemini, openai and agy in order, without duplicates.');
  }
  return Object.freeze(providers);
}

function allowedReasoningEffortsFor(provider: GeneralImagePlannerProvider): readonly string[] | null {
  if (provider === 'openai') return ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (provider === 'codex-cli') return CODEX_CLI_EFFORTS;
  if (provider === 'claude-cli') return CLAUDE_CLI_EFFORTS;
  if (provider === 'agy-cli') return AGY_CLI_EFFORTS;
  return null;
}

/** Put before a profile the launcher read from the installed build at this start, as opposed to one fixed in the settings. */
export const FOLLOWS_INSTALL_PREFIX = 'installed:';

/**
 * What a copied start or restart command does with settings typed for this start; the service sends it with every
 * problem. `--restart-settings` is `none` or `carry=<…>;omits=<…>`, from the engine launcher (restartFlags). The raw worker
 * reads no settings file, so a start with the saved ones could be any engine.
 */
export function generalImageLauncherRestart(args: readonly string[]): GeneralImageEngineRestart {
  const at = args.indexOf('--restart-settings'), raw = at < 0 ? null : args[at + 1] ?? '';
  if (raw === null) return { omits: 'models' };
  const match = /^(?:none|(?=.)(?:carry=([^;=]+))?;?(?:omits=([^;=]+))?)$/.exec(raw);
  const value = match ? { ...(match[1] ? { carry: match[1] } : {}), ...(match[2] ? { omits: match[2] } : {}) } : null;
  if (!value || !isGeneralImageEngineRestart(value)) throw new Error('Invalid --restart-settings value.');
  return value;
}

function parseExecutableProfile(
  rawProfile: string | null,
  provider: GeneralImagePlannerProvider,
  flagName: string,
): Readonly<{ bytes: number; sha256: string; versionLine?: string; followsInstall?: true }> | null {
  if (rawProfile === null) return null;
  const cliProvider = generalImagePlannerUsesCli(provider);
  const followsInstall = rawProfile.startsWith(FOLLOWS_INSTALL_PREFIX);
  const profileMatch = /^([1-9]\d{0,11}):([a-f0-9]{64})(?::([\x20-\x7e]{1,80}))?$/.exec(followsInstall ? rawProfile.slice(FOLLOWS_INSTALL_PREFIX.length) : rawProfile);
  const needsVersionLine = provider === 'codex-cli' || provider === 'agy-cli';
  if (!cliProvider || !profileMatch || needsVersionLine !== (profileMatch[3] !== undefined)) {
    throw new Error(`${flagName} takes <bytes>:<sha256> for claude-cli and <bytes>:<sha256>:<version line> for codex-cli and agy-cli.`);
  }
  return { bytes: Number(profileMatch[1]), sha256: profileMatch[2]!, ...(profileMatch[3] === undefined ? {} : { versionLine: profileMatch[3] }), ...(followsInstall ? { followsInstall: true as const } : {}) };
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
  const plannerProvider = (stringArgument('--planner-provider') ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER) as GeneralImagePlannerProvider;
  if (!GENERAL_IMAGE_PLANNER_PROVIDERS.includes(plannerProvider)) throw new Error('Invalid --planner-provider value; select ' + GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ') + '.');
  const cliPlanner = generalImagePlannerUsesCli(plannerProvider);
  const plannerExecutable = stringArgument('--planner-executable');
  if (plannerExecutable !== null && (!cliPlanner || !isAbsolute(plannerExecutable))) throw new Error('--planner-executable needs an absolute path and a CLI planner provider.');
  if (plannerProvider === 'claude-cli' && plannerExecutable === null) throw new Error('--planner-provider claude-cli needs --planner-executable.');
  const plannerExecutableProfile = parseExecutableProfile(stringArgument('--planner-executable-profile'), plannerProvider, '--planner-executable-profile');
  const rawCriticProvider = stringArgument('--critic-provider');
  if (rawCriticProvider !== null && !GENERAL_IMAGE_PLANNER_PROVIDERS.includes(rawCriticProvider as GeneralImagePlannerProvider)) {
    throw new Error('Invalid --critic-provider value; select ' + GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ') + '.');
  }
  const criticProvider = rawCriticProvider === null ? undefined : rawCriticProvider as GeneralImagePlannerProvider;
  const effectiveCriticProvider = criticProvider ?? plannerProvider;
  const cliCritic = generalImagePlannerUsesCli(effectiveCriticProvider);
  const criticExecutable = stringArgument('--critic-executable');
  if (criticExecutable !== null && (!cliCritic || !isAbsolute(criticExecutable))) throw new Error('--critic-executable needs an absolute path and a CLI critic provider.');
  if (effectiveCriticProvider === 'claude-cli' && effectiveCriticProvider !== plannerProvider && criticExecutable === null) throw new Error('--critic-provider claude-cli needs --critic-executable.');
  const criticExecutableProfile = parseExecutableProfile(stringArgument('--critic-executable-profile'), effectiveCriticProvider, '--critic-executable-profile');
  const rawAcceptInstalled = stringArgument('--accept-installed');
  const acceptInstalled = rawAcceptInstalled === null ? undefined : rawAcceptInstalled.split(',') as GeneralImageEnginePinSide[];
  if (acceptInstalled && !acceptInstalled.every(side => side === 'planner' || side === 'critic')) throw new Error('--accept-installed takes planner, critic or both.');
  const plannerModel = stringArgument('--planner-model');
  const routineModel = stringArgument('--routine-model');
  if (plannerModel !== null && routineModel !== null && plannerModel !== routineModel) throw new Error('Cannot set both --planner-model and --routine-model to different values.');
  const selectedModel = plannerModel ?? routineModel ?? undefined;
  const criticModel = stringArgument('--critic-model') ?? undefined;
  const singleImageProvider = stringArgument('--image-provider');
  const rawImageProviders = stringArgument('--image-providers');
  if (singleImageProvider !== null && rawImageProviders !== null) throw new Error('Choose --image-provider or --image-providers.');
  const imageServiceDisabled = singleImageProvider === 'none';
  const imageProviders = rawImageProviders === null ? undefined : parseImageProviderOrder(rawImageProviders);
  const imageProvider = imageServiceDisabled ? 'openai' : (imageProviders?.[0] ?? singleImageProvider ?? 'openai');
  if (imageProvider !== 'openai' && imageProvider !== 'gemini' && imageProvider !== 'agy') throw new Error('Invalid --image-provider value.');
  const agyImageExecutable = stringArgument('--agy-image-executable');
  if (agyImageExecutable !== null && (imageServiceDisabled || !(imageProviders ?? [imageProvider]).includes('agy') || !isAbsolute(agyImageExecutable))) throw new Error('--agy-image-executable needs an absolute path and agy as an image provider.');
  const agyImageChoiceFile = stringArgument('--agy-image-choice-file');
  if (agyImageChoiceFile !== null && (imageServiceDisabled || !(imageProviders ?? [imageProvider]).includes('agy') || !isAbsolute(agyImageChoiceFile))) throw new Error('--agy-image-choice-file needs an absolute path and agy as an image provider.');
  const agyImageExecutableProfile = agyImageExecutable === null ? null : parseExecutableProfile(stringArgument('--agy-image-executable-profile'), 'agy-cli', '--agy-image-executable-profile');
  const rawCost = stringArgument('--image-cost-micros');
  // agy has no price here, so agy alone is on without a price, and a saved price for another provider does not apply to it.
  const agyOnly = !imageServiceDisabled && (imageProviders ?? [imageProvider]).every(provider => provider === 'agy');
  const imageCost = agyOnly ? AGY_IMAGE_NOMINAL_CEILING_MICROS : rawCost === null ? null : Number(rawCost);
  if (imageServiceDisabled && imageCost !== null) throw new Error('Cannot set --image-cost-micros when --image-provider none is selected.');
  if (imageCost !== null && (!Number.isSafeInteger(imageCost) || imageCost < 1 || imageCost > 100_000_000 || (imageProviders ?? [imageProvider]).includes('gemini') && imageCost < GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS)) throw new Error('Invalid --image-cost-micros value.');
  if (plannerProvider !== 'openai' && imageCost !== null && singleImageProvider === null && imageProviders === undefined) throw new Error('Select --image-provider openai, gemini or agy explicitly when enabling image edits with this planner.');
  for (const retired of ['--image-best-of', '--image-original-reference']) if (args.includes(retired)) throw new Error(retired + ' was retired; the Gemini image service no longer supports it.');
  const geminiImageModel = stringArgument('--gemini-image-model') ?? 'nano-banana-3';
  if (geminiImageModel !== 'lite-first' && geminiImageModel !== 'nano-banana-3' && geminiImageModel !== 'nano-banana-2.1') throw new Error('Invalid --gemini-image-model value; select nano-banana-3, nano-banana-2.1 or lite-first.');
  const geminiRegionalMask = stringArgument('--gemini-regional-mask');
  if (geminiRegionalMask !== null && geminiRegionalMask !== 'envelope' && geminiRegionalMask !== 'hard-mask' && geminiRegionalMask !== 'auto') throw new Error('Invalid --gemini-regional-mask value; select envelope, hard-mask or auto.');
  const operationPlanEffort = stringArgument('--operation-plan-reasoning-effort');
  if (operationPlanEffort !== null && (plannerProvider !== 'codex-cli' || operationPlanEffort !== 'low' && operationPlanEffort !== 'medium')) {
    throw new Error('Operation plan effort requires a Codex CLI planner and low or medium effort.');
  }
  const reasoningEffort: Record<string, string> = {};
  for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) {
    const value = stringArgument(`--${route}-reasoning-effort`);
    if (value === null) continue;
    const routeProvider = route === 'critic' || route === 'expert-critic' ? effectiveCriticProvider : plannerProvider;
    const allowedEfforts = allowedReasoningEffortsFor(routeProvider);
    if (allowedEfforts === null || !allowedEfforts.includes(value)) {
      throw new Error(`Invalid --${route}-reasoning-effort value for ${routeProvider}.`);
    }
    reasoningEffort[route] = value;
  }
  const rawTurnTimeoutSec = stringArgument('--planner-turn-timeout-sec');
  const plannerTurnTimeoutSec = rawTurnTimeoutSec === null ? null : Number(rawTurnTimeoutSec);
  if (plannerTurnTimeoutSec !== null && ((!cliPlanner && !cliCritic) || !Number.isSafeInteger(plannerTurnTimeoutSec) || plannerTurnTimeoutSec < GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC || plannerTurnTimeoutSec > GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)) {
    throw new Error(`Invalid --planner-turn-timeout-sec value; requires a CLI planner or critic provider and an integer from ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)} to ${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)}.`);
  }
  const rawServiceTier = stringArgument('--model-service-tier');
  if (rawServiceTier !== null && !(GENERAL_IMAGE_MODEL_SERVICE_TIERS as readonly string[]).includes(rawServiceTier)) throw new Error('Invalid --model-service-tier value; select ' + GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(', ') + '.');
  const modelServiceTier = rawServiceTier === null ? null : rawServiceTier as GeneralImageModelServiceTier;
  const maxRepairCallsPerTask = boundedNumber('--model-repair-calls', 24, 24);
  const maxConcurrentModelCalls = boundedNumber('--model-concurrency', 4, 8);
  const configuration: GeneralImageLauncherBackendConfiguration = {
    ...(Object.keys(reasoningEffort).length ? { reasoningEffort: reasoningEffort as GeneralImageRoutingConfiguration['reasoningEffort'] } : {}),
    plannerProvider,
    ...(operationPlanEffort === null ? {} : { operationPlanEffort }),
    ...(plannerExecutable === null ? {} : { plannerExecutable }),
    ...(plannerExecutableProfile === null ? {} : { plannerExecutableProfile }),
    ...(criticProvider === undefined ? {} : { criticProvider }),
    ...(criticModel === undefined ? {} : { criticModel }),
    ...(criticExecutable === null ? {} : { criticExecutable }),
    ...(criticExecutableProfile === null ? {} : { criticExecutableProfile }),
    ...(acceptInstalled ? { acceptInstalled } : {}),
    ...(plannerTurnTimeoutSec === null ? {} : { plannerTurnTimeoutSec }),
    ...(modelServiceTier === null ? {} : { modelServiceTier }),
    imageProvider,
    ...(imageProviders ? { imageProviders } : {}),
    ...(agyImageExecutable === null ? {} : { agyImageExecutable }),
    ...(agyImageChoiceFile === null ? {} : { agyImageChoiceFile }),
    ...(agyImageExecutableProfile === null ? {} : { agyImageExecutableProfile }),
    imageCost,
    ...(geminiImageModel === 'lite-first' || geminiImageModel === 'nano-banana-2.1' ? { geminiImageModel } : {}),
    ...(geminiRegionalMask === null ? {} : { geminiRegionalMask }),
    model: selectedModel,
    maxRepairCallsPerTask,
    maxConcurrentModelCalls,
  };
  if (plannerProvider === 'gemini') {
    createGeminiRoutingPolicy({
      model: selectedModel,
      ...(effectiveCriticProvider === 'gemini' && criticModel !== undefined ? { criticModel, expertCriticModel: criticModel } : {}),
      maxRepairCallsPerTask,
      maxConcurrentModelCalls,
    });
  }
  if (effectiveCriticProvider === 'gemini' && effectiveCriticProvider !== plannerProvider) {
    createGeminiRoutingPolicy({
      ...(criticModel !== undefined ? { model: criticModel, repairModel: criticModel, criticModel, expertCriticModel: criticModel } : {}),
      maxRepairCallsPerTask,
      maxConcurrentModelCalls,
    });
  }
  return configuration;
}

function buildCliRoutes(options: Readonly<{
  readonly plannerModel?: string;
  readonly criticModel?: string;
  readonly reasoningEffort?: GeneralImageRoutingConfiguration['reasoningEffort'];
}>): (ClaudeCliRouteConfiguration & CodexCliRouteConfiguration & AgyCliRouteConfiguration) | undefined {
  const { plannerModel, criticModel, reasoningEffort } = options;
  if (plannerModel === undefined && criticModel === undefined && reasoningEffort === undefined) return undefined;
  const entries = (['routine', 'repair', 'critic', 'expert-critic'] as const).flatMap(route => {
    const entry: { model?: string; effort?: string } = {};
    const routeModel = route === 'critic' || route === 'expert-critic' ? criticModel : plannerModel;
    if (routeModel !== undefined) entry.model = routeModel;
    const routeEffort = reasoningEffort?.[route];
    if (routeEffort !== undefined) entry.effort = routeEffort;
    return Object.keys(entry).length > 0 ? [[route, entry]] : [];
  });
  return entries.length > 0
    ? Object.fromEntries(entries) as ClaudeCliRouteConfiguration & CodexCliRouteConfiguration & AgyCliRouteConfiguration
    : undefined;
}

function createSingleModelBackend(options: Readonly<{
  readonly provider: GeneralImagePlannerProvider;
  readonly environment: Readonly<{ OPENAI_API_KEY?: string; GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string }>;
  readonly workerId: string;
  readonly fetcher?: typeof fetch;
  readonly plannerModel?: string;
  readonly criticModel?: string;
  readonly operationPlanEffort?: 'low' | 'medium';
  readonly reasoningEffort?: GeneralImageRoutingConfiguration['reasoningEffort'];
  readonly executable?: string;
  readonly executableProfile?: Readonly<{ bytes: number; sha256: string; versionLine?: string; followsInstall?: true }>;
  readonly pinSide?: GeneralImageEnginePinSide;
  readonly modelServiceTier?: GeneralImageModelServiceTier;
  readonly turnTimeoutMs?: number;
  readonly maxRepairCallsPerTask: number;
  readonly maxConcurrentModelCalls: number;
  readonly onAgyDiagnostic?: (diagnostic: AgyCliTurnDiagnostic) => unknown;
}>): GeneralImageWorkerBackend {
  const cliRoutes = buildCliRoutes({
    plannerModel: options.plannerModel,
    criticModel: options.criticModel,
    reasoningEffort: options.reasoningEffort,
  });
  const approved = options.executableProfile;
  const cli = {
    workerId: options.workerId,
    ...(cliRoutes ? { routes: cliRoutes } : {}),
    ...(options.turnTimeoutMs === undefined ? {} : { turnTimeoutMs: options.turnTimeoutMs }),
    maxRepairCallsPerTask: options.maxRepairCallsPerTask,
    maxConcurrentModelCalls: options.maxConcurrentModelCalls,
    onUnavailable: (reason: string) => { process.stderr.write(reason + '\n'); },
  };
  if (options.provider === 'claude-cli') {
    return createClaudeCliGeneralImageProviderBackend({
      ...cli,
      executablePath: options.executable ?? '',
      ...(approved ? { executableProfile: { version: 'approved at launch', bytes: approved.bytes, sha256: approved.sha256 } } : {}),
      ...(approved?.followsInstall ? { profileFollowsInstall: true } : {}),
    });
  }
  if (options.provider === 'codex-cli') {
    return createCodexCliGeneralImageProviderBackend({
      ...cli,
      operationPlanEffort: options.operationPlanEffort,
      onDiagnostic: ({ appServerFailures }) => {
        for (const { failure, protocolFailure, dispatched } of appServerFailures) {
          process.stderr.write(`Codex app-server attempt failed ${JSON.stringify({ failure, protocolFailure, dispatched })}\n`);
        }
      },
      ...(options.modelServiceTier ? { serviceTier: options.modelServiceTier } : {}),
      ...(options.executable ? { executablePath: options.executable } : {}),
      ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}),
    });
  }
  if (options.provider === 'agy-cli') {
    return createAgyCliGeneralImageProviderBackend({
      ...cli,
      ...(options.onAgyDiagnostic ? { onDiagnostic: options.onAgyDiagnostic } : {}),
      ...(approved?.followsInstall ? { profileFollowsInstall: true } : {}),
      ...(options.pinSide ? { pinSide: options.pinSide } : {}),
      ...(options.executable ? { executablePath: options.executable } : {}),
      ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}),
    });
  }
  if (options.provider === 'gemini') {
    return createGeminiGeneralImageProviderBackend({
      workerId: options.workerId,
      fetcher: options.fetcher,
      model: options.plannerModel,
      ...(options.criticModel !== undefined ? { criticModel: options.criticModel, expertCriticModel: options.criticModel } : {}),
      maxRepairCallsPerTask: options.maxRepairCallsPerTask,
      maxConcurrentModelCalls: options.maxConcurrentModelCalls,
      environment: { GEMINI_API_KEY: options.environment.GEMINI_API_KEY?.trim() || options.environment.GOOGLE_API_KEY?.trim() },
    });
  }
  return createGeneralImageProviderBackend({
    workerId: options.workerId,
    fetcher: options.fetcher,
    model: options.plannerModel,
    ...(options.criticModel !== undefined ? { criticModel: options.criticModel } : {}),
    reasoningEffort: options.reasoningEffort,
    maxRepairCallsPerTask: options.maxRepairCallsPerTask,
    maxConcurrentModelCalls: options.maxConcurrentModelCalls,
    environment: { OPENAI_API_KEY: options.environment.OPENAI_API_KEY },
  });
}

/** Only the selected model recipient(s) receive credentials (a CLI provider receives none); image recipients are selected independently. */
export function createGeneralImageLauncherBackend(configuration: GeneralImageLauncherBackendConfiguration, environment: Readonly<{ OPENAI_API_KEY?: string; GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string; GENERAL_IMAGE_EVAL_PAID_ARCHIVE?: string }>, workerId: string, fetcher?: typeof fetch, hooks: Readonly<{ onAgyDiagnostic?: (diagnostic: AgyCliTurnDiagnostic) => unknown }> = {}): GeneralImageWorkerBackend {
  const onAgyDiagnostic = hooks.onAgyDiagnostic ? { onAgyDiagnostic: hooks.onAgyDiagnostic } : {};
  const turnTimeoutMs = configuration.plannerTurnTimeoutSec === undefined ? undefined : configuration.plannerTurnTimeoutSec * 1000;
  const effectiveCriticProvider = configuration.criticProvider ?? configuration.plannerProvider;
  const isHybrid = effectiveCriticProvider !== configuration.plannerProvider;
  const pinSide = (side: GeneralImageEnginePinSide) => configuration.acceptInstalled?.includes(side) ? { pinSide: side } : {};
  let modelBackend: GeneralImageWorkerBackend;
  const agyCriticProviderCap = configuration.criticProvider === 'agy-cli';
  if (!isHybrid) {
    const singleEfforts: GeneralImageRoutingConfiguration['reasoningEffort'] = agyCriticProviderCap
      ? { ...configuration.reasoningEffort, 'expert-critic': AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT }
      : configuration.reasoningEffort;
    modelBackend = createSingleModelBackend({
      provider: configuration.plannerProvider,
      environment,
      workerId,
      fetcher,
      plannerModel: configuration.model,
      criticModel: configuration.criticModel ?? configuration.model,
      reasoningEffort: singleEfforts,
      operationPlanEffort: configuration.operationPlanEffort,
      executable: configuration.plannerExecutable,
      executableProfile: configuration.plannerExecutableProfile,
      ...pinSide('planner'),
      modelServiceTier: configuration.modelServiceTier,
      turnTimeoutMs,
      maxRepairCallsPerTask: configuration.maxRepairCallsPerTask,
      maxConcurrentModelCalls: configuration.maxConcurrentModelCalls,
      ...onAgyDiagnostic,
    });
  } else {
    const plannerEfforts = configuration.reasoningEffort
      ? Object.fromEntries((['routine', 'repair'] as const).flatMap(route =>
          configuration.reasoningEffort?.[route] !== undefined ? [[route, configuration.reasoningEffort[route]]] : [],
        )) as GeneralImageRoutingConfiguration['reasoningEffort']
      : undefined;
    const rawCriticEfforts = configuration.reasoningEffort
      ? Object.fromEntries((['critic', 'expert-critic'] as const).flatMap(route =>
          configuration.reasoningEffort?.[route] !== undefined ? [[route, configuration.reasoningEffort[route]]] : [],
        )) as GeneralImageRoutingConfiguration['reasoningEffort']
      : undefined;
    const criticEfforts: GeneralImageRoutingConfiguration['reasoningEffort'] = agyCriticProviderCap
      ? { ...rawCriticEfforts, 'expert-critic': AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT }
      : rawCriticEfforts;
    const planner = createSingleModelBackend({
      provider: configuration.plannerProvider,
      environment,
      workerId,
      fetcher,
      plannerModel: configuration.model,
      criticModel: configuration.model,
      reasoningEffort: plannerEfforts && Object.keys(plannerEfforts).length > 0 ? plannerEfforts : undefined,
      operationPlanEffort: configuration.operationPlanEffort,
      executable: configuration.plannerExecutable,
      executableProfile: configuration.plannerExecutableProfile,
      ...pinSide('planner'),
      modelServiceTier: configuration.modelServiceTier,
      turnTimeoutMs,
      maxRepairCallsPerTask: configuration.maxRepairCallsPerTask,
      maxConcurrentModelCalls: configuration.maxConcurrentModelCalls,
      ...onAgyDiagnostic,
    });
    const critic = createSingleModelBackend({
      provider: effectiveCriticProvider,
      environment,
      workerId,
      fetcher,
      plannerModel: configuration.criticModel,
      criticModel: configuration.criticModel,
      reasoningEffort: criticEfforts && Object.keys(criticEfforts).length > 0 ? criticEfforts : undefined,
      executable: configuration.criticExecutable,
      executableProfile: configuration.criticExecutableProfile,
      ...pinSide('critic'),
      modelServiceTier: configuration.modelServiceTier,
      turnTimeoutMs,
      maxRepairCallsPerTask: configuration.maxRepairCallsPerTask,
      maxConcurrentModelCalls: configuration.maxConcurrentModelCalls,
      ...onAgyDiagnostic,
    });
    modelBackend = createGeneralImageHybridBackend({ planner, critic });
  }
  const imageCost = configuration.imageCost;
  if (imageCost === null) return { ...modelBackend, picturesInUse: createPicturesReport([]) };
  let agyImages = null as AgyImageService | null;
  const held: Record<GeneralImageProvider, () => Promise<boolean>> = {
    openai: async () => (environment.OPENAI_API_KEY ?? '').trim() !== '',
    gemini: async () => (environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() || '') !== '',
    agy: async () => await agyImages?.usable() ?? false,
  };
  const picturesInUse = createPicturesReport((configuration.imageProviders ?? [configuration.imageProvider]).map(provider => ({ provider, usable: held[provider] })));
  const imageRequestTimeout = turnTimeoutMs !== undefined && turnTimeoutMs > 300_000 ? { requestTimeoutMs: turnTimeoutMs } : {};
  let newerImageModel = null as string | null;
  const newerGeminiImageModel = () => newerImageModel;
  const createService = (provider: GeneralImageProvider): GeneralImageImageService => {
    const common = { maxCostMicrosPerCall: imageCost, fetcher, ...imageRequestTimeout };
    const archive = (service: GeneralImageImageService) => withPaidResponseArchive(service, environment.GENERAL_IMAGE_EVAL_PAID_ARCHIVE, provider);
    if (provider === 'agy') {
      // The image setting, else the run's agy planner (or critic), names the build and its approval; a run without one uses the planner's reviewed pin, whose version makes no pictures.
      const [executable, profile] = configuration.agyImageExecutable !== undefined ? [configuration.agyImageExecutable, configuration.agyImageExecutableProfile]
        : configuration.plannerProvider === 'agy-cli' ? [configuration.plannerExecutable, configuration.plannerExecutableProfile]
        : effectiveCriticProvider === 'agy-cli' ? [configuration.criticExecutable, configuration.criticExecutableProfile] : [];
      agyImages = createAgyImageService({
        ...(executable ? { executablePath: executable } : {}),
        ...(profile ? { executableProfile: { version: 'approved at launch', versionLine: profile.versionLine ?? '', bytes: profile.bytes, sha256: profile.sha256 } } : {}),
        ...(configuration.agyImageChoiceFile === undefined ? {} : { choiceFile: configuration.agyImageChoiceFile }),
        onUnavailable: reason => { process.stderr.write(`Image service: ${reason}\n`); },
      });
      return archive(agyImages);
    }
    if (provider === 'openai') return archive(createOpenAIImageService({ ...common, apiKey: environment.OPENAI_API_KEY ?? '', allowApprovedReferences: true }));
    const key = environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() || '';
    if (!key) {
      const unavailable = async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); };
      return { status: unavailable, imageEdit: unavailable };
    }
    const structuralModel = configuration.geminiImageModel === 'nano-banana-2.1' ? { model: GEMINI_IMAGE_NANO_BANANA_2_1_MODEL } : {};
    const regionalMask = configuration.geminiRegionalMask ? { regionalMask: configuration.geminiRegionalMask } : {};
    const answered = createAnsweredModelGuard();
    const full = createGeminiFullFrameImageService({ ...common, ...structuralModel, ...regionalMask, apiKey: key, answered, onNewerModel: newer => { newerImageModel = newer; }, imageSize: 'auto', focusWindow: 'auto', allowApprovedReference: true });
    // A direct picture is priced and shaped for the default model alone; the Lite-first routing below does not pass it on.
    const base = archive({ ...full, ...(configuration.geminiImageModel === 'nano-banana-2.1' ? {} : { directPicture: createGeminiDirectPicture({ google: createGeminiInteractions(key, fetcher), answered }) }) });
    // Opt-in Lite-first routing keeps the default's identity and ceiling; a ceiling below Lite's floor keeps every call on the default.
    if (configuration.geminiImageModel !== 'lite-first' || imageCost < GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS) return base;
    const routine = archive(createGeminiFullFrameImageService({ ...common, apiKey: key, model: GEMINI_IMAGE_LITE_MODEL, imageSize: '1K', focusWindow: 'auto', allowApprovedReference: false }));
    return createGeminiRoutedImageService({ routine, structural: base });
  };
  if (configuration.imageProviders) {
    const fallback = createImageProviderFallback(configuration.imageProviders, createService);
    return createGeneralImageMixedBackend({ planner: modelBackend, imageService: fallback.service, providerRefusal: fallback.refusal, newerGeminiImageModel, picturesInUse });
  }
  return createGeneralImageMixedBackend({ planner: modelBackend, imageService: createService(configuration.imageProvider), newerGeminiImageModel, picturesInUse });
}
