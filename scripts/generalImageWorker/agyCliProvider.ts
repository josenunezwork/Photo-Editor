import type { GeneralImageProposalDiagnostic } from '@/lib/automation/generalImage/proposalDiagnostic';
import { runWorkerRaster } from './computePool';
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageProviderStateKindForCause, type GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { generalImageMissingCommandProblem, type GeneralImageEnginePinSide, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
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
import { refusedBeforeSending, UnsentModelTurnError } from './unsentModelTurnError';
import { createPlannerRoutingPolicy, matchesProviderRoutingPolicy } from './policyIdentity';
import { currentPlannerState, PlannerExecutableChangedError, PlannerExecutableProfileError, plannerUsageLimit, recheckClaudeExecutable } from './claudeCliProcess';
import { formatInvalidJsonRetryMessage, formatInvalidProposalRetryMessage, formatSchemaTopLevelReminder } from './cliPlannerRetry';
import {
  AGY_CLI_DEFAULT_MODEL,
  AGY_REFUSED_BEFORE_ANY_TURN,
  admitAgyStream,
  agyRefusalCause,
  agyResetWaitMs,
  classifyAgyFailureText,
  projectAgyRequest,
  type AgyCliProjectedRequest,
  type AgyCliStreamDiagnostic,
  type AgyPromptBlock,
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
export const AGY_CLI_REPAIR_TURN_TIMEOUT_MS = 240_000;
export const AGY_CLI_PLANNER_MAX_INPUT = 1_048_576;
export const AGY_CLI_PLANNER_MAX_OUTPUT = 65_536;
export const AGY_CLI_NOMINAL_CEILING_MICROS = 1000;
const ROUTES: readonly GeneralImageModelRoute[] = ['routine', 'repair', 'critic', 'expert-critic'];
const MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{1,80}$/;

export const AGY_CLI_ROUTE_DEFAULTS: Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: AgyCliEffort }>>> = Object.freeze({
  routine: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  repair: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  critic: Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
  'expert-critic': Object.freeze({ model: AGY_CLI_DEFAULT_MODEL, effort: 'low' }),
});
// Cap agy-cli expert-critic effort at low: medium latency is ~3x low with no pass lift.
export const AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT: AgyCliEffort = 'low';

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
  readonly sessionKeyed: boolean;
  readonly continuationSent: boolean;
  readonly invalidJson: number;
  readonly invalidProposal: number;
  readonly inactivityRetries: number;
  readonly protocolErrorRetries: number;
  readonly proposalEnvelope: 'host-wrapped' | 'missing' | null;
  readonly chargedMicros: 0;
  readonly delivery: 'refused' | 'pending';
}

export interface AgyCliGeneralImageProviderOptions {
  readonly executablePath?: string;
  readonly workerId: string;
  readonly routes?: AgyCliRouteConfiguration;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
  readonly nominalCeilingMicros?: number;
  readonly turnTimeoutMs?: number;
  readonly repairTurnTimeoutMs?: number;
  readonly inactivityTimeoutMs?: number;
  readonly executableProfile?: AgyCliExecutableProfile;
  readonly profileFollowsInstall?: boolean;
  readonly pinSide?: GeneralImageEnginePinSide;
  readonly onDiagnostic?: (value: AgyCliTurnDiagnostic) => unknown;
  readonly onProcessStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
  readonly onUnavailable?: (reason: string) => void;
  readonly haltCooldownMs?: number;
  readonly projectionVariant?: (projected: AgyCliProjectedRequest, request: GeneralImageModelRequest) => AgyCliProjectedRequest;
  readonly sessionReuse?: AgySessionReuseMode;
}

export type AgySessionReuseMode = 'off' | 'task-role';
export const AGY_SESSION_REUSE_ENV = 'GIA_AGY_SESSION_REUSE';

export function resolveAgySessionReuse(option: AgySessionReuseMode | undefined, environment: Readonly<Record<string, string | undefined>>): AgySessionReuseMode {
  if (option !== undefined) {
    if (option !== 'off' && option !== 'task-role') throw new Error('Invalid Antigravity CLI routing configuration.');
    return option;
  }
  return environment[AGY_SESSION_REUSE_ENV]?.trim() === 'task-role' ? 'task-role' : 'off';
}

