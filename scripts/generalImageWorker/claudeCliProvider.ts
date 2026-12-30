import { runWorkerRaster } from './computePool';
/**
 * Pinned Claude CLI planner/critic backend: the same status/propose surface as the Gemini backend, served by the local
 * subscription CLI. Turns cost the OpenAI/Gemini ledgers nothing; receipts carry exact tokens and a $0 estimate.
 */
import { isAbsolute } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageMissingCommandProblem, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelReceipt, type GeneralImageModelRoute, type GeneralImageModelRoutingPolicy, type GeneralImageModelUsage } from '@/lib/automation/generalImage/types';
import type { GeneralImageProviderBackend } from './provider';
import { ImageServiceFailure } from './imageServiceFailure';
import { refusedBeforeSending, UnsentModelTurnError } from './unsentModelTurnError';
import { createPlannerRoutingPolicy, matchesProviderRoutingPolicy } from './policyIdentity';
import { admitClaudeStream, CLAUDE_CLI_DEFAULT_MODEL, claudeCliModelUsage, projectClaudeRequest, type ClaudeCliFailureDiagnostic, type ClaudeCliStreamDiagnostic, type ClaudeCliUsageLimit } from './claudeCliProtocol';
import {
  CLAUDE_CLI_EFFORTS, CLAUDE_CLI_PROFILE, currentPlannerState, PlannerExecutableChangedError, PlannerExecutableProfileError, plannerUsageLimit, recheckClaudeExecutable, runClaudeCliProcess, verifyClaudeExecutable,
  type ClaudeCliEffort, type ClaudeCliExecutableProfile, type ClaudeProcessReceipt, type VerifiedClaudeExecutable,
} from './claudeCliProcess';
import { ClaudeExecutableRefusedError, isClaudeVersionBelow, MACOS_CLAUDE_SIGNATURE, verifySignedClaude, type ClaudeSignaturePort } from './claudeSignature';

export const CLAUDE_CLI_PLANNER_PROVIDER = 'claude-cli' as const;
export const CLAUDE_CLI_NOT_SIGNED_IN = 'The Claude CLI is not signed in, so every planner and critic turn is refused. Run the claude command once, sign in, then start the task again.';
export const CLAUDE_CLI_USAGE_LIMIT = 'The Claude plan has reached its usage limit, so every planner and critic turn is refused. Run the claude command to see when it resets, or choose another --planner-provider.';
export const CLAUDE_CLI_TOO_OLD = 'The Claude CLI is too old for this engine: it does not know an option every planner and critic turn uses, so each one is refused. Update it (claude update), then start the engine again.';
export const CLAUDE_CLI_UNKNOWN_ANSWER = 'The Claude CLI was updated and answers in a way this engine does not know yet, so its answer was not used.';
/** The newest version a real question was asked through this adapter; an unreadable answer from a later one is its new form, not a slip to repair. */
const CLAUDE_CLI_ANSWERS_KNOWN_TO = '2.1.358';
export const CLAUDE_CLI_PLANNER_ADAPTER_REVISION = 'claude-cli-stream-json-v1' as const;
export const CLAUDE_CLI_PLANNER_MAX_INPUT = 64_000;
export const CLAUDE_CLI_PLANNER_MAX_OUTPUT = 8192;
/** Subscription turns reserve a nominal ceiling only so shared receipt admission (reservedMicros > 0) holds; nothing is charged. */
export const CLAUDE_CLI_NOMINAL_CEILING_MICROS = 1000;
const ROUTES: readonly GeneralImageModelRoute[] = ['routine', 'repair', 'critic', 'expert-critic'];
/** Planner and routine critic routes use low effort; only expert-critic uses medium effort. Every route defaults to Opus 5.5. */
export const CLAUDE_CLI_ROUTE_DEFAULTS: Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: ClaudeCliEffort }>>> = Object.freeze({
  routine: Object.freeze({ model: CLAUDE_CLI_DEFAULT_MODEL, effort: 'low' }),
  repair: Object.freeze({ model: CLAUDE_CLI_DEFAULT_MODEL, effort: 'low' }),
  critic: Object.freeze({ model: CLAUDE_CLI_DEFAULT_MODEL, effort: 'low' }),
  'expert-critic': Object.freeze({ model: CLAUDE_CLI_DEFAULT_MODEL, effort: 'medium' }),
});
export type ClaudeCliRouteConfiguration = Readonly<Partial<Record<GeneralImageModelRoute, Readonly<{ model?: string; effort?: ClaudeCliEffort }>>>>;

