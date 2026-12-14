import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { exportScaleLabel } from '@/lib/export/workspace';
import { sameExportWidthSetContext, type ExportWidthSetReviewProps } from '@/ui/dialogs/ExportWidthSetOwner';
import type { ExportQueueDraft, ExportQueueRow } from '@/ui/dialogs/exportWorkspaceModel';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import {
  exportWidthSetPlanIsCurrent, reviewExportWidthSet, EXPORT_WIDTH_SET_TEXT_LIMIT, type ExportWidthSetPlan,
} from './exportWidthSetModel';
import { EXPORT_WIDTH_SET_COPY as COPY, exportWidthSetApplied, exportWidthSetRequested } from './exportWidthSetCopy';

type WidthSetReview = { phase: 'reviewed'; plan: ExportWidthSetPlan }
  | { phase: 'pending' | 'applied'; plan: ExportWidthSetPlan; replacement: ExportQueueDraft }
  | { phase: 'retired'; plan: ExportWidthSetPlan | null };

const BUTTON_CLASS = 'focus-ring min-h-8 rounded border border-border bg-panel px-3 text-[11px] text-primary hover:bg-hover disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';

function SizeDescription({ row }: { row: ExportQueueRow }) {
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[10px] leading-4">
    <dt className="text-muted">{COPY.result}</dt><dd className="numeric text-primary">{row.width !== null && row.height !== null ? dimensionText(row.width, row.height) : '—'}</dd>
    <dt className="text-muted">{COPY.scale}</dt><dd className="numeric text-secondary">{exportScaleLabel(row.scale)}</dd>
    <dt className="text-muted">{COPY.suffix}</dt><dd className="break-all font-mono text-secondary">{row.suffix || COPY.noSuffix}</dd>
    <dt className="text-muted">{COPY.filename}</dt><dd className="break-all font-mono text-primary">{row.fileName}</dd>
  </dl>;
}

