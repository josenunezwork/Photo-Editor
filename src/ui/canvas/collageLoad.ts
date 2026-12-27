import type { MutableRefObject, RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { collagePhotoSize } from '@/lib/image/collagePhotoSize';
import type { CollageDecodedResult, DecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { coveringPlacement, photoFrameBox, photoFramesInOrder } from '@/lib/layer/photoFrame';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point, Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openFailureReason } from '@/ui/canvas/hooks/documentOpenFailure';
import { OPEN_BATCH_NOTICE_POLICY, openBatchFailureMessage, type OpenBatchFailure } from '@/ui/canvas/hooks/openImportCopy';

import { closeSurface, onOwnTask, putSurface, registerCollagePhotoSource, tellUnreadable, uploadSurface, withCollageDecoder } from './collagePhotoUpgrade';

export interface CollageSlotInput {
  readonly file: File;
  readonly natural?: Size;
  readonly previewBlob?: Blob | null;
  readonly focus?: Point | null;
}

export interface PopulateCollageOptions {
  readonly documentId: string;
  readonly startDocument: Document;
  readonly coalesceKey: string;
  readonly slots: readonly CollageSlotInput[];
  readonly missed: readonly OpenBatchFailure[];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef?: MutableRefObject<boolean>;
  readonly signal?: AbortSignal;
}

const PREVIEW_EDGE = 384;

function layerNameFromFile(file: File): string {
  return file.name.replace(/\.[^.]+$/u, '') || 'Photo';
}

function findCollageDocument(documentId: string): { readonly active: boolean; readonly document: Document } | null {
  const active = useEditorStore.getState().document;
  if (active?.id === documentId) return { active: true, document: active };
  for (const tab of useDocumentTabsStore.getState().tabs) {
    if (tab.session?.document?.id === documentId) return { active: false, document: tab.session.document };
  }
  return null;
}

function collageWasUndone(documentId: string, coalesceKey: string, frameIds: ReadonlySet<string>): boolean {
  const { document, history } = useEditorStore.getState();
  if (document?.id !== documentId) return false;
  if (history.redoStack.some((command) => command.coalesceKey === coalesceKey)) return true;
  return !document.layers.some((layer) => frameIds.has(layer.id));
}

/**
 * Waits until the collage tab is active and no tab transition is in progress. Returns `false` if the tab
 * was closed, the collage was undone, or the caller aborted — never silently dropping photos on a tab switch.
 */
function waitUntilCollageActive(
  documentId: string,
  coalesceKey: string,
  frameIds: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<boolean> {
  const evaluate = (): 'ready' | 'wait' | 'stop' => {
    if (signal?.aborted) return 'stop';
    const found = findCollageDocument(documentId);
    if (!found) return 'stop';
    if (found.active && collageWasUndone(documentId, coalesceKey, frameIds)) return 'stop';
    const tabs = useDocumentTabsStore.getState();
    return found.active && !tabs.transitioning && !tabs.busy ? 'ready' : 'wait';
  };
  const immediate = evaluate();
  if (immediate !== 'wait') return Promise.resolve(immediate === 'ready');

  return new Promise((resolve) => {
    let settled = false;
    let unsubEditor = () => {};
    let unsubTabs = () => {};
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      unsubEditor();
      unsubTabs();
      signal?.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const check = () => {
      const next = evaluate();
      if (next !== 'wait') finish(next === 'ready');
    };
    const onAbort = () => finish(false);
    unsubEditor = useEditorStore.subscribe(check);
    unsubTabs = useDocumentTabsStore.subscribe(check);
    signal?.addEventListener('abort', onAbort, { once: true });
    check();
  });
}

/** A photo whose small picture, or for HEIC and RAW the sharp one, is ready for its frame. */
interface Arrival {
  readonly slot: CollageSlotInput;
  readonly frame: Layer;
  readonly cell: RectShape;
  readonly natural: Size;
  readonly surface: DecodedImageSurface;
  readonly target: Size;
  readonly sharp: boolean;
}

interface PlacedSlot {
  readonly slot: CollageSlotInput;
  readonly layerId: string;
  readonly cell: RectShape;
  readonly natural: Size;
}

/**
 * Populates a newly created collage tab progressively: small pictures arrive as soon as each is ready so a
 * slow HEIC/RAW never stalls earlier or later frames, while a bounded decode worker pool produces sharp
 * target-sized pixels and upgrades each layer in place under the same single Undo step.
 */
export function startCollagePopulation(options: PopulateCollageOptions): Promise<void> {
  return runCollagePopulation(options).catch(() => undefined);
}

async function runCollagePopulation({
  coalesceKey, compositorRef, dirtyRef, documentId, missed, signal, slots, startDocument,
}: PopulateCollageOptions): Promise<void> {
  const compositor = compositorRef.current;
  const initialDoc = useEditorStore.getState().document;
  if (!compositor || !initialDoc || initialDoc.id !== documentId) return;

  const frames = photoFramesInOrder(initialDoc);
  const count = Math.min(slots.length, frames.length);
  const failures: OpenBatchFailure[] = [...missed];
  if (count === 0) {
    if (failures.length > 0) peekPublishedCanvasActions()?.showToast(openBatchFailureMessage(failures), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    return;
  }

  const frameIds = new Set(frames.map((frame) => frame.id));
  const maxTextureSize = compositor.caps.maxTextureSize;
  const pendingSharp: Promise<void>[] = [];
  const upgradePorts = { compositorRef, dirtyRef };

  const queueSharpUpgrade = (entry: PlacedSlot): void => {
    pendingSharp.push(
      withCollageDecoder(async (session): Promise<{ readonly kind: 'ok'; readonly sharp: CollageDecodedResult } | { readonly kind: 'skip' } | { readonly kind: 'failed' }> => {
        if (signal?.aborted) return { kind: 'skip' };
        const found = findCollageDocument(documentId);
        if (!found || !found.document.layers.some((item) => item.id === entry.layerId)) return { kind: 'skip' };
        try {
          const sharp = await session.decode({ collage: 'fit', file: entry.slot.file, frame: entry.cell, maxTextureSize });
          if (!sharp) return { kind: 'failed' };
          return { kind: 'ok', sharp };
        } catch {
          return { kind: 'failed' };
        }
      }).then(async (outcome) => {
        if (outcome.kind === 'skip') return;
        if (outcome.kind === 'failed') {
          const found = findCollageDocument(documentId);
          if (!signal?.aborted && found && found.document.layers.some((item) => item.id === entry.layerId)) {
            tellUnreadable(documentId, entry.slot.file.name);
          }
          return;
        }
        const { sharp } = outcome;
        const uploadWhenReady = async (): Promise<void> => {
          while (!signal?.aborted) {
            const found = findCollageDocument(documentId);
            if (!found || !found.document.layers.some((item) => item.id === entry.layerId)) {
              closeSurface(sharp.surface);
              return;
            }
            const comp = compositorRef.current;
            const resident = Boolean(comp && !comp.isContextLost() && (found.active || comp.resources.getTexture?.(entry.layerId)));
            if (!resident) {
              // Tab was paged out while inactive: pause until the collage tab returns to the front (or closes).
              const back = await waitUntilCollageActive(documentId, coalesceKey, frameIds, signal);
              if (!back) {
                closeSurface(sharp.surface);
                return;
              }
              continue;
            }
            const uploaded = await onOwnTask(() => {
              const liveComp = compositorRef.current;
              const liveFound = findCollageDocument(documentId);
              if (signal?.aborted || !liveFound || !liveFound.document.layers.some((item) => item.id === entry.layerId)) {
                closeSurface(sharp.surface);
                return 'done' as const;
              }
              if (!liveComp || liveComp.isContextLost() || (!liveFound.active && !liveComp.resources.getTexture?.(entry.layerId))) {
                return 'retry' as const;
              }
              try {
                uploadSurface(liveComp, entry.layerId, sharp.surface);
              } catch {
                tellUnreadable(documentId, entry.slot.file.name);
                return 'done' as const;
              }
              if (dirtyRef) dirtyRef.current = true;
              if (entry.natural.w > sharp.width || entry.natural.h > sharp.height) {
                registerCollagePhotoSource({
                  documentId,
                  layerId: entry.layerId,
                  file: entry.slot.file,
                  name: entry.slot.file.name,
                  natural: entry.natural,
                  decoded: { w: sharp.width, h: sharp.height },
                  sourceRevision: liveComp.getSourceRevision(entry.layerId),
                }, upgradePorts);
              }
              return 'done' as const;
            });
            if (uploaded === 'done') return;
          }
          closeSurface(sharp.surface);
        };
        await uploadWhenReady();
      }),
    );
  };

  const arrived: Arrival[] = [];
  let placing: Promise<void> | null = null;
  const isOver = () => signal?.aborted || !findCollageDocument(documentId) || collageWasUndone(documentId, coalesceKey, frameIds);

  /** Puts every small picture that has arrived into its frame at once: one History step, one drawing of the window. */
  const commitArrived = (): 'done' | 'retry' => {
    const { commitDocumentChange, document: before, history } = useEditorStore.getState();
    const live = compositorRef.current;
    const { busy, transitioning } = useDocumentTabsStore.getState();
    if (isOver()) { for (const { surface } of arrived.splice(0)) closeSurface(surface); return 'done'; }
    if (before?.id !== documentId || transitioning || busy || !live || live.isContextLost()) return 'retry';
    let after = before;
    const placed: { readonly arrival: Arrival; readonly layerId: string }[] = [];
    for (const arrival of arrived.splice(0)) {
      const { cell, frame, sharp, slot, surface, target } = arrival;
      const at = after.layers.findIndex((entry) => entry.id === frame.id);
      if (at < 0) { closeSurface(surface); continue; }
      const { offset, size } = coveringPlacement(target, cell, slot.focus ?? undefined);
      const layer = createRasterLayer({
        name: layerNameFromFile(slot.file), width: size.w, height: size.h, sourceSize: target, offset, parentId: frame.parentId, clipToBelow: true,
      });
      const withPhoto = replaceLayers(after, [...after.layers.slice(0, at + 1), layer, ...after.layers.slice(at + 1)], frame === frames[0] ? layer.id : after.activeLayerId);
      try {
        if (!admitDocumentByteGrowth({ beforeDocument: before, afterDocument: withPhoto, historyBytes: history.estimatedMemoryBytes, history }).admitted) {
          throw new Error('There is no room for this photo.');
        }
        if (sharp) putSurface(live, layer.id, surface);
        else live.uploadScaledImageToLayer(layer.id, surface.bitmap, target.w, target.h);
      } catch {
        live.disposeLayerResource(layer.id);
        closeSurface(surface);
        failures.push({ name: slot.file.name, reason: 'too-large' });
        continue;
      }
      after = withPhoto;
      placed.push({ arrival, layerId: layer.id });
    }
    if (placed.length === 0) return 'done';
    try {
      forgetFullResolutionUpgrade(documentId);
      commitDocumentChange('Create collage', before, after, history.undoStack.at(-1)?.coalesceKey === coalesceKey
        ? { consumesFreshCanvas: true, coalesceKey, undoDocument: startDocument } : undefined);
    } catch {
      // A tab change took hold of the document first.
      for (const { layerId } of placed) live.disposeLayerResource(layerId);
      arrived.unshift(...placed.map(({ arrival }) => arrival));
      return 'retry';
    } finally {
      registerPendingFullResolutionUpgrade(documentId, everySharp);
    }
    for (const { arrival: { cell, natural, sharp, slot, surface, target }, layerId } of placed) {
      closeSurface(surface);
      if (!sharp) queueSharpUpgrade({ slot, layerId, cell, natural });
      else if (natural.w > target.w || natural.h > target.h) {
        registerCollagePhotoSource({
          documentId, layerId, file: slot.file, name: slot.file.name, natural, decoded: target, sourceRevision: live.getSourceRevision(layerId),
        }, upgradePorts);
      }
    }
    return 'done';
  };

  const placeArrived = async (): Promise<void> => {
    let tries = 0;
    while (arrived.length > 0) {
      if (!await waitUntilCollageActive(documentId, coalesceKey, frameIds, signal) || tries > 200) {
        for (const { slot, surface } of arrived.splice(0)) {
          closeSurface(surface);
          if (!isOver()) failures.push({ name: slot.file.name, reason: 'damaged' });
        }
      } else if (await onOwnTask(commitArrived) === 'retry') {
        tries += 1;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
    }
    placing = null;
  };

  const placeSlot = async (slot: CollageSlotInput, index: number): Promise<void> => {
    const frame = frames[index]!;
    const cell = photoFrameBox(frame);
    try {
      if (slot.previewBlob && slot.natural) {
        const bitmap = await createImageBitmap(slot.previewBlob);
        const target = collagePhotoSize(slot.natural, cell, maxTextureSize);
        arrived.push({ slot, frame, cell, natural: slot.natural, surface: { bitmap }, target, sharp: bitmap.width >= target.w && bitmap.height >= target.h });
      } else {
        const decoded = await withCollageDecoder(async (session) => {
          if (signal?.aborted || !findCollageDocument(documentId)) return 'stop' as const;
          // HEIC and RAW are read whole either way, so they come once, in the size they need.
          const foreign = await sniffForeignImageFile(slot.file) !== null;
          const result = await session.decode({
            collage: foreign ? 'fit' : 'preview', file: slot.file, frame: cell, maxTextureSize, ...(foreign ? {} : { maxEdge: PREVIEW_EDGE }),
          });
          return result && { ...result, foreign };
        });
        if (decoded === 'stop') return;
        if (!decoded) throw new Error('The image decoder returned no pixels.');
        const natural: Size = { w: decoded.originalWidth, h: decoded.originalHeight };
        const own: Size = { w: decoded.width, h: decoded.height };
        const wanted = collagePhotoSize(natural, cell, maxTextureSize);
        const sharp = decoded.foreign || (own.w >= wanted.w && own.h >= wanted.h);
        arrived.push({ slot, frame, cell, natural, surface: decoded.surface, target: sharp ? own : wanted, sharp });
      }
    } catch (error) {
      failures.push({ name: slot.file.name, reason: openFailureReason(error, slot.file.name) });
      return;
    }
    await (placing ??= placeArrived());
  };

  let settle = () => {};
  /** Until it settles, the collage says "Wait for the full photo" to an edit, and a save waits: a stroke on a small picture would be lost under the sharp one. */
  const everySharp = new Promise<void>((resolve) => { settle = resolve; });
  registerPendingFullResolutionUpgrade(documentId, everySharp);
  try {
    // Each photo comes in as soon as its small picture is there, so a slow HEIC holds up no other.
    await Promise.all(slots.slice(0, count).map((slot, index) => placeSlot(slot, index)));
    await Promise.all(pendingSharp);
  } finally {
    settle();
  }
  if (!signal?.aborted && failures.length > 0 && findCollageDocument(documentId)) {
    peekPublishedCanvasActions()?.showToast(openBatchFailureMessage(failures), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  }
}