export interface ClaudeCliTurnDiagnostic {
  readonly version: 1;
  readonly taskId: string;
  readonly route: GeneralImageModelRoute;
  readonly model: string;
  readonly effort: ClaudeCliEffort;
  readonly stage: 'configuration' | 'process' | 'admission' | 'validated';
  readonly process: ClaudeProcessReceipt | null;
  readonly stream: ClaudeCliStreamDiagnostic | null;
  readonly failure: ClaudeCliFailureDiagnostic | null;
  readonly usage: GeneralImageModelUsage | null;
  /** The CLI's own total_cost_usd: API-equivalent telemetry, never a ledger charge. */
  readonly reportedCostUsd: number | null;
  readonly chargedMicros: 0;
  readonly delivery: 'refused' | 'pending';
}
export interface ClaudeCliGeneralImageProviderOptions {
  /** Absolute path to the CLI; its realpath must be signed by Anthropic (macOS) or match executableProfile. */
  readonly executablePath: string;
  readonly workerId: string;
  readonly routes?: ClaudeCliRouteConfiguration;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
  /** Per-route nominal reservation in micros (default 1000); receipts settle at 0. */
  readonly nominalCeilingMicros?: number;
  /** Upper bound on one CLI turn, further capped by the caller's deadlineAt (default 300 s). */
  readonly turnTimeoutMs?: number;
  /** The CLI's own --max-budget-usd guard per turn (default 2). */
  readonly maxBudgetUsdPerTurn?: number;
  /** A build approved at launch; then no signature is asked for, unless `profileFollowsInstall`. */
  readonly executableProfile?: ClaudeCliExecutableProfile;
  /** The profile is only what was installed at launch, so a signed update is taken too. */
  readonly profileFollowsInstall?: boolean;
  /** Null where the system checks no signatures (default: macOS only). */
  readonly signature?: ClaudeSignaturePort | null;
  readonly onDiagnostic?: (value: ClaudeCliTurnDiagnostic) => unknown;
  readonly onProcessStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
  /** Told once per distinct reason why the executable was refused, so the launcher can print it. */
  readonly onUnavailable?: (reason: string) => void;
}

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid Claude CLI routing configuration.');
  return value;
}
export function resolveClaudeCliRoutes(routes: ClaudeCliRouteConfiguration = {}): Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: ClaudeCliEffort }>>> {
  return Object.freeze(Object.fromEntries(ROUTES.map(route => {
    const model = routes[route]?.model?.trim() || CLAUDE_CLI_ROUTE_DEFAULTS[route].model, effort = routes[route]?.effort ?? CLAUDE_CLI_ROUTE_DEFAULTS[route].effort;
    if (!/^claude-[a-z0-9-]{1,80}$/.test(model) || !CLAUDE_CLI_EFFORTS.includes(effort)) throw new Error('Invalid Claude CLI routing configuration.');
    return [route, Object.freeze({ model, effort })];
  }))) as Readonly<Record<GeneralImageModelRoute, Readonly<{ model: string; effort: ClaudeCliEffort }>>>;
}
/** Effort is a transport setting, not part of the shared policy identity; diagnostics record it per turn. */
export function createClaudeCliRoutingPolicy(options: Pick<ClaudeCliGeneralImageProviderOptions, 'routes' | 'maxRepairCallsPerTask' | 'maxConcurrentModelCalls' | 'nominalCeilingMicros'> = {}): GeneralImageModelRoutingPolicy {
  const routes = resolveClaudeCliRoutes(options.routes), ceiling = bounded(options.nominalCeilingMicros, CLAUDE_CLI_NOMINAL_CEILING_MICROS, 1, 100_000_000);
  const route = (name: GeneralImageModelRoute) => ({ model: routes[name].model, maxCostMicrosPerCall: ceiling });
  return createPlannerRoutingPolicy({
    plannerProvider: CLAUDE_CLI_PLANNER_PROVIDER, plannerAdapterRevision: CLAUDE_CLI_PLANNER_ADAPTER_REVISION,
    routine: route('routine'), repair: route('repair'), critic: route('critic'), 'expert-critic': route('expert-critic'),
    maxInputTokens: CLAUDE_CLI_PLANNER_MAX_INPUT, maxOutputTokens: CLAUDE_CLI_PLANNER_MAX_OUTPUT,
    maxRepairCallsPerTask: bounded(options.maxRepairCallsPerTask, 24, 1, 24), maxConcurrentModelCalls: bounded(options.maxConcurrentModelCalls, 4, 1, 8),
  });
}

