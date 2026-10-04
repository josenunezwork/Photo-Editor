import { useId, useRef } from 'react';

import { formatBytes } from '@/lib/document/documentTabs';
import type { OpenDocumentCloseVisit } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';
import { SearchInput } from '@/ui/primitives/SearchInput';

import { DOCUMENT_CLOSE_REVIEW_COPY as COPY } from './documentCloseReviewCopy';
import { closeReviewResults, MAX_CLOSE_REVIEW_ATTEMPTS, type CloseDocumentTab, type CloseTabFact } from './documentCloseReviewModel';
import { useOpenDocumentCloseReview } from './useOpenDocumentCloseReview';

export interface OpenDocumentCloseReviewProps {
  readonly visit: OpenDocumentCloseVisit;
  readonly currentMethod: () => CloseDocumentTab;
  readonly editIsActive: () => boolean;
  readonly nativeCloseDialogOpen: () => boolean;
  readonly adopt: (visit: OpenDocumentCloseVisit) => boolean;
  readonly dismiss: (visit: OpenDocumentCloseVisit) => void;
}

const CONTROL = 'focus-ring min-h-9 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

function TabFacts({ fact }: { fact: CloseTabFact }) {
  return <>
    <span className="block break-words text-[12px] text-primary">{COPY.tabName(fact.ordinal, fact.name)}</span>
    <span className="mt-1 block text-[11px] text-secondary">{fact.dirty ? COPY.dirty : COPY.saved} · {formatBytes(fact.memoryBytes)}</span>
    {fact.current ? <span className="mt-1 inline-block rounded border border-accent px-1 text-[10px] text-primary">{COPY.current}</span> : null}
  </>;
}