export const AGY_CLI_HALT_COOLDOWN_MS = 60_000;
const AGY_CLI_WARMUP_TIMEOUT_MS = 30_000;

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

export function resolveAgySessionKey(
  _request: GeneralImageModelRequest,
  _model: string,
  _effort: AgyCliEffort,
  _systemAppend: string,
): null {
  return null;
}

export function agySessionReuseKey(request: GeneralImageModelRequest, model: string, effort: AgyCliEffort, systemAppend: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([request.taskId, request.intentEpoch, request.role, model, effort, systemAppend]))
    .digest('hex')
    .slice(0, 32);
  return `${request.role}:${digest}`;
}

const sameBlock = (a: AgyPromptBlock, b: AgyPromptBlock) => a.type === 'text'
  ? b.type === 'text' && a.text === b.text
  : b.type === 'image' && a.mimeType === b.mimeType && a.data === b.data;

export function agyContinuationBlocks(head: readonly AgyPromptBlock[], next: readonly AgyPromptBlock[]): readonly AgyPromptBlock[] | null {
  let shared = 0;
  while (shared < head.length && shared < next.length && sameBlock(head[shared]!, next[shared]!)) shared += 1;
  if (shared === 0 || shared === next.length) return null;
  return Object.freeze(next.slice(shared));
}

