import type { PixelBuffer } from '@/lib/export/exportFormats';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** Maximum swatch width/height (in device pixels) read back for the hover preview. */
export const MAX_CLONE_PREVIEW_SIZE = 256;

export type CloneCursorSwatchReader = (
  signal: AbortSignal,
) => PixelBuffer | null | Promise<PixelBuffer | null>;

/**
 * Caps the hover swatch readback to the on-screen brush diameter (at most 256 px),
 * never upsampling beyond the source-space brush diameter.
 */
export function cloneCursorPreviewResolution(
  sourceDiameter: number,
  screenRadius: number,
  dpr: number,
  maxSize = MAX_CLONE_PREVIEW_SIZE,
): number {
  const safeSource = Math.max(1, Math.floor(Number.isFinite(sourceDiameter) ? sourceDiameter : 1));
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const safeRadius = Number.isFinite(screenRadius) && screenRadius > 0 ? screenRadius : 0;
  const screenDiameter = Math.max(1, Math.ceil(safeRadius * 2 * safeDpr));
  const safeCap = Math.max(1, Math.floor(Number.isFinite(maxSize) ? maxSize : MAX_CLONE_PREVIEW_SIZE));
  return Math.max(1, Math.min(safeSource, screenDiameter, safeCap));
}

/**
 * How far the swatch turns to lie as the stroke will paint it: read from the layer's own pixels, it comes back square
 * to them and not to the photo. A swatch of all layers is read from the photo itself.
 */
function swatchRotation(): number {
  const { document, toolOptions } = useEditorStore.getState();
  return toolOptions.cloneSampleMerged ? 0 : activeLayerOf(document)?.rotation ?? 0;
}

function isPromiseLike(value: PixelBuffer | null | Promise<PixelBuffer | null>): value is Promise<PixelBuffer | null> {
  return value !== null && typeof (value as PromiseLike<PixelBuffer | null>).then === 'function';
}

/**
 * A display-only swatch; its canvas never supplies pixels to a document edit.
 * Reuses one offscreen canvas + ImageData across hover moves and coalesces async
 * PBO readbacks with latest-wins scheduling (at most one read in flight).
 */
export class CloneCursorPreview {
  private contextKey = '';
  private contextGeneration = 0;
  private completedKey = '';
  private requestedKey = '';
  private inFlight = false;
  private activeController = null as AbortController | null;
  private queuedRequest = null as { key: string; read: CloneCursorSwatchReader } | null;
  private canvas = null as HTMLCanvasElement | null;
  private canvasContext = null as CanvasRenderingContext2D | null;
  private imageData = null as ImageData | null;
  private imageDataWidth = 0;
  private imageDataHeight = 0;
  private hasSwatch = false;
  private dirty = false;

  /**
   * Returns true once after an async swatch upload completes so an idle overlay
   * rAF loop repaints the freshly arrived swatch even if the pointer stopped moving.
   */
  consumeDirty(): boolean {
    if (!this.dirty) return false;
    this.dirty = false;
    return true;
  }

  /**
   * Cancels any in-flight or queued read while preserving a still-valid displayed
   * swatch across benign overlay restarts or component unmount.
   */
  cancelPending(): void {
    if (!this.inFlight && !this.queuedRequest && !this.activeController) return;
    this.contextGeneration += 1;
    this.inFlight = false;
    this.queuedRequest = null;
    this.requestedKey = this.completedKey;
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  /**
   * Clears displayed pixels and aborts/drops any pending readback (for example
   * when switching tools or clearing the clone source). Keeps the offscreen
   * canvas allocation warm for subsequent hovers.
   */
  reset(): void {
    if (!this.hasSwatch && !this.inFlight && !this.queuedRequest && !this.activeController && !this.requestedKey && !this.completedKey && !this.dirty && !this.contextKey) {
      return;
    }
    this.invalidateContext('');
  }

  draw(
    context: CanvasRenderingContext2D,
    key: string,
    read: CloneCursorSwatchReader,
    x: number,
    y: number,
    radius: number,
    contextKey = '',
  ): void {
    if (contextKey !== this.contextKey) {
      this.invalidateContext(contextKey);
    }

    if (key !== this.requestedKey) {
      this.requestedKey = key;
      if (this.inFlight) {
        // Latest-wins coalescing: keep at most one PBO read in flight and draw
        // the last completed swatch until it resolves.
        this.queuedRequest = { key, read };
      } else {
        this.startRead(key, read);
      }
    }

    if (!this.hasSwatch || !this.canvas) return;
    context.save();
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.clip();
    context.globalAlpha = 0.85;
    context.translate(x, y);
    context.rotate(swatchRotation());
    context.drawImage(this.canvas, -radius, -radius, radius * 2, radius * 2);
    context.restore();
  }

  private invalidateContext(nextContextKey: string): void {
    this.contextKey = nextContextKey;
    this.contextGeneration += 1;
    this.completedKey = '';
    this.requestedKey = '';
    this.queuedRequest = null;
    this.inFlight = false;
    this.hasSwatch = false;
    this.dirty = false;
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  private startRead(key: string, read: CloneCursorSwatchReader): void {
    const generation = this.contextGeneration;
    const controller = new AbortController();
    this.activeController = controller;

    let result: PixelBuffer | null | Promise<PixelBuffer | null>;
    try {
      result = read(controller.signal);
    } catch {
      if (this.activeController === controller) this.activeController = null;
      return;
    }

    if (!isPromiseLike(result)) {
      if (this.activeController === controller) this.activeController = null;
      if (generation !== this.contextGeneration) return;
      if (result && this.uploadSwatch(result)) {
        this.completedKey = key;
      } else {
        this.hasSwatch = false;
        this.completedKey = '';
      }
      return;
    }

    this.inFlight = true;
    void result.then(
      (pixels) => {
        if (generation !== this.contextGeneration) return;
        this.inFlight = false;
        if (this.activeController === controller) this.activeController = null;

        if (pixels && this.uploadSwatch(pixels)) {
          this.completedKey = key;
          this.dirty = true;
        } else if (key === this.requestedKey) {
          this.hasSwatch = false;
          this.completedKey = '';
          this.dirty = true;
        }

        const next = this.queuedRequest;
        this.queuedRequest = null;
        if (next && next.key !== this.completedKey) {
          this.startRead(next.key, next.read);
        }
      },
      () => {
        if (generation !== this.contextGeneration) return;
        this.inFlight = false;
        if (this.activeController === controller) this.activeController = null;
        const next = this.queuedRequest;
        this.queuedRequest = null;
        if (next && next.key !== this.completedKey) {
          this.startRead(next.key, next.read);
        }
      },
    );
  }

  private uploadSwatch(pixels: PixelBuffer): boolean {
    const { width, height, data } = pixels;
    const expectedBytes = width * height * 4;
    if (width < 1 || height < 1 || data.byteLength < expectedBytes) {
      return false;
    }
    if (!this.canvas) {
      this.canvas = globalThis.document.createElement('canvas');
      this.canvasContext = this.canvas.getContext('2d');
    }
    const canvas = this.canvas;
    const swatch = this.canvasContext;
    if (!swatch) return false;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (!this.imageData || this.imageDataWidth !== width || this.imageDataHeight !== height) {
      this.imageData = new ImageData(new Uint8ClampedArray(expectedBytes), width, height);
      this.imageDataWidth = width;
      this.imageDataHeight = height;
    }
    this.imageData.data.set(data.byteLength === expectedBytes ? data : data.subarray(0, expectedBytes));
    swatch.putImageData(this.imageData, 0, 0);
    this.hasSwatch = true;
    return true;
  }
}