const aborted = () => new DOMException('The operation was aborted.', 'AbortError');

/** One verified executable serves every planner/critic route; image services remain separately composed. */
export function createClaudeCliGeneralImageProviderBackend(options: ClaudeCliGeneralImageProviderOptions): GeneralImageProviderBackend {
  if (!isAbsolute(options.executablePath)) throw new Error('The planner executable path must be absolute.');
  const path = options.executablePath, profile = options.executableProfile ?? CLAUDE_CLI_PROFILE;
  const routes = resolveClaudeCliRoutes(options.routes), policy = createClaudeCliRoutingPolicy(options);
  const turnTimeoutMs = bounded(options.turnTimeoutMs, 300_000, 10_000, 900_000);
  const maxBudgetUsd = options.maxBudgetUsdPerTurn ?? 2;
  if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0 || maxBudgetUsd > 10) throw new Error('Invalid Claude CLI routing configuration.');
  const { onDiagnostic: observer, onProcessStart: onStart, beforeDispatch } = options;
  let inFlight = 0, halted = false;
  let reported = '';
  const tell = (reason: string) => { if (reason !== reported) { reported = reason; options.onUnavailable?.(reason); } };
  const reportUnavailable = (error: unknown) => { if (error instanceof PlannerExecutableProfileError || error instanceof ClaudeExecutableRefusedError) tell(error.message); };
  // Advisory: a sign-out or used-up plan a turn met, kept until a turn goes through or the plan's own reset, so the status can say it before the next Send.
  let providerState: GeneralImageProviderState | null = null;
  const usedUp = (limit: ClaudeCliUsageLimit): GeneralImageEngineProblem => {
    const { problem, state } = plannerUsageLimit(CLAUDE_CLI_PLANNER_PROVIDER, limit.resetsAtMs, Date.now());
    providerState = state; tell(CLAUDE_CLI_USAGE_LIMIT);
    return problem;
  };
  let verified: VerifiedClaudeExecutable | null = null;
  const signature = options.signature === undefined ? process.platform === 'darwin' ? MACOS_CLAUDE_SIGNATURE : null : options.signature;
  const approve = async (signal: AbortSignal, deadline: number): Promise<VerifiedClaudeExecutable> => {
    if (!signature || options.executableProfile && !options.profileFollowsInstall) return await verifyClaudeExecutable(path, signal, deadline, profile);
    try { return await verifySignedClaude(path, signal, deadline, signature); }
    catch (refused) {
      if (!options.executableProfile || !(refused instanceof ClaudeExecutableRefusedError)) throw refused;
      // An npm or older copy that was installed at launch stays approved, as its own bytes only.
      return await verifyClaudeExecutable(path, signal, deadline, profile).catch((error: unknown) => { throw error instanceof PlannerExecutableProfileError ? refused : error; });
    }
  };
  // One full check for one unchanged file; the process owner rechecks its identity again immediately before spawn.
  const executable = async (signal: AbortSignal, deadline: number): Promise<VerifiedClaudeExecutable> => {
    if (verified) {
      const known = verified;
      try { await recheckClaudeExecutable(known, signal, deadline); return known; }
      catch (error) { if (!(error instanceof PlannerExecutableChangedError)) throw error; }
    }
    return verified = await approve(signal, deadline);
  };
  const executableProblem = (error: unknown): GeneralImageEngineProblem | null => {
    if (!(error instanceof ClaudeExecutableRefusedError)) return generalImageMissingCommandProblem(error, CLAUDE_CLI_PLANNER_PROVIDER);
    return { kind: error.refusal === 'not-signed' ? 'cli-not-signed' : error.refusal === 'too-old' ? 'cli-not-accepted' : 'cli-answer-unknown', tool: CLAUDE_CLI_PLANNER_PROVIDER };
  };
  return {
    async status(signal) {
      if (signal.aborted) throw aborted();
      let providerReady = false, missing: GeneralImageEngineProblem | null = null;
      if (!halted) try { await executable(signal, performance.now() + 15_000); providerReady = !halted; } catch (error) { verified = null; missing = executableProblem(error); reportUnavailable(error); /* Readiness does not probe subscription or authentication. */ }
      if (signal.aborted) throw aborted();
      const state = providerReady ? currentPlannerState(providerState, Date.now()) : null;
      return { version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: CLAUDE_CLI_PLANNER_PROVIDER, model: policy.routine.model, modelRouting: policy, providerReady, imageService: null, ...(missing ? { engineProblem: missing } : {}), ...(state ? { providerState: state } : {}) };
    },
    async propose(request, signal, deadlineAt) {
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw aborted();
      if (halted) throw new UnsentModelTurnError('model-provider-unavailable');
      const route = request.routing.route;
      if (!matchesProviderRoutingPolicy(request, policy.policyId) || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(route) : request.role !== 'planner' || !['routine', 'repair'].includes(route))) throw new UnsentModelTurnError('provider-refused');
      const selected = policy[route], { model, effort } = routes[route];
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.maxModelCostMicros) || request.maxModelCostMicros < reservedMicros) throw new UnsentModelTurnError('provider-refused', null, 'claude-cli:allowance', 'allowance-exhausted');
      if (inFlight >= policy.maxConcurrentModelCalls) throw new UnsentModelTurnError('provider-refused');
      const deadline = performance.now() + Math.min(turnTimeoutMs, deadlineAt === undefined ? turnTimeoutMs : deadlineAt - Date.now());
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route, model, reservedMicros, usage: null };
      let process: ClaudeProcessReceipt | null = null, stream: ClaudeCliStreamDiagnostic | null = null, failure: ClaudeCliFailureDiagnostic | null = null;
      let usage: GeneralImageModelUsage | null = null, reportedCostUsd: number | null = null;
      let stage: ClaudeCliTurnDiagnostic['stage'] = 'configuration', delivered = false;
      inFlight += 1;
      let turnResult: { proposal: NonNullable<ReturnType<typeof admitClaudeStream>['proposal']>; receipt: GeneralImageModelReceipt };
      try {
        // The caller's own request object: verified review contexts (continuation, mask boundary and coverage, partial application)
        // are keyed by it, so a copy loses them and every continuation review was refused (wave 37: 11 expert reviews).
        const projected = await refusedBeforeSending(() => runWorkerRaster(signal, () => projectClaudeRequest(request)));
        let admitted: VerifiedClaudeExecutable;
        try { admitted = await executable(signal, deadline - 5000); }
        catch (error) {
          if (signal.aborted) throw aborted();
          // A turn whose deadline left no room for the digest is this turn's refusal, not a backend outage; keep any cached identity.
          if (performance.now() >= deadline - 5000) throw new UnsentModelTurnError('provider-refused', null, 'claude-cli:verify-deadline');
          verified = null; reportUnavailable(error);
          throw new UnsentModelTurnError('model-provider-unavailable', null, undefined, null, undefined, executableProblem(error));
        }
        stage = 'process';
        let result: Awaited<ReturnType<typeof runClaudeCliProcess>>;
        // Setup refusals before any spawn (deadline, argv bound, workspace) are this turn's refusal with no hold, never a plain Error.
        // Once the CLI has started it may have sent the turn, so only a refusal without a process gives its hold back.
        let started = false;
        try { result = await runClaudeCliProcess({ executable: admitted, model, effort, maxOutputTokens: policy.maxOutputTokens, maxBudgetUsd, system: projected.system, schemaText: projected.schemaText, input: projected.input, deadline, captureFailureDiagnostic: true, onStart: pid => { started = true; return onStart?.(pid); }, beforeDispatch }, signal); }
        catch (error) { if (signal.aborted) throw aborted(); if (error instanceof GeneralImageModelTurnError) throw error; throw new (started ? GeneralImageModelTurnError : UnsentModelTurnError)('provider-refused', null, 'claude-cli:process:setup'); }
        process = result.receipt; failure = result.failureDiagnostic ?? null;
        if (!process.groupAbsent || !process.workspaceRemoved) halted = true;
        if (process.failure === 'spawn-error' && process.pid === null) verified = null;
        if (signal.aborted) throw aborted();
        if (process.failure !== null || process.exitCode !== 0) {
          reportedCostUsd = failure?.reportedCostUsd ?? null;
          // A signed build is never below the lowest version, so an option it refuses is one a newer version dropped.
          const unknownForm = failure?.cliCause === 'too-old' && admitted.signedVersion !== undefined;
          const cause = unknownForm ? undefined : failure?.cliCause;
          if (unknownForm) tell(CLAUDE_CLI_UNKNOWN_ANSWER);
          if (cause === 'not-signed-in') { providerState = { kind: 'signed-out', since: Date.now() }; tell(CLAUDE_CLI_NOT_SIGNED_IN); }
          // Not kept for the status: a problem there blocks Send, and nothing would check this one again.
          if (cause === 'too-old') tell(CLAUDE_CLI_TOO_OLD);
          if (process.pid === null && process.failure === 'spawn-error') throw new UnsentModelTurnError('provider-refused', null, 'claude-cli:process:spawn-error');
          const problem: GeneralImageEngineProblem | null = failure?.usageLimit ? usedUp(failure.usageLimit) : cause === 'too-old' ? { kind: 'cli-not-accepted', tool: CLAUDE_CLI_PLANNER_PROVIDER } : unknownForm ? { kind: 'cli-answer-unknown', tool: CLAUDE_CLI_PLANNER_PROVIDER } : null;
          throw new GeneralImageModelTurnError('provider-refused', process.pid === null ? null : hold, `claude-cli:process:${process.failure ?? 'exit'}`,
            problem?.kind === 'usage-limit' ? 'provider-quota' : cause === 'not-signed-in' ? 'provider-auth' : process.failure === 'deadline' ? 'turn-deadline' : null, undefined, problem);
        }
        stage = 'admission';
        const admission = admitClaudeStream(result.stdout, request, model);
        stream = admission.diagnostic; reportedCostUsd = admission.diagnostic.reportedCostUsd;
        usage = admission.terminal === null ? null : claudeCliModelUsage(admission.terminal, model, policy.maxInputTokens, policy.maxOutputTokens, Math.max(1, admission.diagnostic.structuredOutputAttempts));
        const receipt: GeneralImageModelReceipt = { ...hold, usage };
        if (admission.error || admission.proposal === null) {
          // Refused, not malformed: a malformed answer is asked for again, and that would be a second question.
          if (admitted.signedVersion !== undefined && isClaudeVersionBelow(CLAUDE_CLI_ANSWERS_KNOWN_TO, admitted.signedVersion) && !admission.usageLimit
            && admission.diagnostic.admission !== 'proposal-refused' && admission.terminal?.is_error !== true) {
            tell(CLAUDE_CLI_UNKNOWN_ANSWER);
            throw new GeneralImageModelTurnError('provider-refused', receipt, 'claude-cli:unknown-answer', null, undefined, { kind: 'cli-answer-unknown', tool: CLAUDE_CLI_PLANNER_PROVIDER });
          }
          const error = admission.error ?? new GeneralImageModelTurnError('invalid-proposal');
          throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause, undefined, admission.usageLimit ? usedUp(admission.usageLimit) : error.problem);
        }
        if (usage === null) throw new GeneralImageModelTurnError('provider-refused', receipt, 'claude-cli:usage');
        if (signal.aborted) throw aborted();
        if (performance.now() >= deadline) throw new GeneralImageModelTurnError('provider-refused', receipt, 'claude-cli:deadline', 'turn-deadline');
        delivered = true; providerState = null; stage = 'validated';
        turnResult = { proposal: admission.proposal, receipt };
      } finally {
        inFlight -= 1;
        const diagnostic: ClaudeCliTurnDiagnostic = Object.freeze({ version: 1, taskId: request.taskId, route, model, effort, stage, process, stream, failure, usage, reportedCostUsd, chargedMicros: 0, delivery: delivered ? 'pending' : 'refused' });
        try { void Promise.resolve(observer?.(diagnostic)).catch(() => undefined); } catch { /* Observation cannot grant a call or alter a proposal. */ }
      }
      // A Stop observed while the diagnostic was published still wins over delivery.
      if (signal.aborted) throw aborted();
      return turnResult;
    },
    async imageEdit() { throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.'); },
  };
}
