import { Files } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import { formatBytes, type DocumentTabSummary } from '@/lib/document/documentTabs';
import { Dialog, SearchInput, Tooltip } from '@/ui/primitives';
import { RECOVERY_REVIEW_LABEL } from '@/ui/canvas/recoverySessionCopy';

import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';

interface DocumentNavigatorProps {
  tabs: readonly DocumentTabSummary[];
  activeTabId: string | null;
  busy: boolean;
  onActivate: (tabId: string, isCurrentRequest: () => boolean) => Promise<boolean>;
  onReviewRecovery?: () => void;
}

export function DocumentNavigator({ tabs, activeTabId, busy, onActivate, onReviewRecovery }: DocumentNavigatorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [unsavedOnly, setUnsavedOnly] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<object | null>(null);
  const lifetimeRef = useRef<object | null>(null);
  const latestRef = useRef({ tabs, busy, onActivate });
  latestRef.current = { tabs, busy, onActivate };

  useLayoutEffect(() => {
    lifetimeRef.current = {};
    return () => {
      lifetimeRef.current = null;
      requestRef.current = null;
    };
  }, []);

  const changeOpen = (next: boolean) => {
    requestRef.current = null;
    setPending(false);
    setNotice(null);
    if (next) {
      setQuery('');
      setUnsavedOnly(false);
    }
    setOpen(next);
  };
  const activate = async (tabId: string) => {
    if (requestRef.current || latestRef.current.busy) return;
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
    if (activated) setOpen(false);
    else setNotice(copy.unconfirmed);
  };
  const needle = query.trim().toLocaleLowerCase();
  const documents = tabs.map((tab, index) => ({ tab, ordinal: index + 1 })).filter(({ tab }) => tab.kind === 'document');
  const visible = documents
    .filter(({ tab }) => (!unsavedOnly || tab.dirty) && tab.title.toLocaleLowerCase().includes(needle));

  return (
    <>
      <Tooltip content={copy.open} side="bottom">
        <button aria-label={copy.open} className="focus-ring grid h-7 w-8 shrink-0 place-items-center rounded text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          onClick={() => changeOpen(true)} type="button">
          <Files aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip>
      {open ? (
        <Dialog initialFocusRef={inputRef} onOpenChange={changeOpen} open title={copy.title}>
          <div className="space-y-3">
            <SearchInput clearLabel={copy.clear} inputRef={inputRef} label={copy.search} onChange={setQuery}
              onClear={() => {
                const input = inputRef.current;
                if (input?.isConnected && !input.disabled && !input.closest('[hidden], [inert]')) {
                  try {
                    input.focus({ preventScroll: true });
                  } catch {
                    // Clearing the query still completes when the browser declines focus.
                  }
                }
                setQuery('');
              }} placeholder={copy.placeholder} value={query} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button aria-pressed={unsavedOnly} className="focus-ring min-h-7 rounded border border-control bg-input px-2 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
                onClick={() => setUnsavedOnly((current) => !current)} type="button">{copy.unsaved}</button>
              <span className="text-[11px] text-secondary">{copy.resultCount(visible.length, documents.length)}</span>
            </div>
            <div aria-busy={busy || pending} className="max-h-[45vh] overflow-y-auto rounded border border-border bg-input">
              {visible.length === 0 ? <p className="p-3 text-[12px] text-secondary">{documents.length === 0 ? copy.noDocuments : copy.empty}</p> : (
                <ul>
                  {visible.map(({ tab, ordinal }) => (
                    <li className="border-b border-border last:border-b-0" key={tab.id}>
                      <button aria-current={tab.id === activeTabId ? 'page' : undefined}
                        aria-label={copy.rowName(ordinal, tab.title, tab.id === activeTabId, tab.dirty)}
                        className="focus-ring flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={busy || pending} onClick={() => void activate(tab.id)} type="button">
                        <span className="numeric w-5 shrink-0 text-[11px] text-secondary">{ordinal}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[12px]">{tab.title}</span>
                          <span className="mt-1 block text-[10px] text-secondary">{tab.dirty ? copy.dirty : copy.saved} · {formatBytes(tab.memoryBytes)}</span>
                        </span>
                        {tab.id === activeTabId ? <span className="shrink-0 rounded border border-accent px-1 text-[10px]">{copy.current}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p aria-live="polite" className="text-[11px] text-secondary" role="status">{pending ? copy.switching : notice}</p>
            {onReviewRecovery ? <button className="focus-ring min-h-9 rounded border border-control px-3 text-[12px] text-primary hover:bg-hover" onClick={() => {
              changeOpen(false);
              onReviewRecovery();
            }} type="button">{RECOVERY_REVIEW_LABEL}</button> : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
