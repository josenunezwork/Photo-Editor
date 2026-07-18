import { Minimize2, PanelsLeftRight, RefreshCw, X } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { CanvasView } from '@/ui/canvas/CanvasView';
import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/ContextualActionBar';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { AutomationBridge } from '@/ui/automation/AutomationBridge';
import { EditorCommandRegistryProvider } from '@/ui/automation/EditorCommandRegistry';
import { PanelDock } from '@/ui/layout/PanelDock';
import { MenuBar } from '@/ui/layout/MenuBar';
import { StatusBar } from '@/ui/layout/StatusBar';
import { Toolbar } from '@/ui/layout/Toolbar';
import { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
import { DocumentTabStrip } from '@/ui/layout/DocumentTabStrip';
import { IconButton, Tooltip, TooltipProvider } from '@/ui/primitives';
import {
  PANEL_DOCK_DEFAULT_WIDTH,
  PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PANEL_DOCK_KEYBOARD_STEP,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  clampPanelDockWidth,
  isNarrowPanelDockWorkspace,
  panelDockRestoreLabel,
  panelDockRestoreTooltip,
} from '@/lib/panelDock';
import { reloadForServiceWorkerUpdate, useServiceWorkerUpdateStore } from '@/lib/swUpdate';
import { useEditorStore } from '@/state/editorStore';

export function AppShell() {
  const showPanels = useEditorStore((state) => state.showPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const setPanelWidth = useEditorStore((state) => state.setPanelWidth);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const zenMode = useEditorStore((state) => state.zenMode);
  const setZenMode = useEditorStore((state) => state.setZenMode);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const activeEssentialPanel = useEditorStore((state) => state.activeEssentialPanel);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const narrowWorkspace = useNarrowPanelDockWorkspace();
  const [narrowPanelSheetOpen, setNarrowPanelSheetOpen] = useState(false);
  const narrowPanelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const previousShowPanelsRef = useRef(showPanels);
  const previousEssentialPanelRef = useRef(activeEssentialPanel);
  const previousCollapsedPanelsRef = useRef(collapsedPanels);

  useEffect(() => {
    if (!narrowWorkspace) {
      setNarrowPanelSheetOpen(false);
    }
  }, [narrowWorkspace]);

  useEffect(() => {
    const previous = previousShowPanelsRef.current;
    previousShowPanelsRef.current = showPanels;

    if (!narrowWorkspace) {
      return;
    }

    if (!showPanels) {
      setNarrowPanelSheetOpen(false);
    } else if (!previous) {
      setNarrowPanelSheetOpen(true);
    }
  }, [narrowWorkspace, showPanels]);

  useEffect(() => {
    const changed = previousEssentialPanelRef.current !== activeEssentialPanel;
    previousEssentialPanelRef.current = activeEssentialPanel;

    if (changed && narrowWorkspace && showPanels) {
      setNarrowPanelSheetOpen(true);
    }
  }, [activeEssentialPanel, narrowWorkspace, showPanels]);

  useEffect(() => {
    const changed = previousCollapsedPanelsRef.current !== collapsedPanels;
    previousCollapsedPanelsRef.current = collapsedPanels;

    if (changed && narrowWorkspace && showPanels) {
      setNarrowPanelSheetOpen(true);
    }
  }, [collapsedPanels, narrowWorkspace, showPanels]);
  const closeNarrowPanelSheet = () => {
    setNarrowPanelSheetOpen(false);
  };

  return (
    <CanvasActionsProvider>
      <EditorCommandRegistryProvider>
        <AutomationBridge />
        <TooltipProvider>
          <div
            className="app-chrome grid h-full w-full overflow-hidden bg-app text-primary"
            data-hub-open={hubOpen ? 'true' : 'false'}
            style={{
              // Hub takes precedence over zen: MenuBar stays as the one global header
              // (topbar row), everything else collapses to the full-bleed workspace.
              gridTemplateRows: hubOpen
                ? 'var(--topbar-h) minmax(0, 1fr)'
                : zenMode
                  ? 'minmax(0, 1fr)'
                  : 'var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)',
            }}
          >
            <a
              className="focus-ring absolute left-3 top-2 z-50 -translate-y-16 rounded border border-accent bg-panel px-3 py-1.5 text-[12px] font-medium text-primary shadow-xl shadow-black/30 transition-transform duration-150 ease-pro focus:translate-y-0"
              href="#canvas-workspace"
            >
              Skip to canvas
            </a>
            {/* Keep MenuBar mounted in Zen mode so the shared command registry remains available to agents. In the hub it is the one persistent global header, so it renders even when zen is also set. */}
            <div className={zenMode && !hubOpen ? 'hidden' : 'contents'}>
              <MenuBar />
            </div>
            {zenMode || hubOpen ? null : <ToolOptionsBar />}
            <main
              className="relative grid min-h-0 min-w-0 w-full overflow-hidden border-y border-strong"
              style={{
                gridTemplateColumns: zenMode || hubOpen
                  ? 'minmax(0, 1fr)'
                  : narrowWorkspace
                    ? 'var(--toolbar-w) minmax(0, 1fr)'
                  : showPanels
                    ? 'var(--toolbar-w) minmax(0, 1fr) 4px ' + panelWidth.toString() + 'px'
                    : 'var(--toolbar-w) minmax(0, 1fr) 0px',
              }}
            >
              {zenMode || hubOpen ? null : <Toolbar />}
              <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
                {zenMode || hubOpen ? null : <DocumentTabStrip />}
                <CanvasView />
              </div>
              <div
                className="pointer-events-none absolute inset-0 z-20"
                id={CONTEXTUAL_ACTION_BAR_PORTAL_ID}
              />
              {hubOpen ? null : zenMode ? (
                <ZenModeChrome onExit={() => setZenMode(false)} />
              ) : narrowWorkspace ? (
                showPanels ? (
                  <>
                    <NarrowPanelDockOpenButton
                      buttonRef={narrowPanelTriggerRef}
                      onClick={() => setNarrowPanelSheetOpen(true)}
                      open={narrowPanelSheetOpen}
                    />
                    {narrowPanelSheetOpen ? (
                      <NarrowPanelDockSheet
                        onClose={closeNarrowPanelSheet}
                        triggerRef={narrowPanelTriggerRef}
                      />
                    ) : null}
                  </>
                ) : (
                  <PanelDockRestoreButton onClick={togglePanels} />
                )
              ) : showPanels ? (
                <>
                  <PanelDockResizeHandle onWidthChange={setPanelWidth} panelWidth={panelWidth} />
                  <PanelDock />
                </>
              ) : (
                <PanelDockRestoreButton onClick={togglePanels} />
              )}
            </main>
            {zenMode || hubOpen ? null : <StatusBar />}
            <ServiceWorkerUpdateBanner />
          </div>
        </TooltipProvider>
      </EditorCommandRegistryProvider>
    </CanvasActionsProvider>
  );
}

function ServiceWorkerUpdateBanner() {
  const updateReady = useServiceWorkerUpdateStore((state) => state.updateReady);

  if (!updateReady) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-3 left-1/2 z-50 flex -translate-x-1/2 justify-center"
      role="status"
    >
      <div className="pointer-events-auto flex items-center gap-3 rounded border border-accent bg-panel-raised px-3 py-2 text-[12px] text-primary shadow-xl shadow-black/40 backdrop-blur-sm">
        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="leading-4">A new version of GIMPshop Web is available.</span>
        <button
          className="focus-ring h-6 shrink-0 rounded border border-accent bg-accent px-2.5 text-[11px] font-semibold text-white transition-colors duration-150 ease-pro hover:bg-accent-hover"
          onClick={() => reloadForServiceWorkerUpdate()}
          type="button"
        >
          Reload
        </button>
      </div>
    </div>
  );
}

function useNarrowPanelDockWorkspace(): boolean {
  const [narrow, setNarrow] = useState(() => (
    typeof window !== 'undefined' && isNarrowPanelDockWorkspace(window.innerWidth)
  ));

  useEffect(() => {
    const update = () => setNarrow(isNarrowPanelDockWorkspace(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return narrow;
}

function NarrowPanelDockSheet({
  onClose,
  triggerRef,
}: {
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement>;
}) {
  return (
    <DialogPrimitive.Root
      modal
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out"
          data-narrow-panel-sheet-overlay="true"
        />
        <DialogPrimitive.Content
          aria-modal="true"
          className="fixed inset-y-0 right-0 z-50 flex w-[min(340px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-strong bg-panel shadow-2xl shadow-black/45 outline-none data-[state=open]:animate-slide-up-fade data-[state=closed]:animate-fade-out"
          data-narrow-panel-sheet="open"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            window.requestAnimationFrame(() => triggerRef.current?.focus());
          }}
        >
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-strong bg-app px-3">
            <PanelsLeftRight aria-hidden="true" className="h-4 w-4 text-accent" />
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-[12px] font-semibold text-primary">
                Inspector
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-[9px] text-muted">
                Canvas-first drawer · changes stay live
              </DialogPrimitive.Description>
            </div>
            <Tooltip content="Close Inspector drawer" side="left">
              <DialogPrimitive.Close asChild>
                <IconButton label="Close Inspector drawer" size="sm">
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </IconButton>
              </DialogPrimitive.Close>
            </Tooltip>
          </header>
          <div className="min-h-0 flex-1">
            <PanelDock />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function NarrowPanelDockOpenButton({
  buttonRef,
  onClick,
  open,
}: {
  buttonRef: RefObject<HTMLButtonElement>;
  onClick: () => void;
  open: boolean;
}) {
  return (
    <div className={open ? 'pointer-events-none invisible absolute right-2 top-3 z-30' : 'absolute right-2 top-3 z-30'}>
      <Tooltip content="Open the Inspector as a temporary drawer" side="left">
        <button
          aria-label="Open Inspector drawer"
          className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-border bg-panel/95 px-2.5 text-[11px] font-medium text-secondary shadow-xl shadow-black/25 backdrop-blur-sm transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          data-narrow-panel-sheet-trigger="true"
          onClick={onClick}
          ref={buttonRef}
          type="button"
        >
          <PanelsLeftRight aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
          Inspector
        </button>
      </Tooltip>
    </div>
  );
}

function PanelDockResizeHandle({
  onWidthChange,
  panelWidth,
}: {
  onWidthChange: (width: number) => void;
  panelWidth: number;
}) {
  const dragRef = useRef<{ pointerId: number; startWidth: number; startX: number } | null>(null);
  const widthLabel = panelWidth.toString() + ' px';

  const updateWidth = (width: number) => {
    onWidthChange(clampPanelDockWidth(width));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startWidth: panelWidth,
      startX: event.clientX,
    };
    event.preventDefault();
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    updateWidth(drag.startWidth + drag.startX - event.clientX);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    dragRef.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? PANEL_DOCK_KEYBOARD_LARGE_STEP : PANEL_DOCK_KEYBOARD_STEP;

    if (event.key === 'ArrowLeft') {
      updateWidth(panelWidth + step);
      event.preventDefault();
    }

    if (event.key === 'ArrowRight') {
      updateWidth(panelWidth - step);
      event.preventDefault();
    }

    if (event.key === 'Home') {
      updateWidth(PANEL_DOCK_MIN_WIDTH);
      event.preventDefault();
    }

    if (event.key === 'End') {
      updateWidth(PANEL_DOCK_MAX_WIDTH);
      event.preventDefault();
    }
  };

  return (
    <Tooltip content="Drag to resize panels. Double-click to reset. Arrow keys adjust width." side="left">
      <div
        aria-label={'Resize panel dock, ' + widthLabel + ' wide'}
        aria-orientation="vertical"
        aria-valuemax={PANEL_DOCK_MAX_WIDTH}
        aria-valuemin={PANEL_DOCK_MIN_WIDTH}
        aria-valuenow={panelWidth}
        className="group focus-ring relative grid cursor-col-resize place-items-center border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
        onDoubleClick={() => updateWidth(PANEL_DOCK_DEFAULT_WIDTH)}
        onKeyDown={handleKeyDown}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        role="separator"
        tabIndex={0}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none h-8 w-0.5 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent"
        />
      </div>
    </Tooltip>
  );
}

function PanelDockRestoreButton({ onClick }: { onClick: () => void }) {
  const experienceMode = useEditorStore((state) => state.experienceMode);

  return (
    <div className="absolute right-2 top-3 z-30">
      <Tooltip content={panelDockRestoreTooltip(experienceMode)} side="left">
        <IconButton
          className="border-border bg-panel/95 shadow-xl shadow-black/20 backdrop-blur-sm"
          label={panelDockRestoreLabel()}
          onClick={onClick}
          size="sm"
        >
          <PanelsLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
    </div>
  );
}

// Distraction-free mode: a full-bleed canvas with all chrome hidden. A transient
// hint teaches the exit shortcut, and a low-profile corner button guarantees a
// pointer path out (so a user is never trapped without the keyboard).
function ZenModeChrome({ onExit }: { onExit: () => void }) {
  const [showHint, setShowHint] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowHint(false), 2600);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      {showHint ? (
        <div
          className="pointer-events-none absolute left-1/2 top-4 z-40 flex -translate-x-1/2 animate-slide-up-fade items-center gap-1.5 rounded-full border border-border bg-panel/90 px-3.5 py-1.5 text-[12px] font-medium text-secondary shadow-xl shadow-black/30 backdrop-blur-sm"
          role="status"
        >
          Zen mode ·
          <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">F</kbd>
          or
          <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">Esc</kbd>
          to exit
        </div>
      ) : null}
      <div className="absolute right-3 top-3 z-40">
        <Tooltip content="Exit zen mode (F or Esc)" side="left">
          <IconButton
            className="border-border bg-panel/70 opacity-50 shadow-lg shadow-black/20 backdrop-blur-sm transition-opacity duration-150 ease-pro hover:opacity-100 focus-visible:opacity-100"
            label="Exit zen mode"
            onClick={onExit}
            size="sm"
          >
            <Minimize2 aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
      </div>
    </>
  );
}
