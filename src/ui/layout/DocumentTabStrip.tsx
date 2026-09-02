import { FilePlus2, Home, X } from 'lucide-react';
import { useCallback, useRef } from 'react';

import { documentTabStripKeyboardAction } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

// A missing Canvas host has one stable empty tab inventory; keeping the
// fallback at module scope prevents needless keyboard callback churn.
const EMPTY_DOCUMENT_TABS = [] as const;

export function DocumentTabStrip() {
  const actions = useCanvasActions();
  const tabs = actions?.documentTabs ?? EMPTY_DOCUMENT_TABS;
  const activeTabId = actions?.activeDocumentTabId ?? '';
  const busy = actions?.documentTabsBusy ?? true;
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (busy || !actions) {
        return;
      }

      const action = documentTabStripKeyboardAction(
        event.key,
        activeTabId,
        tabs.map((tab) => tab.id),
      );

      if (!action) {
        return;
      }

      event.preventDefault();

      if (action.type === 'activate') {
        void actions.switchDocumentTab(action.tabId);
        tabRefs.current.get(action.tabId)?.focus();
      } else {
        void actions.closeDocumentTab(action.tabId);
      }
    },
    [actions, activeTabId, busy, tabs],
  );

  return (
    <nav
      aria-label="Open documents"
      className="flex h-8 min-h-8 min-w-0 items-stretch border-b border-strong bg-app"
      data-document-tabs-busy={busy ? 'true' : 'false'}
    >
      <div className="flex shrink-0 items-center border-r border-strong px-1">
        <button
          aria-label="Back to the Project Hub"
          className="focus-ring grid h-6 w-7 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={() => useEditorStore.getState().setHubOpen(true)}
          title="Back to the Project Hub"
          type="button"
        >
          <Home aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
      <div
        aria-label="Open document tabs"
        aria-orientation="horizontal"
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto"
        onKeyDown={handleKeyDown}
        role="tablist"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const label = tab.title + (tab.dirty ? ', unsaved changes' : '');

          return (
            <div
              className={`group flex min-w-[120px] max-w-[220px] shrink-0 items-center border-r border-strong transition-colors duration-150 ease-pro ${active ? 'bg-panel text-primary' : 'bg-app text-muted hover:bg-hover hover:text-secondary'}`}
              data-document-tab={tab.id}
              data-document-tab-active={active ? 'true' : 'false'}
              key={tab.id}
              role="presentation"
            >
              <button
                aria-controls="canvas-workspace"
                aria-label={label}
                aria-selected={active}
                className="focus-ring flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[11px]"
                disabled={busy}
                id={`document-tab-${tab.id}`}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    void actions?.closeDocumentTab(tab.id);
                  }
                }}
                onClick={() => void actions?.switchDocumentTab(tab.id)}
                ref={(node) => {
                  if (node) {
                    tabRefs.current.set(tab.id, node);
                  } else {
                    tabRefs.current.delete(tab.id);
                  }
                }}
                role="tab"
                tabIndex={active ? 0 : -1}
                title={tab.memoryBytes > 0 ? `${label} · ${(tab.memoryBytes / (1024 * 1024)).toFixed(1)} MB live session` : label}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${tab.dirty ? 'bg-accent' : active ? 'bg-muted' : 'bg-transparent'}`}
                />
                <span className="truncate">{tab.title}</span>
              </button>
              <button
                aria-label={`Close ${tab.title}${tab.dirty ? ', unsaved changes' : ''}`}
                className="focus-ring mr-1 grid h-6 w-6 shrink-0 place-items-center rounded text-muted opacity-70 transition-colors duration-150 ease-pro hover:bg-active hover:text-primary group-hover:opacity-100 focus:opacity-100"
                disabled={busy}
                onClick={() => void actions?.closeDocumentTab(tab.id)}
                tabIndex={-1}
                title={tab.dirty ? 'Close tab (confirmation required)' : 'Close tab'}
                type="button"
              >
                <X aria-hidden="true" className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center border-l border-strong px-1">
        <button
          aria-label="Create a new blank document tab"
          className="focus-ring grid h-6 w-7 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!actions || busy || !actions.canAddDocumentTab}
          onClick={() => void actions?.createNewDocument({ width: 1600, height: 1000, dpi: 72, fill: 'transparent' })}
          title={actions?.canAddDocumentTab === false ? 'Document tab limit reached' : 'New blank document tab'}
          type="button"
        >
          <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
        <span className="sr-only" role="status">
          {actions?.documentTabsMemoryLabel ?? 'Document tabs are loading'}
        </span>
      </div>
    </nav>
  );
}
