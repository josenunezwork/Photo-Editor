import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { Check, ListChecks, TriangleAlert } from 'lucide-react';

import { historyRecipeMintBlockerCopy } from '@/lib/automation/recipe/historyRecipeRecorder';
import { countNoun } from '@/lib/shell/copyFormat';
import { HistoryRecorderDetails } from '@/ui/panels/history-recorder-lazy/HistoryRecorderDetails';
import {
  HISTORY_RECORDER_COPY,
  historyRecorderAttempt,
  historyRecorderCounts,
  historyRecorderRangeRow,
  historyRecorderSaved,
} from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';
import { useHistoryRecorderRange } from '@/ui/panels/history-recorder-lazy/useHistoryRecorderRange';
import { useHistoryRecorderSave } from '@/ui/panels/history-recorder-lazy/useHistoryRecorderSave';
import { Dialog, Select } from '@/ui/primitives';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
} from '@/ui/primitives/dialogParts';

import type { HistoryRecipeRecorderProps } from './useHistoryRecipeWorkflow';

const NO_ENDPOINT = 'none';
const endpointValue = (index: number | null) => index === null ? NO_ENDPOINT : String(index);

const FIELD_CLASS =
  'focus-ring w-full rounded bg-control-fill px-2.5 text-[13px] text-primary placeholder:text-muted ' +
  'selection:bg-action selection:text-white transition-colors duration-150 ease-pro hover:bg-control-fill-hover';

const ENDPOINT_SELECT_CLASS =
  'w-full min-w-0 overflow-hidden [&>span:first-child]:block [&>span:first-child]:min-w-0 ' +
  '[&>span:first-child]:flex-1 [&>span:first-child]:truncate [&>span:first-child]:text-left [&>svg]:shrink-0';

function endpointTitle(rows: readonly { index: number; label: string }[], current: number | null): string {
  if (current === null) return HISTORY_RECORDER_COPY.choose;
  const row = rows.find((entry) => entry.index === current);
  return row ? historyRecorderRangeRow(row.index, row.label) : HISTORY_RECORDER_COPY.choose;
}