/** Detached text and native metadata stay inert until one reviewed replacement gesture. */
export function ExportWidthSetReview({ context, expected, getCurrent, onApply, onReturn }: ExportWidthSetReviewProps) {
  const [text, setText] = useState('');
  const [review, setReview] = useState<WidthSetReview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);
  const guardRef = useRef({ composing: false, retired: false, applying: false, focusInside: false });
  const plan = review?.plan ?? null;
  const applied = review?.phase === 'applied';
  const retired = review?.phase === 'retired' || guardRef.current.retired;
  const pending = review?.phase === 'pending';
  const textIsDraft = text !== (plan?.text ?? '');

  // Retiring disables the control under the caret; note now, before that commit, whether focus was in the review.
  const retire = useCallback((retiredPlan: ExportWidthSetPlan | null, message: string) => {
    guardRef.current.retired = true;
    guardRef.current.focusInside ||= Boolean(containerRef.current?.contains(document.activeElement));
    setReview({ phase: 'retired', plan: retiredPlan });
    setNotice(message);
  }, []);

  useLayoutEffect(() => {
    if (review?.phase === 'pending') {
      if (context.queue === review.replacement && context.isLive()
        && sameExportWidthSetContext({ ...expected, queue: review.replacement }, context)) {
        setReview({ ...review, phase: 'applied' });
        setNotice(exportWidthSetApplied(review.plan.rows.length));
      } else {
        retire(review.plan, context.queue === expected.queue ? COPY.refused : COPY.unconfirmed);
      }
      return;
    }
    if (review?.phase === 'applied' || guardRef.current.retired) return;
    if (!sameExportWidthSetContext(expected, context) || !context.isLive()) retire(review?.plan ?? null, COPY.stale);
  }, [context, expected, retire, review]);

  // Once the review applies or retires, hand focus to Back to Sizes if it was in the review and would
  // otherwise fall to the page; focus the person moved elsewhere stays where it is.
  const phase = review?.phase;
  useEffect(() => {
    if ((phase !== 'applied' && phase !== 'retired') || !guardRef.current.focusInside) return;
    const active = document.activeElement;
    const inside = Boolean(active && containerRef.current?.contains(active));
    if (!active || active === document.body || active === document.documentElement
      || (inside && (phase === 'applied' || active.matches(':disabled')))) returnRef.current?.focus();
  }, [phase]);

  const reviewWidths = () => {
    if (guardRef.current.composing || guardRef.current.retired || guardRef.current.applying) return;
    const current = getCurrent();
    if (!current || !current.isLive() || !sameExportWidthSetContext(expected, current)) {
      retire(plan, COPY.stale);
      return;
    }
    const next = reviewExportWidthSet(text, current);
    setReview({ phase: 'reviewed', plan: next });
    setNotice(next.error ?? COPY.ready);
  };

  const replace = () => {
    if (guardRef.current.composing || guardRef.current.retired || guardRef.current.applying
      || review?.phase !== 'reviewed' || review.plan.error || review.plan.text !== text) return;
    guardRef.current.applying = true;
    guardRef.current.focusInside = Boolean(containerRef.current?.contains(document.activeElement));
    const reviewed = review.plan;
    const replacement = onApply(reviewed.context, reviewed.rows,
      (current, targets) => exportWidthSetPlanIsCurrent(reviewed, current, targets));
    if (!replacement) {
      retire(reviewed, COPY.refused);
      return;
    }
    setReview({ phase: 'pending', plan: reviewed, replacement });
    setNotice(COPY.pending);
  };

  return <section className="space-y-3 rounded border border-control bg-input p-3" id="export-width-set-review" ref={containerRef} aria-labelledby="export-width-set-title">
    <h3 className="text-[12px] font-semibold text-primary" id="export-width-set-title">{COPY.title}</h3>
    <p className="text-[11px] leading-4 text-secondary" id="export-width-set-description">{COPY.description}</p>
    {applied ? null : <>
    <label className="block space-y-1 text-[11px] text-primary">
      <span>{COPY.widths}</span>
      <textarea aria-describedby="export-width-set-description export-width-set-limits" aria-invalid={Boolean(plan?.error)}
        className="focus-ring min-h-16 w-full resize-y rounded border border-control bg-panel px-2 py-1 font-mono text-[12px] disabled:opacity-50"
        disabled={retired || applied || pending} form="" maxLength={EXPORT_WIDTH_SET_TEXT_LIMIT} placeholder={COPY.placeholder}
        ref={inputRef} rows={2} value={text}
        {...{ [DRAFT_ACTIVE_ATTRIBUTE]: textIsDraft || guardRef.current.composing ? 'true' : undefined }}
        onChange={(event) => { setText(event.currentTarget.value); setNotice(COPY.draft); }}
        onCompositionStart={() => { guardRef.current.composing = true; inputRef.current?.setAttribute(DRAFT_ACTIVE_ATTRIBUTE, 'true'); }}
        onCompositionEnd={() => {
          guardRef.current.composing = false;
          if (inputRef.current && inputRef.current.value === (plan?.text ?? '')) inputRef.current.removeAttribute(DRAFT_ACTIVE_ATTRIBUTE);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          if (guardRef.current.composing || event.nativeEvent.isComposing) {
            event.stopPropagation();
            return;
          }
          if (textIsDraft) {
            event.preventDefault();
            event.stopPropagation();
            setText(plan?.text ?? '');
            setNotice(null);
          }
        }} />
    </label>
    <p className="text-[10px] leading-4 text-secondary" id="export-width-set-limits">{COPY.limits}</p>
    <button className={BUTTON_CLASS} disabled={retired || applied || pending} onClick={reviewWidths} type="button">{COPY.review}</button>
    {plan && plan.rows.length > 0 ? <>
      <h4 className="text-[11px] font-semibold text-primary">{textIsDraft ? COPY.previousCandidates : COPY.candidates}</h4>
      <ol className="space-y-2">
        {plan.rows.map((row, index) => <li className={'rounded border p-2 ' + (row.error ? 'border-danger bg-danger-surface' : 'border-border bg-panel')} key={index}>
          <p className="numeric mb-1 text-[11px] text-primary">{COPY.requested + ': ' + exportWidthSetRequested(row.requestedWidth)}</p>
          <SizeDescription row={row} />
          {row.note ? <p className="mt-1 text-[11px] leading-4 text-secondary" data-width-set-note="">{row.note}</p> : null}
          {row.error ? <p className="mt-1 text-[11px] leading-4 text-primary">{row.error}</p> : null}
        </li>)}
      </ol>
      <h4 className="text-[11px] font-semibold text-primary">{COPY.displaced}</h4>
      <ol className="space-y-2">{plan.before.map((row) => <li className="rounded border border-border bg-panel p-2" key={row.id}><SizeDescription row={row} /></li>)}</ol>
    </> : null}
    <p className="text-[10px] leading-4 text-secondary">{COPY.queueOnly}</p>
    <p className="text-[10px] leading-4 text-secondary">{COPY.receipts}</p>
    </>}
    <p className="text-[11px] leading-4 text-primary" role="status">{notice}</p>
    {review?.phase === 'applied' && context.queue !== review.replacement ? <p className="text-[11px] leading-4 text-secondary">{COPY.changedAfterApply}</p> : null}
    <div className="flex flex-wrap gap-2">
      {applied ? null : <button className={BUTTON_CLASS + ' border-action-border bg-action text-white hover:bg-action-hover'}
        disabled={retired || applied || pending || !plan || Boolean(plan.error) || plan.text !== text}
        onClick={replace} type="button">{COPY.replace}</button>}
      <button className={BUTTON_CLASS} ref={returnRef} onClick={(event) => {
        if (guardRef.current.composing || pending || !containerRef.current?.contains(event.currentTarget)) return;
        onReturn(event.currentTarget);
      }} type="button">{applied || retired ? COPY.return : COPY.cancel}</button>
    </div>
  </section>;
}
