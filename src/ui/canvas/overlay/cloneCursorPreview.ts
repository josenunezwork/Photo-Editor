import type { PixelBuffer } from '@/lib/export/encode';

/** A display-only swatch; its canvas never supplies pixels to a document edit. */
export class CloneCursorPreview {
  private key = '';
  private canvas: HTMLCanvasElement | null = null;

  draw(context: CanvasRenderingContext2D, key: string, read: () => PixelBuffer | null, x: number, y: number, radius: number): void {
    if (key !== this.key) {
      this.key = key;
      this.canvas = null;
      const pixels = read();
      if (pixels) {
        const canvas = globalThis.document.createElement('canvas');
        canvas.width = pixels.width;
        canvas.height = pixels.height;
        const swatch = canvas.getContext('2d');
        if (swatch) {
          swatch.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
          this.canvas = canvas;
        }
      }
    }
    if (!this.canvas) return;
    context.save();
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.clip();
    context.globalAlpha = 0.85;
    context.drawImage(this.canvas, x - radius, y - radius, radius * 2, radius * 2);
    context.restore();
  }
}
