import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { saveTextFile } from '@/lib/export/exportFormats';

// The receipt is a projection of local task state. Provider payloads, filenames, and request text are never serialized.
export function generalImageDiagnostic(view: GeneralImageTaskView) {
  const taskId = view.taskId;
  const localTaskId = taskId && /^(?:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|general-image-\d{13}-[a-z\d]{1,16})$/i.test(taskId) ? taskId : null;
  return {
    version: 'request-receipt-v1',
    taskId: localTaskId,
    phase: view.phase,
    terminalReason: view.terminalReason ?? null,
    notice: view.notice?.kind ?? null,
    modelRefusal: view.modelRefusalCause ?? null,
    imageServiceFailure: view.imageServiceFailure ?? null,
    startedAt: view.startedAt,
    deadlineAt: view.deadlineAt,
    activeStage: view.activeRequest?.kind ?? null,
    modelCalls: view.modelCalls,
    modelCostMicros: view.modelCostMicros,
    imageCostMicros: view.imageCostMicros,
    delivery: view.delivery?.basis ?? null,
    modelReceipts: view.modelReceipts.map(receipt => ({
      route: receipt.route,
      reservedMicros: receipt.reservedMicros,
      estimatedCostMicros: receipt.usage?.estimatedCostMicros ?? null,
    })),
    imageReceipts: (view.imageReceipts ?? []).map(receipt => ({
      chargedMicros: receipt.chargedMicros,
      reservedMicros: receipt.reservedMicros ?? null,
      costStatus: receipt.costStatus,
      httpStatus: receipt.upstreamFailure?.httpStatus ?? null,
    })),
    // Regional paid repair: each gate decision, including the paid-vs-local comparison (stage 'comparison', admitted =
    // the paid draft was kept). Layer ids, reasons, witnesses and summaries are left out: they can quote the request.
    regionalRepairTrace: (view.regionalRepairTrace ?? []).map(event => ({
      route: event.route,
      admitted: event.admitted,
      gate: event.gate,
      stage: event.stage ?? null,
      ...(event.dropped ? { dropped: event.dropped } : {}),
      // Product-cover device-check refusals: the check's name and its numbers (no pixels, no request text).
      ...(event.coverCheck ? { coverCheck: event.coverCheck } : {}),
    })),
    workerSourceOutcomes: (view.workerSourceOutcomes ?? []).map(outcome => ({
      kind: outcome.kind,
      refused: outcome.refused,
      ...(outcome.removalMethod === undefined ? {} : { removalMethod: outcome.removalMethod }),
      ...(outcome.textureTiles === undefined ? {} : { textureTiles: outcome.textureTiles }),
    })),
    fringeGrowthCount: (view.fringeGrowth ?? []).length,
    programAttempts: (view.layerProgram?.attempts ?? []).map(attempt => ({
      rung: attempt.rung,
      sourceKind: attempt.sourceKind,
      outcome: attempt.outcome,
      costMicros: attempt.costMicros ?? null,
    })),
  };
}

export function downloadGeneralImageDiagnostic(view: GeneralImageTaskView): void {
  saveTextFile('image-engine-diagnostic.json', JSON.stringify(generalImageDiagnostic(view), null, 2) + '\n', 'application/json');
}
