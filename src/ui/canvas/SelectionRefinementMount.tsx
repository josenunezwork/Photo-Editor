import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import type { SelectionRefinementWorkflow } from './hooks/useSelectionRefinementWorkflow';
import type { SelectionRefinementPanelProps } from './selection-refinement-lazy/SelectionRefinementPanel';
import type { SelectionAdjustDialog } from '@/ui/dialogs/SelectionAdjustDialog';
import { useEditorStore } from '@/state/editorStore';
import { clampRefinementPanel, placeRefinementPanel, type RefinementPanelPoint } from './selectionRefinementPlacement';
import type { RefinementViewMode } from '@/lib/selection/refinementMask';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';

let sessionPosition: RefinementPanelPoint | null = null;
let cachedRefinementPanel: ComponentType<SelectionRefinementPanelProps> | null = null;

type Compact = typeof SelectionAdjustDialog;
type Surface = { kind: 'loading' | 'failed' | 'compact-loading' | 'compact-failed' }
  | { kind: 'ready'; Panel: ComponentType<SelectionRefinementPanelProps> }
  | { kind: 'compact'; Dialog: Compact };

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
  useLayoutEffect(() => { focus(token, headingRef.current); }, [focus, token]);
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
      setPosition(sessionPosition ? clampRefinementPanel(sessionPosition, hostSize, panelSize)
        : placeRefinementPanel(hostSize, panelSize, workflow.view?.bounds ?? null, useEditorStore.getState().viewport));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(host); observer.observe(panel);
    return () => observer.disconnect();
  }, [surface.kind, workflow.view?.bounds]);
  const { mode } = workflow;
  useEffect(() => {
    const switchView = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'v' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing
        || !(event.target instanceof Element) || !event.target.closest('#canvas-workspace')
        || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault(); event.stopPropagation();
      const modes = Object.keys(COPY.views) as RefinementViewMode[];
      mode(token, modes[(modes.indexOf(workflow.view?.mode ?? 'overlay') + 1) % modes.length]);
    };
    document.addEventListener('keydown', switchView, true);
    return () => document.removeEventListener('keydown', switchView, true);
  }, [mode, token, workflow.view?.mode]);
  const move = (point: RefinementPanelPoint) => {
    const panel = panelRef.current, host = panel?.parentElement;
    if (!panel || !host) return;
    sessionPosition = clampRefinementPanel(point, { width: host.clientWidth, height: host.clientHeight }, { width: panel.offsetWidth, height: panel.offsetHeight });
    setPosition(sessionPosition);
  };
  const view = workflow.view;
  if (!view || view.token !== token) return null;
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
  return (
    <section ref={panelRef} style={position ? { left: position.x, top: position.y, right: 'auto' } : undefined} aria-labelledby="selection-refinement-title" data-selection-refinement className="absolute right-3 top-14 z-30 max-h-[calc(100%-5rem)] w-72 max-w-[calc(100%-24px)] touch-auto overflow-auto rounded border border-border bg-panel p-3 text-[12px] text-primary shadow-xl shadow-black/30"
      onPointerDown={(event) => event.stopPropagation()} onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
      }} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.preventDefault(); workflow.close(token); }
      }}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <h2 id="selection-refinement-title" ref={headingRef} tabIndex={0} className="focus-ring cursor-move touch-none rounded font-semibold" aria-describedby="selection-refinement-move-hint"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault(); event.stopPropagation();
            event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: position ?? { x: 8, y: 8 } };
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (drag?.id === event.pointerId) move({ x: drag.origin.x + event.clientX - drag.x, y: drag.origin.y + event.clientY - drag.y });
          }}
          onPointerUp={() => { dragRef.current = null; }} onPointerCancel={() => { dragRef.current = null; }}
          onKeyDown={(event) => {
            const delta = event.shiftKey ? 40 : 10;
            const offsets: Record<string, RefinementPanelPoint> = { ArrowLeft: { x: -delta, y: 0 }, ArrowRight: { x: delta, y: 0 }, ArrowUp: { x: 0, y: -delta }, ArrowDown: { x: 0, y: delta } };
            const offset = offsets[event.key];
            if (offset) { event.preventDefault(); event.stopPropagation(); move({ x: (position?.x ?? 8) + offset.x, y: (position?.y ?? 8) + offset.y }); }
          }}>{COPY.title}</h2>
        <button type="button" className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={() => workflow.close(token)}>{COPY.done}</button>
      </div>
      <span id="selection-refinement-move-hint" className="sr-only">{COPY.viewHint}</span>
      {body ?? <>
        <p role="status">{surface.kind === 'failed' ? COPY.unavailable : surface.kind === 'compact-failed' ? COPY.fallbackFailed : COPY.loading}</p>
        {view.message ? <p className="mt-2 text-secondary">{view.message}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {surface.kind === 'failed' || surface.kind === 'compact-failed' ? (
            <button type="button" className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={loadCompact}>{COPY.fallback}</button>
          ) : null}
        </div>
      </>}
    </section>
  );
}
