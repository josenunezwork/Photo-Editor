import { useEffect, useRef, useState } from 'react';

import { askForPutBehindFinder, putBehindRefusal, requestPutBehind, usePutBehindFinderAsk, type PutBehindFinderAsk, type PutBehindRequest } from '@/lib/shell/putBehindRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PhotoPickSurface, photoPointAt } from '@/ui/panels/adjust/PhotoPickSurface';

import { thingUnderPress } from './thingUnderPress';

/** After Not Now the question stays away until the page is loaded again; a press then takes what the photo's colours suggest. */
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
  const asking = usePutBehindFinderAsk() !== null;
  const finding = useRef<AbortController | null>(null);
  const possible = useEditorStore((state) => !state.hubOpen && state.document?.id === request.documentId
    && !putBehindRefusal(state.document, findLayerById(state.document.layers, request.layerId) ?? null));
  useEffect(() => { if (!possible) requestPutBehind(null); }, [possible]);
  useEffect(() => () => { finding.current?.abort(); askForPutBehindFinder(null); }, []);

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
    const ask = (now: Pick<PutBehindFinderAsk, 'stage' | 'progress'>) => askForPutBehindFinder({ ...now, onDownload: () => { void press(point); }, onStop: stopAsking });
    askForPutBehindFinder(null);
    setHint(COPY.finding);
    // A finder that is on this device already reports every byte as loaded at once: nothing is downloaded then.
    let downloads = false;
    const found = await thingUnderPress(document, request.layerId, point, renderer, signal, {
      guess: finderDeclined,
      onDownload: (progress) => {
        downloads ||= progress.loaded < progress.total;
        if (downloads && !signal.aborted) ask({ stage: 'downloading', progress });
      },
    }).catch(() => 'failed' as const);
    if (signal.aborted) return;
    canvas?.markDirty();
    askForPutBehindFinder(null);
    if (found === 'failed') { setHint(COPY.unreadable); return; }
    if (!found.inFront) {
      setHint(COPY.nothing);
      if (found.finder !== 'used' && found.finder !== 'cannot-run' && !finderDeclined) ask({ stage: found.finder === 'not-here' ? 'ask' : found.finder });
      return;
    }
    if (useEditorStore.getState().document !== document) { setHint(COPY.changed); return; }
    if (!before.putLayerBehind(request.layerId, { width: document.width, height: document.height, data: found.inFront })) { setHint(COPY.unreadable); return; }
    close();
    showDocumentEditSuccess(actions?.showToast, COPY.done, before);
  };
  const stopAsking = () => { finding.current?.abort(); finderDeclined = true; askForPutBehindFinder(null); setHint(COPY.nothing); };
  return possible ? (
    <PhotoPickSurface
      description={COPY.description} hint={asking ? null : hint} label={COPY.label} onClose={close}
      onPointerDown={(event, workspace) => { void press(photoPointAt(workspace, event)); }}
    />
  ) : null;
}
