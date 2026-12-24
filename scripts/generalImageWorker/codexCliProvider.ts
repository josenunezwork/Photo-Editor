import type { GeneralImageProposalDiagnostic } from '@/lib/automation/generalImage/proposalDiagnostic';
import { runWorkerRaster } from './computePool';
/**
 * Pinned Codex CLI planner/critic backend: the same status/propose surface as the Gemini backend, served by the local
 * subscription CLI. Turns cost the OpenAI/Gemini ledgers nothing; receipts carry exact tokens and a $0 estimate.
 */
import { isAbsolute } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageProviderStateKindForCause, type GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { generalImageMissingCommandProblem, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelReceipt, type GeneralImageModelRoute, type GeneralImageModelRoutingPolicy, type GeneralImageModelUsage } from '@/lib/automation/generalImage/types';
import type { GeneralImageProviderBackend } from './provider';
import { ImageServiceFailure } from './imageServiceFailure';
import { UnsentModelTurnError } from './unsentModelTurnError';
import { createPlannerRoutingPolicy, matchesProviderRoutingPolicy } from './policyIdentity';
import { admitCodexStream, CODEX_CLI_DEFAULT_MODEL, projectCodexRequest, type CodexCliStreamDiagnostic } from './codexCliProtocol';
import { currentPlannerState, PlannerExecutableProfileError, plannerUsageLimit } from './claudeCliProcess';
import { CODEX_APP_SERVER_PROFILE, CodexAppServerRunner, codexAppServerAuthFile, codexAppServerCanFallBack, codexAppServerRefusalCause, type CodexAppServerReceipt, type CodexAppServerResult } from './codexAppServerProcess';
import {
  CodexCliCleanupUncertainError, CODEX_CLI_DEFAULT_EXECUTABLE, CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_EFFORTS, CODEX_CLI_INACTIVITY_TIMEOUT_MS, CODEX_CLI_MIN_RETRY_WINDOW_MS, CODEX_CLI_PROFILE, CODEX_CLI_SERVICE_TIERS, codexProcessRefusalCause, runCodexCliProcess, verifyCodexExecutable,
  type CodexCliEffort, type CodexCliExecutableProfile, type CodexCliServiceTier, type CodexProcessReceipt, type VerifiedClaudeExecutable,
} from './codexCliProcess';
export { CODEX_CLI_INACTIVITY_TIMEOUT_MS } from './codexCliProcess';

export const CODEX_CLI_PLANNER_PROVIDER = 'codex-cli' as const;
export const CODEX_CLI_USAGE_LIMIT = 'The Codex CLI has reached its usage limit, so every planner and critic turn is refused. Run the codex command to see when it resets, or choose another --planner-provider.';
export const CODEX_CLI_PLANNER_ADAPTER_REVISION = 'codex-cli-exec-json-v1' as const;
export const CODEX_CLI_PLANNER_MAX_INPUT = 64_000;
export const CODEX_CLI_PLANNER_MAX_OUTPUT = 8192;
/** Subscription turns reserve a nominal ceiling only so shared receipt admission (reservedMicros > 0) holds; nothing is charged. */
export const CODEX_CLI_NOMINAL_CEILING_MICROS = 1000;
const ROUTES: readonly GeneralImageModelRoute[] = ['routine', 'repair', 'critic', 'expert-critic'];
/** Planner and routine critic routes use low effort; only expert-critic uses medium effort. Every route defaults to the configured Codex model. */
export const CODEX_CLI_ROUTE_DEFAULTS: Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: CodexCliEffort }>>> = Object.freeze({
  routine: Object.freeze({ model: CODEX_CLI_DEFAULT_MODEL, effort: 'low' }),
  repair: Object.freeze({ model: CODEX_CLI_DEFAULT_MODEL, effort: 'low' }),
  critic: Object.freeze({ model: CODEX_CLI_DEFAULT_MODEL, effort: 'low' }),
  'expert-critic': Object.freeze({ model: CODEX_CLI_DEFAULT_MODEL, effort: 'medium' }),
});
export type CodexCliRouteConfiguration = Readonly<Partial<Record<GeneralImageModelRoute, Readonly<{ model?: string; effort?: CodexCliEffort }>>>>;

