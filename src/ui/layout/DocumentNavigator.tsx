import { Files } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { dimensionText } from '@/lib/shell/copyFormat';
import { Dialog, SearchInput, Tooltip } from '@/ui/primitives';
import { RECOVERY_REVIEW_LABEL } from '@/ui/canvas/recoverySessionCopy';

import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';
import { documentNavigatorResults, initialDocumentNavigatorSelection, navigateDocumentResults } from './documentNavigatorNavigation';

const ANNOUNCEMENT_SETTLE_MS = 350;

interface DocumentNavigatorProps {
  tabs: readonly DocumentTabSummary[];
  activeTabId: string | null;
  busy: boolean;
  onActivate: (tabId: string, isCurrentRequest: () => boolean) => Promise<boolean>;
  onReviewRecovery?: () => void;
  onReviewTabsToClose?: (opener: HTMLElement) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
}

export function DocumentNavigator({ tabs, activeTabId, busy, onActivate, onReviewRecovery, onReviewTabsToClose,
  open: controlledOpen, onOpenChange, showTrigger = true }: DocumentNavigatorProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const [query, setQuery] = useState('');
  const [unsavedOnly, setUnsavedOnly] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: string | null; lost: boolean }>({ id: null, lost: false });
  const [composing, setComposing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const composingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const requestRef = useRef<object | null>(null);
  const lifetimeRef = useRef<object | null>(null);
  const previousOpenRef = useRef(false);
  const latestRef = useRef({ tabs, activeTabId, busy, onActivate, open });
  latestRef.current = { tabs, activeTabId, busy, onActivate, open };
  const visible = useMemo(() => documentNavigatorResults(tabs, query, unsavedOnly), [tabs, query, unsavedOnly]);
  const documentCount = tabs.filter((tab) => tab.kind === 'document').length;
  const inspected = visible.find(({ tab }) => tab.id === selection.id);
  const selectedId = inspected?.tab.id ?? null;
  const selectionLost = selection.lost || (selection.id !== null && inspected === undefined);
  const resultCount = copy.resultCount(visible.length, documentCount);
  const status = pending ? copy.switching + (selectionLost ? ' ' + copy.selectionLost : '')
    : selectionLost ? copy.selectionLost : notice
      ?? resultCount + (inspected ? '. ' + copy.inspected(inspected.ordinal, inspected.tab.title, inspected.tab.id === activeTabId, inspected.tab.dirty) : '');

  useLayoutEffect(() => {
    lifetimeRef.current = {};
    return () => {
      lifetimeRef.current = null;
      requestRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const wasOpen = previousOpenRef.current;
    previousOpenRef.current = open;
    if (open !== wasOpen) {
      requestRef.current = null;
      setPending(false);
      setNotice(null);
      setAnnouncement('');
      composingRef.current = false;
      setComposing(false);
      if (open) {
        setQuery('');
        setUnsavedOnly(false);
        const latest = latestRef.current;
        setSelection({ id: initialDocumentNavigatorSelection(documentNavigatorResults(latest.tabs, '', false), latest.activeTabId), lost: false });
      }
      // The opening commit still renders the closed visit's filters and selection.
      return;
    }
    if (open && selection.id !== null && !inspected) {
      setSelection({ id: null, lost: true });
    }
  }, [inspected, open, selection.id]);

  useLayoutEffect(() => {
    if (!open || !selectedId) return;
    const row = globalThis.document.getElementById(listId + '-' + selectedId);
    if (row && listRef.current?.contains(row)) row.scrollIntoView({ block: 'nearest' });
  }, [listId, open, query, selectedId, unsavedOnly]);

  useEffect(() => {
    if (!open || composing) return;
    if (pending || notice || selectionLost) {
      setAnnouncement(status);
      return;
    }
    const timer = window.setTimeout(() => setAnnouncement(status), ANNOUNCEMENT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [composing, notice, open, pending, selectionLost, status]);

  const changeOpen = (next: boolean) => {
    if (!next && composingRef.current) return;
    requestRef.current = null;
    setPending(false);
    setNotice(null);
    setLocalOpen(next);
    onOpenChange?.(next);
  };
  const activate = async (tabId: string) => {
    if (requestRef.current || latestRef.current.busy || !latestRef.current.open || composingRef.current) return;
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
        lifetime !== null && lifetimeRef.current === lifetime && requestRef.current === request && latestRef.current.open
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
    setSelection({ id: initialDocumentNavigatorSelection(documentNavigatorResults(latestRef.current.tabs, nextQuery, nextUnsaved), latestRef.current.activeTabId), lost: false });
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

  return (
    <>
      {showTrigger ? <Tooltip content={copy.open} side="bottom">
        <button aria-label={copy.open} className="focus-ring grid h-7 w-8 shrink-0 place-items-center rounded text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          onClick={() => changeOpen(true)} type="button">
          <Files aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip> : null}
      {open ? (
        <Dialog dismissable={!composing} initialFocusRef={inputRef} onOpenChange={changeOpen} open title={copy.title}>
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
            <p aria-hidden="true" className="text-[11px] text-secondary">{copy.keyboardHintShort}</p>
            <p className="sr-only" id={listId + '-hint'}>{copy.keyboardHint}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button aria-pressed={unsavedOnly} className="focus-ring min-h-7 rounded border border-control bg-input px-2 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
                onClick={() => changeFilters(query, !unsavedOnly)} type="button">{copy.unsaved}</button>
              <span className="text-[11px] text-secondary">{resultCount}</span>
            </div>
            <div aria-busy={busy || pending} className="max-h-[45vh] overflow-y-auto rounded border border-border bg-input">
              {visible.length === 0 ? <p className="p-3 text-[12px] text-secondary">{documentCount === 0 ? copy.noDocuments : copy.empty}</p> : null}
              <ul aria-label={copy.title} id={listId} ref={listRef} role="listbox">
                  {visible.map(({ tab, ordinal }, index) => (
                    <li className="border-b border-border last:border-b-0" key={tab.id} role="presentation">
                      <button aria-current={tab.id === activeTabId ? 'page' : undefined}
                        aria-disabled={busy || pending} aria-selected={tab.id === selectedId}
                        aria-label={copy.rowName(ordinal, tab.title, tab.id === activeTabId, tab.dirty, tab.width && tab.height ? dimensionText(tab.width, tab.height) : undefined)}
                        className={'focus-ring flex min-h-11 w-full items-start gap-2 border-l-2 px-3 py-2 text-left text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-60 '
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
                          <span className="mt-1 block text-[10px] text-secondary">{tab.dirty ? copy.editedState : copy.savedState}{tab.width && tab.height ? ' · ' + dimensionText(tab.width, tab.height) : ''}</span>
                        </span>
                        {tab.id === activeTabId ? <span className="shrink-0 rounded border border-accent px-1 text-[10px]">{copy.current}</span> : null}
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
            <p className="min-h-4 text-[11px] text-secondary">{pending ? copy.switching : selectionLost ? copy.selectionLost : notice}</p>
            <p aria-atomic="true" aria-live="polite" className="sr-only" role="status">{announcement}</p>
            {onReviewTabsToClose ? <button disabled={busy || pending || composing || documentCount === 0}
              className="focus-ring min-h-9 rounded border border-control px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
              onClick={(event) => {
                if (composingRef.current || requestRef.current || latestRef.current.busy) return;
                changeOpen(false);
                onReviewTabsToClose(event.currentTarget);
              }} type="button">{copy.reviewTabsToClose}</button> : null}
            {onReviewRecovery ? <button className="focus-ring min-h-9 rounded border border-control px-3 text-[12px] text-primary hover:bg-hover" onClick={() => {
              if (composingRef.current) return;
              changeOpen(false);
              onReviewRecovery();
            }} type="button">{RECOVERY_REVIEW_LABEL}</button> : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
