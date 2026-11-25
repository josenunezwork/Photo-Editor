import { runWorkerRaster } from './computePool';
/**
 * Pinned Antigravity CLI (`agy`) planner/critic backend: the same status/propose surface as the Codex and Claude CLI
 * backends, served by the local signed-in `agy acp --stdio` server. Turns cost metered ledgers nothing ($0 estimate).
 */
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GEMINI_4_CARBON_MODEL } from '@/lib/automation/provider/providerDefaults';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelReceipt,
  type GeneralImageModelRequest,
  type GeneralImageModelRoute,
  type GeneralImageModelRoutingPolicy,
  type GeneralImageModelUsage,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageProviderBackend } from './provider';
import { ImageServiceFailure } from './imageServiceFailure';
import { createPlannerRoutingPolicy, matchesProviderRoutingPolicy } from './policyIdentity';
import { PlannerExecutableProfileError } from './claudeCliProcess';
import { formatInvalidJsonRetryMessage, formatInvalidProposalRetryMessage } from './cliPlannerRetry';
import {
  AGY_CLI_DEFAULT_MODEL,
  admitAgyStream,
  countSupersededAgySessionImages,
  initialAgySessionPromptState,
  projectAgyRequest,
  projectAgySessionContinuation,
  type AgyCliStreamDiagnostic,
  type AgyPromptBlock,
  type AgySessionPromptState,
} from './agyCliProtocol';
import {
  AGY_CLI_DEFAULT_EXECUTABLE,
  AGY_CLI_EFFORTS,
  AGY_CLI_INACTIVITY_TIMEOUT_MS,
  AGY_CLI_PROFILE,
  AgyCliCleanupUncertainError,
  createAgyAcpWarmRunner,
  verifyAgyExecutable,
  type AgyCliEffort,
  type AgyCliExecutableProfile,
  type AgyProcessReceipt,
  type AgyProcessResult,
  type VerifiedClaudeExecutable,
} from './agyCliProcess';
export { AGY_CLI_INACTIVITY_TIMEOUT_MS } from './agyCliProcess';

export const AGY_CLI_PLANNER_PROVIDER = 'agy-cli' as const;
export const AGY_CLI_NOT_SIGNED_IN = 'The Antigravity CLI (agy) is not signed in, so every planner and critic turn is refused. Run agy once, sign in, then start the task again.';
export const AGY_CLI_USAGE_LIMIT = 'The Antigravity CLI (agy) has reached its usage or quota limit, so every planner and critic turn is refused. Check your quota or choose another --planner-provider.';
export const AGY_CLI_PLANNER_ADAPTER_REVISION = 'agy-cli-acp-v1' as const;
/** Default shorter per-turn deadline for planner repair turns on agy-cli (still bounded by turnTimeoutMs when lower). */
export const AGY_CLI_REPAIR_TURN_TIMEOUT_MS = 240_000;
/** Real Gemini 4 context and output limits for subscription ACP turns; metered providers keep their own smaller caps. */
export const AGY_CLI_PLANNER_MAX_INPUT = 1_048_576;
export const AGY_CLI_PLANNER_MAX_OUTPUT = 65_536;
/** Subscription turns reserve a nominal ceiling only so shared receipt admission (reservedMicros > 0) holds; nothing is charged. */
export const AGY_CLI_NOMINAL_CEILING_MICROS = 1000;
/**
 * Bounds before rotating a warm ACP session to a fresh session so append-only history never snowballs:
 * - Default context cap (250k tokens) keeps existing warm sessions intact until the next batched score validates tighter caps.
 * - Opt-in compact rotation (90k tokens or 2 superseded preview images) prunes replaced candidate previews and retired region
 *   overlays from warm planner sessions while keeping adjacent turns and critic inspect->verdict pairs warm.
 */
export const AGY_CLI_MAX_TURNS_PER_SESSION = 24;
export const AGY_CLI_DEFAULT_MAX_SESSION_CONTEXT_TOKENS = 250_000;
export const AGY_CLI_MAX_SESSION_CONTEXT_TOKENS = 90_000;
export const AGY_CLI_MAX_SUPERSEDED_SESSION_IMAGES = 2;
const ROUTES: readonly GeneralImageModelRoute[] = ['routine', 'repair', 'critic', 'expert-critic'];
const MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{1,80}$/;

