/**
 * Graphics/memory limit detection, EXIF-preserving photo preparation, off-thread project-photo loading,
 * and streaming transactional single-layer document creation for File ▸ Join into a Panorama….
 */

import { documentByteAdmissionCeilingBytes } from '@/lib/document/documentByteAdmission';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type {
  BuiltFullResPanorama,
  FullResStartInfo,
  FullResTileChunk,
  PanoramaWorkerClient,
} from '@/lib/panorama/panoramaWorkerClient';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import {
  encodePixelsToPngFile,
  openTransactionalNewDocument,
  preparePhotoFile,
  shortName,
  type PreparedPhotoFile,
} from './multiPhotoDocument';
import { PANORAMA_COPY as COPY } from './panoramaCopy';

export interface PanoramaDeviceLimits {
  readonly maxTextureSize: number;
  readonly maxOutputPixels: number;
}

let cachedWebGlMaxTextureSize: number | null = null;

/** Probes hardware WebGL2 MAX_TEXTURE_SIZE once when opening Panorama from Hub/Projects before the canvas boots. */
function probeWebGlMaxTextureSize(): number {
  if (cachedWebGlMaxTextureSize !== null) return cachedWebGlMaxTextureSize;
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(1, 1)
      : typeof globalThis.document !== 'undefined'
        ? globalThis.document.createElement('canvas')
        : null;
    const gl = canvas?.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl) {
      const raw = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      if (Number.isFinite(raw) && raw >= 2048) {
        cachedWebGlMaxTextureSize = Math.min(16384, raw);
        return cachedWebGlMaxTextureSize;
      }
    }
  } catch {
    // Non-WebGL test environment; fall back cleanly.
  }
  return 8192;
}

/** Reads the app's live graphics texture dimension limit and memory admission pixel limit for one RGBA16F layer. */
export function readPanoramaDeviceLimits(): PanoramaDeviceLimits {
  const bridge = useEditorStore.getState().resourceBridge;
  const detectedTex = bridge?.maxTextureSize ?? probeWebGlMaxTextureSize();
  const maxTextureSize = Math.max(2048, Math.min(16384, detectedTex));
  const ceilingBytes = documentByteAdmissionCeilingBytes();
  // One RGBA16F layer uses 8 bytes/px plus composite buffer overhead (~16 bytes/px total); reserve generous margin.
  const maxByMem = Math.floor((ceilingBytes * 0.45) / 16);
  const maxOutputPixels = Math.max(4_000_000, Math.min(64_000_000, maxByMem));
  return { maxTextureSize, maxOutputPixels };
}

/**
 * Normalizes any photo file off the main thread so `panorama.worker.ts` can read it with `createImageBitmap`,
 * preserving the original file's <= 256 KiB EXIF header whenever TIFF/HEIC/RAW transcoding runs.
 */
export async function preparePanoramaPhotoFile(file: File, signal: AbortSignal): Promise<PreparedPhotoFile> {
  return preparePhotoFile(file, signal, { captureExifHeader: true });
}

/**
 * Loads a photo file from a project document reference without blocking the main thread:
 * - Snapshots read their stored composite and encode to PNG in a worker (`encodeCancelableInWorker`).
 * - Linked handles / folder grants read through `readLinkedFile`.
 */
export async function loadProjectRefFileForPanorama(ref: LibraryDocumentRef, signal: AbortSignal): Promise<File | null> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (ref.source.kind === 'snapshot') {
    const composite = await loadProjectDocumentComposite(ref.source.tileDocumentId);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!composite) return null;
    const base = shortName(ref.title).replace(/[\\/:*?"<>|]+/gu, '_').trim() || 'photo';
    return encodePixelsToPngFile(composite, `${base}.png`, signal);
  }
  if (ref.source.kind === 'handle' || ref.source.kind === 'folder') {
    try {
      const read = await readLinkedFile(ref.source, {
        prompt: true,
        stillWanted: () => !signal.aborted,
      });
      return read.ok ? read.file : null;
    } catch {
      return null;
    }
  }
  return null;
}

const PANORAMA_DOCUMENT_MESSAGES = {
  rendererUnavailable: COPY.rendererUnavailable,
  tooLargeForGpu: COPY.tooLargeForGpu,
  memoryRefused: COPY.memoryRefused,
  installFailed: COPY.installFailed,
  openingStep: 'Opening panorama…',
} as const;

/**
 * Opens an already-assembled panorama buffer as a new single-layer document with transactional GPU upload
 * and complete rollback on Cancel, GPU refusal, or failure.
 */
export async function openPanoramaDocument(
  built: BuiltFullResPanorama,
  actions: CanvasActions,
  signal: AbortSignal,
  onProgress?: (fraction: number, step: string) => void,
): Promise<boolean> {
  const layer = createRasterLayer({
    name: 'Panorama',
    width: built.width,
    height: built.height,
  });
  const title = COPY.documentTitle(built.baseTitle || 'Wide');
  const nextDocument: EditorDocument = createDocument({
    name: title,
    width: built.width,
    height: built.height,
    layers: [layer],
    activeLayerId: layer.id,
  });

  return openTransactionalNewDocument({
    actions,
    signal,
    nextDocument,
    title,
    closeHubOnSuccess: true,
    onProgress,
    messages: PANORAMA_DOCUMENT_MESSAGES,
    install: async (bridge, registerLayer) => {
      onProgress?.(0.2, 'Uploading panorama…');
      const ok = bridge.installLayerPixelsCheckedAsync
        ? await bridge.installLayerPixelsCheckedAsync(layer, built.width, built.height, built.rgba, {
          signal,
          stripRows: 256,
          onProgress: (f) => onProgress?.(0.2 + f * 0.72, 'Uploading panorama…'),
        })
        : bridge.installLayerPixelsChecked?.(layer, built.width, built.height, built.rgba) === true;
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (!ok) throw new Error(COPY.installFailed);
      registerLayer(layer.id);
    },
  });
}

