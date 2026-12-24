import { GeneralImageAllowanceMismatchError, GeneralImageModelTurnError, GeneralImageUnsentModelRequestError, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import {
  generalImageModelCallCapacity,
  isModelUsageWithinPolicy,
  parseGeneralImageModelReceipt,
  parseGeneralImageModelRoutingPolicy,
  receiptMatchesRouteProvider,
} from '@/lib/automation/generalImage/modelRouting';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  type GeneralImageModelRequest,
  type GeneralImageModelReceipt,
  type GeneralImageProposal,
  type GeneralImageSpendLedgerSnapshot,
  type GeneralImageTaskInput,
  type GeneralImageTaskTerminalReason,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';

interface ModelTurnPorts<RequestToken> {
  readonly view: () => GeneralImageTaskView;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly status: () => GeneralImageWorkerStatus | null;
  readonly input: () => GeneralImageTaskInput | null;
  readonly disposed: () => boolean;
  readonly live: (run: number) => boolean;
  readonly signal: () => AbortSignal;
  readonly beginRequest: (kind: 'critic' | 'planner', detail: { reservedMicros: number; candidateId?: string }) => RequestToken;
  readonly endRequest: (request: RequestToken) => void;
  readonly applyWorkerLedger: (ledger: GeneralImageSpendLedgerSnapshot) => void;
  readonly fail: (run: number, reason: GeneralImageTaskTerminalReason, message: string, phase: 'failed') => void;
  readonly propose: GeneralImageWorkerPort['propose'];
}

/** A critic turn that has not answered by now is given up, so a stalled provider never leaves a draft on "Checking" until the task limit. */
export const GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS = 90_000;

/** A critic turn gave no answer in time. Its own outcome: a review that could not finish, not an unavailable provider. */
export class GeneralImageCriticStallError extends Error {
  constructor() {
    super('The critic did not answer in time.');
    this.name = 'GeneralImageCriticStallError';
  }
}

export class ModelAdmissionError extends Error {
  constructor(
    message: string,
    readonly reason: GeneralImageTaskTerminalReason,
    readonly refusalCause: GeneralImageModelRefusalCause | null = null,
    readonly problem: GeneralImageEngineProblem | null = null,
  ) {
    super(message);
  }
}

/** The worker checks the sandbox pause before it books or calls anything, and says these two kinds on a turn only there. */
const refusedByPause = (error: unknown): boolean => error instanceof GeneralImageModelTurnError && error.reason === 'model-provider-unavailable'
  && error.receipt === null && (error.problem?.kind === 'sandbox-recovering' || error.problem?.kind === 'sandbox-down');

export function createGeneralImageModelTurns<RequestToken>(modelCallCap: number, ports: ModelTurnPorts<RequestToken>) {
  let modelAllowance = 0;
  let modelReserved = 0;
  let taskModelReserved = 0;
  let repairModelCalls = 0;
  let modelReceiptInvalid = false;

  function resetTask() {
    taskModelReserved = 0;
    repairModelCalls = 0;
  }

  const plannerCallBudget = (repair: boolean) =>
    generalImageModelCallCapacity({
      criticCeiling: ports.status()?.modelRouting.critic.maxCostMicrosPerCall ?? 0,
      expertCriticCeiling: ports.status()?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0,
      modelCalls: ports.view().modelCalls,
      maxModelCalls: modelCallCap,
      repairCalls: repairModelCalls,
      maxRepairCalls: repair ? ports.status()?.modelRouting.maxRepairCallsPerTask ?? 0 : null,
      ceiling: ports.status()?.modelRouting[repair ? 'repair' : 'routine'].maxCostMicrosPerCall ?? 0,
      assignmentReserved: modelReserved,
      assignmentAllowance: modelAllowance,
      taskReserved: taskModelReserved,
      taskAllowance: ports.input()?.maxModelCostMicros ?? 0,
    });
  const plannerCallBudgetFields = (repair: boolean) => {
    const capacity = plannerCallBudget(repair);
    const advertised = ports.status()?.modelCallCapacity;
    return {
      remainingModelCalls: capacity?.remainingPlannerCalls ?? 0,
      ...(capacity && advertised?.version === GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA && advertised.ready === true
        ? { modelCallCapacity: capacity }
        : {}),
    };
  };

  const reserveModelCall = (request: GeneralImageModelRequest): Readonly<{ ceiling: number; assignmentId: string | null }> => {
    const status = ports.status();
    const policy = status?.modelRouting;
    const input = ports.input();
    if (!policy || status?.provider !== policy.plannerProvider || policy.policyId !== request.routingPolicyId || !input) {
      throw new ModelAdmissionError(MODEL_COPY.unavailable, 'provider-unavailable');
    }
    if (ports.view().modelCalls >= modelCallCap) throw new ModelAdmissionError(MODEL_COPY.limit, 'model-call-limit');
    if (request.routing.route === 'repair' && repairModelCalls >= policy.maxRepairCallsPerTask) {
      throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
    }
    const ceiling = policy[request.routing.route].maxCostMicrosPerCall;
    if (modelReserved + ceiling > modelAllowance || taskModelReserved + ceiling > input.maxModelCostMicros) {
      throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
    }
    const assignmentId = ports.view().assignmentId;
    modelReserved += ceiling;
    taskModelReserved += ceiling;
    if (request.routing.route === 'repair') repairModelCalls += 1;
    ports.set({ modelCalls: ports.view().modelCalls + 1, modelCostMicros: modelReserved });
    return { ceiling, assignmentId };
  };

  const refundModelCall = (request: GeneralImageModelRequest, reservation: ReturnType<typeof reserveModelCall>): void => {
    if (ports.disposed() || ports.view().assignmentId !== reservation.assignmentId) return;
    modelReserved -= reservation.ceiling;
    const sameTask = ports.view().taskId === request.taskId;
    if (sameTask) {
      taskModelReserved -= reservation.ceiling;
      if (request.routing.route === 'repair') repairModelCalls -= 1;
    }
    const tasks = ports.view().tasks.some(task => task.taskId === request.taskId)
      ? Object.freeze(
          ports.view().tasks.map(task => (task.taskId === request.taskId ? Object.freeze({ ...task, modelCalls: task.modelCalls - 1 }) : task)),
        )
      : ports.view().tasks;
    ports.set({ modelCostMicros: modelReserved, ...(sameTask ? { modelCalls: ports.view().modelCalls - 1 } : {}), tasks });
  };

  const reconcileModelReceipt = (
    value: unknown,
    request: GeneralImageModelRequest,
    reservation: Readonly<{ ceiling: number; assignmentId: string | null }>,
    run: number,
  ): void => {
    if (!ports.live(run) || ports.view().assignmentId !== reservation.assignmentId || ports.view().taskId !== request.taskId || ports.view().intentRevision !== request.intentEpoch) {
      return;
    }
    const receipt = parseGeneralImageModelReceipt(value);
    const policy = ports.status()?.modelRouting;
    if (
      !receipt
      || !policy
      || receipt.taskId !== request.taskId
      || receipt.intentEpoch !== request.intentEpoch
      || receipt.policyId !== request.routingPolicyId
      || receipt.route !== request.routing.route
      || !receiptMatchesRouteProvider(receipt, policy, request.routing.route)
      || receipt.model !== policy[request.routing.route].model
      || receipt.reservedMicros > reservation.ceiling
      || (receipt.usage === null && receipt.reservedMicros !== reservation.ceiling)
      || (receipt.usage !== null && !isModelUsageWithinPolicy(receipt.usage, policy, request.routing.route))
    ) {
      modelReceiptInvalid = true;
      throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
    }
    modelReserved -= reservation.ceiling - receipt.reservedMicros;
    taskModelReserved -= reservation.ceiling - receipt.reservedMicros;
    // The receipt records which reference previews left with this call, so a planner reference send is on the record too.
    const referenceAssetIds = request.previews.filter(preview => preview.role === 'reference').map(preview => preview.assetId);
    // Only the request decides this field; a worker-claimed value is dropped.
    const { referenceAssetIds: _claimed, ...reported } = receipt;
    const retained: GeneralImageModelReceipt = Object.freeze({
      ...reported,
      usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }),
      ...(referenceAssetIds.length > 0 ? { referenceAssetIds: Object.freeze(referenceAssetIds) } : {}),
    });
    ports.set({
      modelCostMicros: modelReserved,
      modelReceipts: Object.freeze([...ports.view().modelReceipts, retained].slice(-modelCallCap * GENERAL_IMAGE_LIMITS.maxAssignmentTasks)),
    });
  };

  /** `reviewedCandidateId` names the staged draft a critic turn checks; it rides on activeRequest only and never on planner turns. */
  const proposeModelTurn = async (run: number, request: GeneralImageModelRequest, reviewedCandidateId?: string): Promise<GeneralImageProposal | null> => {
    if (!ports.live(run) || request.intentEpoch !== ports.view().intentRevision) return null;
    const reservation = reserveModelCall(request);
    if (!ports.live(run) || request.intentEpoch !== ports.view().intentRevision) return null;
    const critic = request.layerProgram?.mode === 'review';
    const active = ports.beginRequest(critic ? 'critic' : 'planner', {
      reservedMicros: reservation.ceiling,
      ...(critic && request.role === 'critic' && reviewedCandidateId !== undefined ? { candidateId: reviewedCandidateId } : {}),
    });
    const taskSignal = ports.signal();
    // The second plan asked for a missing part (accountForRequest) is optional: a stalled one must not use up the time the
    // first plan needs to render, nor end the task.
    const secondPlan = request.layerProgram?.mode === 'plan' && request.routing.route === 'repair';
    const stall = critic && request.role === 'critic' || secondPlan ? new AbortController() : null;
    const stallTimer = stall ? setTimeout(() => stall.abort(), GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS) : null;
    let reconciling = false;
    try {
      const result = await ports.propose(request, stall ? AbortSignal.any([taskSignal, stall.signal]) : taskSignal);
      if (stallTimer !== null) clearTimeout(stallTimer);
      reconciling = true;
      reconcileModelReceipt(result.receipt, request, reservation, run);
      return result.proposal;
    } catch (error) {
      // A stall is only a failure of the call itself, never of reconciling an answer that did arrive.
      const stalled = !reconciling && stall?.signal.aborted === true && !taskSignal.aborted;
      if (stallTimer !== null) clearTimeout(stallTimer);
      if (
        (error instanceof GeneralImageUnsentModelRequestError || refusedByPause(error))
        && ports.live(run)
        && ports.view().assignmentId === reservation.assignmentId
        && ports.view().taskId === request.taskId
      ) {
        refundModelCall(request, reservation);
        if (error instanceof GeneralImageUnsentModelRequestError) throw error;
      }
      if (
        error instanceof GeneralImageAllowanceMismatchError
        && ports.live(run)
        && ports.view().assignmentId === reservation.assignmentId
        && ports.view().taskId === request.taskId
      ) {
        refundModelCall(request, reservation);
        if (error.assignment) ports.applyWorkerLedger(error.assignment);
        if (request.layerProgram?.mode === 'repair' || secondPlan) throw new ModelAdmissionError(error.message, 'internal');
        ports.fail(run, 'internal', error.message, 'failed');
        return null;
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'invalid-model-receipt') {
        if (!ports.live(run) || ports.view().assignmentId !== reservation.assignmentId || ports.view().taskId !== request.taskId || ports.view().intentRevision !== request.intentEpoch) {
          return null;
        }
        modelReceiptInvalid = true;
        throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
      }
      if (error instanceof GeneralImageModelTurnError && error.receipt !== null) {
        reconcileModelReceipt(error.receipt, request, reservation, run);
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'model-budget-exhausted') {
        throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
      }
      // Same terminal reason as a used-up allowance, so a finished draft is still delivered; only the words differ.
      if (error instanceof GeneralImageModelTurnError && error.reason === 'model-allowance-unconfirmed') {
        throw new ModelAdmissionError(MODEL_COPY.allowanceUnconfirmed, 'model-allowance');
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'model-repair-limit-reached') {
        throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'routing-policy-changed') {
        throw new ModelAdmissionError(MODEL_COPY.policyChanged, 'provider-unavailable');
      }
      if (error instanceof GeneralImageModelTurnError && (error.reason === 'model-provider-unavailable' || error.reason === 'provider-refused')) {
        throw new ModelAdmissionError(
          error.refusalCause ? MODEL_COPY.refusal[error.refusalCause] : MODEL_COPY.providerUnavailable,
          'provider-unavailable',
          error.refusalCause,
          error.problem,
        );
      }
      if (stalled) throw new GeneralImageCriticStallError();
      throw error;
    } finally {
      if (stallTimer !== null) clearTimeout(stallTimer);
      ports.endRequest(active);
    }
  };

  return {
    propose: proposeModelTurn,
    budgetFields: plannerCallBudgetFields,
    resetTask,
    startAssignment(allowance: number, reuse: boolean) {
      if (!reuse) modelReserved = 0;
      modelAllowance = allowance;
      modelReceiptInvalid = false;
      resetTask();
    },
    get allowance() { return modelAllowance; },
    get reserved() { return modelReserved; },
    get invalidReceipt() { return modelReceiptInvalid; },
  };
}