export interface CodexCliTurnDiagnostic {
  readonly version: 1;
  readonly taskId: string;
  readonly route: GeneralImageModelRoute;
  readonly model: string;
  readonly effort: CodexCliEffort;
  readonly stage: 'configuration' | 'process' | 'admission' | 'validated';
  readonly process: CodexProcessReceipt | CodexAppServerReceipt | null;
  readonly appServerFailures: readonly Pick<CodexAppServerReceipt, 'failure' | 'protocolFailure' | 'dispatched'>[];
  readonly stream: CodexCliStreamDiagnostic | null;
  readonly usage: GeneralImageModelUsage | null;
  readonly chargedMicros: 0;
  readonly delivery: 'refused' | 'pending';
}
export interface CodexCliGeneralImageProviderOptions {
  /** Absolute path to the CLI. Defaults to the approved current or legacy executable. */
  readonly executablePath?: string;
  readonly workerId: string;
  readonly routes?: CodexCliRouteConfiguration;
  readonly operationPlanEffort?: 'low' | 'medium';
  /** Planner/critic speed tier: fast (default; maps to codex service_tier="ultrafast") or default (standard). */
  readonly serviceTier?: CodexCliServiceTier;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
  /** Per-route nominal reservation in micros (default 1000); receipts settle at 0. */
  readonly nominalCeilingMicros?: number;
  /** Upper bound on one CLI turn, further capped by the caller's deadlineAt (default 300 s). */
  readonly turnTimeoutMs?: number;
  /** Maximum silence on the CLI output stream before retrying a hung turn once (default 120 s). */
  readonly inactivityTimeoutMs?: number;
  readonly executableProfile?: CodexCliExecutableProfile;
  readonly onDiagnostic?: (value: CodexCliTurnDiagnostic) => unknown;
  readonly onProcessStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
  /** Told once per distinct reason why the executable was refused, so the launcher can print it. */
  readonly onUnavailable?: (reason: string) => void;
}

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid Codex CLI routing configuration.');
  return value;
}
export function resolveCodexCliRoutes(routes: CodexCliRouteConfiguration = {}): Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: CodexCliEffort }>>> {
  return Object.freeze(Object.fromEntries(ROUTES.map(route => {
    const model = routes[route]?.model?.trim() || CODEX_CLI_ROUTE_DEFAULTS[route].model, effort = routes[route]?.effort ?? CODEX_CLI_ROUTE_DEFAULTS[route].effort;
    if (!/^gpt-[a-z0-9.-]{1,80}$/.test(model) || !CODEX_CLI_EFFORTS.includes(effort)) throw new Error('Invalid Codex CLI routing configuration.');
    return [route, Object.freeze({ model, effort })];
  }))) as Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: CodexCliEffort }>>>;
}
/** Effort is a transport setting, not part of the shared policy identity; diagnostics record it per turn. */
export function createCodexCliRoutingPolicy(options: Pick<CodexCliGeneralImageProviderOptions, 'routes' | 'maxRepairCallsPerTask' | 'maxConcurrentModelCalls' | 'nominalCeilingMicros'> = {}): GeneralImageModelRoutingPolicy {
  const routes = resolveCodexCliRoutes(options.routes), ceiling = bounded(options.nominalCeilingMicros, CODEX_CLI_NOMINAL_CEILING_MICROS, 1, 100_000_000);
  const route = (name: GeneralImageModelRoute) => ({ model: routes[name].model, maxCostMicrosPerCall: ceiling });
  return createPlannerRoutingPolicy({
    plannerProvider: CODEX_CLI_PLANNER_PROVIDER, plannerAdapterRevision: CODEX_CLI_PLANNER_ADAPTER_REVISION,
    routine: route('routine'), repair: route('repair'), critic: route('critic'), 'expert-critic': route('expert-critic'),
    maxInputTokens: CODEX_CLI_PLANNER_MAX_INPUT, maxOutputTokens: CODEX_CLI_PLANNER_MAX_OUTPUT,
    maxRepairCallsPerTask: bounded(options.maxRepairCallsPerTask, 24, 1, 24), maxConcurrentModelCalls: bounded(options.maxConcurrentModelCalls, 2, 1, 8),
  });
}

const aborted = () => new DOMException('The operation was aborted.', 'AbortError');

