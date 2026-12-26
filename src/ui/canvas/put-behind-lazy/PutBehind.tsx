import { useEffect, useRef, useState } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { projectLayerGrouping } from '@/lib/layer/layerGrouping';
import { askForModel, useAsksForModel } from '@/lib/shell/modelQuestion';
import { putBehindRefusal, requestPutBehind, type PutBehindRequest } from '@/lib/shell/putBehindRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { createGroupLayer, createId, findLayerById, type Layer } from '@/model/Layer';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { PhotoPickSurface, photoPointAt } from '@/ui/panels/adjust/PhotoPickSurface';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { lookWithFinder } from './lookWithFinder';
import { lookAhead, type CoarseMask, type PressedPicture } from './thingInPicture';
import { pictureWithout, thingUnderPress } from './thingUnderPress';

const COPY = {
  label: 'Put layer behind',
  description: 'Press what should stand in front of the layer. Escape stops.',
  press: 'Press what should stand in front of the layer. Esc stops.',
  finding: 'Finding it…',
  refining: 'Refining edge…',
  nothing: 'Nothing stands out there. Press the middle of what should be in front.',
  outside: 'Press inside the photo.',
  unreadable: 'The photo could not be read. Press again.',
  busy: 'Finish the current edit first, then press again.',
  changed: 'The photo changed meanwhile. Press again.',
  done: 'The layer now stands behind it, also when you move it.',
} as const;

const READ_COPY = {
  busy: COPY.busy,
  noPhoto: COPY.unreadable,
  unread: COPY.unreadable,
} as const;

/** Show progress spinner if work takes longer than one second. */
const PROGRESS_DELAY_MS = 1_000;

/** Lookup table inverting byte coverage (0..255 in front -> 1..0 behind) without per-pixel division. */
const INV_BYTE = Float32Array.from({ length: 256 }, (_, value) => 1 - value / 255);

/** The layer and those clipped directly over it (matching `putLayerBehind.ts`). */
function layerWithItsClips(document: Document, layer: Layer): string[] {
  const siblings = document.layers.filter((other) => other.parentId === layer.parentId);
  const ids = [layer.id];
  for (let at = siblings.indexOf(layer) + 1; siblings[at]?.clipToBelow; at += 1) ids.push(siblings[at]!.id);
  return ids;
}

/**
 * Expands a compact top-down working matte (0..255 in front) into a bottom-up WebGL mask plane (0..1 behind)
 * matching `bridge.uploadMask` row order, reusing repeated rows with `copyWithin` so 24 MP takes ~15 ms.
 */
export function coarseBehindMaskBottomUp(coarse: CoarseMask, dstWidth: number, dstHeight: number): Float32Array {
  const { width: sw, height: sh, alpha } = coarse;
  const mask = new Float32Array(dstWidth * dstHeight);
  if (sw === dstWidth && sh === dstHeight) {
    for (let y = 0; y < dstHeight; y += 1) {
      const srcRow = (dstHeight - 1 - y) * sw;
      const dstRow = y * dstWidth;
      for (let x = 0; x < dstWidth; x += 1) mask[dstRow + x] = INV_BYTE[alpha[srcRow + x]!]!;
    }
    return mask;
  }
  const xMap = new Int32Array(dstWidth);
  for (let x = 0; x < dstWidth; x += 1) xMap[x] = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dstWidth));
  let prevSy = -1;
  let prevDstRow = 0;
  for (let y = 0; y < dstHeight; y += 1) {
    // Bottom-up destination row `y` corresponds to top-down photo row `dstHeight - 1 - y`.
    const photoY = dstHeight - 1 - y;
    const sy = Math.min(sh - 1, Math.floor(((photoY + 0.5) * sh) / dstHeight));
    const dstRow = y * dstWidth;
    if (sy === prevSy) {
      mask.copyWithin(dstRow, prevDstRow, prevDstRow + dstWidth);
      continue;
    }
    const srcRow = sy * sw;
    for (let x = 0; x < dstWidth; x += 1) mask[dstRow + x] = INV_BYTE[alpha[srcRow + xMap[x]!]!]!;
    prevSy = sy;
    prevDstRow = dstRow;
  }
  return mask;
}