type WorkerAdmissionRefusal = Readonly<{
  message: string;
  phase: 'failed' | 'partial';
  notice?: 'worker-unavailable' | 'worker-changed';
  noticeText?: string;
}>;

export function createGeneralImageWorkerAdmission() {
  let pairedStatus: GeneralImageWorkerStatus | null = null;
  let pairedRoutingFingerprint: string | null = null;

  return {
    reset() {
      pairedStatus = null;
      pairedRoutingFingerprint = null;
    },
    check(status: GeneralImageWorkerStatus): WorkerAdmissionRefusal | null {
      if (status.version !== GENERAL_IMAGE_PROTOCOL || status.runtime !== 'ready') {
        return { message: 'The paired worker is unavailable.', phase: 'failed', notice: 'worker-unavailable' };
      }
      if (!status.providerReady) return { message: MODEL_COPY.providerUnavailable, phase: 'partial', notice: 'worker-unavailable' };
      if (!parseGeneralImageModelRoutingPolicy(status.modelRouting) || status.provider !== status.modelRouting.plannerProvider) {
        return { message: MODEL_COPY.unavailable, phase: 'partial' };
      }
      const routingFingerprint = JSON.stringify(status.modelRouting);
      if (pairedStatus === null) {
        pairedStatus = status;
        pairedRoutingFingerprint = routingFingerprint;
        return null;
      }
      if (pairedRoutingFingerprint !== routingFingerprint
        || pairedStatus.workerId !== status.workerId
        || pairedStatus.provider !== status.provider
        || pairedStatus.model !== status.model
        || (status.imageService !== null
          && (pairedStatus.imageService?.provider !== status.imageService.provider
            || pairedStatus.imageService?.model !== status.imageService.model
            || pairedStatus.imageService?.maxCostMicrosPerCall !== status.imageService.maxCostMicrosPerCall
            || pairedStatus.imageService?.executionRevision !== status.imageService.executionRevision))
      ) {
        return {
          message: 'The paired worker changed during this assignment. Start a new task to review the new provider choices.',
          phase: 'failed',
          notice: 'worker-changed',
          noticeText: 'The paired worker changed during this assignment.',
        };
      }
      return null;
    },
  };
}
