import { useRef } from 'react';
import { Palette } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { PaletteMutationOutcome } from './paletteReviewModel';
import type { ExtractedPaletteWorkflow } from './useExtractedPaletteWorkflow';
import { EXTRACTED_PALETTE_WORKFLOW_COPY as COPY } from './extractedPaletteCopy';

/** The gesture opens one stable dialog; first-use loading and native capture replace its body without moving focus. */
export function ExtractedPaletteLauncher({ workflow, onOutcome }: {
  workflow: ExtractedPaletteWorkflow;
  onOutcome: (outcome: PaletteMutationOutcome) => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { snapshot, controller } = workflow;
  const canRecalculate = !!snapshot?.review && (snapshot.phase === 'ready' || snapshot.phase === 'unconfirmed');
  const canAdd = snapshot?.phase === 'ready' && !snapshot.stale && !!snapshot.review?.plan.batch.incoming.length;
  const Surface = snapshot?.module?.ExtractedPaletteReview;
  const documentName = snapshot?.review?.capture.documentName;
  return <Dialog icon={Palette} initialFocusRef={cancelRef} onOpenChange={open => { if (!open) controller.close(); }}
    open={snapshot !== null} subtitle={documentName ? COPY.subtitle(documentName) : COPY.description}
    surfaceWidthClass="w-[min(520px,calc(100vw-24px))]" title={COPY.title}>
    <div ref={controller.present}>
      <p aria-atomic="true" aria-live="polite" className="mb-3 text-[12px] leading-5 text-secondary empty:mb-0" role="status">
        {snapshot?.message}
      </p>
      {Surface && snapshot?.review ? <Surface editable={snapshot.phase === 'ready'} onSelection={controller.select} review={snapshot.review} /> : null}
      <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap items-center'}>
        {snapshot?.review ? <button aria-disabled={!canRecalculate || undefined} className={DIALOG_CANCEL_BUTTON_CLASS + ' mr-auto'}
          onClick={() => { if (canRecalculate) controller.recalculate(); }} type="button">{COPY.recalculate}</button> : null}
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={controller.close} ref={cancelRef} type="button">
          {COPY.cancel}
        </button>
        {snapshot?.review ? <>
          <button aria-disabled={!canAdd || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS
            + ' aria-disabled:hover:ring-0'}
            onClick={() => {
              const outcome = canAdd ? controller.apply() : null;
              if (!outcome) return;
              // The colors show in Saved and the notice says how many; only an unproved save keeps the box open.
              if (outcome.status !== 'unconfirmed') controller.close();
              onOutcome(outcome);
            }} type="button">{COPY.add}</button>
        </> : null}
      </div>
    </div>
  </Dialog>;
}
