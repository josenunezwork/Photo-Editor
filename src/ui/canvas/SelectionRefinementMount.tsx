import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import type { SelectionRefinementWorkflow } from './hooks/useSelectionRefinementWorkflow';
import type { SelectionRefinementPanelProps } from './selection-refinement-lazy/SelectionRefinementPanel';
import type { SelectionAdjustDialog } from '@/ui/dialogs/SelectionAdjustDialog';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';

type Compact = typeof SelectionAdjustDialog;
type Surface = { kind: 'loading' | 'failed' | 'compact-loading' | 'compact-failed' }
  | { kind: 'ready'; Panel: ComponentType<SelectionRefinementPanelProps> }
  | { kind: 'compact'; Dialog: Compact };

export function SelectionRefinementMount({ workflow }: { workflow: SelectionRefinementWorkflow }) {
  const view = workflow.view;
  return view ? <SelectionRefinementVisit key={view.id} workflow={workflow} token={view.token} /> : null;
}

function SelectionRefinementVisit({ workflow, token }: { workflow: SelectionRefinementWorkflow; token: object }) {
  const [surface, setSurface] = useState<Surface>({ kind: 'loading' });
  const pendingRef = useRef<object | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { focus } = workflow;
  useLayoutEffect(() => { focus(token, headingRef.current); }, [focus, token]);
  useEffect(() => {
    const request = {};
    pendingRef.current = request;
    setSurface({ kind: 'loading' });
    void import('./selection-refinement-lazy/SelectionRefinementPanel').then(
      (module) => { if (pendingRef.current === request) setSurface({ kind: 'ready', Panel: module.SelectionRefinementPanel }); },
      () => { if (pendingRef.current === request) setSurface({ kind: 'failed' }); },
    );
    return () => { pendingRef.current = null; };
  }, [token]);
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
    <section aria-labelledby="selection-refinement-title" data-selection-refinement className="absolute right-3 top-14 z-30 max-h-[calc(100%-5rem)] w-80 max-w-[calc(100%-24px)] touch-auto overflow-auto rounded border border-border bg-panel p-3 text-[12px] text-primary shadow-xl shadow-black/30"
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
        <h2 id="selection-refinement-title" ref={headingRef} tabIndex={-1} className="focus-ring rounded font-semibold">{COPY.title}</h2>
        <button type="button" className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={() => workflow.close(token)}>{COPY.done}</button>
      </div>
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