/** Keep text fields mounted for the exact visit, including stale review and retained save feedback. */
export function HistoryRecipeRecorderDialog({ workflow }: HistoryRecipeRecorderProps) {
  const [name, setName] = useState<string>(HISTORY_RECORDER_COPY.defaultName);
  const [description, setDescription] = useState('');
  const [presentedVisit, setPresentedVisit] = useState<object | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const fromTriggerRef = useRef<HTMLButtonElement | null>(null);
  const throughTriggerRef = useRef<HTMLButtonElement | null>(null);
  const review = workflow.review;
  const admitPresentation = workflow.admitPresentation;
  useLayoutEffect(() => {
    if (review && admitPresentation(review.visit)) setPresentedVisit(review.visit);
  }, [admitPresentation, review]);
  const range = useHistoryRecorderRange(workflow, name, description);
  const save = useHistoryRecorderSave(range.admittedRecipe);
  const fromTitle = endpointTitle(range.rows, range.from);
  const throughTitle = endpointTitle(range.rows, range.through);
  const fromTitleRef = useRef(fromTitle);
  fromTitleRef.current = fromTitle;
  const throughTitleRef = useRef(throughTitle);
  throughTitleRef.current = throughTitle;
  // Select does not forward a native title prop; sync the full chosen step on attach (after Dialog's portal mounts) and on updates.
  const bindFromTrigger = useCallback((node: HTMLButtonElement | null) => {
    fromTriggerRef.current = node;
    if (node) node.title = fromTitleRef.current;
  }, []);
  const bindThroughTrigger = useCallback((node: HTMLButtonElement | null) => {
    throughTriggerRef.current = node;
    if (node) node.title = throughTitleRef.current;
  }, []);
  useLayoutEffect(() => {
    if (fromTriggerRef.current) fromTriggerRef.current.title = fromTitle;
    if (throughTriggerRef.current) throughTriggerRef.current.title = throughTitle;
  }, [fromTitle, throughTitle]);
  if (!review || presentedVisit !== review.visit) return null;
  const close = () => workflow.close(review.visit);
  const stale = review.phase !== 'reviewed';
  const selected = range.from !== null && range.through !== null && range.through >= range.from
    ? range.through - range.from + 1 : 0;
  const status = save.outcome?.status;
  const savedComplete = status === 'saved' || status === 'readable';
  const savedSummary = status === 'saved' && save.outcome?.name
    ? `Saved “${save.outcome.name}” on this Mac · ${countNoun(save.outcome.stepCount, 'step')}.`
    : null;
  const notice = status === 'saved' && save.outcome?.name && save.outcome.id
    ? historyRecorderSaved(save.outcome.name, save.outcome.id, save.outcome.stepCount)
    : status ? HISTORY_RECORDER_COPY[status] : null;
  const chooseEndpoint = (kind: 'from' | 'through', value: string) => range.select(kind, value === NO_ENDPOINT ? null : Number(value));
  // "Choose" appears only while an endpoint is unset (a lost endpoint after renewal); the visit opens on first → last.
  const endpointOptions = (current: number | null, isDisabled: (index: number) => boolean) => [
    ...(current === null ? [{ value: NO_ENDPOINT, label: HISTORY_RECORDER_COPY.choose, title: HISTORY_RECORDER_COPY.choose }] : []),
    ...range.rows.map((row) => {
      const label = historyRecorderRangeRow(row.index, row.label);
      return { disabled: isDisabled(row.index), label, title: label, value: String(row.index) };
    }),
  ];

  const blockers = range.preview?.blockers ?? [];
  const blockerByIndex = new Map(blockers.map((blocker) => [blocker.historyIndex, blocker]));
  const dialogSubtitle = `From “${review.name}” · ${countNoun(selected, 'step')} selected`;
  const showRetry = save.attempted && status !== 'saved' && status !== 'readable' && status !== 'conflict';
  const hasPrimaryAction = !save.attempted || showRetry;

  const footer = (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        {review.phase === 'stale' && status !== 'saved' ? (
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => workflow.refresh(review.visit)}
            type="button"
          >
            {HISTORY_RECORDER_COPY.refresh}
          </button>
        ) : null}
        {save.attempted && status !== 'saved' ? (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={save.check} type="button">
            {HISTORY_RECORDER_COPY.check}
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <button
          className={hasPrimaryAction ? DIALOG_CANCEL_BUTTON_CLASS : DIALOG_SUBMIT_BUTTON_CLASS}
          onClick={close}
          type="button"
        >
          {HISTORY_RECORDER_COPY.close}
        </button>
        {showRetry ? (
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={stale || !range.preview?.recipe}
            onClick={save.retry}
            type="button"
          >
            {HISTORY_RECORDER_COPY.retry}
          </button>
        ) : null}
        {!save.attempted ? (
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={stale || !range.preview?.recipe}
            onClick={save.save}
            type="button"
          >
            {HISTORY_RECORDER_COPY.save}
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={ListChecks}
      initialFocusRef={nameInputRef}
      onOpenChange={(open) => { if (!open) close(); }}
      open
      scrollHint
      subtitle={dialogSubtitle}
      surfaceWidthClass="w-[min(500px,calc(100vw-24px))]"
      title={HISTORY_RECORDER_COPY.title}
      tone={savedComplete ? 'success' : 'tool'}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="grid min-w-0 grid-cols-1 gap-1 text-[11px] font-medium text-secondary">
              {HISTORY_RECORDER_COPY.from}
              <Select
                className={ENDPOINT_SELECT_CLASS}
                disabled={stale || save.attempted}
                label={HISTORY_RECORDER_COPY.fromLabel}
                onChange={(value) => chooseEndpoint('from', value)}
                options={endpointOptions(range.from, () => false)}
                triggerRef={bindFromTrigger}
                value={endpointValue(range.from)}
              />
            </label>
            <label className="grid min-w-0 grid-cols-1 gap-1 text-[11px] font-medium text-secondary">
              {HISTORY_RECORDER_COPY.through}
              <Select
                className={ENDPOINT_SELECT_CLASS}
                disabled={stale || save.attempted}
                label={HISTORY_RECORDER_COPY.throughLabel}
                onChange={(value) => chooseEndpoint('through', value)}
                options={endpointOptions(range.through, (index) => range.from !== null && index < range.from)}
                triggerRef={bindThroughTrigger}
                value={endpointValue(range.through)}
              />
            </label>
          </div>
          <ol
            aria-label={HISTORY_RECORDER_COPY.historyList}
            className="focus-ring max-h-64 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill text-[12px] text-secondary"
            tabIndex={0}
          >
            {range.rows.map((row) => {
              const inRange = row.index >= (range.from ?? Infinity) && row.index <= (range.through ?? -1);
              const blocker = inRange ? blockerByIndex.get(row.index) : undefined;
              const blocked = blocker !== undefined;
              const repeatable = inRange && !stale && Boolean(range.preview) && !blocked;
              return (
                <li
                  className={
                    'flex gap-2 px-3 ' +
                    (blocked
                      ? 'items-start bg-warn-surface py-2 text-primary'
                      : inRange
                        ? 'items-center bg-accent-surface py-1.5 text-primary'
                        : 'items-center py-1.5 text-secondary')
                  }
                  key={row.index}
                >
                  {blocked ? (
                    <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                  ) : repeatable ? (
                    <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
                  ) : null}
                  {blocker ? (
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium leading-4 text-primary">
                        {historyRecorderRangeRow(row.index, row.label)}
                      </p>
                      <p className="mt-0.5 break-words text-[11px] leading-4 text-secondary">
                        {historyRecipeMintBlockerCopy(blocker)}
                      </p>
                    </div>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{historyRecorderRangeRow(row.index, row.label)}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="space-y-2.5">
          <label className="grid gap-1 text-[11px] font-medium text-secondary">
            {HISTORY_RECORDER_COPY.name}
            <input
              aria-label={HISTORY_RECORDER_COPY.nameLabel}
              className={`${FIELD_CLASS} h-8`}
              maxLength={96}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder={HISTORY_RECORDER_COPY.defaultName}
              ref={nameInputRef}
              value={name}
            />
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-secondary">
            {HISTORY_RECORDER_COPY.description}
            <textarea
              aria-label={HISTORY_RECORDER_COPY.descriptionLabel}
              className={`${FIELD_CLASS} min-h-[52px] resize-y py-1.5 leading-5`}
              maxLength={320}
              onChange={(event) => setDescription(event.currentTarget.value)}
              placeholder="Optional note about when to use this recipe"
              rows={2}
              value={description}
            />
          </label>
        </div>

        <section aria-labelledby="recipe-preview-heading" className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS} id="recipe-preview-heading">
              {HISTORY_RECORDER_COPY.preview}
            </h3>
            <p aria-live="polite" className="text-[11px] tabular-nums text-secondary">
              {historyRecorderCounts(selected, range.preview?.stepCount ?? 0)}
            </p>
          </div>
          {stale ? (
            <div className="flex items-start gap-2.5 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
              <p>{HISTORY_RECORDER_COPY[review.phase === 'retired' ? 'retired' : 'stale']}</p>
            </div>
          ) : range.preview?.recipe ? (
            <>
              <HistoryRecorderDetails steps={range.preview.recipe.steps} />
              <p className="text-[11px] leading-4 text-muted">{HISTORY_RECORDER_COPY.omitted}</p>
            </>
          ) : (
            <p className="text-[12px] leading-5 text-secondary">
              {blockers.length
                ? HISTORY_RECORDER_COPY.blocked
                : range.from !== null && range.through !== null && range.through < range.from
                  ? HISTORY_RECORDER_COPY.invalidRange
                  : HISTORY_RECORDER_COPY.chooseRange}
            </p>
          )}
          {range.endpointLost ? (
            <div className="flex items-start gap-2.5 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
              <p>{HISTORY_RECORDER_COPY.endpointLost}</p>
            </div>
          ) : null}
        </section>

        <div aria-atomic="true" aria-live="polite" role="status">
          {stale ? <p className="sr-only">{HISTORY_RECORDER_COPY[review.phase === 'retired' ? 'retired' : 'stale']}</p> : null}
          {savedSummary && notice ? (
            <div className="space-y-1.5 rounded-floating bg-success-surface px-3 py-2.5 text-[12px] leading-5 text-primary">
              <div className="flex items-start gap-2">
                <Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
                <p className="min-w-0 flex-1 break-words font-medium">{savedSummary}</p>
              </div>
              <DialogDetails summary="Recipe details">
                <p className="break-words text-[11px] leading-4 text-secondary">{notice}</p>
              </DialogDetails>
            </div>
          ) : notice ? (
            <div className={`flex items-start gap-2 rounded-floating px-3 py-2.5 text-[12px] leading-5 text-primary ${savedComplete ? 'bg-success-surface' : 'bg-warn-surface'}`}>
              {savedComplete ? (
                <Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
              ) : (
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
              )}
              <p className="min-w-0 flex-1 break-words">{notice}</p>
            </div>
          ) : null}
        </div>

        <div className="space-y-1.5">
          {save.attempted && status !== 'saved' && save.outcome?.name && save.outcome.id ? (
            <DialogDetails summary="Attempt details">
              <div className="space-y-1 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary">
                <p className="break-words text-primary">
                  {historyRecorderAttempt(save.outcome.name, save.outcome.id, save.outcome.stepCount)}
                </p>
                <p>{HISTORY_RECORDER_COPY.attemptBoundary}</p>
              </div>
            </DialogDetails>
          ) : null}
          <DialogDetails summary="How recorded recipes run">
            <div className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary">
              <p>{HISTORY_RECORDER_COPY.body}</p>
              <p>{HISTORY_RECORDER_COPY.boundary}</p>
              <p>{HISTORY_RECORDER_COPY.libraryBoundary}</p>
            </div>
          </DialogDetails>
        </div>
      </div>
    </Dialog>
  );
}
