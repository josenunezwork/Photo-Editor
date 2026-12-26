import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { BoxSelect, HelpCircle, X } from 'lucide-react';

import type { SelectionRefinementView, SelectionRefinementWorkflow } from './hooks/useSelectionRefinementWorkflow';
import type { SelectionRefinementPanelProps } from './selection-refinement-lazy/SelectionRefinementPanel';
import type { SelectionAdjustDialog } from '@/ui/dialogs/SelectionAdjustDialog';
import { canvasDraftRedoLabel, canvasDraftUndoLabel } from '@/lib/shell/canvasDraftUndo';
import { dimensionText } from '@/lib/shell/copyFormat';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import {
  clampRefinementPanel,
  placeRefinementPanel,
  REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET,
  type RefinementPanelInsets,
  type RefinementPanelPoint,
  type RefinementPanelRect,
} from './selectionRefinementPlacement';
import type { RefinementViewMode } from '@/lib/selection/refinementMask';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import {
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

let sessionPosition: RefinementPanelPoint | null = null;
let cachedRefinementPanel: ComponentType<SelectionRefinementPanelProps> | null = null;

type Compact = typeof SelectionAdjustDialog;
type Surface = { kind: 'loading' | 'failed' | 'compact-loading' | 'compact-failed' }
  | { kind: 'ready'; Panel: ComponentType<SelectionRefinementPanelProps> }
  | { kind: 'compact'; Dialog: Compact };

const CHROME_OBSTACLE_SELECTOR = '[data-selection-hud], [data-canvas-bottom-controls="true"], [data-instant-effect-pill-seat]';

function measureHostChrome(host: HTMLElement): { insets: RefinementPanelInsets; obstacles: RefinementPanelRect[] } {
  const hostRect = host.getBoundingClientRect();
  const ruler = host.querySelector<HTMLElement>('[data-canvas-horizontal-ruler="true"]');
  const rulerHeight = ruler ? Math.round(ruler.getBoundingClientRect().height) : 0;
  const top = rulerHeight > 0 ? rulerHeight + 12 : 12;
  const left = rulerHeight > 0 ? 28 + 12 : 12;
  const right = 12;
  let bottom = REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET;
  const obstacles: RefinementPanelRect[] = [];
  if (hostRect.width > 0 && hostRect.height > 0) {
    for (const node of host.querySelectorAll<HTMLElement>(CHROME_OBSTACLE_SELECTOR)) {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      obstacles.push({
        x: rect.left - hostRect.left,
        y: rect.top - hostRect.top,
        w: rect.width,
        h: rect.height,
      });
      if (node.matches('[data-canvas-bottom-controls="true"]')) {
        bottom = Math.max(bottom, Math.round(hostRect.bottom - rect.top) + 8);
      }
    }
  }
  return { insets: { top, right, bottom, left }, obstacles };
}

function refinementSubtitleParts(view: SelectionRefinementView): { name: string | null; meta: string } {
  const metaParts: string[] = [];
  if (!view.hasSelection) metaParts.push('No selection');
  else if (!view.bounds) metaParts.push('Empty selection');
  else {
    metaParts.push(dimensionText(view.bounds.w, view.bounds.h));
    if (view.feather > 0) metaParts.push(`Feather ${view.feather} px`);
  }
  return { name: view.name || null, meta: metaParts.join(' · ') };
}

export function SelectionRefinementMount({ workflow }: { workflow: SelectionRefinementWorkflow }) {
  const view = workflow.view;
  return view ? <SelectionRefinementVisit key={view.id} workflow={workflow} token={view.token} /> : null;
}

function SelectionRefinementVisit({ workflow, token }: { workflow: SelectionRefinementWorkflow; token: object }) {
  const panelRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; origin: RefinementPanelPoint } | null>(null);
  const [position, setPosition] = useState<RefinementPanelPoint | null>(null);
  const [surface, setSurface] = useState<Surface>(() => (
    cachedRefinementPanel ? { kind: 'ready', Panel: cachedRefinementPanel } : { kind: 'loading' }
  ));
  const pendingRef = useRef<object | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { focus } = workflow;
  useLayoutEffect(() => {
    // Radius types as text so it can hold arithmetic; it is the first spinbutton field.
    const mainInput = panelRef.current?.querySelector<HTMLInputElement>('input[role="spinbutton"], input[type="number"]') ?? null;
    const target = mainInput ?? headingRef.current;
    if (surface.kind === 'loading' || surface.kind === 'compact-loading') {
      focus(token, headingRef.current);
      return;
    }
    focus(token, target);
    // If opening focus already landed on the heading while the lazy surface loaded, advance it to the main field.
    if (mainInput && globalThis.document.activeElement === headingRef.current) {
      mainInput.focus({ preventScroll: true });
      mainInput.select();
    }
  }, [focus, surface.kind, token]);
  useEffect(() => {
    if (cachedRefinementPanel) {
      setSurface({ kind: 'ready', Panel: cachedRefinementPanel });
      return undefined;
    }
    const request = {};
    pendingRef.current = request;
    setSurface({ kind: 'loading' });
    void import('./selection-refinement-lazy/SelectionRefinementPanel').then(
      (module) => {
        cachedRefinementPanel = module.SelectionRefinementPanel;
        if (pendingRef.current === request) setSurface({ kind: 'ready', Panel: module.SelectionRefinementPanel });
      },
      () => { if (pendingRef.current === request) setSurface({ kind: 'failed' }); },
    );
    return () => { pendingRef.current = null; };
  }, [token]);
  useLayoutEffect(() => {
    const panel = panelRef.current, host = panel?.parentElement;
    if (!panel || !host) return;
    const place = () => {
      const hostSize = { width: host.clientWidth, height: host.clientHeight };
      const panelSize = { width: panel.offsetWidth, height: panel.offsetHeight };
      const { insets, obstacles } = measureHostChrome(host);
      setPosition(sessionPosition
        ? clampRefinementPanel(sessionPosition, hostSize, panelSize, { left: insets.left, right: 8, top: insets.top, bottom: 8 })
        : placeRefinementPanel(hostSize, panelSize, workflow.view?.bounds ?? null, useEditorStore.getState().viewport, { ...insets, obstacles }));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(host); observer.observe(panel);
    for (const chrome of host.querySelectorAll<HTMLElement>(CHROME_OBSTACLE_SELECTOR)) observer.observe(chrome);
    return () => observer.disconnect();
  }, [surface.kind, workflow.view?.bounds]);
  const { mode, close } = workflow;
  useEffect(() => {
    publishSelectionOverlayActive('refinement', true);
    return () => publishSelectionOverlayActive('refinement', false);
  }, []);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      if (target instanceof Element) {
        if (target.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]')) return;
        if (!target.closest('[data-selection-refinement]')
          && (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
            || (target !== document.body && target !== document.documentElement && !target.closest('#canvas-workspace')))) return;
      }
      event.preventDefault();
      event.stopPropagation();
      close(token);
    };
    return addCanvasKeyListener(document, 'keydown', onEscape);
  }, [close, token]);
  useEffect(() => {
    const switchView = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'v' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing
        || !(event.target instanceof Element) || !event.target.closest('#canvas-workspace')
        || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault(); event.stopPropagation();
      const modes = Object.keys(COPY.views) as RefinementViewMode[];
      mode(token, modes[(modes.indexOf(workflow.view?.mode ?? 'overlay') + 1) % modes.length]);
    };
    return addCanvasKeyListener(document, 'keydown', switchView, {
      capture: true, runsBehindHub: 'acts only on targets inside #canvas-workspace, which is inert behind the Hub',
    });
  }, [mode, token, workflow.view?.mode]);
  const move = (point: RefinementPanelPoint) => {
    const panel = panelRef.current, host = panel?.parentElement;
    if (!panel || !host) return;
    const { insets } = measureHostChrome(host);
    sessionPosition = clampRefinementPanel(
      point,
      { width: host.clientWidth, height: host.clientHeight },
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { left: insets.left, right: 8, top: insets.top, bottom: 8 },
    );
    setPosition(sessionPosition);
  };
  const view = workflow.view;
  if (!view || view.token !== token) return null;
  const subtitleParts = refinementSubtitleParts(view);
  const subtitle = [subtitleParts.name, subtitleParts.meta].filter(Boolean).join(' · ');
  const body = surface.kind === 'ready' ? <surface.Panel workflow={workflow} view={view} />
    : surface.kind === 'compact' ? (
    <surface.Dialog
      documentWidth={view.width} documentHeight={view.height} kind={view.kind === 'smooth' || view.kind === 'edge' ? 'feather' : view.kind}
      radius={view.radii[view.kind]} selectionBounds={view.bounds} open
      onOpenChange={(open) => { if (!open) workflow.close(token); }}
      onRadiusChange={(radius) => workflow.change(token, view.kind, radius)}
      onSubmit={() => { void workflow.applyCompact(token, view.decision); }}
      refinement={{ name: view.name, message: view.message, ready: view.ready, feather: view.feather, hasSelection: view.hasSelection,
        onReview: () => workflow.review(token), onSave: () => workflow.save(token, view.decision),
        onKindChange: (kind) => workflow.change(token, kind) }}
    />
  ) : null;
  const loadCompact = () => {
    headingRef.current?.focus({ preventScroll: true });
    const request = {};
    pendingRef.current = request;
    setSurface({ kind: 'compact-loading' });
    void import('@/ui/dialogs/menuBarDialogs').then(
      (module) => { if (pendingRef.current === request) setSurface({ kind: 'compact', Dialog: module.SelectionAdjustDialog }); },
      () => { if (pendingRef.current === request) setSurface({ kind: 'compact-failed' }); },
    );
  };
  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    headingRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: position ?? { x: 12, y: 12 } };
  };
  const dragMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (drag?.id === event.pointerId) move({ x: drag.origin.x + event.clientX - drag.x, y: drag.origin.y + event.clientY - drag.y });
  };
  const endDrag = () => { dragRef.current = null; };
  return (
    <section
      ref={panelRef}
      style={position ? { left: position.x, top: position.y, right: 'auto' } : undefined}
      aria-labelledby="selection-refinement-title"
      data-selection-refinement
      className="absolute right-3 top-14 z-page flex max-h-[calc(100%-5rem)] w-[320px] max-w-[calc(100%-24px)] touch-auto flex-col overflow-hidden rounded-dialog bg-elevated text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
      onPointerDown={(event) => event.stopPropagation()} onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
      }} onKeyDown={(event) => {
        // The hair brush lies on the photo but reports here: Space over it pans, and Undo and Redo step its strokes.
        if (event.code === 'Space' && !event.currentTarget.contains(event.target as Node)) return;
        const step = event.target instanceof HTMLInputElement ? null : documentHistoryShortcut(event.nativeEvent);
        if (step && (step === 'undo' ? canvasDraftUndoLabel() : canvasDraftRedoLabel()) !== null) return;
        event.stopPropagation();
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.preventDefault(); event.nativeEvent.stopPropagation(); workflow.close(token); }
      }}
    >
      <div className={DIALOG_HEADER_RICH_CLASS}>
        <div
          className="flex min-w-0 flex-1 cursor-move touch-none items-center gap-3"
          onPointerDown={startDrag}
          onPointerMove={dragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <DialogIconTile icon={BoxSelect} tone="tool" />
          <div className="flex min-w-0 flex-1 flex-col">
            <h2
              id="selection-refinement-title"
              ref={headingRef}
              tabIndex={0}
              className={`focus-ring rounded ${DIALOG_RICH_TITLE_CLASS}`}
              aria-describedby="selection-refinement-move-hint"
              onKeyDown={(event) => {
                const delta = event.shiftKey ? 40 : 10;
                const offsets: Record<string, RefinementPanelPoint> = { ArrowLeft: { x: -delta, y: 0 }, ArrowRight: { x: delta, y: 0 }, ArrowUp: { x: 0, y: -delta }, ArrowDown: { x: 0, y: delta } };
                const offset = offsets[event.key];
                if (offset) { event.preventDefault(); event.stopPropagation(); move({ x: (position?.x ?? 12) + offset.x, y: (position?.y ?? 12) + offset.y }); }
              }}
            >{COPY.title}</h2>
            <p className={`flex min-w-0 items-center gap-1 ${DIALOG_SUBTITLE_CLASS}`} title={subtitle}>
              {subtitleParts.name ? <span className="min-w-0 truncate">{subtitleParts.name}</span> : null}
              {subtitleParts.name ? <span aria-hidden="true" className="shrink-0">·</span> : null}
              <span className="numeric shrink-0">{subtitleParts.meta}</span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip content={`${view.kind === 'edge' ? `${COPY.hairHint} ` : ''}${COPY.viewHint} ${COPY.retained}`} openOnPress side="bottom">
            <IconButton label="Selection refinement help" size="sm">
              <HelpCircle aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          <Tooltip content={COPY.done} side="bottom">
            <IconButton label={COPY.done} onClick={() => workflow.close(token)} size="sm">
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </div>
      </div>
      <span id="selection-refinement-move-hint" className="sr-only">{COPY.viewHint}</span>
      {body ?? <>
        <div className="px-4 pb-4 pt-1">
          <p role="status" className="text-[12px] text-secondary">{surface.kind === 'failed' ? COPY.unavailable : surface.kind === 'compact-failed' ? COPY.fallbackFailed : COPY.loading}</p>
          {view.message ? <p className="mt-2 text-[12px] text-secondary">{view.message}</p> : null}
        </div>
        {surface.kind === 'failed' || surface.kind === 'compact-failed' ? (
          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={loadCompact}>{COPY.fallback}</button>
          </div>
        ) : null}
      </>}
    </section>
  );
}
