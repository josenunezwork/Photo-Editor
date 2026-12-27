import { useEffect, useRef, useState } from 'react';

import { askForModel, useAsksForModel } from '@/lib/shell/modelQuestion';
import { putBehindRefusal, requestPutBehind, type PutBehindRequest } from '@/lib/shell/putBehindRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PhotoPickSurface, photoPointAt } from '@/ui/panels/adjust/PhotoPickSurface';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { lookWithFinder } from './lookWithFinder';
import { lookAhead, type PressedPicture } from './thingInPicture';
import { pictureWithout, thingUnderPress } from './thingUnderPress';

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
  const asking = useAsksForModel();
  const finding = useRef<AbortController | null>(null);
  const possible = useEditorStore((state) => !state.hubOpen && state.document?.id === request.documentId
    && !putBehindRefusal(state.document, findLayerById(state.document.layers, request.layerId) ?? null));
  useEffect(() => { if (!possible) requestPutBehind(null); }, [possible]);
  /** The picture without the layer, looked at before the first press. */
  const document = useEditorStore((state) => (possible ? state.document : null)), ahead = useRef<{ readonly document: Document; readonly picture: PressedPicture } | null>(null);
  useEffect(() => {
    const renderer = shopReadyPort()?.renderer();
    if (!document || !renderer) return undefined;
    const closing = new AbortController(), picture = pictureWithout(document, request.layerId, renderer);
    ahead.current = { document, picture };
    void lookAhead(picture, closing.signal);
    return () => { closing.abort(); ahead.current = null; };
  }, [document, request.layerId]);
  useEffect(() => () => { finding.current?.abort(); askForModel(null); }, []);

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
    setHint(COPY.finding);
    const look = lookWithFinder(async (options) => {
      const { finder, inFront } = await thingUnderPress(document, request.layerId, point, renderer, signal, options, ahead.current?.document === document ? ahead.current.picture : undefined);
      return { finder, found: inFront !== null, inFront };
    }, () => { void press(point); }, signal);
    const answer = await look.catch(() => 'failed' as const);
    if (!answer || signal.aborted) return;
    canvas?.markDirty();
    if (answer === 'failed') { setHint(COPY.unreadable); return; }
    if (!answer.inFront) { setHint(COPY.nothing); return; }
    if (useEditorStore.getState().document !== document) { setHint(COPY.changed); return; }
    if (!before.putLayerBehind(request.layerId, { width: document.width, height: document.height, data: answer.inFront })) { setHint(COPY.unreadable); return; }
    close();
    showDocumentEditSuccess(actions?.showToast, COPY.done, before);
  };
  return possible ? (
    <PhotoPickSurface
      description={COPY.description} hint={asking ? null : hint === COPY.finding ? <span className="flex items-center gap-2"><BusyMark size={14} />{hint}</span> : hint} label={COPY.label} onClose={close}
      onPointerDown={(event, workspace) => { void press(photoPointAt(workspace, event)); }}
    />
  ) : null;
}
