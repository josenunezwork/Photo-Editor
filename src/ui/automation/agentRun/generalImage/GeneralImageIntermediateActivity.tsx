import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_INTERMEDIATE_ACTIVITY_COPY as COPY, generalImageModelMoney } from './generalImageSetupCopy';

/** Only current task/intent summaries describe activity; private intermediates have no candidate controls. */
export function GeneralImageIntermediateActivity({ view }: Readonly<{ view: GeneralImageTaskView }>) {
  const state = view.intermediateTask;
  if (!state || state.taskId !== view.taskId || state.intentEpoch !== view.intentRevision) return null;
  const accounting = view.intermediateAccounting;
  const stage = state.stage === 'consumed' && view.phase === 'reviewing' ? COPY.finalReview : COPY.stage[state.stage];
  return <section aria-label={COPY.title} className="grid gap-2 border-t border-border py-2">
    <h4 className="text-[12px] font-medium text-primary">{COPY.title}</h4>
    <p className="text-[12px] text-primary">{stage}</p>
    <p className="text-[11px] leading-4 text-secondary">{COPY.meaning}</p>
    {state.detail ? <p className="break-words text-[11px] leading-4 text-secondary">{state.detail}</p> : null}
    <p className="text-[11px] leading-4 text-secondary">{COPY.remaining(state.remainingGenerations, state.remainingReviews, state.remainingConsumptions)}</p>
    {accounting ? <div className="grid gap-1 text-[11px] leading-4 text-secondary">
      <p>{COPY.imageReserved(generalImageModelMoney(accounting.imageReservedMicros), accounting.imageCalls)}</p>
      <p>{COPY.modelReserved(generalImageModelMoney(accounting.modelReservedMicros), accounting.modelCalls)}</p>
      <p>{COPY.modelHeld(generalImageModelMoney(accounting.heldModelMicros), accounting.heldModelCalls)}</p>
      <p>{COPY.accountingMeaning}</p>
    </div> : null}
  </section>;
}
