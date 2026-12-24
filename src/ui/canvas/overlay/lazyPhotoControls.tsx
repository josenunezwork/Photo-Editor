/**
 * The controls over an open photo and the question asked before a changed one closes. The Hub shows none of them, so they
 * load with the editor's bars and panels: once the Hub is idle, or as soon as someone points at a photo. Once loaded they
 * draw in the same frame as their host, as if imported.
 */
import { Suspense, useRef, type ComponentProps } from 'react';

import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { useEditorStore } from '@/state/editorStore';
import type { CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { editingTools, importEditorSurfaces } from '@/ui/layout/editorSurfacesImport';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const ViewBar = retryableSurface(async () => ({ default: (await importEditorSurfaces()).CanvasViewBar }), 'View Controls', 'corner', false, { group: editingTools });
const GuideStrips = retryableSurface(async () => ({ default: (await importEditorSurfaces()).CanvasGuideStrips }), 'Guides', 'corner', false, { group: editingTools });
const Selection = retryableSurface(async () => ({ default: (await importEditorSurfaces()).SelectionBar }), 'Selection Controls', 'corner', false, { group: editingTools });
const NextSteps = retryableSurface(async () => ({ default: (await importEditorSurfaces()).NextStepsStripMount }), 'Next Steps', 'corner', false, { group: editingTools });
const CloseQuestion = retryableSurface(async () => ({ default: (await importEditorSurfaces()).CloseDocumentDialog }), 'Close Document', 'dialog', { rows: 2 });

registerEditorEntryWarmup(() => {
  for (const surface of [ViewBar, GuideStrips, Selection, NextSteps, CloseQuestion]) void surface.preload();
});

/** True from the first time `needed` is: a control that has been shown stays mounted and keeps its state. */
function useOnceNeeded(needed: boolean): boolean {
  const wasNeeded = useRef(false);
  if (needed) wasNeeded.current = true;
  return wasNeeded.current;
}

export function CanvasViewBar(props: ComponentProps<typeof ViewBar>) {
  const shown = useOnceNeeded(useEditorStore((state) => !state.hubOpen));
  return shown ? <Suspense fallback={null}><ViewBar {...props} /></Suspense> : null;
}

export function CanvasGuideStrips(props: ComponentProps<typeof GuideStrips>) {
  return <Suspense fallback={null}><GuideStrips {...props} /></Suspense>;
}

export function SelectionBar(props: ComponentProps<typeof Selection>) {
  return <Suspense fallback={null}><Selection {...props} /></Suspense>;
}

export function NextStepsStripMount(props: ComponentProps<typeof NextSteps>) {
  return useOnceNeeded(props.visible) ? <Suspense fallback={null}><NextSteps {...props} /></Suspense> : null;
}

/** If the question itself cannot load, closing its notice answers Cancel, so the photo stays open. */
export function CloseDocumentDialog({ request }: { request: CloseDocumentRequest | null }) {
  return useOnceNeeded(request !== null)
    ? <CloseQuestion onLoadClose={() => request?.resolve('cancel')} request={request} /> : null;
}
