import { isTiffSignature } from '@/lib/image/openableImageFile';
import { documentTextureLimitError, textureLimitError } from '@/lib/platform/gpuTextureLimits';
import { OpeningCancelled, type OpeningWait } from '@/lib/platform/openingWait';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import { isLayeredFormat } from '@/ui/canvas/canvasFileRouting';
import type { LifecycleOpenOptions, OpenProjectRuntimeOptions, OpenPublicationEffect } from './documentIoContracts';

export function deferOpenPublication(options: LifecycleOpenOptions | OpenProjectRuntimeOptions, effect: OpenPublicationEffect): void {
  (options.deferPublication ?? ((immediate) => immediate()))(effect);
}

/**
 * The Photoshop layers of a layered TIFF for File > Open, drop and recents, or `null` to open the flat
 * image. A non-TIFF costs a 4-byte read and never loads the layer reader. The layers are used only when
 * the reader keeps them (they composite to the TIFF's first image, no lossy warning, a sound group
 * chain) and the document and every layer fit `maxTextureSize`, which the flat path would otherwise resize to.
 */
export async function readEditorLayeredTiff(file: File, maxTextureSize: number): Promise<ParsedPhotoshopDocument | null> {
  try {
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
    const { readTiffPhotoshopLayersFromFile } = await import('@/lib/image/tiffLayers');
    // The flat path's document name (open.ts `documentNameFromFile`), so both opens title the tab alike.
    const layered = await readTiffPhotoshopLayersFromFile(file, file.name.replace(/\.[^.]+$/, '') || 'Imported image');
    if (!layered) return null;
    // Every layer counts, visible or hidden: the layered open refuses any that exceeds the limit,
    // where the flat path would have opened the file.
    const { document, layerAssets, maskAssets } = layered.parsed;
    if (documentTextureLimitError(document, maxTextureSize)) return null;
    for (const asset of [...Object.values(layerAssets), ...Object.values(maskAssets)]) {
      if (textureLimitError(asset, maxTextureSize)) return null;
    }
    return layered.parsed;
  } catch {
    // An unreadable file (or a failed reader chunk) is the flat path's to report, exactly as before.
    return null;
  }
}

/** Whether the editor opens `file` as layers. Decoded like a photo it comes out as one flat picture, or not at all. */
export async function opensAsLayers(file: File, maxTextureSize = Number.POSITIVE_INFINITY): Promise<boolean> {
  return isLayeredFormat(file) || await readEditorLayeredTiff(file, maxTextureSize) !== null;
}

export function flushOpenPublicationEffects(effects: readonly OpenPublicationEffect[]): void {
  for (const effect of effects) {
    try {
      effect();
    } catch {
      // Publication succeeded; best-effort Recents or toast observers cannot undo it.
    }
  }
}

/** Waits up to 30 s for a tab change or Ask variant to finish; the caller still checks what it finds. */
export async function waitForDocumentIdle(tabIsBusy: () => boolean): Promise<boolean> {
  const busy = () => tabIsBusy() || useEditorStore.getState().automationDocumentIsolationActive;
  for (let tries = 0; tries < 600 && busy(); tries += 1) {
    await new Promise<void>((done) => { setTimeout(done, 50); });
  }
  return !busy();
}

/** `work`, or a rejection as soon as the person cancels; `release` then frees what the late answer brings. */
export function raceReleasing<T>(wait: OpeningWait | undefined, work: Promise<T>, release: (late: T) => void): Promise<T> {
  if (!wait) return work;
  return wait.race(work).catch((error: unknown) => {
    if (wait.signal.aborted) void work.then(release, () => undefined);
    throw error;
  });
}

/** Openings the person cancelled. Their decoders may still answer, after the tab they were for has gone. */
export const cancelledOpenings = new WeakSet<DocumentTransitionToken>();

/**
 * Call before anything a late answer could reach outside its own new layers: the published document, the selection
 * texture, and above all `disposeAll`, which would take the pixels of the photo the person went back to.
 */
export function refuseCancelledOpening(token: DocumentTransitionToken | undefined): void {
  if (token && cancelledOpenings.has(token)) throw new OpeningCancelled();
}
