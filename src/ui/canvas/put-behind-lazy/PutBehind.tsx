import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import { putBehindRefusal, requestPutBehind, type PutBehindRequest } from '@/lib/shell/putBehindRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PhotoPickSurface, photoPointAt } from '@/ui/panels/adjust/PhotoPickSurface';

import type { FinderAskStage } from './PutBehindFinderAsk';
import { thingUnderPress } from './thingUnderPress';

const PutBehindFinderAsk = lazy(async () => ({ default: (await import('./PutBehindFinderAsk')).PutBehindFinderAsk }));

/** After Not Now the question stays away until the page is loaded again; the words then say what to do without the finder. */
let finderDeclined = false;

const COPY = {
  label: 'Put layer behind',
  description: 'Press what should stand in front of the layer. Escape stops.',
  press: 'Press what should stand in front of the layer. Esc stops.',
  finding: 'Finding it…',
  nothing: 'Nothing stands out there. Press the middle of what should be in front.',
  outside: 'Press inside the photo.',
  unreadable: 'The photo could not be read. Press again.',
  changed: 'The photo changed meanwhile. Press again.',
  done: 'The layer now stands behind it, also when you move it.',
} as const;

/** Waits for one press on the photo and puts the layer behind what is there. */
export function PutBehind({ request }: { request: PutBehindRequest }) {
  const actions = useCanvasActions();
  const [hint, setHint] = useState<string>(COPY.press);
  const [ask, setAsk] = useState<FinderAskStage | null>(null);
  const asked = useRef({ x: 0, y: 0 });
  const finding = useRef<AbortController | null>(null);
  const possible = useEditorStore((state) => !state.hubOpen && state.document?.id === request.documentId
    && !putBehindRefusal(state.document, findLayerById(state.document.layers, request.layerId) ?? null));
  useEffect(() => { if (!possible) requestPutBehind(null); }, [possible]);
  useEffect(() => () => finding.current?.abort(), []);

  const close = () => {
    requestPutBehind(null);
    window.document.querySelector<HTMLElement>('#canvas-workspace > [data-canvas-tool-surface]')?.focus({ preventScroll: true });
  };
  const press = async (point: { x: number; y: number }) => {
    const before = useEditorStore.getState();
    const { document } = before;
    if (!document) return;
    if (point.x < 0 || point.y < 0 || point.x >= document.width || point.y >= document.height) { setHint(COPY.outside); return; }
    finding.current?.abort();
    const { signal } = finding.current = new AbortController();
    const canvas = shopReadyPort(), renderer = canvas?.renderer();
    if (!renderer) { setHint(COPY.unreadable); return; }
    setAsk(null);
    setHint(COPY.finding);
    const found = await thingUnderPress(document, request.layerId, point, renderer, signal,
      (progress) => { if (!signal.aborted) setAsk({ stage: 'downloading', progress }); }).catch(() => 'failed' as const);
    if (signal.aborted) return;
    canvas?.markDirty();
    setAsk(null);
    if (found === 'failed') { setHint(COPY.unreadable); return; }
    if (!found.inFront) {
      setHint(COPY.nothing);
      asked.current = point;
      if (found.finder !== 'used' && !finderDeclined) setAsk({ stage: found.finder === 'not-here' ? 'ask' : found.finder });
      return;
    }
    if (useEditorStore.getState().document !== document) { setHint(COPY.changed); return; }
    if (!before.putLayerBehind(request.layerId, { width: document.width, height: document.height, data: found.inFront })) { setHint(COPY.unreadable); return; }
    close();
    showDocumentEditSuccess(actions?.showToast, COPY.done, before);
  };
  const stopAsking = () => { finding.current?.abort(); finderDeclined = true; setAsk(null); setHint(COPY.nothing); };
  return possible ? (<>
    <PhotoPickSurface
      description={COPY.description} hint={ask ? null : hint} label={COPY.label} onClose={close}
      onPointerDown={(event, workspace) => { void press(photoPointAt(workspace, event)); }}
    />
    {ask ? <Suspense fallback={null}><PutBehindFinderAsk ask={ask} onDownload={() => { void press(asked.current); }} onStop={stopAsking} /></Suspense> : null}
  </>) : null;
}