/** Planner and routine critic routes use low effort; only expert-critic uses medium effort, matching Codex and Claude. */
export const AGY_CLI_ROUTE_DEFAULTS: Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: AgyCliEffort }>>> = Object.freeze({
  routine: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  repair: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  critic: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  'expert-critic': Object.freeze({ model: 'gemini-4-neon-medium', effort: 'medium' }),
});
/** Expert-critic effort cap when agy-cli is configured as the critic provider (medium latency is ~3x low with no pass lift). */
export const AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT: AgyCliEffort = 'low';

/** Known effort-variant model families ordered from lowest to highest supported effort. */
const AGY_FAMILY_EFFORTS: Readonly<Record<string, readonly AgyCliEffort[]>> = Object.freeze({
  'gemini-4-neon': Object.freeze(['low', 'medium', 'high', 'xhigh'] as const),
  [GEMINI_4_CARBON_MODEL]: Object.freeze(['low', 'medium', 'high'] as const),
  'gemini-4-argon': Object.freeze(['medium', 'high'] as const),
  'gemini-4-hydrogen': Object.freeze(['low', 'medium', 'high', 'xhigh'] as const),
  'gemini-3.8-flash': Object.freeze(['low', 'medium', 'high'] as const),
  'claude-opus-5-5': Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'] as const),
  'claude-sonnet-5-5': Object.freeze(['low', 'medium', 'high'] as const),
  'gpt-oss-120b': Object.freeze(['medium'] as const),
});

export type AgyCliRouteConfiguration = Readonly<Partial<Record<GeneralImageModelRoute, Readonly<{ model?: string; effort?: AgyCliEffort }>>>>;

export interface AgyCliTurnDiagnostic {
  readonly version: 1;
  readonly taskId: string;
  readonly route: GeneralImageModelRoute;
  readonly model: string;
  readonly effort: AgyCliEffort;
  readonly stage: 'configuration' | 'process' | 'admission' | 'validated';
  readonly process: AgyProcessReceipt | null;
  readonly stream: AgyCliStreamDiagnostic | null;
  readonly usage: GeneralImageModelUsage | null;
  readonly sessionReused: boolean;
  readonly chargedMicros: 0;
  readonly delivery: 'refused' | 'pending';
}

export interface AgyCliGeneralImageProviderOptions {
  /** Absolute path to the `agy` CLI; its realpath must match executableProfile (default: AGY_CLI_PROFILE). */
  readonly executablePath?: string;
  readonly workerId: string;
  readonly routes?: AgyCliRouteConfiguration;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
  /** Per-route nominal reservation in micros (default 1000); receipts settle at 0. */
  readonly nominalCeilingMicros?: number;
  /** Upper bound on one CLI turn, further capped by the caller's deadlineAt (default 300 s). */
  readonly turnTimeoutMs?: number;
  /** Shorter upper bound on planner repair turns, further capped by turnTimeoutMs when lower (default 240 s). */
  readonly repairTurnTimeoutMs?: number;
  /** Maximum silence on the ACP output stream before retrying a hung turn once (default 120 s). */
  readonly inactivityTimeoutMs?: number;
  readonly executableProfile?: AgyCliExecutableProfile;
  readonly onDiagnostic?: (value: AgyCliTurnDiagnostic) => unknown;
  readonly onProcessStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
  /** Opt-in compact warm-session rotation (90k context cap + 2 superseded planner images); default off until scored. */
  readonly compactSessionRotation?: boolean;
  /** Told once per distinct reason why the executable or session was refused, so the launcher can print it. */
  readonly onUnavailable?: (reason: string) => void;
}

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid Antigravity CLI routing configuration.');
  return value;
}

function splitModelFamily(model: string): Readonly<{ family: string; hasEffortVariant: boolean }> {
  const match = /^([a-z0-9][a-z0-9.-]*)-(low|medium|high|xhigh|max)$/.exec(model);
  if (match) return { family: match[1]!, hasEffortVariant: true };
  if (Object.prototype.hasOwnProperty.call(AGY_FAMILY_EFFORTS, model)) {
    return { family: model, hasEffortVariant: true };
  }
  return { family: model, hasEffortVariant: false };
}