/** Shows the coarse mask on the canvas via a transient preview group without writing History or mutating committed masks. */
function createCoarseBehindPreview(actions: CanvasActions | null) {
  const ownerToken = createId('put-behind-preview');
  let leaseToken: string | null = null;

  const clear = () => {
    const token = leaseToken;
    leaseToken = null;
    if (!token || !actions) return;
    actions.previewTransientResources({ kind: 'release', ownerToken, leaseToken: token });
    actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: token });
  };

  const show = (document: Document, layerId: string, coarse: CoarseMask) => {
    if (!actions || useEditorStore.getState().document !== document) return;
    const layer = findLayerById(document.layers, layerId);
    if (!layer || coarse.alpha.length !== coarse.width * coarse.height) return;
    clear();

    const { width, height } = document;
    const ids = layerWithItsClips(document, layer);
    const previewGroup = {
      ...createGroupLayer({ name: `Behind preview: ${layer.name}`, width, height, parentId: layer.parentId }),
      hasMask: true,
      maskEnabled: true,
      maskLinked: false,
    };
    const inside = new Set(ids.flatMap((id) => [...getLayerAndDescendantIds(document, id)]));
    let layerIndex = -1;
    document.layers.forEach((other, index) => { if (inside.has(other.id)) layerIndex = index; });
    const previewDocument: Document = {
      ...projectLayerGrouping(document, { rootIds: ids, parentId: layer.parentId, layerIndex }, previewGroup),
      activeLayerId: document.activeLayerId,
      revision: document.revision,
    };

    const shown = actions.previewTransientDocument({
      kind: 'show',
      ownerToken,
      sourceDocument: document,
      previewDocument,
      affectedEffectNodeIds: [],
      presentation: { previewAtViewport: true, visualLabel: '', announceShown: '', announceCleared: '' },
    });
    if (shown.code !== 'shown') return;

    const mask = coarseBehindMaskBottomUp(coarse, width, height);
    const installed = actions.previewTransientResources({
      ownerToken,
      leaseToken: shown.leaseToken,
      resources: [{ kind: 'mask', layerId: previewGroup.id, width, height, data: mask }],
    });
    if (installed.code === 'installed') {
      leaseToken = shown.leaseToken;
    } else {
      actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: shown.leaseToken });
    }
  };

  return { show, clear };
}

