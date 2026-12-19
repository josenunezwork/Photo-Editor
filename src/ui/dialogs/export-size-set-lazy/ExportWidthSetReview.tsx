import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Scaling } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { exportScaleLabel } from '@/lib/export/workspace';
import { sameExportWidthSetContext, type ExportWidthSetReviewProps } from '@/ui/dialogs/ExportWidthSetOwner';
import type { ExportQueueDraft } from '@/ui/dialogs/exportWorkspaceModel';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogIconTile, type DialogFact } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import {
  exportWidthSetPlanIsCurrent, reviewExportWidthSet, EXPORT_WIDTH_SET_TEXT_LIMIT, type ExportWidthSetPlan,
} from './exportWidthSetModel';
import {
  EXPORT_WIDTH_SET_COPY as COPY, exportWidthSetApplied, exportWidthSetChangesSummary, exportWidthSetRequested,
} from './exportWidthSetCopy';

type WidthSetReview = { phase: 'reviewed'; plan: ExportWidthSetPlan }
  | { phase: 'pending' | 'applied'; plan: ExportWidthSetPlan; replacement: ExportQueueDraft }
  | { phase: 'retired'; plan: ExportWidthSetPlan | null };

const CHECK_BUTTON_CLASS = `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-[background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;

const TEXTAREA_CLASS = 'focus-ring min-h-14 w-full resize-y rounded-floating border-0 bg-control-fill px-3 py-2 font-mono text-[13px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)]';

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

  const subtitle = context.width !== null && context.height !== null
    ? dimensionText(context.width, context.height) + ' · ' + COPY.description
    : COPY.description;

  const proposedFacts: DialogFact[] = plan
    ? plan.rows.map((row) => ({
      label: row.width !== null && row.height !== null
        ? dimensionText(row.width, row.height)
        : exportWidthSetRequested(row.requestedWidth),
      value: exportScaleLabel(row.scale) + ' · ' + (row.suffix || COPY.noSuffix),
      tone: row.error ? 'danger' : row.note ? 'warn' : 'success',
    }))
    : [];
  const upscaleRows = plan ? plan.rows.filter((row) => Boolean(row.note)) : [];
  const errorRows = plan ? plan.rows.filter((row) => Boolean(row.error)) : [];

  // ExportOptionsDisclosure strips border/radius/padding from direct child <section> nodes, so the
  // elevated surface and tinted footer band sit on an inner wrapper while <section> stays the landmark.
  return <section aria-labelledby="export-width-set-title" id="export-width-set-review" ref={containerRef}>
    <div className="overflow-hidden rounded-floating bg-elevated ring-1 ring-inset ring-hairline">
      <div className="flex items-start gap-2.5 px-3.5 pb-2.5 pt-3.5">
        <DialogIconTile icon={Scaling} tone="tool" />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[15px] font-semibold leading-5 text-primary" id="export-width-set-title">{COPY.title}</h3>
          <p className="break-words text-[12px] leading-4 text-secondary" id="export-width-set-description" title={subtitle}>{subtitle}</p>
        </div>
      </div>

      <div className="space-y-3 px-3.5 pb-3.5">
        {applied ? null : <>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label className={DIALOG_SECTION_LABEL_CLASS} htmlFor="export-width-set-input">{COPY.widths}</label>
              <span className="text-[11px] leading-4 text-muted" id="export-width-set-limits">{COPY.limits}</span>
            </div>
            <textarea
              aria-describedby="export-width-set-description export-width-set-limits"
              aria-invalid={Boolean(plan?.error)}
              className={TEXTAREA_CLASS}
              disabled={retired || applied || pending}
              form=""
              id="export-width-set-input"
              maxLength={EXPORT_WIDTH_SET_TEXT_LIMIT}
              placeholder={COPY.placeholder}
              ref={inputRef}
              rows={2}
              value={text}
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
              }}
            />
          </div>

          <div>
            <button className={CHECK_BUTTON_CLASS} disabled={retired || applied || pending} onClick={reviewWidths} type="button">
              {COPY.review}
            </button>
          </div>

          {plan && plan.rows.length > 0 ? <div className="space-y-2.5">
            <h4 className={DIALOG_SECTION_LABEL_CLASS}>{textIsDraft ? COPY.previousCandidates : COPY.candidates}</h4>
            <DialogChecklist facts={proposedFacts} label={textIsDraft ? COPY.previousCandidates : COPY.candidates} />
            {upscaleRows.length > 0 ? (
              <div className="space-y-1 rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary">
                {upscaleRows.map((row, index) => <p data-width-set-note="" key={index}>{row.note}</p>)}
              </div>
            ) : null}
            {errorRows.length > 0 ? (
              <div className="space-y-1 rounded-floating bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary">
                {errorRows.map((row, index) => <p key={index}>{exportWidthSetRequested(row.requestedWidth)}: {row.error}</p>)}
              </div>
            ) : null}
            <DialogDetails summary={exportWidthSetChangesSummary(plan.before.length, plan.rows.length)}>
              <div className="overflow-hidden rounded-floating bg-control-fill">
                <table className="w-full border-collapse text-left text-[11px] leading-4">
                  <thead>
                    <tr className="border-b border-hairline text-muted">
                      <th className="px-2.5 py-1.5 font-medium" scope="col">{COPY.result}</th>
                      <th className="px-2.5 py-1.5 font-medium" scope="col">{COPY.filename}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    <tr className="bg-control-fill-hover">
                      <th className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted" colSpan={2} scope="colgroup">
                        {COPY.displaced}
                      </th>
                    </tr>
                    {plan.before.map((row) => (
                      <tr className="text-secondary" key={'before-' + row.id.toString()}>
                        <td className="whitespace-nowrap px-2.5 py-1.5 align-top tabular-nums">
                          <div>{row.width !== null && row.height !== null ? dimensionText(row.width, row.height) : '—'}</div>
                          <div className="text-muted">{exportScaleLabel(row.scale)}</div>
                        </td>
                        <td className="min-w-0 break-all px-2.5 py-1.5 align-top font-mono">{row.fileName}</td>
                      </tr>
                    ))}
                    <tr className="bg-control-fill-hover">
                      <th className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted" colSpan={2} scope="colgroup">
                        {COPY.newSizes}
                      </th>
                    </tr>
                    {plan.rows.map((row, index) => (
                      <tr className={row.error ? 'bg-danger-surface text-primary' : 'text-primary'} key={'after-' + index.toString()}>
                        <td className="whitespace-nowrap px-2.5 py-1.5 align-top tabular-nums">
                          <div>{row.width !== null && row.height !== null ? dimensionText(row.width, row.height) : exportWidthSetRequested(row.requestedWidth)}</div>
                          <div className="text-muted">{exportScaleLabel(row.scale)}</div>
                        </td>
                        <td className="min-w-0 break-all px-2.5 py-1.5 align-top font-mono">{row.fileName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DialogDetails>
          </div> : null}

          <p className="text-[11px] leading-4 text-muted">{COPY.queueOnly}</p>
        </>}

        <p className={notice ? 'text-[11px] leading-4 ' + (plan?.error || retired ? 'text-danger' : 'text-secondary') : 'sr-only'} role="status">
          {notice}
        </p>
        {review?.phase === 'applied' && context.queue !== review.replacement ? (
          <p className="text-[11px] leading-4 text-secondary">{COPY.changedAfterApply}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline bg-dialog-footer px-3.5 py-2.5">
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={(event) => {
            if (guardRef.current.composing || pending || !containerRef.current?.contains(event.currentTarget)) return;
            onReturn(event.currentTarget);
          }}
          ref={returnRef}
          type="button"
        >
          {applied || retired ? COPY.return : COPY.cancel}
        </button>
        {applied ? null : (
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={retired || applied || pending || !plan || Boolean(plan.error) || plan.text !== text}
            onClick={replace}
            type="button"
          >
            {COPY.replace}
          </button>
        )}
      </div>
    </div>
  </section>;
}
