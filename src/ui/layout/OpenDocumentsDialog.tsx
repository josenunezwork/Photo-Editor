import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { Files } from 'lucide-react';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { dimensionText } from '@/lib/shell/copyFormat';
import { Dialog, SearchInput, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { RECOVERY_REVIEW_LABEL } from '@/ui/canvas/recoverySessionCopy';

import { OPEN_DOCUMENTS_COPY as copy } from './openDocumentsCopy';
import { openDocumentsResults, initialOpenDocumentsSelection, navigateDocumentResults } from './openDocumentsNavigation';

const ANNOUNCEMENT_SETTLE_MS = 350;
const NO_OPEN_DOCUMENTS_COUNT = 'No open documents';

export interface OpenDocumentsProps {
  tabs: readonly DocumentTabSummary[];
  activeTabId: string | null;
  busy: boolean;
  /** Whether a photo is saved, in the status bar's words. */
  saveText?: (tab: DocumentTabSummary) => string;
  onActivate: (tabId: string, isCurrentRequest: () => boolean) => Promise<boolean>;
  onReviewRecovery?: () => void;
  onReviewTabsToClose?: (opener: HTMLElement) => void;
  onSaveAll?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
}

export function OpenDocumentsDialog({ tabs, activeTabId, busy, saveText = (tab) => (tab.dirty ? copy.unsavedState : copy.cleanState), onActivate, onReviewRecovery, onReviewTabsToClose, onSaveAll,
  onOpenChange }: Omit<OpenDocumentsProps, 'open' | 'showTrigger' | 'onOpenChange'> & { onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState('');
  const [unsavedOnly, setUnsavedOnly] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: string | null; lost: boolean }>(() => ({
    id: initialOpenDocumentsSelection(openDocumentsResults(tabs, '', false), activeTabId), lost: false,
  }));
  const [composing, setComposing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const composingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const requestRef = useRef<object | null>(null);
  const lifetimeRef = useRef<object | null>(null);
  const latestRef = useRef({ tabs, activeTabId, busy, onActivate });
  latestRef.current = { tabs, activeTabId, busy, onActivate };
  const visible = useMemo(() => openDocumentsResults(tabs, query, unsavedOnly), [tabs, query, unsavedOnly]);
  const documentCount = tabs.filter((tab) => tab.kind === 'document').length;
  const reviewUnavailable = busy || pending || composing || documentCount === 0;
  const inspected = visible.find(({ tab }) => tab.id === selection.id);
  const selectedId = inspected?.tab.id ?? null;
  const selectionLost = selection.lost || (selection.id !== null && inspected === undefined);
  const resultCount = documentCount === 0 ? NO_OPEN_DOCUMENTS_COUNT : copy.resultCount(visible.length, documentCount,
    tabs.filter((tab) => tab.kind === 'document' && tab.dirty).length, query.trim() !== '' || unsavedOnly);
  const status = pending ? copy.switching + (selectionLost ? ' ' + copy.selectionLost : '')
    : selectionLost ? copy.selectionLost : notice
      ?? (documentCount === 0 ? ''
        : resultCount + (inspected ? '. ' + copy.inspected(inspected.ordinal, inspected.tab.title, inspected.tab.id === activeTabId, inspected.tab.dirty) : ''));

  useLayoutEffect(() => {
    lifetimeRef.current = {};
    return () => {
      lifetimeRef.current = null;
      requestRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (selection.id !== null && !inspected) setSelection({ id: null, lost: true });
  }, [inspected, selection.id]);

  useLayoutEffect(() => {
    if (!selectedId) return;
    const row = globalThis.document.getElementById(listId + '-' + selectedId);
    if (row && listRef.current?.contains(row)) row.scrollIntoView({ block: 'nearest' });
  }, [listId, query, selectedId, unsavedOnly]);

  useEffect(() => {
    if (composing) return;
    if (pending || notice || selectionLost || !status) {
      setAnnouncement(status);
      return;
    }
    const timer = window.setTimeout(() => setAnnouncement(status), ANNOUNCEMENT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [composing, notice, pending, selectionLost, status]);

  const changeOpen = (next: boolean) => {
    if (!next && composingRef.current) return;
    requestRef.current = null;
    setPending(false);
    setNotice(null);
    onOpenChange(next);
  };
  const activate = async (tabId: string) => {
    if (!lifetimeRef.current || requestRef.current || latestRef.current.busy || composingRef.current) return;
    if (!latestRef.current.tabs.some((tab) => tab.id === tabId && tab.kind === 'document')) {
      setNotice(copy.unavailable);
      return;
    }
    const request = {};
    const lifetime = lifetimeRef.current;
    requestRef.current = request;
    setPending(true);
    setNotice(null);
    let activated = false;
    try {
      activated = await latestRef.current.onActivate(tabId, () => (
        lifetime !== null && lifetimeRef.current === lifetime && requestRef.current === request
      ));
    } catch {
      // The native document action owns its error feedback.
    }
    if (!lifetime || lifetimeRef.current !== lifetime || requestRef.current !== request) return;
    requestRef.current = null;
    setPending(false);
    if (activated) changeOpen(false);
    else setNotice(copy.unconfirmed);
  };
  const changeFilters = (nextQuery: string, nextUnsaved: boolean) => {
    setQuery(nextQuery);
    setUnsavedOnly(nextUnsaved);
    setNotice(null);
    setSelection({ id: initialOpenDocumentsSelection(openDocumentsResults(latestRef.current.tabs, nextQuery, nextUnsaved), latestRef.current.activeTabId), lost: false });
  };
  const focusResult = (tabId: string) => {
    const row = globalThis.document.getElementById(listId + '-' + tabId);
    if (row instanceof HTMLButtonElement && listRef.current?.contains(row)) row.focus({ preventScroll: true });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || event.altKey || event.shiftKey) return;
    const modified = event.ctrlKey || event.metaKey;
    if (modified && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) return;
    const nextId = navigateDocumentResults(visible, selectedId, event.key, modified);
    if (nextId !== undefined) {
      event.preventDefault();
      setNotice(null);
      setSelection({ id: nextId, lost: false });
      if (event.currentTarget !== inputRef.current && nextId) focusResult(nextId);
    } else if (event.key === 'Enter' && !modified) {
      event.preventDefault();
      if (selectedId && !selectionLost) void activate(selectedId);
      else if (selectionLost) setNotice(copy.selectionLost);
    }
  };

  const footer = (
    <>
      <div className="mr-auto flex min-w-0 flex-wrap items-center gap-1">
        {/* aria-disabled, not disabled: a natively disabled button under the caret drops focus. */}
        {onReviewTabsToClose ? <button aria-describedby={reviewUnavailable ? listId + '-review-reason' : undefined}
          aria-disabled={reviewUnavailable ? 'true' : undefined}
          className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:hover:text-[var(--button-disabled-text)]'}
          onClick={(event) => {
            if (composingRef.current || requestRef.current || latestRef.current.busy || documentCount === 0) return;
            changeOpen(false);
            onReviewTabsToClose(event.currentTarget);
          }} type="button">{copy.reviewTabsToClose}</button> : null}
        {onReviewRecovery ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => {
          if (composingRef.current) return;
          changeOpen(false);
          onReviewRecovery();
        }} type="button">{RECOVERY_REVIEW_LABEL}…</button> : null}
      </div>
      {onSaveAll && tabs.some((tab) => tab.kind === 'document' && tab.dirty) ? <button className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`} onClick={() => {
        if (composingRef.current || requestRef.current || latestRef.current.busy) return;
        changeOpen(false);
        onSaveAll();
      }} type="button">{copy.saveAll}</button> : null}
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => changeOpen(false)} type="button">{copy.done}</button>
      {onReviewTabsToClose && reviewUnavailable ? <span className="sr-only" id={listId + '-review-reason'}>
        {documentCount === 0 ? copy.reviewTabsNoDocuments : busy || pending ? copy.reviewTabsWaiting : copy.reviewTabsComposing}</span> : null}
    </>
  );

  return (
        <Dialog dismissable={!composing} footer={footer} icon={Files} initialFocusRef={inputRef} onOpenChange={changeOpen} open
          subtitle={resultCount} surfaceWidthClass="w-[min(480px,calc(100vw-24px))]" title={copy.title} tone="tool">
          <div className="space-y-3">
            <SearchInput aria-activedescendant={selectedId ? listId + '-' + selectedId : undefined}
              aria-autocomplete="list" aria-controls={listId} aria-describedby={listId + '-hint'} aria-expanded role="combobox"
              clearLabel={copy.clear} inputRef={inputRef} label={copy.search} onChange={(value) => changeFilters(value, unsavedOnly)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => { composingRef.current = true; setComposing(true); }}
              onCompositionEnd={() => { composingRef.current = false; setComposing(false); }}
              onClear={() => {
                const input = inputRef.current;
                if (input?.isConnected && !input.disabled && !input.closest('[hidden], [inert]')) {
                  try {
                    input.focus({ preventScroll: true });
                  } catch {
                    // Clearing the query still completes when the browser declines focus.
                  }
                }
                changeFilters('', unsavedOnly);
              }} placeholder={copy.placeholder} value={query} />
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <ToggleGroup items={[{ label: copy.filterAll, value: 'all' }, { label: copy.unsaved, value: 'unsaved' }]}
                label={copy.filterLabel} onValueChange={(value) => changeFilters(query, value === 'unsaved')}
                value={unsavedOnly ? 'unsaved' : 'all'} />
              <p className="min-w-0 text-[11px] text-secondary" id={listId + '-hint'}>{copy.keyboardHintShort}</p>
            </div>
            <div aria-busy={busy || pending} className="max-h-[45vh] overflow-y-auto rounded-floating bg-control-fill">
              {visible.length === 0 ? <DialogEmptyState spot={documentCount === 0 ? 'photoSet' : 'searchMiss'}
                message={documentCount === 0 ? copy.noDocuments : copy.empty} /> : null}
              <ul aria-label={copy.title} id={listId} ref={listRef} role="listbox">
                  {visible.map(({ tab, ordinal }, index) => (
                    <li className="border-b border-hairline last:border-b-0" key={tab.id} role="presentation">
                      <button aria-current={tab.id === activeTabId ? 'page' : undefined}
                        aria-disabled={busy || pending} aria-selected={tab.id === selectedId}
                        aria-label={copy.rowName(ordinal, tab.title, tab.id === activeTabId, saveText(tab), tab.width && tab.height ? dimensionText(tab.width, tab.height) : undefined)}
                        className={'focus-ring flex min-h-11 w-full items-start gap-2 border-l-2 px-3 py-2 text-left text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim '
                          + (tab.id === selectedId ? 'border-accent bg-accent-surface' : 'border-transparent')}
                        id={listId + '-' + tab.id} role="option" tabIndex={tab.id === selectedId || (!selectedId && index === 0) ? 0 : -1}
                        onKeyDown={handleKeyDown} onClick={() => {
                          setSelection({ id: tab.id, lost: false });
                          void activate(tab.id);
                        }} type="button">
                        <span className="numeric w-5 shrink-0 text-[11px] text-secondary">{ordinal}</span>
                        <span aria-hidden="true" className="grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-sm bg-canvas">
                          {tab.preview ? <img alt="" className="h-full w-full object-contain" src={tab.preview} /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[12px]">{tab.title}</span>
                          <span className="numeric mt-1 block text-[11px] text-secondary">{saveText(tab)}{tab.width && tab.height ? ' · ' + dimensionText(tab.width, tab.height) : ''}</span>
                        </span>
                        {tab.id === activeTabId ? <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-accent-surface px-2.5 text-[12px] font-medium text-primary">{copy.current}</span> : null}
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
            <p className="min-h-4 text-[11px] text-secondary">{pending ? copy.switching : selectionLost ? copy.selectionLost : notice}</p>
            <p aria-atomic="true" aria-live="polite" className="sr-only" role="status">{announcement}</p>
          </div>
        </Dialog>
  );
}