/** Waits for one press on the photo and puts the layer behind what is there. */
export function PutBehind({ request }: { request: PutBehindRequest }) {
  const actions = useCanvasActions();
  const [hint, setHint] = useState<string>(COPY.press);
  const [showSpinner, setShowSpinner] = useState(false);
  const asking = useAsksForModel();
  const finding = useRef<AbortController | null>(null);
  const warmed = useRef<{ readonly document: Document; readonly picture: PressedPicture; readonly renderer: Compositor } | null>(null);
  const previewRef = useRef<ReturnType<typeof createCoarseBehindPreview> | null>(null);
  const progressTimer = useRef<number | null>(null);

  const possible = useEditorStore((state) => !state.hubOpen && state.document?.id === request.documentId
    && !putBehindRefusal(state.document, findLayerById(state.document.layers, request.layerId) ?? null));
  useEffect(() => { if (!possible) requestPutBehind(null); }, [possible]);

  // Warm the photo and subject cutout while the user moves to click, after readOpenPhoto's flush, upgrade and GPU guards.
  useEffect(() => {
    if (!possible) return undefined;
    const stop = new AbortController();
    const preview = createCoarseBehindPreview(actions);
    previewRef.current = preview;
    void readOpenPhoto(READ_COPY, stop.signal, async (compositor, seen) => {
      if (seen.document.id !== request.documentId) return null;
      return { compositor, document: seen.document };
    }).then((ready) => {
      if (stop.signal.aborted || typeof ready === 'string') return;
      if (useEditorStore.getState().document !== ready.document) return;
      const picture = warmed.current?.document === ready.document && warmed.current.renderer === ready.compositor
        ? warmed.current.picture
        : (warmed.current = { document: ready.document, picture: pictureWithout(ready.document, request.layerId, ready.compositor), renderer: ready.compositor }).picture;
      return lookAhead(picture, stop.signal);
    }).catch(() => undefined);
    return () => {
      stop.abort();
      finding.current?.abort();
      finding.current = null;
      if (progressTimer.current !== null) { window.clearTimeout(progressTimer.current); progressTimer.current = null; }
      preview.clear();
      previewRef.current = null;
      warmed.current = null;
      askForModel(null);
    };
  }, [actions, possible, request.documentId, request.layerId]);

  const stopTimer = () => {
    if (progressTimer.current !== null) {
      window.clearTimeout(progressTimer.current);
      progressTimer.current = null;
    }
    setShowSpinner(false);
  };

  const close = () => {
    finding.current?.abort();
    finding.current = null;
    stopTimer();
    previewRef.current?.clear();
    requestPutBehind(null);
    window.document.querySelector<HTMLElement>('#canvas-workspace > [data-canvas-tool-surface]')?.focus({ preventScroll: true });
  };

  const press = async (point: { x: number; y: number }) => {
    const initial = useEditorStore.getState().document;
    if (!initial || initial.id !== request.documentId) return;
    if (point.x < 0 || point.y < 0 || point.x >= initial.width || point.y >= initial.height) { setHint(COPY.outside); return; }

    finding.current?.abort();
    previewRef.current?.clear();
    stopTimer();
    const controller = new AbortController();
    finding.current = controller;
    const { signal } = controller;
    const isCurrent = () => finding.current === controller && !signal.aborted;

    setHint(COPY.finding);
    progressTimer.current = window.setTimeout(() => {
      if (isCurrent()) setShowSpinner(true);
    }, PROGRESS_DELAY_MS);

    const canvas = shopReadyPort();
    const stateNow = useEditorStore.getState();
    const canReuseWarmed = warmed.current !== null
      && warmed.current.document === stateNow.document
      && !warmed.current.renderer.isContextLost()
      && canvas !== null
      && !canvas.editIsActive()
      && !hasPendingRasterCommit()
      && !stateNow.automationDocumentIsolationActive
      && !stateNow.automationIsolationQuarantine;

    let document: Document;
    let renderer: Compositor;
    let picture: PressedPicture;
    if (canReuseWarmed && warmed.current) {
      document = warmed.current.document;
      renderer = warmed.current.renderer;
      picture = warmed.current.picture;
    } else {
      const ready = await readOpenPhoto(READ_COPY, signal, async (compositor, seen) => {
        if (seen.document.id !== request.documentId) return null;
        return { compositor, document: seen.document };
      }).catch(() => COPY.unreadable);
      if (!isCurrent()) return;
      if (typeof ready === 'string') { stopTimer(); setHint(ready); return; }
      document = ready.document;
      renderer = ready.compositor;
      picture = warmed.current?.document === document && warmed.current.renderer === renderer
        ? warmed.current.picture
        : (warmed.current = { document, picture: pictureWithout(document, request.layerId, renderer), renderer }).picture;
    }
    const before = useEditorStore.getState();
    if (before.document !== document) {
      if (isCurrent()) { stopTimer(); setHint(COPY.changed); }
      return;
    }

    const look = lookWithFinder(async (options) => {
      const { finder, inFront } = await thingUnderPress(document, request.layerId, point, renderer, signal, {
        ...options,
        picture,
        onCoarse: (coarse) => {
          if (!isCurrent()) return;
          previewRef.current?.show(document, request.layerId, coarse);
          setHint(COPY.refining);
        },
      });
      return { finder, found: inFront !== null, inFront };
    }, () => { void press(point); }, signal);

    const answer = await look.catch(() => 'failed' as const);
    // Ignore completions from an aborted or superseded click so a newer click keeps its timer and preview intact.
    if (!isCurrent()) return;
    stopTimer();
    previewRef.current?.clear();
    if (!answer) return;
    canvas?.markDirty();
    if (answer === 'failed') { setHint(COPY.unreadable); return; }
    if (!answer.inFront) { setHint(COPY.nothing); return; }
    if (useEditorStore.getState().document !== document) { setHint(COPY.changed); return; }
    if (!before.putLayerBehind(request.layerId, { width: document.width, height: document.height, data: answer.inFront })) { setHint(COPY.unreadable); return; }
    close();
    showDocumentEditSuccess(actions?.showToast, COPY.done, before);
  };

  const hintNode = asking ? null : showSpinner ? <span className="flex items-center gap-2"><BusyMark size={14} />{hint}</span> : hint;

  return possible ? (
    <PhotoPickSurface
      description={COPY.description} hint={hintNode} label={COPY.label} onClose={close}
      onPointerDown={(event, workspace) => { void press(photoPointAt(workspace, event)); }}
    />
  ) : null;
}
