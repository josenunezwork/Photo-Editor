import type { MutableRefObject, RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { collagePhotoSize } from '@/lib/image/collagePhotoSize';
import { createCollageDecodeSession, type DecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { bumpRevision, replaceLayers, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';

export interface CollagePhotoRecord {
  readonly documentId: string;
  readonly layerId: string;
  readonly file: File | null;
  readonly name: string;
  readonly natural: Size;
  decoded: Size;
  sourceRevision: number;
  warnedUnreadable: boolean;
  upgrading: boolean;
}

export interface CollageUpgradePorts {
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef?: MutableRefObject<boolean>;
}

export type CollageUpgradeNeed =
  | { readonly kind: 'none' }
  | { readonly kind: 'image-size'; readonly exactSize: Size }
  | { readonly kind: 'enlarged'; readonly frame: Size; readonly target: Size };

const UPGRADE_WORKER_POOL_SIZE = 3;
const yieldTick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

type DecodeSession = ReturnType<typeof createCollageDecodeSession>;

const records = new Map<string, CollagePhotoRecord>();
let installed = false;
let activePorts: CollageUpgradePorts | null = null;
let poolSessions: DecodeSession[] = [];
let idleSessions: DecodeSession[] = [];
const sessionWaiters: Array<(session: DecodeSession) => void> = [];
let activeUpgradeJobs = 0;
let uploadGate = Promise.resolve();

function acquireUpgradeSession(): Promise<DecodeSession> {
  const ready = idleSessions.pop();
  if (ready) return Promise.resolve(ready);
  if (poolSessions.length < UPGRADE_WORKER_POOL_SIZE) {
    const session = createCollageDecodeSession();
    poolSessions.push(session);
    return Promise.resolve(session);
  }
  return new Promise((resolve) => { sessionWaiters.push(resolve); });
}

function releaseUpgradeSession(session: DecodeSession): void {
  const waiter = sessionWaiters.shift();
  if (waiter) {
    waiter(session);
    return;
  }
  idleSessions.push(session);
}

function disposePoolIfIdle(): void {
  if (activeUpgradeJobs > 0 || sessionWaiters.length > 0) return;
  for (const session of poolSessions) session.dispose();
  poolSessions = [];
  idleSessions = [];
}

function runUploadOnMainTick(work: () => void): Promise<void> {
  const next = uploadGate.then(async () => {
    await yieldTick();
    work();
  });
  uploadGate = next.then(() => undefined, () => undefined);
  return next;
}

/** Decides whether a collage photo layer now needs more pixels from its original file. */
export function collageUpgradeNeed(
  record: Pick<CollagePhotoRecord, 'decoded' | 'natural' | 'sourceRevision'>,
  layer: Layer,
  liveSourceRevision: number,
  maxTextureSize: number,
  lastHistoryLabel: string | undefined,
): CollageUpgradeNeed {
  if (layer.type !== 'raster' || layer.text || layer.vector || layer.hasMask) return { kind: 'none' };
  if (record.natural.w <= record.decoded.w && record.natural.h <= record.decoded.h) return { kind: 'none' };
  const currentSource = layerSourceSize(layer);
  if (
    lastHistoryLabel === 'Image size'
    && (currentSource.w > record.decoded.w || currentSource.h > record.decoded.h)
  ) {
    return { kind: 'image-size', exactSize: currentSource };
  }
  if (liveSourceRevision !== record.sourceRevision) return { kind: 'none' };
  const display: Size = { w: Math.ceil(layer.size.w), h: Math.ceil(layer.size.h) };
  if (display.w <= record.decoded.w && display.h <= record.decoded.h) return { kind: 'none' };
  const target = collagePhotoSize(record.natural, display, maxTextureSize);
  if (target.w <= record.decoded.w && target.h <= record.decoded.h) return { kind: 'none' };
  return { kind: 'enlarged', frame: display, target };
}

export function unreadableCollagePhotoMessage(name: string): string {
  return `Could not read ${name} again for the larger size. Showing the smaller copy.`;
}

function closeSurface(surface: DecodedImageSurface): void {
  if (typeof ImageBitmap !== 'undefined' && surface.bitmap instanceof ImageBitmap) surface.bitmap.close();
}

function uploadSurface(compositor: Compositor, layerId: string, surface: DecodedImageSurface): void {
  try {
    if (surface.pixels) {
      compositor.uploadPixelsToLayer(layerId, surface.pixels.width, surface.pixels.height, surface.pixels.data);
    } else {
      compositor.uploadImageToLayer(layerId, surface.bitmap);
    }
  } finally {
    closeSurface(surface);
  }
}

function syncSourceSizeInStore(documentId: string, layerId: string, decoded: Size): void {
  const state = useEditorStore.getState();
  const doc = state.document;
  if (!doc || doc.id !== documentId) return;
  const layer = doc.layers.find((entry) => entry.id === layerId);
  if (!layer || layer.hasMask) return;
  const current = layerSourceSize(layer);
  if (current.w === decoded.w && current.h === decoded.h) return;
  const nextLayers = doc.layers.map((entry) => (entry.id === layerId ? { ...entry, sourceSize: decoded } : entry));
  useEditorStore.setState({ document: bumpRevision(replaceLayers(doc, nextLayers, doc.activeLayerId)) });
}

function warnUnreadable(record: CollagePhotoRecord): void {
  if (record.warnedUnreadable) return;
  record.warnedUnreadable = true;
  peekPublishedCanvasActions()?.showToast(
    unreadableCollagePhotoMessage(record.name),
    'info',
    undefined,
    undefined,
    operationNotificationPolicy(record.documentId, 'info'),
  );
}

async function runUpgrade(record: CollagePhotoRecord, need: Exclude<CollageUpgradeNeed, { kind: 'none' }>): Promise<void> {
  const compositor = activePorts?.compositorRef.current;
  if (!compositor || compositor.isContextLost()) return;
  const expectedSourceRevision = compositor.getSourceRevision(record.layerId);
  if (!record.file) {
    if (need.kind === 'image-size') record.sourceRevision = expectedSourceRevision;
    warnUnreadable(record);
    return;
  }
  record.upgrading = true;
  activeUpgradeJobs += 1;
  let session: DecodeSession | null = null;
  try {
    session = await acquireUpgradeSession();
    const request = need.kind === 'image-size'
      ? { collage: 'fit' as const, file: record.file, exactSize: need.exactSize, maxTextureSize: compositor.caps.maxTextureSize }
      : { collage: 'fit' as const, file: record.file, frame: need.frame, maxTextureSize: compositor.caps.maxTextureSize };
    const decoded = await session.decode(request);
    releaseUpgradeSession(session);
    session = null;
    if (!decoded) {
      if (need.kind === 'image-size') record.sourceRevision = expectedSourceRevision;
      warnUnreadable(record);
      return;
    }
    await runUploadOnMainTick(() => {
      const liveCompositor = activePorts?.compositorRef.current;
      const liveState = useEditorStore.getState();
      const liveDoc = liveState.document;
      const liveLayer = liveDoc?.id === record.documentId ? liveDoc.layers.find((entry) => entry.id === record.layerId) : null;
      if (
        records.get(record.layerId) !== record
        || !liveCompositor || liveCompositor !== compositor || liveCompositor.isContextLost()
        || !liveDoc || !liveLayer || liveLayer.hasMask
      ) {
        closeSurface(decoded.surface);
        return;
      }
      if (liveCompositor.getSourceRevision(liveLayer.id) !== expectedSourceRevision) {
        // Destructive pixel edits landed while decoding; drop tracking so original file pixels never overwrite edits.
        records.delete(record.layerId);
        closeSurface(decoded.surface);
        return;
      }
      if (need.kind === 'enlarged') {
        const nextDoc: Document = {
          ...liveDoc,
          layers: liveDoc.layers.map((entry) => (entry.id === liveLayer.id ? { ...entry, sourceSize: { w: decoded.width, h: decoded.height } } : entry)),
        };
        const admission = admitDocumentByteGrowth({
          beforeDocument: liveDoc,
          afterDocument: nextDoc,
          historyBytes: liveState.history.estimatedMemoryBytes,
          history: liveState.history,
        });
        if (!admission.admitted) {
          closeSurface(decoded.surface);
          return;
        }
      } else {
        const current = layerSourceSize(liveLayer);
        if (current.w !== decoded.width || current.h !== decoded.height) {
          closeSurface(decoded.surface);
          return;
        }
      }
      uploadSurface(liveCompositor, liveLayer.id, decoded.surface);
      record.decoded = { w: decoded.width, h: decoded.height };
      record.sourceRevision = liveCompositor.getSourceRevision(liveLayer.id);
      if (need.kind === 'enlarged') {
        syncSourceSizeInStore(record.documentId, liveLayer.id, record.decoded);
      }
      if (activePorts?.dirtyRef) activePorts.dirtyRef.current = true;
    });
  } catch {
    if (need.kind === 'image-size') record.sourceRevision = expectedSourceRevision;
    warnUnreadable(record);
  } finally {
    if (session) releaseUpgradeSession(session);
    record.upgrading = false;
    activeUpgradeJobs -= 1;
    disposePoolIfIdle();
  }
}

function inspectDocument(document: Document | null): void {
  if (!document || records.size === 0) return;
  const compositor = activePorts?.compositorRef.current;
  if (!compositor || compositor.isContextLost()) return;
  const { history } = useEditorStore.getState();
  const lastLabel = history.undoStack.at(-1)?.label;
  const redoLabel = history.redoStack.at(-1)?.label;
  const isImageSizeApply = lastLabel === 'Image size';
  const isImageSizeUndo = redoLabel === 'Image size';

  for (const record of Array.from(records.values())) {
    if (record.documentId !== document.id || record.upgrading) continue;
    const layer = document.layers.find((entry) => entry.id === record.layerId);
    if (!layer) continue;

    const liveSourceRevision = compositor.getSourceRevision(layer.id);
    const texture = compositor.resources.getTexture?.(layer.id);
    const current = layerSourceSize(layer);

    if (liveSourceRevision !== record.sourceRevision) {
      if (isImageSizeUndo) {
        // Undo of Image size restores the smaller backup texture; resync decoded size so later Redo/Swap/resize still upgrades.
        if (texture && !layer.hasMask && texture.width === current.w && texture.height === current.h) {
          record.decoded = { w: texture.width, h: texture.height };
          record.sourceRevision = liveSourceRevision;
        } else {
          records.delete(record.layerId);
        }
        continue;
      }
      if (!isImageSizeApply) {
        // Any non-Image-size pixel mutation is a destructive edit (paint, heal, erase, filter, crop): never overwrite later.
        records.delete(record.layerId);
        continue;
      }
      if (layer.hasMask) {
        records.delete(record.layerId);
        continue;
      }
      const need = collageUpgradeNeed(record, layer, liveSourceRevision, compositor.caps.maxTextureSize, lastLabel);
      if (need.kind !== 'none') {
        void runUpgrade(record, need);
      } else {
        // Image size scaled down or stayed within decoded/natural resolution: keep tracking at the restored texture size.
        record.decoded = texture ? { w: texture.width, h: texture.height } : current;
        record.sourceRevision = liveSourceRevision;
      }
      continue;
    }

    // Keep sourceSize aligned with an already-upgraded live texture after Undo/Redo of a non-pixel edit.
    if (
      texture && !layer.hasMask
      && texture.width === record.decoded.w && texture.height === record.decoded.h
      && (current.w !== record.decoded.w || current.h !== record.decoded.h)
    ) {
      syncSourceSizeInStore(document.id, layer.id, record.decoded);
      continue;
    }
    const need = collageUpgradeNeed(record, layer, liveSourceRevision, compositor.caps.maxTextureSize, lastLabel);
    if (need.kind !== 'none') void runUpgrade(record, need);
  }
}

function pruneClosedDocuments(): void {
  if (records.size === 0) return;
  const open = new Set<string>();
  const active = useEditorStore.getState().document;
  if (active) open.add(active.id);
  for (const tab of useDocumentTabsStore.getState().tabs) {
    if (tab.session?.document) open.add(tab.session.document.id);
  }
  for (const [layerId, record] of records) {
    if (!open.has(record.documentId)) records.delete(layerId);
  }
}

let inspectScheduled = false;

function scheduleInspect(): void {
  if (inspectScheduled) return;
  inspectScheduled = true;
  setTimeout(() => {
    inspectScheduled = false;
    inspectDocument(useEditorStore.getState().document);
  }, 0);
}

function ensureInstalled(): void {
  if (installed) return;
  installed = true;
  useEditorStore.subscribe((state, previous) => {
    if (state.document !== previous.document) scheduleInspect();
  });
  useDocumentTabsStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs) pruneClosedDocuments();
  });
}

/** Tracks a downscaled collage layer so swapping or enlarging it later re-reads the original file at full sharpness. */
export function registerCollagePhotoSource(record: Omit<CollagePhotoRecord, 'warnedUnreadable' | 'upgrading'>, ports: CollageUpgradePorts): void {
  activePorts = ports;
  ensureInstalled();
  records.set(record.layerId, { ...record, warnedUnreadable: false, upgrading: false });
}

/** Test-only cleanup so isolated unit tests start with an empty source map. */
export function clearCollagePhotoSources(): void {
  records.clear();
  disposePoolIfIdle();
}