/** One verified executable serves every planner/critic route; image services remain separately composed. */
export function createCodexCliGeneralImageProviderBackend(options: CodexCliGeneralImageProviderOptions): GeneralImageProviderBackend {
  if (!isAbsolute(options.executablePath ?? CODEX_CLI_DEFAULT_EXECUTABLE)) throw new Error('The planner executable path must be absolute.');
  const path = options.executablePath ?? CODEX_CLI_DEFAULT_EXECUTABLE;
  const serviceTier = options.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER;
  if (!CODEX_CLI_SERVICE_TIERS.includes(serviceTier)) throw new Error('Invalid Codex CLI routing configuration.');
  const routes = resolveCodexCliRoutes(options.routes), policy = createCodexCliRoutingPolicy(options);
  const turnTimeoutMs = bounded(options.turnTimeoutMs, 300_000, 10_000, 900_000);
  const inactivityTimeoutMs = bounded(options.inactivityTimeoutMs, CODEX_CLI_INACTIVITY_TIMEOUT_MS, 50, 900_000);
  const { onDiagnostic: observer, onProcessStart: onStart, beforeDispatch } = options;
  const warm = new CodexAppServerRunner(policy.maxConcurrentModelCalls);
  const closing = new AbortController();
  const activeExec = new Set<ReturnType<typeof runCodexCliProcess>>();
  let execCleanupUncertain = false;
  let inFlight = 0, halted = false;
  // Codex halts are permanent for the life of the engine, so the advisory halted state has no end time.
  let haltedSince = 0;
  const halt = () => { if (!halted) haltedSince = Date.now(); halted = true; };
  // Advisory only: why the provider refused the last turn (quota, rate limit, sign-in); a clean turn clears it.
  let providerState = null as GeneralImageProviderState | null;
  let reported = '';
  const reportUnavailable = (error: unknown) => { if (error instanceof PlannerExecutableProfileError && error.message !== reported) { reported = error.message; options.onUnavailable?.(error.message); } };
  let verified: { identity: VerifiedClaudeExecutable; appServer: boolean } | null = null;
  // The full digest runs once; dispatchers still recheck the pathname and inode before each turn.
  const executable = async (signal: AbortSignal, deadline: number) => {
    if (verified) return verified;
    const profile = options.executableProfile ?? CODEX_APP_SERVER_PROFILE;
    try {
      const identity = await verifyCodexExecutable(path, signal, deadline, profile);
      return verified = { identity, appServer: profile.versionLine === CODEX_APP_SERVER_PROFILE.versionLine };
    } catch (error) {
      if (options.executableProfile || !(error instanceof PlannerExecutableProfileError)) throw error;
      try {
        const identity = await verifyCodexExecutable(path, signal, deadline, CODEX_CLI_PROFILE);
        return verified = { identity, appServer: false };
      } catch (legacyError) {
        throw legacyError instanceof PlannerExecutableProfileError ? error : legacyError;
      }
    }
  };
  return {
    async status(signal) {
      if (signal.aborted) throw aborted();
      let providerReady = false;
      let missing: GeneralImageEngineProblem | null = null;
      if (!halted) try { await executable(signal, performance.now() + 15_000); providerReady = !halted; } catch (error) { if (error instanceof CodexCliCleanupUncertainError) halt(); verified = null; missing = generalImageMissingCommandProblem(error, CODEX_CLI_PLANNER_PROVIDER); reportUnavailable(error); /* Readiness does not probe subscription or authentication. */ }
      if (signal.aborted) throw aborted();
      // A failed executable check is the doctor's problem; a remembered quota or rate limit would hide it.
      const state: GeneralImageProviderState | null = halted ? { kind: 'halted', since: haltedSince } : (providerState = currentPlannerState(providerState, Date.now())) && providerReady ? providerState : null;
      return { version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: CODEX_CLI_PLANNER_PROVIDER, model: policy.routine.model, modelRouting: policy, providerReady, imageService: null, ...(missing ? { engineProblem: missing } : {}), ...(state ? { providerState: state } : {}) };
    },
    async propose(request, signal, deadlineAt) {
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw aborted();
      if (halted) throw new UnsentModelTurnError('model-provider-unavailable');
      signal = AbortSignal.any([signal, closing.signal]);
      const route = request.routing.route;
      if (!matchesProviderRoutingPolicy(request, policy.policyId) || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(route) : request.role !== 'planner' || !['routine', 'repair'].includes(route))) throw new UnsentModelTurnError('provider-refused');
      const selected = policy[route], { model } = routes[route];
      const effort = request.operationScene || request.layerProgram ? options.operationPlanEffort ?? routes[route].effort : routes[route].effort;
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.maxModelCostMicros) || request.maxModelCostMicros < reservedMicros) throw new UnsentModelTurnError('provider-refused', null, 'codex-cli:allowance', 'allowance-exhausted');
      if (inFlight >= policy.maxConcurrentModelCalls) throw new UnsentModelTurnError('provider-refused');
      const deadline = performance.now() + Math.min(turnTimeoutMs, deadlineAt === undefined ? turnTimeoutMs : deadlineAt - Date.now());
      let hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route, model, reservedMicros, usage: null };
      let process: CodexCliTurnDiagnostic['process'] = null, stream: CodexCliStreamDiagnostic | null = null;
      const appServerFailures: CodexCliTurnDiagnostic['appServerFailures'][number][] = [];
      const trackAppServerFailure = ({ failure, protocolFailure, dispatched }: CodexAppServerReceipt) => {
        if (failure !== null) appServerFailures.push({ failure, protocolFailure, dispatched });
      };
      let dispatched = false;
      let usage: GeneralImageModelUsage | null = null;
      let stage: CodexCliTurnDiagnostic['stage'] = 'configuration', delivered = false;
      inFlight += 1;
      let turnResult: { proposal: NonNullable<ReturnType<typeof admitCodexStream>['proposal']>; receipt: GeneralImageModelReceipt };
      try {
        // Verified review contexts are keyed by the caller's request identity.
        const projected = await runWorkerRaster(signal, () => projectCodexRequest(request));
        let admitted: Awaited<ReturnType<typeof executable>>;
        try { admitted = await executable(signal, deadline - 5000); }
        catch (error) {
          if (error instanceof CodexCliCleanupUncertainError) halt();
          if (signal.aborted) throw aborted();
          // A turn whose deadline left no room for the digest is this turn's refusal, not a backend outage; keep any cached identity.
          if (performance.now() >= deadline - 5000) throw new UnsentModelTurnError('provider-refused', null, 'codex-cli:verify-deadline');
          verified = null; throw new UnsentModelTurnError('model-provider-unavailable');
        }
        let currentPrompt = projected.prompt;
        let invalidProposalRetries = 0;
        const proposalDiagnostics: GeneralImageProposalDiagnostic[] = [];
        let inactivityRetries = 0;
        let useExec = false;
        let restartAllowed = true;
        const authFile = admitted.appServer ? await codexAppServerAuthFile().catch(() => {
          if (signal.aborted) throw aborted();
          throw new UnsentModelTurnError('provider-refused', null, 'codex-cli:process:setup');
        }) : null;
        for (;;) {
          stage = 'process';
          let result: Awaited<ReturnType<typeof runCodexCliProcess>> | CodexAppServerResult;
          // Setup can fail during recovery, so preserve the hold if an earlier attempt dispatched.
          try {
            const input = { executable: admitted.identity, model, effort, serviceTier, ...projected, prompt: currentPrompt, deadline, inactivityTimeoutMs, onStart, beforeDispatch };
            if (authFile && !useExec) {
              const warmResult = await warm.run({ ...input, role: request.role, authFile, restartAllowed }, signal);
              if (warmResult.restartAfter) {
                restartAllowed = false;
                trackAppServerFailure(warmResult.restartAfter);
                dispatched ||= warmResult.restartAfter.dispatched;
              }
              trackAppServerFailure(warmResult.receipt);
              dispatched ||= warmResult.receipt.dispatched;
              if (!restartAllowed && codexAppServerCanFallBack(warmResult) && warm.available && !halted && !signal.aborted
                && performance.now() < deadline - CODEX_CLI_MIN_RETRY_WINDOW_MS) {
                useExec = true;
                process = warmResult.receipt;
                continue;
              }
              result = warmResult;
            } else {
              const execInput = useExec && authFile ? {
                ...input, authFile,
                beforeDispatch: () => {
                  if (halted || !warm.available) throw new Error('The Codex transport is unavailable.');
                  beforeDispatch?.();
                },
              } : input;
              const exec = runCodexCliProcess(execInput, signal).then(result => {
                if (!result.receipt.groupAbsent || !result.receipt.workspaceRemoved) execCleanupUncertain = true;
                return result;
              });
              activeExec.add(exec);
              try { result = await exec; }
              finally { activeExec.delete(exec); }
            }
          }
          catch (error) { if (signal.aborted) throw aborted(); if (error instanceof GeneralImageModelTurnError) throw error; throw new GeneralImageModelTurnError('provider-refused', dispatched ? hold : null, 'codex-cli:process:setup'); }
          process = result.receipt;
          dispatched ||= 'transport' in process ? process.dispatched : process.pid !== null;
          if (process.groupAbsent === false || process.workspaceRemoved === false) halt();
          if (process.failure === 'spawn-error' && process.pid === null) verified = null;
          if (signal.aborted) throw aborted();
          if (process.failure !== null || (!('transport' in process) && process.exitCode !== 0)) {
            // A silent CLI hang detected by the inactivity watchdog retries once while time remains, distinct from slow streaming.
            if (process.failure === 'inactivity' && !('restartAfter' in result) && inactivityRetries < 1 && !halted && !signal.aborted
              && performance.now() < deadline - CODEX_CLI_MIN_RETRY_WINDOW_MS) {
              inactivityRetries += 1;
              continue;
            }
            if (result.usageLimited && reported !== CODEX_CLI_USAGE_LIMIT) { reported = CODEX_CLI_USAGE_LIMIT; options.onUnavailable?.(CODEX_CLI_USAGE_LIMIT); }
            const cause = 'transport' in process ? codexAppServerRefusalCause({ ...result, receipt: process }) : codexProcessRefusalCause({ ...result, receipt: process });
            const stateKind = generalImageProviderStateKindForCause(cause);
            const usedUp = stateKind === 'quota' ? plannerUsageLimit(CODEX_CLI_PLANNER_PROVIDER, 'quotaResetsAtMs' in result ? result.quotaResetsAtMs : null, Date.now()) : null;
            if (stateKind) providerState = usedUp?.state ?? { kind: stateKind, since: Date.now() };
            const detail = 'transport' in process ? process.protocolFailure : null;
            const execSchemaRejected = !('transport' in process) && 'schemaRejected' in result && result.schemaRejected === true;
            const execHttpStatus = !('transport' in process) && 'providerHttpStatus' in result ? result.providerHttpStatus : undefined;
            const schemaRejected = Boolean(detail?.schemaRejected || execSchemaRejected);
            const tags = schemaRejected
              ? ['schema-rejected', detail?.httpStatus ?? execHttpStatus].filter(value => value !== undefined)
              : [process.failure ?? 'exit', detail?.serverError, detail?.httpStatus].filter(value => value !== undefined);
            // A refusal proven to happen before dispatch releases its hold instead of leaving it unconfirmed.
            const Refusal = dispatched ? GeneralImageModelTurnError : UnsentModelTurnError;
            throw new Refusal('provider-refused', dispatched ? hold : null, `codex-cli:process:${tags.join(':')}`, cause, undefined, usedUp?.problem);
          }
          stage = 'admission';
          const admission = admitCodexStream(result.stdout, result.lastMessage, request, { execReconnectNotices: useExec });
          stream = admission.diagnostic; usage = admission.usage;
          if (admission.error?.diagnostic) {
            proposalDiagnostics.push(admission.error.diagnostic);
            hold = { ...hold, proposalDiagnostics: Object.freeze([...proposalDiagnostics]) };
          }
          const receipt: GeneralImageModelReceipt = { ...hold, usage };
          if (admission.error || admission.proposal === null) {
            const error = admission.error ?? new GeneralImageModelTurnError('invalid-proposal');
            // Feed the validator's structural reason back once on invalid-proposal so a repairable schema or capability mismatch can recover in this turn.
            if (error.reason === 'invalid-proposal' && invalidProposalRetries < 1 && !halted && !signal.aborted && performance.now() < deadline - 5000) {
              invalidProposalRetries += 1;
              const detail = error.detail?.trim() || 'The proposal did not match the output schema or request capabilities.';
              currentPrompt = `${projected.prompt}\n\nYour previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${request.role} JSON object matching the output schema and allowed capabilities for this request.`;
              continue;
            }
            throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause, undefined, error.problem);
          }
          if (usage === null) throw new GeneralImageModelTurnError('provider-refused', receipt, 'codex-cli:usage');
          if (signal.aborted) throw aborted();
          if (performance.now() >= deadline) throw new GeneralImageModelTurnError('provider-refused', receipt, 'codex-cli:deadline', 'turn-deadline');
          delivered = true; providerState = null; stage = 'validated';
          turnResult = { proposal: admission.proposal, receipt };
          break;
        }
      } finally {
        inFlight -= 1;
        const diagnostic: CodexCliTurnDiagnostic = Object.freeze({ version: 1, taskId: request.taskId, route, model, effort, stage, process, appServerFailures: Object.freeze(appServerFailures), stream, usage, chargedMicros: 0, delivery: delivered ? 'pending' : 'refused' });
        try { void Promise.resolve(observer?.(diagnostic)).catch(() => undefined); } catch { /* Observation cannot grant a call or alter a proposal. */ }
      }
      // A Stop observed while the diagnostic was published still wins over delivery.
      if (signal.aborted) throw aborted();
      return turnResult;
    },
    async close() {
      halt();
      closing.abort();
      const [warmClose] = await Promise.allSettled([warm.close(), ...activeExec]);
      if (warmClose.status === 'rejected') throw warmClose.reason;
      if (execCleanupUncertain) throw new Error('The Codex CLI process could not be collected.');
    },
    async imageEdit() { throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.'); },
  };
}
