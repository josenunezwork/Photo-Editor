import { useRef } from 'react';
import { Palette } from 'lucide-react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { PALETTE_REVIEW_COPY as COPY } from './paletteReviewCopy';
import type { PaletteReviewController } from './paletteReviewController';
import type { PaletteMutationOutcome } from './paletteReviewModel';

type ReviewSnapshot = ReturnType<PaletteReviewController['getSnapshot']>;
const UNAVAILABLE_CLASS = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:active:scale-100';
const SECONDARY_BUTTON_CLASS = DIALOG_CANCEL_BUTTON_CLASS + UNAVAILABLE_CLASS;
const PRIMARY_BUTTON_CLASS = DIALOG_SUBMIT_BUTTON_CLASS + UNAVAILABLE_CLASS + ' aria-disabled:hover:bg-action aria-disabled:hover:ring-0';

function ReviewColors({ colors, label }: { colors: readonly string[]; label: string }) {
  return <section aria-label={label} className="space-y-2">
    <h3 className={DIALOG_SECTION_LABEL_CLASS}>{label}</h3>
    <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 [@media(pointer:coarse)]:grid-cols-2">
      {colors.map(color => <li className="flex min-w-0 flex-wrap items-center gap-2 rounded bg-control-fill px-2 py-1.5" key={color}>
        <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded shadow-[inset_0_0_0_1px_var(--hairline)]" style={{ backgroundColor: color }} />
        <span className="numeric text-[11px] text-primary">{color.toUpperCase()}</span>
      </li>)}
    </ol>
  </section>;
}

export function PaletteReviewDialog({ controller, snapshot, hasCanvasActions, onOutcome }: {
  controller: PaletteReviewController;
  snapshot: ReviewSnapshot;
  hasCanvasActions: boolean;
  onOutcome: (outcome: PaletteMutationOutcome) => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const review = snapshot.review;
  const plan = review && 'plan' in review ? review.plan : null;
  const admitted = !plan || plan.batch.source === 'contrast' || plan.batch.source === 'sample' || hasCanvasActions;
  const canApply = review?.phase === 'ready' && !review.stale && admitted;
  const canRecalculate = plan !== null && review?.phase !== 'applying';
  const pasteFlow = !plan || plan.batch.source === 'paste';
  const canPasteAgain = review !== null && pasteFlow && review.phase !== 'reading' && review.phase !== 'applying';
  const status = review?.phase === 'reading' ? COPY.reading
    : review?.phase === 'read-retired' ? COPY.readRetired
    : review?.phase === 'read-failed' ? review.error ?? COPY.readFailed
    : review?.phase === 'applying' ? COPY.applying
    : review?.phase === 'unconfirmed' ? COPY.unconfirmed
    : review && 'stale' in review && review.stale ? COPY.stale : !admitted ? COPY.unavailable
    : review?.phase === 'ready' ? COPY.ready(review.plan.batch.incoming.length) : null;

  return <Dialog description={COPY.description} icon={Palette} initialFocusRef={cancelRef} onOpenChange={open => { if (!open) controller.cancel(); }}
    open={review !== null} title={COPY.title}>
    <div aria-live="polite" aria-atomic="true" className="mt-3 text-[12px] leading-5 text-secondary">{status}</div>
    {plan ? <div className="mt-3 space-y-4">
      <p className="text-[12px] text-primary">{COPY.sources[plan.batch.source]}</p>
      {plan.batch.context ? <p className="break-words text-[11px] leading-5 text-secondary">{plan.batch.context}</p> : null}
      <ReviewColors colors={plan.batch.incoming} label={COPY.incoming} />
      {plan.batch.omitted > 0 ? <p className="text-[11px] leading-5 text-secondary">{COPY.omitted(plan.batch.omitted)}</p> : null}
      <p className="text-[12px] text-primary">{COPY.capacity(plan.result.length)} · {COPY.added(plan.added.length)}</p>
      <ReviewColors colors={plan.result} label={COPY.result} />
      {plan.displaced.length ? <ReviewColors colors={plan.displaced} label={COPY.displaced} />
        : <p className="text-[11px] text-secondary">{COPY.noDisplacement}</p>}
      <p className="text-[11px] leading-5 text-secondary">{COPY.sessionUndo}</p>
    </div> : null}
    <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
      <button className={SECONDARY_BUTTON_CLASS} onClick={controller.cancel} ref={cancelRef} type="button">{COPY.cancel}</button>
      {pasteFlow ? <button aria-disabled={!canPasteAgain || undefined} className={SECONDARY_BUTTON_CLASS}
        onClick={() => { if (canPasteAgain) void controller.paste(); }} type="button">{COPY.pasteAgain}</button> : null}
      <button aria-disabled={!canRecalculate || undefined} className={SECONDARY_BUTTON_CLASS}
        onClick={() => { if (canRecalculate) controller.recalculate(); }} type="button">{COPY.recalculate}</button>
      <button aria-disabled={!canApply || undefined} className={PRIMARY_BUTTON_CLASS}
        onClick={() => { if (canApply) { const outcome = controller.apply(hasCanvasActions); if (outcome) onOutcome(outcome); } }}
        type="button">{COPY.apply}</button>
    </div>
  </Dialog>;
}