export function createAgyCliGeneralImageProviderBackend(options: AgyCliGeneralImageProviderOptions): GeneralImageProviderBackend {
  const path = options.executablePath ?? AGY_CLI_DEFAULT_EXECUTABLE;
  if (!isAbsolute(path)) throw new Error('The planner executable path must be absolute.');
  const profile = options.executableProfile ?? AGY_CLI_PROFILE;
  const routes = resolveAgyCliRoutes(options.routes);
  const policy = createAgyCliRoutingPolicy(options);
  const turnTimeoutMs = bounded(options.turnTimeoutMs, 300_000, 10_000, 900_000);
  const repairTurnTimeoutMs = bounded(options.repairTurnTimeoutMs, AGY_CLI_REPAIR_TURN_TIMEOUT_MS, 10_000, 900_000);
  const inactivityTimeoutMs = bounded(options.inactivityTimeoutMs, AGY_CLI_INACTIVITY_TIMEOUT_MS, 50, 900_000);
  const { onDiagnostic: observer, onProcessStart: onStart, beforeDispatch } = options;
  let inFlight = 0;
  const warmRunner = createAgyAcpWarmRunner();
  let checkUnproved = false;
  const haltCooldownMs = bounded(options.haltCooldownMs, AGY_CLI_HALT_COOLDOWN_MS, 1_000, 3_600_000);
  let halted = false;
  let haltedAt = 0;
  let haltedAtEpoch = 0;
  let providerState = null as GeneralImageProviderState | null;
  let consecutiveHalts = 0;
  const cooldownNow = () => Math.min(3_600_000, haltCooldownMs * 2 ** Math.min(Math.max(consecutiveHalts - 1, 0), 12));
  const halt = () => {
    if (!halted) consecutiveHalts += 1;
    haltedAt = performance.now();
    haltedAtEpoch = Date.now();
    halted = true;
    warmRunner.halt?.();
  };
  const stillHalted = () => {
    if (halted && performance.now() - haltedAt >= cooldownNow()) {
      if (warmRunner.resume?.() === false) {
        consecutiveHalts += 1;
        haltedAt = performance.now();
        haltedAtEpoch = Date.now();
      } else {
        halted = false;
        verified = null;
      }
    }
    return halted;
  };
  let reported = '';
  const reportUnavailable = (error: unknown) => {
    if (error instanceof PlannerExecutableProfileError && error.message !== reported) {
      reported = error.message;
      options.onUnavailable?.(error.message);
    }
  };
  let verified: VerifiedClaudeExecutable | null = null;
  const executable = async (signal: AbortSignal, deadline: number): Promise<VerifiedClaudeExecutable> => {
    const known = verified;
    if (known) {
      try {
        await recheckClaudeExecutable(known, signal, deadline);
        return known;
      } catch (error) {
        if (!(error instanceof PlannerExecutableChangedError)) throw error;
        if (verified === known) verified = null;
      }
    }
    const checked = await verifyAgyExecutable(path, signal, deadline, profile).catch((error: unknown) => {
      if (error instanceof AgyCliCleanupUncertainError) { checkUnproved = true; halt(); }
      throw error;
    });
    verified = checked;
    return checked;
  };
  const executableProblem = (error: unknown): GeneralImageEngineProblem | null =>
    error instanceof PlannerExecutableProfileError
      ? options.profileFollowsInstall
        ? { kind: 'cli-updated', tool: AGY_CLI_PLANNER_PROVIDER }
        : { kind: 'cli-not-accepted', tool: AGY_CLI_PLANNER_PROVIDER, ...(options.pinSide ? { pin: options.pinSide } : {}) }
      : generalImageMissingCommandProblem(error, AGY_CLI_PLANNER_PROVIDER);
  const warmupAbort = new AbortController();
  let warming = null as Promise<void> | null;
  const sessionReuse = resolveAgySessionReuse(options.sessionReuse, process.env);
  const liveSessions = new Map<string, { sessionId: string; head: readonly AgyPromptBlock[] }>();
  const busyKeys = new Set<string>();
  const forgetSession = async (key: string) => {
    liveSessions.delete(key);
    try { await warmRunner.closeSession?.(key); } catch (error) {
      if (error instanceof AgyCliCleanupUncertainError) halt();
    }
  };
  const reportedProviderState = (): GeneralImageProviderState | null => {
    if (halted) return { kind: 'halted', since: haltedAtEpoch, until: haltedAtEpoch + cooldownNow() };
    providerState = currentPlannerState(providerState, Date.now());
    return providerState;
  };
  const quotaUsedUp = (waitMs: number | null | undefined) => {
    const now = Date.now();
    return plannerUsageLimit(AGY_CLI_PLANNER_PROVIDER, typeof waitMs === 'number' ? now + waitMs : null, now);
  };

  return {
    async status(signal) {
      if (signal.aborted) throw aborted();
      let providerReady = false, missing: GeneralImageEngineProblem | null = null;
      if (!stillHalted()) {
        try {
          await executable(signal, performance.now() + 15_000);
          providerReady = !halted;
        } catch (error) {
          if (error instanceof AgyCliCleanupUncertainError) halt();
          verified = null;
          missing = executableProblem(error);
          reportUnavailable(error);
        }
      }
      if (signal.aborted) throw aborted();
      // A failed executable check is the doctor's problem; a remembered quota or rate limit would hide it.
      const state = providerReady || halted ? reportedProviderState() : null;
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: options.workerId,
        runtime: 'ready',
        provider: AGY_CLI_PLANNER_PROVIDER,
        model: policy.routine.model,
        modelRouting: policy,
        providerReady,
        imageService: null,
        ...(missing ? { engineProblem: missing } : {}),
        ...(state ? { providerState: state } : {}),
      };
    },
    async propose(request, signal, deadlineAt) {
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw aborted();
      if (stillHalted()) throw new UnsentModelTurnError('model-provider-unavailable');
      const route = request.routing.route;
      if (
        !matchesProviderRoutingPolicy(request, policy.policyId)
        || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(route) : request.role !== 'planner' || !['routine', 'repair'].includes(route))
      ) {
        throw new UnsentModelTurnError('provider-refused');
      }
      const selected = policy[route];
      const { model, effort } = routes[route];
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.maxModelCostMicros) || request.maxModelCostMicros < reservedMicros) {
        throw new UnsentModelTurnError('provider-refused', null, 'agy-cli:allowance', 'allowance-exhausted');
      }
      if (inFlight >= policy.maxConcurrentModelCalls) throw new UnsentModelTurnError('provider-refused');
      const routeTimeoutMs = route === 'repair' ? Math.min(turnTimeoutMs, repairTurnTimeoutMs) : turnTimeoutMs;
      const deadline = performance.now() + Math.min(routeTimeoutMs, deadlineAt === undefined ? routeTimeoutMs : deadlineAt - Date.now());
      let hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route, model, reservedMicros, usage: null };
      let processReceipt: AgyProcessReceipt | null = null;
      let stream: AgyCliStreamDiagnostic | null = null;
      let usage: GeneralImageModelUsage | null = null;
      let sessionReused = false;
      let reuseKey = null as string | null;
      let continuationSent = false;
      let stage: AgyCliTurnDiagnostic['stage'] = 'configuration';
      let delivered = false;
      let invalidJsonRetries = 0;
      let invalidProposalRetries = 0;
      let inactivityRetries = 0;
      let protocolErrorRetries = 0;
      let retriedProposalPath = null as string | null;
      let maybeSent = false;
      const firstDispatch = () => invalidJsonRetries + invalidProposalRetries + inactivityRetries + protocolErrorRetries === 0;
      inFlight += 1;
      let turnResult: { proposal: NonNullable<ReturnType<typeof admitAgyStream>['proposal']>; receipt: GeneralImageModelReceipt };
      try {
        const projectedMain = await refusedBeforeSending(() => runWorkerRaster(signal, () => projectAgyRequest(request)));
        const projected = options.projectionVariant ? options.projectionVariant(projectedMain, request) : projectedMain;
        const admit = async (): Promise<VerifiedClaudeExecutable> => {
          try {
            return await executable(signal, deadline - 5000);
          } catch (error) {
            if (error instanceof AgyCliCleanupUncertainError) halt();
            if (signal.aborted) throw aborted();
            const Refusal = maybeSent ? GeneralImageModelTurnError : UnsentModelTurnError;
            if (performance.now() >= deadline - 5000) throw new Refusal('provider-refused', null, 'agy-cli:verify-deadline', 'turn-deadline');
            verified = null;
            reportUnavailable(error);
            const problem = executableProblem(error);
            if (problem) throw new Refusal('provider-refused', null, `agy-cli:${problem.kind}`, null, undefined, problem);
            throw new Refusal('model-provider-unavailable');
          }
        };
        let admitted = await admit();
        let executableRechecked = false;
        let currentPromptBlocks: readonly AgyPromptBlock[] = projected.promptBlocks;
        let continuation = null as readonly AgyPromptBlock[] | null;
        if (sessionReuse === 'task-role') {
          const key = agySessionReuseKey(request, model, effort, projected.systemAppend);
          if (!busyKeys.has(key)) {
            busyKeys.add(key);
            reuseKey = key;
            const live = liveSessions.get(key);
            if (live) {
              continuation = agyContinuationBlocks(live.head, currentPromptBlocks);
              if (continuation === null) await forgetSession(key);
            }
          }
        }
        const proposalDiagnostics: GeneralImageProposalDiagnostic[] = [];
        for (;;) {
          stage = 'process';
          let result: AgyProcessResult;
          const live = reuseKey !== null ? liveSessions.get(reuseKey) : undefined;
          const sendContinuation = live !== undefined && continuation !== null;
          let serverReady = false;
          try {
            result = await warmRunner.runTurn({
              ...(reuseKey !== null ? { sessionKey: reuseKey } : {}),
              ...(sendContinuation ? { expectedSessionId: live.sessionId, continuationPromptBlocks: continuation! } : {}),
              executable: admitted,
              model,
              effort,
              systemAppend: projected.systemAppend,
              promptBlocks: currentPromptBlocks,
              deadline,
              inactivityTimeoutMs,
              onStart: pid => { serverReady = true; return onStart?.(pid); },
              beforeDispatch,
            }, signal);
          } catch (error) {
            maybeSent ||= serverReady;
            if (signal.aborted) throw aborted();
            if (error instanceof GeneralImageModelTurnError) throw error;
            throw new (maybeSent ? GeneralImageModelTurnError : UnsentModelTurnError)('provider-refused', null, 'agy-cli:process:setup');
          }
          processReceipt = result.receipt;
          maybeSent ||= processReceipt.pid !== null && result.promptNeverSent !== true;
          sessionReused = result.sessionReused === true;
          continuationSent = sendContinuation && sessionReused && result.sessionId === live.sessionId;
          if (reuseKey !== null) {
            if (processReceipt.failure !== null || processReceipt.exitCode !== 0 || result.sessionId === undefined) {
              // The runner evicts a failed keyed session itself; forget its head so no delta is sent into a fresh one.
              liveSessions.delete(reuseKey);
            } else if (!sessionReused || live === undefined || result.sessionId !== live.sessionId) {
              liveSessions.set(reuseKey, { sessionId: result.sessionId, head: currentPromptBlocks });
            }
          }
          if (!processReceipt.groupAbsent || !processReceipt.workspaceRemoved) halt();
          else if (!halted) consecutiveHalts = 0;
          if (processReceipt.failure === 'spawn-error' && processReceipt.pid === null) verified = null;
          if (processReceipt.failure === 'executable-changed') {
            verified = null;
            if (!executableRechecked && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              executableRechecked = true;
              admitted = await admit();
              continue;
            }
          }
          if (signal.aborted) throw aborted();
          if (processReceipt.failure !== null || processReceipt.exitCode !== 0) {
            if (processReceipt.failure === 'inactivity' && inactivityRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              inactivityRetries += 1;
              continue;
            }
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
            const timedOut = processReceipt.failure === 'deadline' || processReceipt.failure === 'inactivity';
            const refusalCause = processReceipt.failure === 'deadline' ? 'turn-deadline' : timedOut ? null : agyRefusalCause(result);
            const stateKind = generalImageProviderStateKindForCause(refusalCause);
            // Decide hold release only from this turn's own prompt error, never shared server diagnostics.
            // A sibling error or an unknown failure after a silent run must keep its hold.
            const ownCause = result.ownPromptRefused === true && result.ownPromptError !== undefined
              ? agyRefusalCause(classifyAgyFailureText(result.ownPromptError))
              : null;
            const usedUp = stateKind === 'quota' ? quotaUsedUp(ownCause === 'provider-quota' ? agyResetWaitMs(result.ownPromptError ?? '') : null) : null;
            if (stateKind) providerState = usedUp?.state ?? { kind: stateKind, since: Date.now() };
            const baseDetail = `agy-cli:process:${processReceipt.failure ?? 'exit'}`;
            const detail = processReceipt.errorDetail ? `${baseDetail} (${processReceipt.errorDetail})` : baseDetail;
            if (!maybeSent && !timedOut && processReceipt.failure !== 'cleanup-uncertain') {
              throw new UnsentModelTurnError('provider-refused', null, detail, refusalCause, undefined, usedUp?.problem);
            }
            const noTurnRan = firstDispatch() && processReceipt.failure === 'protocol-error' && refusalCause !== null && ownCause !== null;
            throw new GeneralImageModelTurnError('provider-refused', processReceipt.pid === null ? null : hold, noTurnRan ? `${detail}${AGY_REFUSED_BEFORE_ANY_TURN}` : detail, refusalCause, undefined, usedUp?.problem);
          }
          stage = 'admission';
          const admission = admitAgyStream(result.stdout, request, policy.maxInputTokens, policy.maxOutputTokens, result.expectedIds);
          stream = admission.diagnostic;
          usage = admission.usage;
          if (admission.error?.diagnostic) {
            proposalDiagnostics.push(admission.error.diagnostic);
            hold = { ...hold, proposalDiagnostics: Object.freeze([...proposalDiagnostics]) };
          }
          const receipt: GeneralImageModelReceipt = { ...hold, usage };
          if (admission.error || admission.proposal === null) {
            const error = admission.error ?? new GeneralImageModelTurnError('invalid-proposal');
            const cleanBindingRefusalForRetry = error.reason === 'invalid-json'
              && (admission.diagnostic.admission === 'binding-refused'
                || (admission.diagnostic.admission === 'proposal-refused' && admission.diagnostic.proposalEnvelope === 'missing'))
              && admission.diagnostic.toolCalls === 0
              && admission.diagnostic.permissionRequests === 0;
            if (cleanBindingRefusalForRetry && invalidJsonRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              invalidJsonRetries += 1;
              retriedProposalPath = null;
              const retryMessage = formatInvalidJsonRetryMessage(request.role, formatSchemaTopLevelReminder(projected.schemaText));
              const note = Object.freeze({ type: 'text' as const, text: retryMessage });
              currentPromptBlocks = Object.freeze([...projected.promptBlocks, note]);
              continuation = Object.freeze([note]);
              continue;
            }
            const failingPath = error.reason === 'invalid-proposal' ? error.diagnostic?.path ?? null : null;
            const progressed = invalidProposalRetries === 1 && retriedProposalPath !== null && failingPath !== null && failingPath !== retriedProposalPath;
            if (error.reason === 'invalid-proposal' && (invalidProposalRetries < 1 || progressed) && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              invalidProposalRetries += 1;
              retriedProposalPath = failingPath;
              const retryMessage = formatInvalidProposalRetryMessage(request.role, error.detail);
              const note = Object.freeze({ type: 'text' as const, text: retryMessage });
              currentPromptBlocks = Object.freeze([...projected.promptBlocks, note]);
              continuation = Object.freeze([note]);
              continue;
            }
            const noticeState = generalImageProviderStateKindForCause(error.refusalCause);
            const usedUp = noticeState === 'quota' ? quotaUsedUp(admission.resetWaitMs) : null;
            if (noticeState) providerState = usedUp?.state ?? { kind: noticeState, since: Date.now() };
            if (error.refusalCause === 'provider-auth' && reported !== AGY_CLI_NOT_SIGNED_IN) {
              reported = AGY_CLI_NOT_SIGNED_IN;
              options.onUnavailable?.(AGY_CLI_NOT_SIGNED_IN);
            } else if ((error.refusalCause === 'provider-quota' || error.refusalCause === 'provider-rate-limited') && reported !== AGY_CLI_USAGE_LIMIT) {
              reported = AGY_CLI_USAGE_LIMIT;
              options.onUnavailable?.(AGY_CLI_USAGE_LIMIT);
            }
            const noTurnRan = firstDispatch() && error.refusalCause !== null && usage === null;
            throw new GeneralImageModelTurnError(error.reason, receipt, noTurnRan ? `${error.detail ?? ''}${AGY_REFUSED_BEFORE_ANY_TURN}` : error.detail, error.refusalCause, undefined, usedUp?.problem);
          }
          if (usage === null) {
            throw new GeneralImageModelTurnError('provider-refused', receipt, 'agy-cli:usage');
          }
          if (signal.aborted) throw aborted();
          if (performance.now() >= deadline) {
            throw new GeneralImageModelTurnError('provider-refused', receipt, 'agy-cli:deadline', 'turn-deadline');
          }
          delivered = true;
          providerState = null;
          stage = 'validated';
          turnResult = { proposal: admission.proposal, receipt };
          break;
        }
      } finally {
        inFlight -= 1;
        if (reuseKey !== null) {
          // A turn that did not deliver (tool attempt, refused reply, abort, deadline) never leaves its session for the next turn.
          if (!delivered) await forgetSession(reuseKey);
          busyKeys.delete(reuseKey);
        }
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
          sessionKeyed: reuseKey !== null,
          continuationSent,
          invalidJson: invalidJsonRetries,
          invalidProposal: invalidProposalRetries,
          inactivityRetries,
          protocolErrorRetries,
          proposalEnvelope: stream?.proposalEnvelope ?? null,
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
    warmup() {
      warming ??= (async () => {
        const deadline = performance.now() + AGY_CLI_WARMUP_TIMEOUT_MS;
        try {
          if (stillHalted()) return;
          await warmRunner.warmup?.(await executable(warmupAbort.signal, deadline), warmupAbort.signal, deadline);
        } catch (error) {
          if (error instanceof AgyCliCleanupUncertainError) halt();
        }
      })();
      return warming;
    },
    async close() {
      warmupAbort.abort();
      try { await warmRunner.close(); } finally { await warming; }
      if (checkUnproved) throw new AgyCliCleanupUncertainError();
    },
  };
}
