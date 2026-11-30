import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { saveTextFile } from '@/lib/export/encode';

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
  };
}

export function downloadGeneralImageDiagnostic(view: GeneralImageTaskView): void {
  saveTextFile('image-engine-diagnostic.json', JSON.stringify(generalImageDiagnostic(view), null, 2) + '\n', 'application/json');
}
