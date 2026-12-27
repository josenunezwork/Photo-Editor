import type { MutableRefObject, RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { collagePhotoSize } from '@/lib/image/collagePhotoSize';
import { createCollageDecodeSession } from '@/lib/image/collageDecodeSession';
import type { DecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { bumpRevision, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';

export interface CollagePhotoRecord {
  readonly documentId: string;
  readonly layerId: string;
  readonly file: File;
  readonly name: string;
  readonly natural: Size;
  decoded: Size;
  sourceRevision: number;
}

interface TrackedPhoto extends CollagePhotoRecord {
  /** A person's own pixels are in the layer, now or one Undo away: its file never replaces them again. */
  edited: boolean;
  /** Image Size, or its Undo, drew the layer anew since it was last looked at. */
  resized: boolean;
  told: boolean;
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

const IMAGE_SIZE = 'Image size';
const DECODE_WORKERS = 3;

type DecodeSession = ReturnType<typeof createCollageDecodeSession>;

const records = new Map<string, TrackedPhoto>();
/** The newest History step of each collage when it was last on screen. */
const lastSteps = new Map<string, Command | undefined>();
let installed = false;
let activePorts: CollageUpgradePorts | null = null;

let sessions: DecodeSession[] = [];
let idleSessions: DecodeSession[] = [];
const sessionWaiters: Array<(session: DecodeSession) => void> = [];

/** Runs `work` with one of at most three decode workers, so twenty photos never decode at once. */
export async function withCollageDecoder<T>(work: (session: DecodeSession) => Promise<T>): Promise<T> {
  let session = idleSessions.pop();
  if (!session && sessions.length < DECODE_WORKERS) {
    session = createCollageDecodeSession();
    sessions.push(session);
  }
  session ??= await new Promise<DecodeSession>((resolve) => { sessionWaiters.push(resolve); });
  try {
    return await work(session);
  } finally {
    const next = sessionWaiters.shift();
    if (next) next(session);
    else idleSessions.push(session);
    if (idleSessions.length === sessions.length) {
      for (const idle of sessions) idle.dispose();
      sessions = [];
      idleSessions = [];
    }
  }
}

let turn = Promise.resolve();

/** One upload or commit per task, so the window answers between two photos. */
export function onOwnTask<T>(work: () => T): Promise<T> {
  const next = turn.then(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    return work();
  });
  turn = next.then(() => undefined, () => undefined);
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
    lastHistoryLabel === IMAGE_SIZE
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

function unreadableMessage(names: readonly string[]): string {
  return names.length === 1 ? `Could not read ${names[0]!} at the larger size. Its smaller copy stays.`
    : 'Some photos could not be read at the larger size. Their smaller copies stay.';
}

export function closeSurface(surface: DecodedImageSurface): void {
  if (typeof ImageBitmap !== 'undefined' && surface.bitmap instanceof ImageBitmap) surface.bitmap.close();
}

export function putSurface(compositor: Compositor, layerId: string, { bitmap, pixels }: DecodedImageSurface): void {
  if (pixels) compositor.uploadPixelsToLayer(layerId, pixels.width, pixels.height, pixels.data);
  else compositor.uploadImageToLayer(layerId, bitmap);
}

export function uploadSurface(compositor: Compositor, layerId: string, surface: DecodedImageSurface): void {
  try {
    putSurface(compositor, layerId, surface);
  } finally {
    closeSurface(surface);
  }
}

const unreadable = new Map<string, string[]>();

/** Says once, for all photos that fail together, that they stay as they are. */
export function tellUnreadable(documentId: string, name: string): void {
  const names = unreadable.get(documentId);
  if (names) { names.push(name); return; }
  const first = [name];
  unreadable.set(documentId, first);
  setTimeout(() => {
    unreadable.delete(documentId);
    peekPublishedCanvasActions()?.showToast(unreadableMessage(first), 'info', undefined, undefined, operationNotificationPolicy(documentId, 'info'));
  }, 500);
}

function documentWithSource(document: Document, layerId: string, sourceSize: Size): Document {
  return { ...document, layers: document.layers.map((entry) => (entry.id === layerId ? { ...entry, sourceSize } : entry)) };
}

async function runUpgrade(record: TrackedPhoto, need: Exclude<CollageUpgradeNeed, { kind: 'none' }>): Promise<void> {
  const compositor = activePorts?.compositorRef.current;
  if (!compositor) return;
  const { sourceRevision } = record;
  record.upgrading = true;
  try {
    const decoded = await withCollageDecoder((session) => session.decode({
      collage: 'fit', file: record.file, maxTextureSize: compositor.caps.maxTextureSize,
      ...(need.kind === 'image-size' ? { exactSize: need.exactSize } : { frame: need.frame }),
    }));
    if (!decoded) throw new Error('The image decoder returned no pixels.');
    await onOwnTask(() => {
      const { document, history } = useEditorStore.getState();
      const layer = document?.id === record.documentId ? document.layers.find((entry) => entry.id === record.layerId) : undefined;
      const size: Size = { w: decoded.width, h: decoded.height };
      const stillWanted = document && layer && !layer.hasMask && records.get(record.layerId) === record && !record.edited
        && activePorts?.compositorRef.current === compositor && !compositor.isContextLost()
        && !useEditorStore.getState().automationDocumentIsolationActive
        // Also refuses a stroke that is still being painted: it has no History step yet.
        && compositor.getSourceRevision(record.layerId) === sourceRevision
        && (need.kind === 'enlarged'
          ? !pixelSizeIsPinned() && admitDocumentByteGrowth({
            beforeDocument: document, afterDocument: documentWithSource(document, layer.id, size), historyBytes: history.estimatedMemoryBytes, history,
          }).admitted
          : layerSourceSize(layer).w === size.w && layerSourceSize(layer).h === size.h);
      if (!stillWanted) { closeSurface(decoded.surface); return; }
      uploadSurface(compositor, layer.id, decoded.surface);
      record.decoded = size;
      record.sourceRevision = compositor.getSourceRevision(layer.id);
      matchSourceSize(document, layer, size);
      if (activePorts?.dirtyRef) activePorts.dirtyRef.current = true;
    });
  } catch {
    if (!record.told) tellUnreadable(record.documentId, record.name);
    record.told = true;
  } finally {
    record.upgrading = false;
    if (record.resized) scheduleInspect();
  }
}

/** Undo and Redo bring back a document that knows the pixels' earlier size; the pixels stay as large as they are. */
function matchSourceSize(document: Document, layer: Layer, size: Size): boolean {
  const named = layerSourceSize(layer);
  if (named.w === size.w && named.h === size.h) return false;
  useEditorStore.setState({ document: bumpRevision(documentWithSource(document, layer.id, size)) });
  return true;
}

/** Undo and Redo of Image Size, and of any step that keeps a copy of the pixels, need the pixels in the size they left them. */
function pixelSizeIsPinned(): boolean {
  const { history: { redoStack, undoStack } } = useEditorStore.getState();
  return [...undoStack, ...redoStack].some((step) => step.structuralSnapshot || step.label === IMAGE_SIZE || step.label === 'Canvas size');
}

/**
 * Runs inside every change of the document, before a second one can follow: seen only later, a stroke and the Image Size
 * after it look like one Image Size, and the photo's file would replace the stroke.
 */
function noticeEdits(state: EditorState, previous: EditorState): void {
  const { document, history } = state;
  const compositor = activePorts?.compositorRef.current;
  if (!document || !compositor || records.size === 0) return;
  const done = history.undoStack.at(-1);
  const undone = history.redoStack.at(-1);
  const resized = (done !== previous.history.undoStack.at(-1) && done?.label === IMAGE_SIZE)
    || (undone !== previous.history.redoStack.at(-1) && undone?.label === IMAGE_SIZE);
  // A tab that comes back puts its pixels on the graphics card anew; with the same last step, nobody edited them.
  const cameBack = previous.document?.id !== document.id && lastSteps.has(document.id) && lastSteps.get(document.id) === done;
  // Image Size touches the pixels once more between its History step and the end of its hold on the document.
  const stepEnds = previous.automationDocumentIsolationActive && !state.automationDocumentIsolationActive
    && state.document === previous.document && state.history === previous.history;
  let tracked = false;
  for (const record of records.values()) {
    if (record.documentId !== document.id) continue;
    tracked = true;
    const revision = compositor.getSourceRevision(record.layerId);
    if (revision === record.sourceRevision) continue;
    record.sourceRevision = revision;
    if (resized) record.resized = true;
    else if (!cameBack && !stepEnds) record.edited = true;
  }
  if (tracked) lastSteps.set(document.id, done);
}

function inspectDocument(): void {
  const compositor = activePorts?.compositorRef.current;
  if (records.size === 0 || !compositor || compositor.isContextLost()) return;
  for (const record of records.values()) {
    const { automationDocumentIsolationActive, document } = useEditorStore.getState();
    if (!document || automationDocumentIsolationActive) return;
    if (record.documentId !== document.id || record.upgrading) continue;
    const layer = document.layers.find((entry) => entry.id === record.layerId);
    const texture = layer && compositor.resources.getTexture?.(layer.id);
    if (!layer || !texture) continue;
    const live: Size = { w: texture.width, h: texture.height };
    if (matchSourceSize(document, layer, live)) continue;
    const { resized } = record;
    record.resized = false;
    if (record.edited) continue;
    const need = collageUpgradeNeed(record, layer, record.sourceRevision, compositor.caps.maxTextureSize, resized ? IMAGE_SIZE : undefined);
    if (need.kind === 'image-size' || (need.kind === 'enlarged' && !resized && !pixelSizeIsPinned())) void runUpgrade(record, need);
    else if (resized) record.decoded = live;
  }
}

let inspectScheduled = false;

/** Later than the change that asks for it: a store must not be written while it tells its subscribers. */
function scheduleInspect(): void {
  if (inspectScheduled) return;
  inspectScheduled = true;
  setTimeout(() => {
    inspectScheduled = false;
    inspectDocument();
  }, 0);
}

function forgetClosedDocuments(): void {
  const open = new Set([useEditorStore.getState().document?.id, ...useDocumentTabsStore.getState().tabs.map((tab) => tab.session?.document?.id)]);
  for (const [layerId, record] of records) if (!open.has(record.documentId)) records.delete(layerId);
  for (const id of lastSteps.keys()) if (!open.has(id)) lastSteps.delete(id);
}

function ensureInstalled(): void {
  if (installed) return;
  installed = true;
  useEditorStore.subscribe((state, previous) => {
    if (state.document === previous.document && state.history === previous.history
      && state.automationDocumentIsolationActive === previous.automationDocumentIsolationActive) return;
    noticeEdits(state, previous);
    scheduleInspect();
  });
  useDocumentTabsStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs) forgetClosedDocuments();
  });
}

/** Keeps the file of a photo that came in smaller than it is, to read it again when its place grows. */
export function registerCollagePhotoSource(record: CollagePhotoRecord, ports: CollageUpgradePorts): void {
  activePorts = ports;
  ensureInstalled();
  records.set(record.layerId, { ...record, edited: false, resized: false, told: false, upgrading: false });
  lastSteps.set(record.documentId, useEditorStore.getState().document?.id === record.documentId
    ? useEditorStore.getState().history.undoStack.at(-1) : lastSteps.get(record.documentId));
}

/** For tests: an empty list to start from. */
export function clearCollagePhotoSources(): void {
  records.clear();
  lastSteps.clear();
}