/**
 * Ensures the WebGL2 renderer is live so `maxTextureSize` is authoritative, then streams 512x512 tiles directly
 * from `panorama.worker.ts` onto the new GPU layer texture via `applyImageRegion` with zero monolithic CPU buffer
 * and full transactional rollback on Cancel, refusal, or failure.
 */
export async function buildAndOpenStreamingPanorama(options: {
  readonly client: PanoramaWorkerClient;
  readonly cropToRectangle: boolean;
  readonly horizonTiltDeg: number;
  readonly actions: CanvasActions;
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number, step: string) => void;
}): Promise<boolean> {
  const { actions, client, cropToRectangle, horizonTiltDeg, onProgress, signal } = options;
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  onProgress?.(0.03, 'Preparing canvas…');
  await actions.ensureRendererReady?.();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const limits = readPanoramaDeviceLimits();
  let startInfo: FullResStartInfo | null = null;
  let resolveStart!: (info: FullResStartInfo) => void;
  let rejectStart!: (error: Error) => void;
  const startPromise = new Promise<FullResStartInfo>((res, rej) => {
    resolveStart = res;
    rejectStart = rej;
  });

  let resolveStartDecision!: (proceed: boolean) => void;
  const startDecisionPromise = new Promise<boolean>((res) => {
    resolveStartDecision = res;
  });

  let tileSink: ((tile: FullResTileChunk) => void) | null = null;

  // Kick off the worker stream; it pauses after `full-res-start` until the transactional GPU layer is allocated.
  const streamPromise = client.buildFullResStreaming(
    {
      cropToRectangle,
      horizonTiltDeg,
      maxTextureSize: limits.maxTextureSize,
      maxOutputPixels: limits.maxOutputPixels,
    },
    {
      onStart: async (info) => {
        startInfo = info;
        resolveStart(info);
        return startDecisionPromise;
      },
      onTile: (tile) => {
        tileSink?.(tile);
      },
      onProgress: (p) => {
        onProgress?.(0.03 + p.fraction * 0.05, p.step);
      },
    },
    signal,
  );
  streamPromise.catch((error: unknown) => {
    if (!startInfo) {
      rejectStart(error instanceof Error ? error : new Error(COPY.installFailed));
    }
  });

  const info = await startPromise;
  const layer = createRasterLayer({
    name: 'Panorama',
    width: info.width,
    height: info.height,
  });
  const title = COPY.documentTitle(info.baseTitle || 'Wide');
  const nextDocument: EditorDocument = createDocument({
    name: title,
    width: info.width,
    height: info.height,
    layers: [layer],
    activeLayerId: layer.id,
  });

  let decided = false;
  const decide = (proceed: boolean) => {
    if (decided) return;
    decided = true;
    resolveStartDecision(proceed);
  };

  try {
    const opened = await openTransactionalNewDocument({
      actions,
      signal,
      nextDocument,
      title,
      closeHubOnSuccess: true,
      onProgress,
      messages: PANORAMA_DOCUMENT_MESSAGES,
      install: async (bridge, registerLayer) => {
        if (bridge.applyImageRegion) {
          bridge.createLayer(layer, [0, 0, 0, 0]);
          registerLayer(layer.id);
          tileSink = (tile) => {
            if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            const ok = bridge.applyImageRegion!(
              layer.id,
              'layer',
              layer.id,
              info.width,
              info.height,
              { x: tile.x, y: tile.y, w: tile.w, h: tile.h },
              tile.rgba,
              1,
              true,
            );
            if (!ok) throw new Error(COPY.installFailed);
            const frac = 0.08 + ((tile.tileIndex + 1) / Math.max(1, tile.tileCount)) * 0.88;
            onProgress?.(frac, `Blending tile ${(tile.tileIndex + 1).toString()} of ${tile.tileCount.toString()}…`);
          };
          decide(true);
          await streamPromise;
        } else {
          // Fallback for minimal non-streaming test bridges: assemble into one RGBA buffer and install checked.
          const assembled = new Uint8Array(info.width * info.height * 4);
          tileSink = (tile) => {
            for (let y = 0; y < tile.h; y += 1) {
              const srcOff = y * tile.w * 4;
              const dstOff = ((tile.y + y) * info.width + tile.x) * 4;
              assembled.set(tile.rgba.subarray(srcOff, srcOff + tile.w * 4), dstOff);
            }
            const frac = 0.08 + ((tile.tileIndex + 1) / Math.max(1, tile.tileCount)) * 0.65;
            onProgress?.(frac, `Blending tile ${(tile.tileIndex + 1).toString()} of ${tile.tileCount.toString()}…`);
          };
          decide(true);
          await streamPromise;
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const ok = bridge.installLayerPixelsCheckedAsync
            ? await bridge.installLayerPixelsCheckedAsync(layer, info.width, info.height, assembled, { signal, stripRows: 256 })
            : bridge.installLayerPixelsChecked?.(layer, info.width, info.height, assembled) === true;
          if (!ok) throw new Error(COPY.installFailed);
          registerLayer(layer.id);
        }
      },
    });
    if (!opened) {
      decide(false);
      await streamPromise.catch(() => undefined);
    }
    return opened;
  } catch (error) {
    decide(false);
    await streamPromise.catch(() => undefined);
    throw error;
  }
}
