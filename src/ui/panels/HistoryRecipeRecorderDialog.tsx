import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useLayoutEffect, useRef, useState } from 'react';

import { historyRecipeMintBlockerCopy } from '@/lib/automation/recipe/historyRecipeRecorder';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_SURFACE_CLASS,
  DIALOG_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { Select } from '@/ui/primitives';
import { HistoryRecorderDetails } from '@/ui/panels/history-recorder-lazy/HistoryRecorderDetails';
import {
  HISTORY_RECORDER_COPY,
  historyRecorderAttempt,
  historyRecorderCounts,
  historyRecorderRangeRow,
  historyRecorderSaved,
  historyRecorderSource,
} from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';
import { useHistoryRecorderRange } from '@/ui/panels/history-recorder-lazy/useHistoryRecorderRange';
import { useHistoryRecorderSave } from '@/ui/panels/history-recorder-lazy/useHistoryRecorderSave';

import type { HistoryRecipeRecorderProps } from './useHistoryRecipeWorkflow';

const NO_ENDPOINT = 'none';
const endpointValue = (index: number | null) => index === null ? NO_ENDPOINT : String(index);

/** Keep text fields mounted for the exact visit, including stale review and retained save feedback. */
export function HistoryRecipeRecorderDialog({ workflow }: HistoryRecipeRecorderProps) {
  const [name, setName] = useState<string>(HISTORY_RECORDER_COPY.defaultName);
  const [description, setDescription] = useState('');
  const [presentedVisit, setPresentedVisit] = useState<object | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const review = workflow.review;
  const admitPresentation = workflow.admitPresentation;
  useLayoutEffect(() => {
    if (review && admitPresentation(review.visit)) setPresentedVisit(review.visit);
  }, [admitPresentation, review]);
  const range = useHistoryRecorderRange(workflow, name, description);
  const save = useHistoryRecorderSave(range.admittedRecipe);
  if (!review || presentedVisit !== review.visit) return null;
  const close = () => workflow.close(review.visit);
  const stale = review.phase !== 'reviewed';
  const selected = range.from !== null && range.through !== null && range.through >= range.from
    ? range.through - range.from + 1 : 0;
  const status = save.outcome?.status;
  const notice = status === 'saved' && save.outcome?.name && save.outcome.id
    ? historyRecorderSaved(save.outcome.name, save.outcome.id, save.outcome.stepCount)
    : status ? HISTORY_RECORDER_COPY[status] : null;
  const chooseEndpoint = (kind: 'from' | 'through', value: string) => range.select(kind, value === NO_ENDPOINT ? null : Number(value));
  // "Choose" appears only while an endpoint is unset (a lost endpoint after renewal); the visit opens on first → last.
  const endpointOptions = (current: number | null, isDisabled: (index: number) => boolean) => [
    ...(current === null ? [{ value: NO_ENDPOINT, label: HISTORY_RECORDER_COPY.choose }] : []),
    ...range.rows.map((row) => ({ disabled: isDisabled(row.index), label: historyRecorderRangeRow(row.index, row.label), value: String(row.index) })),
  ];

  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) close(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content
        className={DIALOG_SURFACE_CLASS + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
        data-gimpshop-focus-layer="true"
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229 || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => { event.preventDefault(); closeRef.current?.focus(); }}
      >
        <div className={DIALOG_HEADER_CLASS}><DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{HISTORY_RECORDER_COPY.title}</DialogPrimitive.Title></div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{HISTORY_RECORDER_COPY.body}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{historyRecorderSource(review.name)}</p>
          <p className="text-[11px] leading-4 text-secondary">{HISTORY_RECORDER_COPY.boundary}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[11px] text-secondary">{HISTORY_RECORDER_COPY.from}
              <Select disabled={stale || save.attempted} label={HISTORY_RECORDER_COPY.fromLabel} onChange={(value) => chooseEndpoint('from', value)} options={endpointOptions(range.from, () => false)} value={endpointValue(range.from)} />
            </label>
            <label className="grid gap-1 text-[11px] text-secondary">{HISTORY_RECORDER_COPY.through}
              <Select disabled={stale || save.attempted} label={HISTORY_RECORDER_COPY.throughLabel} onChange={(value) => chooseEndpoint('through', value)} options={endpointOptions(range.through, (index) => range.from !== null && index < range.from)} value={endpointValue(range.through)} />
            </label>
          </div>
          <ol aria-label={HISTORY_RECORDER_COPY.historyList} className="focus-ring max-h-32 overflow-auto rounded border border-border bg-input p-2 text-[11px] text-secondary" tabIndex={0}>
            {range.rows.map((row) => <li className={row.index >= (range.from ?? Infinity) && row.index <= (range.through ?? -1) ? 'border-l-2 border-accent bg-accent-surface px-2 py-1 text-primary' : 'px-2 py-1'} key={row.index}>{historyRecorderRangeRow(row.index, row.label)}</li>)}
          </ol>
          <label className="grid gap-1 text-[11px] text-secondary">{HISTORY_RECORDER_COPY.name}
            <input aria-label={HISTORY_RECORDER_COPY.nameLabel} className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={96} onChange={(event) => setName(event.currentTarget.value)} value={name} />
          </label>
          <label className="grid gap-1 text-[11px] text-secondary">{HISTORY_RECORDER_COPY.description}
            <textarea aria-label={HISTORY_RECORDER_COPY.descriptionLabel} className="focus-ring min-h-16 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary" maxLength={320} onChange={(event) => setDescription(event.currentTarget.value)} value={description} />
          </label>
          <section aria-labelledby="recipe-preview-heading" className="rounded border border-border bg-input p-2">
            <h3 className="text-[11px] font-medium text-primary" id="recipe-preview-heading">{HISTORY_RECORDER_COPY.preview}</h3>
            <p aria-live="polite" className="mt-1 text-[11px] text-secondary">{historyRecorderCounts(selected, range.preview?.stepCount ?? 0)}</p>
            {stale ? <p className="mt-2 text-[11px] text-secondary">{HISTORY_RECORDER_COPY[review.phase === 'retired' ? 'retired' : 'stale']}</p>
              : range.preview?.recipe ? <><HistoryRecorderDetails steps={range.preview.recipe.steps} /><p className="mt-2 text-[10px] text-muted">{HISTORY_RECORDER_COPY.omitted}</p></>
                : <p className="mt-2 text-[11px] text-secondary">{range.preview?.blockers.length ? HISTORY_RECORDER_COPY.blocked : range.from !== null && range.through !== null && range.through < range.from ? HISTORY_RECORDER_COPY.invalidRange : HISTORY_RECORDER_COPY.chooseRange}</p>}
            {range.endpointLost ? <p className="mt-2 text-[11px] text-secondary">{HISTORY_RECORDER_COPY.endpointLost}</p> : null}
          </section>
          {range.preview && range.preview.blockers.length > 0 ? <section aria-labelledby="recipe-blockers-heading" className="rounded border border-warn-border bg-warn-surface p-2">
            <h3 className="text-[11px] font-medium text-primary" id="recipe-blockers-heading">{HISTORY_RECORDER_COPY.blockers}</h3>
            <ul className="mt-1 space-y-1 text-[11px] leading-4 text-secondary">{range.preview.blockers.map((blocker) => <li key={blocker.historyIndex}><span className="break-words text-primary">{historyRecorderRangeRow(blocker.historyIndex, blocker.label.slice(0, 240))}</span> — {historyRecipeMintBlockerCopy(blocker)}</li>)}</ul>
          </section> : null}
          <div aria-atomic="true" aria-live="polite" role="status">
            {stale ? <p className="sr-only">{HISTORY_RECORDER_COPY[review.phase === 'retired' ? 'retired' : 'stale']}</p> : null}
            {notice ? <p className="break-words rounded border border-border bg-panel-raised p-2 text-[12px] text-primary">{notice}</p> : null}
          </div>
          {save.attempted && save.outcome?.name && save.outcome.id ? <div className="space-y-1 text-[11px] leading-4 text-secondary">
            <p className="break-words text-primary">{historyRecorderAttempt(save.outcome.name, save.outcome.id, save.outcome.stepCount)}</p>
            <p>{HISTORY_RECORDER_COPY.attemptBoundary}</p>
          </div> : null}
          <p className="text-[10px] leading-4 text-muted">{HISTORY_RECORDER_COPY.libraryBoundary}</p>
          <div className={DIALOG_FOOTER_CLASS + ' flex-wrap'}>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} ref={closeRef} type="button">{HISTORY_RECORDER_COPY.close}</button>
            {review.phase === 'stale' && status !== 'saved' ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => workflow.refresh(review.visit)} type="button">{HISTORY_RECORDER_COPY.refresh}</button> : null}
            {save.attempted && status !== 'saved' ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={save.check} type="button">{HISTORY_RECORDER_COPY.check}</button> : null}
            {save.attempted && status !== 'saved' && status !== 'readable' && status !== 'conflict' ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={stale || !range.preview?.recipe} onClick={save.retry} type="button">{HISTORY_RECORDER_COPY.retry}</button> : null}
            {!save.attempted ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={stale || !range.preview?.recipe} onClick={save.save} type="button">{HISTORY_RECORDER_COPY.save}</button> : null}
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
