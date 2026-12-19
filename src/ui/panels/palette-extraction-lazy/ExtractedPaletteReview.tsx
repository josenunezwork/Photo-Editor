import { Check, CircleCheck, TriangleAlert } from 'lucide-react';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import type { ExtractedPaletteReviewModel } from './extractedPaletteModel';
import { EXTRACTED_PALETTE_REVIEW_COPY as COPY } from './extractedPaletteCopy';

export { allExtractedColorsMask, buildExtractedPaletteReview, detachedImagePalette } from './extractedPaletteModel';

const LINK = DIALOG_CANCEL_BUTTON_CLASS + ' !min-h-0 px-1.5 py-0.5 text-[11px] aria-disabled:cursor-not-allowed aria-disabled:opacity-40';

/** The Saved palette as a strip of swatches, in order; new colors carry a dot, each swatch names its place and HEX. */
function SwatchStrip({ colors, label, marked, tone }: { colors: readonly string[]; label: string; marked?: ReadonlySet<string>; tone?: 'danger' }) {
  return <section aria-label={label} className="min-w-0 space-y-2">
    <h3 className={DIALOG_SECTION_LABEL_CLASS + (tone === 'danger' ? ' !text-danger' : '')}>{label}</h3>
    <ol className="flex min-w-0 flex-wrap gap-1.5 rounded-floating bg-control-fill p-2 ring-1 ring-inset ring-hairline">
      {colors.map((color, index) => {
        const isNew = marked?.has(color.toLowerCase()) ?? false;
        return <li aria-label={COPY.swatch(index, color, isNew)} className="relative" key={index} title={color.toUpperCase()}>
          <span aria-hidden="true" className={'block h-7 w-7 rounded shadow-[inset_0_0_0_1px_var(--hairline)]' + (tone === 'danger' ? ' opacity-70' : '')}
            style={{ backgroundColor: color }} />
          {isNew ? <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-[var(--bg-elevated)]" /> : null}
        </li>;
      })}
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
  const added = new Set(review.plan.added.map(color => color.toLowerCase()));
  return <div className="mt-1 min-w-0 space-y-4">
    <fieldset className="min-w-0 space-y-2" disabled={!editable}>
      <legend className="sr-only">{COPY.candidates}</legend>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span aria-hidden="true" className={DIALOG_SECTION_LABEL_CLASS}>{COPY.candidates}</span>
        <div className="flex items-center gap-1">
          <span className="mr-1 text-[11px] tabular-nums text-secondary">{COPY.selected(selectedCount)}</span>
          <button aria-disabled={!editable || review.selectedMask === allMask || undefined} className={LINK}
            onClick={() => { if (editable && review.selectedMask !== allMask) onSelection(allMask); }} type="button">{COPY.selectAll}</button>
          <button aria-disabled={!editable || review.selectedMask === 0 || undefined} className={LINK}
            onClick={() => { if (editable && review.selectedMask !== 0) onSelection(0); }} type="button">{COPY.clearSelection}</button>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-4 gap-2">
        {review.capture.colors.map((color, index) => {
          const checked = (review.selectedMask & (1 << index)) !== 0;
          return <label className={'focus-ring-within relative flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-floating p-1.5 transition-[background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.98] '
            + (checked ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover')}
            data-extracted-color={checked ? 'kept' : 'skipped'} key={index}>
            <input aria-label={COPY.select(color, index)} checked={checked} className="sr-only"
              onChange={() => { if (editable) onSelection(review.selectedMask ^ (1 << index)); }} type="checkbox" />
            <span aria-hidden="true" className={'block h-12 rounded shadow-[inset_0_0_0_1px_var(--hairline)] transition-opacity duration-150 ease-pro' + (checked ? '' : ' opacity-45')}
              style={{ backgroundColor: color }} />
            <span aria-hidden="true" className="numeric px-0.5 text-[11px] text-primary">{color.toUpperCase()}</span>
            <span aria-hidden="true" className={'absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full '
              + (checked ? 'animate-pop-in bg-action text-on-action' : 'bg-black/30 ring-1 ring-white/60')}>
              {checked ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : null}
            </span>
          </label>;
        })}
      </div>
      {selectedCount ? null : <p className="flex items-center gap-1.5 text-[11px] text-warn"><TriangleAlert aria-hidden="true" className="h-3 w-3 shrink-0" />{COPY.noneSelected}</p>}
    </fieldset>
    <div className="space-y-3">
      <SwatchStrip colors={review.plan.result} label={COPY.result} marked={added} />
      <p className="text-[11px] tabular-nums text-muted">{COPY.capacity(review.plan.result.length, review.plan.added.length)}</p>
      {review.plan.displaced.length ? <SwatchStrip colors={review.plan.displaced} label={COPY.displaced} tone="danger" />
        : <p className="flex items-center gap-1.5 text-[11px] text-secondary"><CircleCheck aria-hidden="true" className="h-3 w-3 shrink-0 text-success" />{COPY.noDisplacement}</p>}
    </div>
    <DialogDetails summary={COPY.howItWorks}>
      <div className="space-y-2 leading-5">
        <p className="break-words">{COPY.source(review.capture)}</p>
        <p>{COPY.historical}</p>
        <p>{COPY.order}</p>
        <p>{COPY.sessionUndo}</p>
      </div>
    </DialogDetails>
  </div>;
}