function clampEffortForFamily(family: string, requested: AgyCliEffort): AgyCliEffort {
  const supported = AGY_FAMILY_EFFORTS[family];
  if (!supported || supported.length === 0 || supported.includes(requested)) return requested;
  const requestedRank = AGY_CLI_EFFORTS.indexOf(requested);
  for (const candidate of supported) {
    if (AGY_CLI_EFFORTS.indexOf(candidate) >= requestedRank) return candidate;
  }
  return supported[supported.length - 1]!;
}

export function resolveAgyCliRoutes(
  routes: AgyCliRouteConfiguration = {},
): Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: AgyCliEffort }>>> {
  return Object.freeze(Object.fromEntries(ROUTES.map(route => {
    const explicitEffort = routes[route]?.effort;
    if (explicitEffort !== undefined && !AGY_CLI_EFFORTS.includes(explicitEffort)) {
      throw new Error('Invalid Antigravity CLI routing configuration.');
    }
    const rawModel = routes[route]?.model?.trim() || AGY_CLI_ROUTE_DEFAULTS[route].model;
    if (!MODEL_PATTERN.test(rawModel)) {
      throw new Error('Invalid Antigravity CLI routing configuration.');
    }
    const { family, hasEffortVariant } = splitModelFamily(rawModel);
    const targetEffort = explicitEffort ?? AGY_CLI_ROUTE_DEFAULTS[route].effort;
    const effort = clampEffortForFamily(family, targetEffort);
    const model = hasEffortVariant ? `${family}-${effort}` : rawModel;
    if (!MODEL_PATTERN.test(model) || !AGY_CLI_EFFORTS.includes(effort)) {
      throw new Error('Invalid Antigravity CLI routing configuration.');
    }
    return [route, Object.freeze({ model, effort })];
  }))) as Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: AgyCliEffort }>>>;
}

/** Effort is a transport setting, not part of the shared policy identity; diagnostics record it per turn. */
export function createAgyCliRoutingPolicy(
  options: Pick<AgyCliGeneralImageProviderOptions, 'routes' | 'maxRepairCallsPerTask' | 'maxConcurrentModelCalls' | 'nominalCeilingMicros'> = {},
): GeneralImageModelRoutingPolicy {
  const routes = resolveAgyCliRoutes(options.routes);
  const ceiling = bounded(options.nominalCeilingMicros, AGY_CLI_NOMINAL_CEILING_MICROS, 1, 100_000_000);
  const route = (name: GeneralImageModelRoute) => ({ model: routes[name].model, maxCostMicrosPerCall: ceiling });
  return createPlannerRoutingPolicy({
    plannerProvider: AGY_CLI_PLANNER_PROVIDER,
    plannerAdapterRevision: AGY_CLI_PLANNER_ADAPTER_REVISION,
    routine: route('routine'),
    repair: route('repair'),
    critic: route('critic'),
    'expert-critic': route('expert-critic'),
    maxInputTokens: AGY_CLI_PLANNER_MAX_INPUT,
    maxOutputTokens: AGY_CLI_PLANNER_MAX_OUTPUT,
    maxRepairCallsPerTask: bounded(options.maxRepairCallsPerTask, 24, 1, 24),
    maxConcurrentModelCalls: bounded(options.maxConcurrentModelCalls, 2, 1, 8),
  });
}

const aborted = () => new DOMException('The operation was aborted.', 'AbortError');

const shortSha256 = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);

/**
 * Computes the warm ACP session scope key for a model turn:
 * - Planner: scoped to `(taskId, intentEpoch, model, effort, systemAppend)` so routine and repair turns of one task hit prompt cache without crossing tasks, epochs, or roles.
 * - Critic: additionally scoped to the candidate under review (`qualityEvidence.candidateSha256` or the full candidate preview digest) so `inspect` -> verdict turns share cache while every distinct candidate gets an independent session.
 */
