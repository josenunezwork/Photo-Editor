import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { photoFrameAt, photoFrameHolding, photoInFrame } from '@/lib/layer/photoFrame';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import type { NewPhotoLayoutRequest, PhotoLayoutActions } from '@/ui/canvas/CanvasActionsContext';
import { pointAtPhotoFrame } from '@/ui/canvas/photoFrameTarget';

import type { DocumentIOActions } from './documentIoContracts';
import { layersAtDocumentPoint } from './gestureGeometry';

interface PhotoFramePorts extends Pick<DocumentIOActions, 'handleCanvasDrop' | 'placeFiles'> {
  readonly compositorRef: RefObject<Compositor | null>;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly createNewDocument: (request: { width: number; height: number; dpi: number; fill: 'transparent' }) => Promise<void>;
  readonly placeFilePicker: () => void;
}

type DropHandles = Parameters<DocumentIOActions['handleCanvasDrop']>[1];

/** The canvas's side of photo frames: what a drop, a double-click and the New from Photos dialog do with them. */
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

  const dropFiles = useCallback((files: File[], handles: DropHandles, event: DragEvent): void => {
    pointAtPhotoFrame(null);
    setOverFrame(null);
    const under = files.length === 1 && !event.altKey ? frameUnder(event) : null;
    void portsRef.current.handleCanvasDrop(files, handles, event.altKey, under?.photo?.locked ? undefined : under?.frame.id);
  }, [frameUnder]);

  /** With the Move tool: into a frame, to move and size its photo, or, when it is empty, to choose one. */
  const openFrameAt = useCallback((event: { readonly clientX: number; readonly clientY: number }): boolean => {
    const store = useEditorStore.getState();
    const point = documentPoint(event);
    if (store.activeTool !== 'move' || !store.document || !point) return false;
    const frame = photoFrameHolding(store.document.layers, layersAtDocumentPoint(store.document, point, store.viewport.zoom)[0]);
    if (!frame) return false;
    const photo = photoInFrame(store.document.layers, frame);
    store.setActiveLayer(photo?.id ?? frame.id);
    if (photo) store.setActiveTool('transform');
    else portsRef.current.placeFilePicker();
    return true;
  }, [documentPoint]);

  const photoLayouts = useMemo<PhotoLayoutActions>(() => ({
    create: async ({ files, height, layout, width }: NewPhotoLayoutRequest) => {
      const before = useEditorStore.getState().document?.id;
      await portsRef.current.createNewDocument({ width, height, dpi: 72, fill: 'transparent' });
      const { document, applyPhotoLayout, setActiveTool } = useEditorStore.getState();
      // A canvas that could not be made has said why.
      if (!document || document.id === before || document.layers.length !== 1) return;
      if (!applyPhotoLayout(layout, document.layers[0]!.id)) return;
      setActiveTool('move');
      if (files.length > 0) await portsRef.current.placeFiles(files, []);
    },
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

  return { dropFiles, leaveFrames, openFrameAt, overFrame, photoLayouts, trackFileOverFrame };
}
