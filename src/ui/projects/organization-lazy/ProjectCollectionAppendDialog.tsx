import { Check, CloudOff, FolderOpen, TriangleAlert } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { ProjectCollectionAppendWorkflow } from '@/ui/projects/useProjectCollectionAppendWorkflow';
import { PROJECT_COLLECTION_APPEND_COPY as COPY } from '@/ui/projects/projectCollectionAppendCopy';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';

export interface ProjectCollectionAppendDialogProps { workflow: ProjectCollectionAppendWorkflow; }
const PAGE_SIZE = 50;

/** The resident dialog owns focus restoration while this first-use body supplies destination review. */
export function ProjectCollectionAppendDialog({ workflow }: ProjectCollectionAppendDialogProps) {
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const composing = useRef(false);
  const primary = useRef<HTMLButtonElement>(null);
  const submittedWithPrimaryFocus = useRef(false);
  const refreshFocus = useRef<WeakRef<HTMLButtonElement> | null>(null);
  const destinationFocus = useRef<{ target: WeakRef<HTMLInputElement>; id: string } | null>(null);
  const shown = workflow.view;
  useLayoutEffect(() => {
    const destination = destinationFocus.current;
    if (destination && shown?.phase !== 'checking') {
      destinationFocus.current = null;
      const target = destination.target.deref();
      if (shown?.phase === 'draft' && shown.destination?.id === destination.id && target?.isConnected
        && (target.ownerDocument.activeElement === target || target.ownerDocument.activeElement === target.ownerDocument.body)) target.focus();
    }
    if (shown?.phase !== 'settled') return;
    if (refreshFocus.current) {
      const button = refreshFocus.current.deref();
      refreshFocus.current = null;
      if (button?.isConnected && (button.ownerDocument.activeElement === button || button.ownerDocument.activeElement === button.ownerDocument.body)) button.focus();
    }
    if (!submittedWithPrimaryFocus.current) return;
    submittedWithPrimaryFocus.current = false;
    const button = primary.current;
    if (button && (button.ownerDocument.activeElement === button || button.ownerDocument.activeElement === button.ownerDocument.body)) button.focus();
  }, [shown]);
  if (!shown) return null;
  const drafting = shown.phase === 'draft';
  const selecting = drafting || shown.phase === 'checking';
  const needle = query.trim().toLocaleLowerCase();
  const matches = shown.choices.filter(choice => !needle || choice.name.toLocaleLowerCase().includes(needle) || choice.id.toLocaleLowerCase().includes(needle));
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pending = shown.phase === 'pending' || shown.phase === 'opening' || shown.phase === 'refreshing' || shown.phase === 'checking';
  return <form className="mt-3 space-y-3" aria-busy={pending} onSubmit={event => {
    event.preventDefault();
    if (composing.current || !drafting) return;
    submittedWithPrimaryFocus.current = primary.current?.ownerDocument.activeElement === primary.current;
    void workflow.submit(shown);
  }}>
    {selecting ? <>
      <label htmlFor={searchId} className="block text-[12px] text-secondary">{COPY.search}</label>
      <input id={searchId} type="search" maxLength={512} value={query} readOnly={!drafting} placeholder={COPY.searchPlaceholder}
        className="focus-ring h-9 w-full rounded-floating bg-control-fill px-2.5 text-[12px] text-primary"
        onChange={event => { setQuery(event.currentTarget.value); setPage(0); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (event.key === 'Enter') event.preventDefault();
        }} />
      <fieldset disabled={!drafting} className="space-y-2">
        <legend className="mb-2 text-[12px] text-secondary">{COPY.destinations}</legend>
        <div className="max-h-64 space-y-2 overflow-y-auto overscroll-contain">
          {visible.map(choice => <label key={choice.id}
            className={`relative flex items-start gap-3 rounded-floating p-3 text-[12px] text-primary transition-colors duration-150 ease-pro has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${choice.eligible ? 'cursor-pointer hover:bg-control-fill-hover' : 'cursor-not-allowed'} ${shown.destination?.id === choice.id ? 'bg-accent-surface ring-1 ring-accent' : 'bg-control-fill'}`}>
            <input type="radio" name={searchId} value={choice.id} checked={shown.destination?.id === choice.id}
              disabled={!choice.eligible} className="peer sr-only"
              onChange={event => {
                if (composing.current || !drafting) return;
                if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
                  destinationFocus.current = { target: new WeakRef(event.currentTarget), id: choice.id };
                }
                void workflow.choose(shown, choice);
              }} />
            <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded ${choice.eligible ? 'bg-control-fill-hover text-secondary' : 'bg-control-fill-hover text-muted opacity-60'}`}>
              {choice.eligible ? <FolderOpen className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
            </span>
            <span className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
              <span className={`block text-[13px] font-medium ${choice.eligible ? '' : 'opacity-60'}`}>{choice.name}</span>
              <span className={`block text-secondary ${choice.eligible ? '' : 'opacity-60'}`}>{COPY.documents(choice.count)}{choice.eligible ? ` · ${COPY.local}` : ''}</span>
              {choice.eligible ? null : <span className="flex items-start gap-1.5 text-primary"><TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />{COPY.cloud}</span>}
            </span>
            {shown.destination?.id === choice.id ? <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-action text-white"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span> : null}
          </label>)}
        </div>
      </fieldset>
      {!shown.choices.length ? <p className="text-[12px] text-secondary">{COPY.noProjects}</p>
        : !matches.length ? <p className="text-[12px] text-secondary">{COPY.noMatches}</p>
          : !shown.choices.some(choice => choice.eligible) ? <p className="text-[12px] text-secondary">{COPY.noEligible}</p> : null}
      {pages > 1 ? <div className="flex items-center justify-between gap-2">
        <button type="button" disabled={!drafting || currentPage === 0} className={SECONDARY} onClick={() => setPage(currentPage - 1)}>{COPY.previous}</button>
        <span className="text-[12px] text-secondary" aria-live="polite">{COPY.page(currentPage + 1, pages)}</span>
        <button type="button" disabled={!drafting || currentPage === pages - 1} className={SECONDARY} onClick={() => setPage(currentPage + 1)}>{COPY.next}</button>
      </div> : null}
    </> : null}
    {shown.destination ? <div className="space-y-1 rounded-floating bg-accent-surface p-2.5 ring-1 ring-accent text-[12px] text-primary [overflow-wrap:anywhere]">
      <p>{COPY.review(shown.destination.name, shown.count, shown.destination.count)}</p>
      <details className="text-secondary"><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.identity(shown.destination.id)}</p></details>
    </div> : shown.target ? <div className="space-y-1 rounded-floating bg-control-fill p-2.5 text-[12px] text-primary [overflow-wrap:anywhere]">
      <p>{COPY.reviewedDestination(shown.target.name)}</p>
      <details className="text-secondary"><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.identity(shown.target.id)}</p></details>
    </div> : null}
    {drafting || shown.phase === 'pending' ? <p className="text-[12px] leading-5 text-secondary">{COPY.metadata}</p> : null}
    <div className="flex justify-end gap-2">
      {shown.outcome?.status === 'added' ? <button type="button" disabled={pending} className={SECONDARY}
        onKeyDown={event => {
          if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
        }}
        onClick={event => {
          if (composing.current) { event.preventDefault(); return; }
          refreshFocus.current = event.currentTarget.ownerDocument.activeElement === event.currentTarget ? new WeakRef(event.currentTarget) : null;
          void workflow.refreshLibrary(shown);
        }}>{COPY.refresh}</button> : null}
      <button ref={primary} className={DIALOG_SUBMIT_BUTTON_CLASS}
        type={drafting ? 'submit' : 'button'} disabled={pending || shown.phase === 'loading' || (drafting && !shown.destination)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
        }}
        onClick={event => {
          if (composing.current) { event.preventDefault(); return; }
          if (shown.phase !== 'settled') return;
          if (shown.outcome?.status === 'added') void workflow.openProject(shown);
          else workflow.close(shown);
        }}>{shown.outcome?.status === 'added' ? COPY.open : shown.phase === 'settled' ? COPY.return : COPY.add}</button>
    </div>
  </form>;
}
