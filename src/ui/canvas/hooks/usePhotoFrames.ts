import { useCallback, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent, type MutableRefObject, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { emptyPhotoFrames, photoFrameAt, photoFrameHolding, photoInFrame } from '@/lib/layer/photoFrame';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { NewPhotoLayoutRequest, PhotoLayoutActions } from '@/ui/canvas/CanvasActionsContext';
import { pointAtPhotoFrame } from '@/ui/canvas/photoFrameTarget';
import type { OtherPhotoPorts } from '@/ui/canvas/photoVersionPictures';

import type { DocumentIOActions } from './documentIoContracts';
import { layersAtDocumentPoint } from './gestureGeometry';
import { holdCollagePhotoFocus } from './collagePhotoFocus';
import { framePlaced } from './placedSet';
import { useWindowFileDrop } from './useWindowFileDrop';

interface PhotoFramePorts extends Pick<DocumentIOActions, 'handleCanvasDrop' | 'placeFiles'> {
  readonly compositorRef: RefObject<Compositor | null>;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly createNewDocument: (request: { width: number; height: number; dpi: number; fill: 'transparent'; name?: string }) => Promise<void>;
  readonly dirtyRef?: MutableRefObject<boolean>;
  readonly otherPhotoPorts: OtherPhotoPorts;
  readonly placeFilePicker: () => void;
}

/** The canvas's side of photo frames: what a drop, a double-click and the New Collage from Photos dialog do with them. */
export function usePhotoFrames(ports: PhotoFramePorts) {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  /** What the files held over the canvas would do to the frame under them. */
  const [overFrame, setOverFrame] = useState<'fill' | 'replace' | null>(null);

  const documentPoint = useCallback((event: { readonly clientX: number; readonly clientY: number }): Point | null => {
    const box = portsRef.current.containerRef.current?.getBoundingClientRect();
    const { viewport } = useEditorStore.getState();
    return box ? { x: (event.clientX - box.left - viewport.panX) / viewport.zoom, y: (event.clientY - box.top - viewport.panY) / viewport.zoom } : null;
  }, []);

  const frameUnder = useCallback((event: { readonly clientX: number; readonly clientY: number }): { frame: Layer; photo: Layer | null } | null => {
    const { document, hubOpen } = useEditorStore.getState();
    const point = hubOpen ? null : documentPoint(event);
    const frame = document && point && photoFrameAt(document, point);
    return frame ? { frame, photo: photoInFrame(document.layers, frame) } : null;
  }, [documentPoint]);

  /** One photo held over a frame fills it, or takes the place of the photo in it. */
  const trackFileOverFrame = useCallback((event: DragEvent) => {
    const files = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file').length;
    const under = files > 1 || event.altKey ? null : frameUnder(event);
    pointAtPhotoFrame(under?.frame.id ?? null);
    setOverFrame(under ? under.photo ? 'replace' : 'fill' : null);
  }, [frameUnder]);

  const dropFiles = useCallback((event: DragEvent): void => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    const handles = Array.from(event.dataTransfer?.items ?? [])
      .filter((item) => item.kind === 'file')
      .map((item) => getHandleFromDataTransferItem(item));
    pointAtPhotoFrame(null);
    setOverFrame(null);
    const under = files.length === 1 && !event.altKey ? frameUnder(event) : null;
    const showFrame = framePlaced();
    void portsRef.current.handleCanvasDrop(files, handles, event.altKey, under?.photo?.locked ? undefined : under?.frame.id).then(showFrame);
  }, [frameUnder]);

  /** With the Move tool: into a frame, to move and size its photo, or, when it is empty, to choose one. */
  const openFrameAt = useCallback((event: MouseEvent): void => {
    if (event.defaultPrevented) return;
    const store = useEditorStore.getState();
    const point = documentPoint(event);
    if (store.activeTool !== 'move' || !store.document || !point) return;
    const frame = photoFrameHolding(store.document.layers, layersAtDocumentPoint(store.document, point, store.viewport.zoom)[0]);
    if (!frame) return;
    event.preventDefault();
    const photo = photoInFrame(store.document.layers, frame);
    store.setActiveLayer(photo?.id ?? frame.id);
    if (photo) store.setActiveTool('transform');
    else portsRef.current.placeFilePicker();
  }, [documentPoint]);

  const photoLayouts = useMemo<PhotoLayoutActions>(() => ({
    create: async ({ dpi, focus, height, layout, photos, signal, slots, width }: NewPhotoLayoutRequest) => {
      if (signal?.aborted) return null;
      const before = useEditorStore.getState().document?.id;
      const beforeTabId = useDocumentTabsStore.getState().activeTabId;
      const loadModule = slots && (slots.length > 0 || photos.missed.length > 0) ? import('@/ui/canvas/collageLoad') : null;
      await portsRef.current.createNewDocument({ width, height, dpi: dpi ?? 72, fill: 'transparent', name: layout.line ? 'Before and After' : 'Photo Collage' });
      const createdTabId = useDocumentTabsStore.getState().activeTabId;
      // Starting from the Hub populates its empty placeholder tab rather than adding one, so `!before` still owns it.
      const created = createdTabId && (createdTabId !== beforeTabId || !before) ? { tabId: createdTabId } : null;
      // Yield one macrotask after tab creation so mounting the editor workspace and creating frames never stack into one stall.
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      const { document, applyPhotoLayout, setActiveTool } = useEditorStore.getState();
      // A canvas that could not be made has said why.
      if (!document || document.id === before || document.layers.length !== 1) return created;
      if (signal?.aborted) return created;
      const coalesceKey = createId('collage');
      if (!applyPhotoLayout(layout, document.layers[0]!.id, coalesceKey)) return created;
      setActiveTool('move');
      if (loadModule && slots) {
        const { startCollagePopulation } = await loadModule;
        // Returns immediately so the collage opens right away while small pictures and sharp worker decodes arrive.
        void startCollagePopulation({
          documentId: document.id,
          startDocument: document,
          coalesceKey,
          slots,
          missed: photos.missed,
          compositorRef: portsRef.current.compositorRef,
          dirtyRef: portsRef.current.dirtyRef,
          signal,
        });
        return created;
      }
      if (photos.files.length + photos.missed.length === 0) return created;
      // A photo left out moves the rest a frame along, so the places chosen hold only when every photo came.
      const release = holdCollagePhotoFocus(photos.missed.length > 0 ? [] : layout.cells.flatMap((cell, index) => (focus?.[index] ? [[cell, focus[index]] as const] : [])));
      try {
        await portsRef.current.placeFiles(photos.files, [...photos.missed], {
          join: { coalesceKey, undoDocument: document, label: 'Create collage', signal },
          signal,
        });
      } finally {
        release();
      }
      if (signal?.aborted) {
        const live = useEditorStore.getState();
        if (live.document?.id === document.id && live.history.undoStack.at(-1)?.coalesceKey === coalesceKey) live.undo();
      }
      return created;
    },
    readPhotos: async (photos, signal, options) => (await import('@/ui/canvas/photoVersionPictures')).photosAsFiles(portsRef.current.otherPhotoPorts, photos, signal, options),
    readPicture: async (layer, edge) => {
      const { w, h } = layerSourceSize(layer);
      const scale = Math.min(1, edge / Math.max(w, h));
      return await portsRef.current.compositorRef.current?.captureLayerThumbnailAsync(
        layer, false, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))) ?? null;
    },
  }), []);

  const leaveFrames = useCallback(() => {
    pointAtPhotoFrame(null);
    setOverFrame(null);
  }, []);

  const fileDrag = useWindowFileDrop(dropFiles);
  const frameDropEvents = useMemo(() => ({
    onDragLeave: (event: ReactDragEvent) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) leaveFrames(); },
    onDragOver: (event: ReactDragEvent) => trackFileOverFrame(event.nativeEvent),
    onDrop: (event: ReactDragEvent) => { event.preventDefault(); dropFiles(event.nativeEvent); },
  }), [dropFiles, leaveFrames, trackFileOverFrame]);
  /** What the drop notice says of frames; undefined while no file is held. */
  const framesUnderDrag = fileDrag ? { over: overFrame, empty: emptyPhotoFrames(useEditorStore.getState().document).length } : undefined;

  return { fileDrag, frameDropEvents, framesUnderDrag, openFrameAt, photoLayouts };
}