/** A nonmodal review keeps native dirty-close decisions above its inert results. */
export function OpenDocumentCloseReview({ visit, currentMethod, editIsActive, nativeCloseDialogOpen, adopt, dismiss }: OpenDocumentCloseReviewProps) {
  const container = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const workflow = useOpenDocumentCloseReview({ visit, currentMethod, editIsActive, nativeCloseDialogOpen, adopt, container });
  const { state } = workflow;
  const visible = closeReviewResults(state.inventory, state.query, state.unsavedOnly);
  const chosen = state.inventory.filter((fact) => state.chosen.includes(fact.id));
  const inspected = state.records.find((record) => record.id === state.inspectedId);
  const canClose = state.phase === 'review' && inspected?.result === 'ready' && !state.pending && !state.composing
    && state.attempts < MAX_CLOSE_REVIEW_ATTEMPTS;
  const choosing = state.phase === 'choose';
  const settled = state.phase === 'receipt' || state.phase === 'retired';

  return <section aria-describedby={titleId + '-consequence'} aria-labelledby={titleId} aria-modal="false"
    className="fixed bottom-8 left-2 right-2 top-12 z-40 flex min-h-0 flex-col rounded border border-control bg-panel text-primary shadow-xl shadow-black/30 sm:left-auto sm:w-[min(560px,calc(100vw-16px))]"
    data-document-close-review={visit.token} onKeyDown={(event) => {
      if (state.composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); return; }
      if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation(); workflow.finish();
      }
    }} ref={container} role="dialog" tabIndex={-1}>
    <header className="shrink-0 border-b border-border bg-panel-raised p-3">
      <h2 className="text-[13px] font-semibold" id={titleId}>{COPY.title}</h2>
      <p className="mt-2 text-[12px] leading-5 text-secondary" id={titleId + '-consequence'}>{COPY.consequence}</p>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
      {choosing ? <>
        <p className="text-[12px] leading-5 text-secondary">{COPY.explanation}</p>
        <SearchInput clearLabel={COPY.clear} inputRef={input} label={COPY.search} placeholder={COPY.placeholder}
          onChange={(query) => workflow.filters(query, state.unsavedOnly)}
          onClear={() => { if (workflow.clearSearch()) input.current?.focus({ preventScroll: true }); }}
          onCompositionStart={() => workflow.composition(true)} onCompositionEnd={() => workflow.composition(false)} value={state.query} />
        <button aria-pressed={state.unsavedOnly} className={CONTROL} disabled={state.composing}
          onClick={() => workflow.filters(state.query, !state.unsavedOnly)} type="button">{COPY.unsaved}</button>
        <h3 className="text-[12px] font-semibold">{COPY.available}</h3>
        <ul className="divide-y divide-border rounded border border-border bg-input">
          {visible.map((fact) => <li key={fact.id}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 p-3 hover:bg-hover">
              <input aria-label={COPY.choose(fact.ordinal, fact.name)} checked={state.chosen.includes(fact.id)}
                className="focus-ring mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                disabled={state.composing} onChange={() => workflow.choose(fact.id)} type="checkbox" />
              <span className="min-w-0 flex-1"><TabFacts fact={fact} /></span>
            </label>
          </li>)}
        </ul>
        {visible.length === 0 ? <p className="text-[12px] text-secondary">{COPY.noMatches}</p> : null}
        <h3 className="text-[12px] font-semibold">{COPY.chosen} · {COPY.chosenCount(chosen.length)}</h3>
        <ul className="divide-y divide-border rounded border border-border bg-input">
          {chosen.map((fact) => <li className="flex items-start gap-2 p-3" key={fact.id}>
            <span className="min-w-0 flex-1"><TabFacts fact={fact} />
              {!visible.some((result) => result.id === fact.id) ? <span className="mt-1 block text-[11px] text-secondary">{COPY.hidden}</span> : null}</span>
            <button aria-label={COPY.remove(fact.ordinal, fact.name)} className={CONTROL} disabled={state.composing}
              onClick={() => workflow.choose(fact.id)} type="button">{COPY.removeLabel}</button>
          </li>)}
        </ul>
        {!chosen.length ? <p className="text-[12px] text-secondary">{COPY.noChosen}</p> : null}
      </> : null}
      {state.records.length ? <>
        <h3 className="text-[12px] font-semibold">{COPY.reviewed}</h3>
        <ul aria-busy={state.pending} className="divide-y divide-border rounded border border-border bg-input">
          {state.records.map((record) => <li className={'border-l-2 p-3 ' + (record.id === state.inspectedId ? 'border-accent bg-accent-surface' : 'border-transparent')} key={record.id}>
            <button aria-label={COPY.inspect(record.ordinal, record.name)} aria-pressed={record.id === state.inspectedId}
              data-close-review-inspected={state.phase === 'review' && record.id === state.inspectedId ? 'true' : undefined}
              className="focus-ring block min-h-11 w-full rounded text-left hover:bg-hover disabled:opacity-60"
              disabled={state.pending || state.composing} onClick={() => workflow.inspect(record.id)} type="button"><TabFacts fact={record} /></button>
            {record.result === 'ready' || record.result === 'skipped' || record.result === 'pending' ? <p className="mt-2 text-[12px] text-primary">
              {record.result === 'ready' ? COPY.ready : record.result === 'skipped' ? COPY.skipped : COPY.pending}</p> : null}
            {record.outcomes.map((outcome, index) => <div className="mt-2 border-l border-border pl-2" key={index}>
              <p className="break-words text-[11px] text-secondary">{COPY.tabName(outcome.ordinal, outcome.name)}</p>
              <p className="text-[12px] text-primary">{COPY.attempt(index + 1, { disposition: outcome.disposition, code: 'none' })}</p>
              {outcome.reason ? <p className="mt-1 break-words text-[11px] leading-5 text-secondary">{outcome.reason}</p> : null}
            </div>)}
          </li>)}
        </ul>
      </> : null}
      {!choosing && !state.records.length ? <ul className="space-y-2" aria-label={COPY.chosen}>
        {chosen.map((fact) => <li className="rounded border border-border p-3" key={fact.id}><TabFacts fact={fact} /></li>)}
      </ul> : null}
      <p className="text-[11px] leading-5 text-secondary">{COPY.saveGuidance}</p>
    </div>
    <footer className="shrink-0 space-y-2 border-t border-border bg-panel-raised p-3">
      <p aria-atomic="true" aria-live={state.composing ? 'off' : 'polite'} className="text-[12px] leading-5 text-secondary" role="status">{state.notice}</p>
      {inspected && state.phase === 'review' ? <p className="break-words text-[12px] text-primary">{COPY.inspected}: {COPY.tabName(inspected.ordinal, inspected.name)}</p> : null}
      <div className="flex flex-wrap gap-2">
        {choosing ? <button className={CONTROL} data-close-review-primary="true" disabled={!chosen.length || state.composing} onClick={workflow.review} type="button">{COPY.review}</button> : null}
        {state.phase === 'review' ? <>
          <button className={CONTROL.replace('border-control', 'border-danger').replace('bg-input', 'bg-danger-action').replace('hover:bg-hover', 'hover:bg-danger-action-hover')}
            data-close-review-primary="true" disabled={!canClose}
            onClick={() => { void workflow.closeThisTab(); }} type="button">{COPY.close}</button>
          <button className={CONTROL} disabled={!canClose} onClick={workflow.skip} type="button">{COPY.skip}</button>
        </> : null}
        {!settled ? <button className={CONTROL} disabled={state.composing} onClick={workflow.finish} type="button">{state.pending ? COPY.stop : COPY.done}</button> : null}
        {settled && !state.pending && !state.terminal && !state.uncertain && state.attempts < MAX_CLOSE_REVIEW_ATTEMPTS ? <button className={CONTROL} disabled={state.composing}
          onClick={workflow.fresh} type="button">{COPY.fresh}</button> : null}
        {settled ? <button className={CONTROL} data-close-review-primary="true" disabled={state.pending || state.composing} onClick={() => dismiss(visit)} type="button">{COPY.dismiss}</button> : null}
      </div>
    </footer>
  </section>;
}
