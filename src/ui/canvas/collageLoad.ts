import type { MutableRefObject, RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { collagePhotoSize } from '@/lib/image/collagePhotoSize';
import { createCollageDecodeSession, type CollageDecodedResult, type DecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { coveringPlacement, photoFrameBox, photoFramesInOrder } from '@/lib/layer/photoFrame';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point, Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openFailureReason } from '@/ui/canvas/hooks/documentOpenFailure';
import { OPEN_BATCH_NOTICE_POLICY, openBatchFailureMessage, type OpenBatchFailure } from '@/ui/canvas/hooks/openImportCopy';

import { registerCollagePhotoSource } from './collagePhotoUpgrade';

export interface CollageSlotInput {
  readonly file: File;
  readonly natural?: Size;
  readonly previewBlob?: Blob | null;
  readonly focus?: Point | null;
  readonly fromFile: boolean;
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
const WORKER_POOL_SIZE = 3;

const yieldTick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

type DecodeSession = ReturnType<typeof createCollageDecodeSession>;

function closeSurface(surface: DecodedImageSurface): void {
  if (typeof ImageBitmap !== 'undefined' && surface.bitmap instanceof ImageBitmap) surface.bitmap.close();
}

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
  const sharpFailures: OpenBatchFailure[] = [];
  if (count === 0) {
    if (failures.length > 0) peekPublishedCanvasActions()?.showToast(openBatchFailureMessage(failures), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    return;
  }

  const frameIds = new Set(frames.map((frame) => frame.id));
  const maxTextureSize = compositor.caps.maxTextureSize;
  const poolSize = Math.min(WORKER_POOL_SIZE, count);
  const sessions = Array.from({ length: poolSize }, () => createCollageDecodeSession());

  // Work-stealing bounded pool so a slow HEIC/RAW decode on one worker never stalls JPEGs on the other workers.
  const idleSessions: DecodeSession[] = [...sessions];
  const sessionWaiters: Array<(session: DecodeSession) => void> = [];
  const acquireSession = (): Promise<DecodeSession> => {
    const ready = idleSessions.pop();
    if (ready) return Promise.resolve(ready);
    return new Promise((resolve) => { sessionWaiters.push(resolve); });
  };
  const releaseSession = (session: DecodeSession): void => {
    const waiter = sessionWaiters.shift();
    if (waiter) {
      waiter(session);
      return;
    }
    idleSessions.push(session);
  };
  const runInPool = async <T>(work: (session: DecodeSession) => Promise<T>): Promise<T> => {
    const session = await acquireSession();
    try {
      return await work(session);
    } finally {
      releaseSession(session);
    }
  };

  // Serialize main-thread commits and GPU texture uploads across separate ticks so input and paint stay smooth.
  let mainThreadGate = Promise.resolve();
  const runOnMainTick = <T>(work: () => T | Promise<T>): Promise<T> => {
    const next = mainThreadGate.then(async () => {
      await yieldTick();
      return work();
    });
    mainThreadGate = next.then(() => undefined, () => undefined);
    return next;
  };

  const pendingSharp: Promise<void>[] = [];
  const upgradePorts = { compositorRef, dirtyRef };

  const queueSharpUpgrade = (entry: PlacedSlot): void => {
    pendingSharp.push(
      runInPool(async (session): Promise<{ readonly kind: 'ok'; readonly sharp: CollageDecodedResult } | { readonly kind: 'skip' } | { readonly kind: 'failed'; readonly error: unknown }> => {
        if (signal?.aborted) return { kind: 'skip' };
        const found = findCollageDocument(documentId);
        if (!found || !found.document.layers.some((item) => item.id === entry.layerId)) return { kind: 'skip' };
        try {
          const sharp = await session.decode({ collage: 'fit', file: entry.slot.file, frame: entry.cell, maxTextureSize });
          if (!sharp) return { kind: 'failed', error: new Error('The image decoder returned no pixels.') };
          return { kind: 'ok', sharp };
        } catch (error) {
          return { kind: 'failed', error };
        }
      }).then(async (outcome) => {
        if (outcome.kind === 'skip') return;
        if (outcome.kind === 'failed') {
          const found = findCollageDocument(documentId);
          if (!signal?.aborted && found && found.document.layers.some((item) => item.id === entry.layerId)) {
            sharpFailures.push({ name: entry.slot.file.name, reason: openFailureReason(outcome.error, entry.slot.file.name) });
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
            const uploaded = await runOnMainTick(() => {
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
                if (sharp.surface.pixels) {
                  liveComp.uploadPixelsToLayer(entry.layerId, sharp.surface.pixels.width, sharp.surface.pixels.height, sharp.surface.pixels.data);
                } else {
                  liveComp.uploadImageToLayer(entry.layerId, sharp.surface.bitmap);
                }
              } catch (error) {
                sharpFailures.push({ name: entry.slot.file.name, reason: openFailureReason(error, entry.slot.file.name) });
                return 'done' as const;
              } finally {
                closeSurface(sharp.surface);
              }
              if (dirtyRef) dirtyRef.current = true;
              if (entry.natural.w > sharp.width || entry.natural.h > sharp.height) {
                registerCollagePhotoSource({
                  documentId,
                  layerId: entry.layerId,
                  file: entry.slot.fromFile ? entry.slot.file : null,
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

  const placeSlot = async (slot: CollageSlotInput, index: number): Promise<void> => {
    const frame = frames[index]!;
    const cell = photoFrameBox(frame);
    let ready:
      | { readonly kind: 'blob'; readonly blob: Blob; readonly natural: Size }
      | { readonly kind: 'decoded'; readonly decoded: CollageDecodedResult; readonly sharp: boolean }
      | { readonly kind: 'error'; readonly error: unknown }
      | null;

    if (slot.previewBlob && slot.natural) {
      ready = { kind: 'blob', blob: slot.previewBlob, natural: slot.natural };
    } else {
      ready = await runInPool(async (session) => {
        if (signal?.aborted || !findCollageDocument(documentId)) return null;
        // HEIC/RAW take a full decode either way, so decode directly at fitted target size once instead of twice.
        const foreign = await sniffForeignImageFile(slot.file);
        const decoded = await session.decode({
          collage: foreign ? 'fit' : 'preview',
          file: slot.file,
          frame: cell,
          ...(foreign ? {} : { maxEdge: PREVIEW_EDGE }),
          maxTextureSize,
        });
        if (!decoded) return null;
        return { kind: 'decoded' as const, decoded, sharp: foreign !== null };
      }).catch((error: unknown) => ({ kind: 'error' as const, error }));
    }

    if (signal?.aborted || !findCollageDocument(documentId)) {
      if (ready && ready.kind === 'decoded') closeSurface(ready.decoded.surface);
      return;
    }
    if (!ready || ready.kind === 'error') {
      failures.push({ name: slot.file.name, reason: ready?.kind === 'error' ? openFailureReason(ready.error, slot.file.name) : 'damaged' });
      return;
    }

    let natural: Size;
    let bitmapToUpload: TexImageSource;
    let pixelsToUpload: DecodedImageSurface['pixels'];
    let alreadySharp = false;
    let actualDecodedSize: Size | null = null;

    if (ready.kind === 'blob') {
      natural = ready.natural;
      try {
        bitmapToUpload = await createImageBitmap(ready.blob);
      } catch (error) {
        failures.push({ name: slot.file.name, reason: openFailureReason(error, slot.file.name) });
        return;
      }
    } else {
      natural = { w: ready.decoded.originalWidth, h: ready.decoded.originalHeight };
      bitmapToUpload = ready.decoded.surface.bitmap;
      pixelsToUpload = ready.decoded.surface.pixels;
      alreadySharp = ready.sharp;
      actualDecodedSize = { w: ready.decoded.width, h: ready.decoded.height };
    }

    const target = alreadySharp && actualDecodedSize ? actualDecodedSize : collagePhotoSize(natural, cell, maxTextureSize);
    const previewSize = actualDecodedSize ?? (bitmapToUpload instanceof ImageBitmap ? { w: bitmapToUpload.width, h: bitmapToUpload.height } : target);
    if (previewSize.w >= target.w && previewSize.h >= target.h) alreadySharp = true;

    const closeBitmap = () => {
      if (bitmapToUpload instanceof ImageBitmap) bitmapToUpload.close();
    };

    let committed: Layer | null = null;
    let commitErrors = 0;
    while (!committed) {
      const canCommit = await waitUntilCollageActive(documentId, coalesceKey, frameIds, signal);
      if (!canCommit) {
        closeBitmap();
        return;
      }
      const attempt = await runOnMainTick(() => {
        const liveState = useEditorStore.getState();
        const liveDoc = liveState.document;
        const liveCompositor = compositorRef.current;
        const tabs = useDocumentTabsStore.getState();
        if (signal?.aborted || !findCollageDocument(documentId) || collageWasUndone(documentId, coalesceKey, frameIds)) {
          closeBitmap();
          return { kind: 'stop' as const };
        }
        if (!liveDoc || liveDoc.id !== documentId || tabs.transitioning || tabs.busy || !liveCompositor || liveCompositor.isContextLost()) {
          return { kind: 'retry' as const };
        }

        const liveFrameIndex = liveDoc.layers.findIndex((entry) => entry.id === frame.id);
        if (liveFrameIndex < 0) {
          closeBitmap();
          return { kind: 'stop' as const };
        }

        const placement = coveringPlacement(target, cell, slot.focus ?? undefined);
        const layer: Layer = createRasterLayer({
          name: layerNameFromFile(slot.file),
          width: placement.size.w,
          height: placement.size.h,
          sourceSize: target,
          offset: placement.offset,
          parentId: frame.parentId,
          clipToBelow: true,
        });

        const nextLayers = [...liveDoc.layers];
        nextLayers.splice(liveFrameIndex + 1, 0, layer);
        const nextDoc = replaceLayers(liveDoc, nextLayers, layer.id);

        const admission = admitDocumentByteGrowth({
          beforeDocument: liveDoc,
          afterDocument: nextDoc,
          historyBytes: liveState.history.estimatedMemoryBytes,
          history: liveState.history,
        });
        if (!admission.admitted) {
          closeBitmap();
          failures.push({ name: slot.file.name, reason: 'too-large' });
          return { kind: 'stop' as const };
        }

        try {
          if (alreadySharp) {
            if (pixelsToUpload) liveCompositor.uploadPixelsToLayer(layer.id, pixelsToUpload.width, pixelsToUpload.height, pixelsToUpload.data);
            else liveCompositor.uploadImageToLayer(layer.id, bitmapToUpload);
          } else {
            liveCompositor.uploadScaledImageToLayer(layer.id, bitmapToUpload, target.w, target.h);
          }
        } catch {
          liveCompositor.disposeLayerResource(layer.id);
          closeBitmap();
          failures.push({ name: slot.file.name, reason: 'too-large' });
          return { kind: 'stop' as const };
        }

        try {
          const canCoalesce = liveState.history.undoStack.at(-1)?.coalesceKey === coalesceKey;
          liveState.commitDocumentChange(
            'Create collage',
            liveDoc,
            nextDoc,
            canCoalesce ? { consumesFreshCanvas: true, coalesceKey, undoDocument: startDocument } : undefined,
          );
        } catch {
          // A tab transition or edit fence grabbed ownership right before commit: roll back the texture and retry briefly.
          liveCompositor.disposeLayerResource(layer.id);
          commitErrors += 1;
          if (commitErrors >= 10) {
            closeBitmap();
            failures.push({ name: slot.file.name, reason: 'damaged' });
            return { kind: 'stop' as const };
          }
          return { kind: 'retry-delay' as const };
        }

        closeBitmap();
        if (alreadySharp && (natural.w > target.w || natural.h > target.h)) {
          registerCollagePhotoSource({
            documentId,
            layerId: layer.id,
            file: slot.fromFile ? slot.file : null,
            name: slot.file.name,
            natural,
            decoded: target,
            sourceRevision: liveCompositor.getSourceRevision(layer.id),
          }, upgradePorts);
        }
        return { kind: 'ok' as const, layer };
      });

      if (attempt.kind === 'stop') return;
      if (attempt.kind === 'ok') committed = attempt.layer;
      else if (attempt.kind === 'retry-delay') await new Promise((resolve) => { setTimeout(resolve, 25); });
      else await yieldTick();
    }

    if (!alreadySharp) {
      queueSharpUpgrade({ slot, layerId: committed.id, cell, natural });
    }
  };

  try {
    // Commit each slot as soon as its preview resolves so a slow HEIC/RAW never blocks faster photos.
    await Promise.all(slots.slice(0, count).map((slot, index) => placeSlot(slot, index)));

    if (pendingSharp.length > 0) {
      const sharpAll = Promise.all(pendingSharp).then(() => {
        if (sharpFailures.length > 0) throw new Error(openBatchFailureMessage(sharpFailures));
      });
      // Register after Pass 1 finishes committing layers so user saves/exports/switches wait for full sharpness.
      registerPendingFullResolutionUpgrade(documentId, sharpAll);
      await sharpAll.catch(() => undefined);
    }
  } finally {
    for (const session of sessions) session.dispose();
  }

  const allFailures = [...failures, ...sharpFailures];
  if (!signal?.aborted && allFailures.length > 0 && findCollageDocument(documentId)) {
    const policy = sharpFailures.length > 0 ? operationNotificationPolicy(documentId, 'error') : OPEN_BATCH_NOTICE_POLICY;
    peekPublishedCanvasActions()?.showToast(openBatchFailureMessage(allFailures), 'error', undefined, undefined, policy);
  }
}