export function resolveAgySessionKey(
  request: GeneralImageModelRequest,
  model: string,
  effort: AgyCliEffort,
  systemAppend: string,
): string | null {
  // LayerProgram turns are strictly stateless (one Plan, one Review, small Repair/Point/Diff calls);
  // never accumulate multi-turn append-only session history across them.
  if (request.layerProgram !== undefined) return null;
  const sysHash = shortSha256(systemAppend);
  if (request.role === 'planner') {
    return `planner:${request.taskId}:${request.intentEpoch}:${model}:${effort}:${sysHash}`;
  }
  if (request.role === 'critic') {
    if (request.batchReview) {
      const batchKey = request.batchReview.candidates.map(c => `${c.label}:${c.candidateId}`).join(',');
      return `critic-batch:${request.taskId}:${request.intentEpoch}:${shortSha256(batchKey)}:${model}:${effort}:${sysHash}`;
    }
    const qualityCandidate = request.qualityEvidence && typeof request.qualityEvidence.candidateSha256 === 'string' && request.qualityEvidence.candidateSha256.length > 0
      ? request.qualityEvidence.candidateSha256
      : null;
    const candidatePreview = qualityCandidate === null
      ? request.previews.find(preview => preview.role === 'candidate' && !preview.crop)
      : undefined;
    const candidateKey = qualityCandidate
      ?? (candidatePreview ? `${candidatePreview.assetId}:${shortSha256(candidatePreview.dataUrl)}` : null);
    if (candidateKey === null) return null;
    return `critic:${request.taskId}:${request.intentEpoch}:${candidateKey}:${model}:${effort}:${sysHash}`;
  }
  return null;
}

interface TrackedAgySessionState {
  readonly sessionId: string;
  readonly turns: number;
  readonly lastInputTokens: number;
  readonly promptState: AgySessionPromptState;
}

