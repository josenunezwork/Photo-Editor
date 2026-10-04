import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { ExtractedPaletteReviewModel } from './extractedPaletteModel';
import { EXTRACTED_PALETTE_REVIEW_COPY as COPY } from './extractedPaletteCopy';

export { allExtractedColorsMask, buildExtractedPaletteReview, detachedImagePalette } from './extractedPaletteModel';

function OrderedColors({ colors, label }: { colors: readonly string[]; label: string }) {
  return <section aria-label={label} className="min-w-0 space-y-2">
    <h3 className="text-[12px] font-medium text-primary">{label}</h3>
    <ol className="grid min-w-0 grid-cols-1 gap-1.5 sm:grid-cols-3 [@media(pointer:coarse)]:grid-cols-2">
      {colors.map((color, index) => <li className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-border bg-input px-2 py-1.5" key={index}>
        <span className="numeric text-[10px] text-muted">{index + 1}</span>
        <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded border border-border" style={{ backgroundColor: color }} />
        <span className="numeric text-[11px] text-primary">{color.toUpperCase()}</span>
      </li>)}
    </ol>
  </section>;
}

export function ExtractedPaletteReview({ review, editable, onSelection }: {
  review: ExtractedPaletteReviewModel;
  editable: boolean;
  onSelection: (mask: number) => void;
}) {
  const allMask = (1 << review.capture.colors.length) - 1;
  const selectedCount = review.capture.colors.filter((_, index) => (review.selectedMask & (1 << index)) !== 0).length;
  return <div className="mt-3 min-w-0 space-y-4">
    <div className="min-w-0 space-y-1">
      <p className="break-words text-[12px] leading-5 text-primary">{COPY.source(review.capture)}</p>
      <p className="break-words text-[10px] leading-4 text-muted">{COPY.sourceId(review.capture.documentId)}</p>
      <p className="text-[11px] leading-5 text-secondary">{COPY.historical}</p>
    </div>
    <fieldset className="min-w-0 space-y-2" disabled={!editable}>
      <legend className="text-[12px] font-medium text-primary">{COPY.candidates}</legend>
      <div className="flex flex-wrap gap-2">
        <button aria-disabled={!editable || review.selectedMask === allMask || undefined} className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={() => { if (editable) onSelection(allMask); }} type="button">{COPY.selectAll}</button>
        <button aria-disabled={!editable || review.selectedMask === 0 || undefined} className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={() => { if (editable) onSelection(0); }} type="button">{COPY.clearSelection}</button>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        {review.capture.colors.map((color, index) => <label className="focus-ring-within flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover" key={index}>
          <input aria-label={COPY.select(color, index)} checked={(review.selectedMask & (1 << index)) !== 0}
            className="h-4 w-4 shrink-0 accent-accent" onChange={() => { if (editable) onSelection(review.selectedMask ^ (1 << index)); }} type="checkbox" />
          <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded border border-border" style={{ backgroundColor: color }} />
          <span className="numeric break-words">{color.toUpperCase()}</span>
        </label>)}
      </div>
    </fieldset>
    <p className="text-[12px] leading-5 text-primary">{COPY.selected(selectedCount)}</p>
    <p className="text-[11px] leading-5 text-secondary">{selectedCount ? COPY.ready : COPY.noneSelected}</p>
    <p className="text-[12px] leading-5 text-primary">{COPY.capacity(review.plan.result.length, review.plan.added.length)}</p>
    <OrderedColors colors={review.plan.result} label={COPY.result} />
    {review.plan.displaced.length ? <OrderedColors colors={review.plan.displaced} label={COPY.displaced} />
      : <p className="text-[11px] leading-5 text-secondary">{COPY.noDisplacement}</p>}
    <p className="text-[11px] leading-5 text-secondary">{COPY.sessionUndo}</p>
  </div>;
}