/** One verified `agy` executable serves every planner/critic route; image services remain separately composed. */
export function createAgyCliGeneralImageProviderBackend(options: AgyCliGeneralImageProviderOptions): GeneralImageProviderBackend {
  const path = options.executablePath ?? AGY_CLI_DEFAULT_EXECUTABLE;
  if (!isAbsolute(path)) throw new Error('The planner executable path must be absolute.');
  const profile = options.executableProfile ?? AGY_CLI_PROFILE;
  const routes = resolveAgyCliRoutes(options.routes);
  const policy = createAgyCliRoutingPolicy(options);
  const turnTimeoutMs = bounded(options.turnTimeoutMs, 300_000, 10_000, 900_000);
  const repairTurnTimeoutMs = bounded(options.repairTurnTimeoutMs, AGY_CLI_REPAIR_TURN_TIMEOUT_MS, 10_000, 900_000);
  const inactivityTimeoutMs = bounded(options.inactivityTimeoutMs, AGY_CLI_INACTIVITY_TIMEOUT_MS, 50, 900_000);
  const compactSessionRotation = options.compactSessionRotation ?? process.env.GENERAL_IMAGE_AGY_COMPACT_SESSION_ROTATION === '1';
  const maxSessionContextTokens = compactSessionRotation
    ? AGY_CLI_MAX_SESSION_CONTEXT_TOKENS
    : AGY_CLI_DEFAULT_MAX_SESSION_CONTEXT_TOKENS;
  const { onDiagnostic: observer, onProcessStart: onStart, beforeDispatch } = options;
  let inFlight = 0;
  let halted = false;
  let reported = '';
  const reportUnavailable = (error: unknown) => {
    if (error instanceof PlannerExecutableProfileError && error.message !== reported) {
      reported = error.message;
      options.onUnavailable?.(error.message);
    }
  };
  let verified: VerifiedClaudeExecutable | null = null;
  const executable = async (signal: AbortSignal, deadline: number) => verified ??= await verifyAgyExecutable(path, signal, deadline, profile);
  const warmRunner = createAgyAcpWarmRunner();
  const sessionStates = new Map<string, TrackedAgySessionState>();
  const activeKeyByRole = new Map<'planner' | 'critic', string>();
  const dropSession = async (key: string) => {
    sessionStates.delete(key);
    for (const [role, activeKey] of activeKeyByRole) {
      if (activeKey === key) activeKeyByRole.delete(role);
    }
    await warmRunner.closeSession?.(key).catch(() => undefined);
  };

  return {
    async status(signal) {
      if (signal.aborted) throw aborted();
      let providerReady = false;
      if (!halted) {
        try {
          await executable(signal, performance.now() + 15_000);
          providerReady = !halted;
        } catch (error) {
          if (error instanceof AgyCliCleanupUncertainError) halted = true;
          verified = null;
          reportUnavailable(error);
        }
      }
      if (signal.aborted) throw aborted();
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: options.workerId,
        runtime: 'ready',
        provider: AGY_CLI_PLANNER_PROVIDER,
        model: policy.routine.model,
        modelRouting: policy,
        providerReady,
        imageService: null,
      };
    },
    async propose(request, signal, deadlineAt) {
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw aborted();
      if (halted) throw new GeneralImageModelTurnError('model-provider-unavailable');
      const route = request.routing.route;
      if (
        !matchesProviderRoutingPolicy(request, policy.policyId)
        || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(route) : request.role !== 'planner' || !['routine', 'repair'].includes(route))
      ) {
        throw new GeneralImageModelTurnError('provider-refused');
      }
      const selected = policy[route];
      const { model, effort } = routes[route];
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.maxModelCostMicros) || request.maxModelCostMicros < reservedMicros) {
        throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:allowance', 'allowance-exhausted');
      }
      if (inFlight >= policy.maxConcurrentModelCalls) throw new GeneralImageModelTurnError('provider-refused');
      const routeTimeoutMs = route === 'repair' ? Math.min(turnTimeoutMs, repairTurnTimeoutMs) : turnTimeoutMs;
      const deadline = performance.now() + Math.min(routeTimeoutMs, deadlineAt === undefined ? routeTimeoutMs : deadlineAt - Date.now());
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route, model, reservedMicros, usage: null };
      let processReceipt: AgyProcessReceipt | null = null;
      let stream: AgyCliStreamDiagnostic | null = null;
      let usage: GeneralImageModelUsage | null = null;
      let sessionReused = false;
      let stage: AgyCliTurnDiagnostic['stage'] = 'configuration';
      let delivered = false;
      inFlight += 1;
      let turnResult: { proposal: NonNullable<ReturnType<typeof admitAgyStream>['proposal']>; receipt: GeneralImageModelReceipt };
      try {
        // Verified review contexts are keyed by the caller's request identity.
        const projected = await runWorkerRaster(signal, () => projectAgyRequest(request));
        const sessionKey = resolveAgySessionKey(request, model, effort, projected.systemAppend);
        let admitted: VerifiedClaudeExecutable;
        try {
          admitted = await executable(signal, deadline - 5000);
        } catch (error) {
          if (error instanceof AgyCliCleanupUncertainError) halted = true;
          if (signal.aborted) throw aborted();
          if (performance.now() >= deadline - 5000) throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:verify-deadline', 'turn-deadline');
          verified = null;
          throw new GeneralImageModelTurnError('model-provider-unavailable');
        }
        if (sessionKey !== null) {
          // Close an idle session left over from a previous task or candidate on this role before opening a new one.
          const previousRoleKey = activeKeyByRole.get(request.role);
          if (previousRoleKey && previousRoleKey !== sessionKey && inFlight === 1) {
            await dropSession(previousRoleKey);
          }
          const existing = sessionStates.get(sessionKey);
          const supersededImages = compactSessionRotation && existing && request.role === 'planner'
            ? countSupersededAgySessionImages(projected, existing.promptState)
            : 0;
          if (
            existing
            && (
              existing.turns >= AGY_CLI_MAX_TURNS_PER_SESSION
              || existing.lastInputTokens >= maxSessionContextTokens
              || (compactSessionRotation && supersededImages >= AGY_CLI_MAX_SUPERSEDED_SESSION_IMAGES)
            )
          ) {
            await dropSession(sessionKey);
          }
        }
        let currentPromptBlocks: readonly AgyPromptBlock[] = projected.promptBlocks;
        let retryContinuationMessage: string | null = null;
        let invalidJsonRetries = 0;
        let invalidProposalRetries = 0;
        let inactivityRetries = 0;
        let protocolErrorRetries = 0;
        for (;;) {
          stage = 'process';
          const prior = sessionKey !== null ? sessionStates.get(sessionKey) : undefined;
          let continuationBlocks: readonly AgyPromptBlock[] | undefined;
          let expectedSessionId: string | undefined;
          let pendingPromptState: AgySessionPromptState = initialAgySessionPromptState(projected);
          if (retryContinuationMessage !== null && prior !== undefined) {
            expectedSessionId = prior.sessionId;
            continuationBlocks = Object.freeze([Object.freeze({ type: 'text' as const, text: retryContinuationMessage })]);
            pendingPromptState = prior.promptState;
          } else if (prior !== undefined) {
            const continuation = projectAgySessionContinuation(projected, prior.promptState);
            expectedSessionId = prior.sessionId;
            continuationBlocks = continuation.promptBlocks;
            pendingPromptState = continuation.nextState;
          }
          let result: AgyProcessResult;
          try {
            result = await warmRunner.runTurn({
              executable: admitted,
              model,
              effort,
              systemAppend: projected.systemAppend,
              promptBlocks: currentPromptBlocks,
              ...(sessionKey !== null ? { sessionKey } : {}),
              ...(expectedSessionId !== undefined ? { expectedSessionId } : {}),
              ...(continuationBlocks !== undefined ? { continuationPromptBlocks: continuationBlocks } : {}),
              deadline,
              inactivityTimeoutMs,
              onStart,
              beforeDispatch,
            }, signal);
          } catch (error) {
            if (sessionKey !== null) await dropSession(sessionKey);
            if (signal.aborted) throw aborted();
            if (error instanceof GeneralImageModelTurnError) throw error;
            throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:setup');
          }
          processReceipt = result.receipt;
          sessionReused = result.sessionReused === true;
          if (!processReceipt.groupAbsent || !processReceipt.workspaceRemoved) halted = true;
          if (processReceipt.failure === 'spawn-error' && processReceipt.pid === null) verified = null;
          if (signal.aborted) {
            if (sessionKey !== null) await dropSession(sessionKey);
            throw aborted();
          }
          if (processReceipt.failure !== null || processReceipt.exitCode !== 0) {
            if (sessionKey !== null) sessionStates.delete(sessionKey);
            // A silent ACP hang detected by the inactivity watchdog retries once while time remains, distinct from slow streaming.
            if (processReceipt.failure === 'inactivity' && inactivityRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              inactivityRetries += 1;
              continue;
            }
            // A clean warm-server reset or transient ACP protocol error (not auth, quota, or permission denial) retries once on a fresh server so sibling concurrent turns recover.
            if (
              processReceipt.failure === 'protocol-error'
              && !result.notSignedIn
              && !result.usageLimited
              && processReceipt.permissionDenials === 0
              && protocolErrorRetries < 1
              && !halted
              && !signal.aborted
              && performance.now() < deadline - 5000
            ) {
              protocolErrorRetries += 1;
              continue;
            }
            if (result.notSignedIn && reported !== AGY_CLI_NOT_SIGNED_IN) {
              reported = AGY_CLI_NOT_SIGNED_IN;
              options.onUnavailable?.(AGY_CLI_NOT_SIGNED_IN);
            } else if (result.usageLimited && reported !== AGY_CLI_USAGE_LIMIT) {
              reported = AGY_CLI_USAGE_LIMIT;
              options.onUnavailable?.(AGY_CLI_USAGE_LIMIT);
            }
            const refusalCause = result.notSignedIn
              ? 'provider-auth'
              : result.usageLimited
                ? 'provider-rate-limited'
                : processReceipt.failure === 'deadline'
                  ? 'turn-deadline'
                  : null;
            const baseDetail = `agy-cli:process:${processReceipt.failure ?? 'exit'}`;
            const detail = processReceipt.errorDetail ? `${baseDetail} (${processReceipt.errorDetail})` : baseDetail;
            throw new GeneralImageModelTurnError('provider-refused', processReceipt.pid === null ? null : hold, detail, refusalCause);
          }
          stage = 'admission';
          const admission = admitAgyStream(result.stdout, request, policy.maxInputTokens, policy.maxOutputTokens, result.expectedIds);
          stream = admission.diagnostic;
          usage = admission.usage;
          const receipt: GeneralImageModelReceipt = { ...hold, usage };
          const committedState = result.sessionReused && prior !== undefined && result.sessionId === prior.sessionId
            ? pendingPromptState
            : initialAgySessionPromptState(projected);
          const nextTurnCount = result.sessionReused && prior !== undefined && result.sessionId === prior.sessionId
            ? prior.turns + 1
            : 1;
          if (admission.error || admission.proposal === null) {
            const error = admission.error ?? new GeneralImageModelTurnError('invalid-proposal');
            // On a clean binding-refused (prose/malformed JSON) turn, retry once inside the same warm session with a short format correction before dropping the session and its KV cache.
            const cleanBindingRefusalForRetry = error.reason === 'invalid-json'
              && admission.diagnostic.admission === 'binding-refused'
              && admission.diagnostic.toolCalls === 0
              && admission.diagnostic.permissionRequests === 0;
            if (cleanBindingRefusalForRetry && invalidJsonRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              if (sessionKey !== null) {
                if (result.sessionId !== undefined) {
                  sessionStates.set(sessionKey, {
                    sessionId: result.sessionId,
                    turns: nextTurnCount,
                    lastInputTokens: usage?.inputTokens ?? 0,
                    promptState: committedState,
                  });
                } else {
                  await dropSession(sessionKey);
                }
              }
              invalidJsonRetries += 1;
              const retryMessage = formatInvalidJsonRetryMessage(request.role, projected.compactSchemaReminder);
              retryContinuationMessage = retryMessage;
              currentPromptBlocks = Object.freeze([
                ...projected.promptBlocks,
                Object.freeze({ type: 'text' as const, text: retryMessage }),
              ]);
              continue;
            }
            // Feed the validator's exact structural or capability refusal back once on invalid-proposal so a repairable mismatch can recover in this turn.
            const cleanStreamForRetry = admission.diagnostic.admission === 'proposal-refused'
              && admission.diagnostic.toolCalls === 0
              && admission.diagnostic.permissionRequests === 0;
            if (error.reason === 'invalid-proposal' && invalidProposalRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              if (sessionKey !== null) {
                if (cleanStreamForRetry && result.sessionId !== undefined) {
                  sessionStates.set(sessionKey, {
                    sessionId: result.sessionId,
                    turns: nextTurnCount,
                    lastInputTokens: usage?.inputTokens ?? 0,
                    promptState: committedState,
                  });
                } else {
                  await dropSession(sessionKey);
                }
              }
              invalidProposalRetries += 1;
              const retryMessage = formatInvalidProposalRetryMessage(request.role, error.detail);
              retryContinuationMessage = retryMessage;
              currentPromptBlocks = Object.freeze([
                ...projected.promptBlocks,
                Object.freeze({ type: 'text' as const, text: retryMessage }),
              ]);
              continue;
            }
            if (sessionKey !== null) await dropSession(sessionKey);
            throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause);
          }
          if (usage === null) {
            if (sessionKey !== null) await dropSession(sessionKey);
            throw new GeneralImageModelTurnError('provider-refused', receipt, 'agy-cli:usage');
          }
          if (signal.aborted) {
            if (sessionKey !== null) await dropSession(sessionKey);
            throw aborted();
          }
          if (performance.now() >= deadline) {
            if (sessionKey !== null) await dropSession(sessionKey);
            throw new GeneralImageModelTurnError('provider-refused', receipt, 'agy-cli:deadline', 'turn-deadline');
          }
          // Close the session immediately once a critic emits a final verdict (preserving strict cross-candidate independence),
          // once the planner finishes the task, or after a one-shot typed operation plan; otherwise keep it warm for the next turn.
          const shouldCloseSession = (request.role === 'critic' && admission.proposal.kind !== 'inspect')
            || (request.role === 'planner' && (admission.proposal.kind === 'finish'
              || admission.proposal.kind === 'layer-program-cannot-meet'
              || request.operationScene !== undefined || request.layerProgram !== undefined));
          if (sessionKey !== null) {
            if (shouldCloseSession) {
              await dropSession(sessionKey);
            } else if (result.sessionId !== undefined) {
              sessionStates.set(sessionKey, {
                sessionId: result.sessionId,
                turns: nextTurnCount,
                lastInputTokens: usage.inputTokens,
                promptState: committedState,
              });
              activeKeyByRole.set(request.role, sessionKey);
            }
          }
          delivered = true;
          stage = 'validated';
          turnResult = { proposal: admission.proposal, receipt };
          break;
        }
      } finally {
        inFlight -= 1;
        const diagnostic: AgyCliTurnDiagnostic = Object.freeze({
          version: 1,
          taskId: request.taskId,
          route,
          model,
          effort,
          stage,
          process: processReceipt,
          stream,
          usage,
          sessionReused,
          chargedMicros: 0,
          delivery: delivered ? 'pending' : 'refused',
        });
        try { void Promise.resolve(observer?.(diagnostic)).catch(() => undefined); } catch { /* Observation cannot grant a call or alter a proposal. */ }
      }
      if (signal.aborted) throw aborted();
      return turnResult;
    },
    async imageEdit() {
      throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
    },
    async close() {
      sessionStates.clear();
      activeKeyByRole.clear();
      await warmRunner.close();
    },
  };
}
