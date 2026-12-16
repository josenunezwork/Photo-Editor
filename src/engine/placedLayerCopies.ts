import { Framebuffer } from './gl/framebuffer';
import type { GLTextureFormats } from './gl/context';
import type { FullscreenQuad } from './gl/quad';
import { SeparableResampler } from './gl/separableResample';
import type { Texture } from './gl/texture';

/** Copies past this are made again for each composite instead of kept; the picture is the same. */
const RETAINED_COPY_BYTES = 256 * 1024 * 1024;

interface PlacedCopy {
  readonly key: string;
  readonly source: Texture;
  readonly mask: Texture | null;
  readonly framebuffer: Framebuffer;
  composite: number;
}

/**
 * Averaged copies of layers that are drawn smaller than their pixels, one per layer, with the mask already counted
 * in the alpha. Every composite draws from them, so the screen and the export match.
 */
export class PlacedLayerCopies {
  private readonly copies = new Map<string, PlacedCopy>();
  private resampler: SeparableResampler | null = null;
  private composite = 0;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly quad: FullscreenQuad, private readonly formats: GLTextureFormats) {}

  /** A copy this composite has not used yet may make room for one it needs. */
  startComposite(): void { this.composite += 1; }

  /** `key` must change whenever the source or mask pixels do. Call `release` after the draw. */
  acquire(layerId: string, key: string, source: Texture, mask: Texture | null, size: { readonly width: number; readonly height: number }): { readonly texture: Texture; release(): void } {
    const { gl } = this;
    const kept = this.copies.get(layerId);
    const fits = kept && kept.framebuffer.texture.width === size.width && kept.framebuffer.texture.height === size.height;
    if (fits && kept.key === key && kept.source === source && kept.mask === mask) {
      kept.composite = this.composite;
      return { texture: kept.framebuffer.texture, release() {} };
    }
    // A stroke or a slider redraws the copy in place; only a new size allocates.
    if (fits) this.copies.delete(layerId); else this.invalidateLayer(layerId);
    let framebuffer = fits ? kept.framebuffer : null;
    try {
      this.resampler ??= new SeparableResampler(gl, this.quad, this.formats.type !== gl.UNSIGNED_BYTE);
      framebuffer ??= Framebuffer.create(gl, {
        ...size, internalFormat: this.formats.internalFormat, format: this.formats.format, type: this.formats.type,
        filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
      });
      this.resampler.draw({ source, mask, coverage: true, window: { x: 0, y: 0, width: source.width, height: source.height }, target: framebuffer.texture });
    } catch (error) {
      framebuffer?.destroy();
      throw error;
    }
    const drawn = framebuffer;
    if (!this.makeRoom(this.bytesOf(drawn))) return { texture: drawn.texture, release: () => drawn.destroy() };
    this.copies.set(layerId, { key, source, mask, framebuffer: drawn, composite: this.composite });
    return { texture: drawn.texture, release() {} };
  }

  private makeRoom(bytes: number): boolean {
    if (bytes > RETAINED_COPY_BYTES) return false;
    let retained = this.retainedBytes();
    const spare = [...this.copies].filter(([, copy]) => copy.composite < this.composite).sort(([, a], [, b]) => a.composite - b.composite);
    for (const [layerId, copy] of spare) {
      if (retained + bytes <= RETAINED_COPY_BYTES) break;
      retained -= this.bytesOf(copy.framebuffer);
      this.invalidateLayer(layerId);
    }
    return retained + bytes <= RETAINED_COPY_BYTES;
  }

  private bytesOf(framebuffer: Framebuffer): number {
    return framebuffer.texture.width * framebuffer.texture.height * (this.formats.type === this.gl.UNSIGNED_BYTE ? 4 : 8);
  }

  retainedBytes(): number {
    let bytes = 0;
    for (const { framebuffer } of this.copies.values()) bytes += this.bytesOf(framebuffer);
    return bytes;
  }

  invalidateLayer(layerId: string): void {
    this.copies.get(layerId)?.framebuffer.destroy();
    this.copies.delete(layerId);
  }

  clear(): void {
    for (const { framebuffer } of this.copies.values()) framebuffer.destroy();
    this.copies.clear();
  }

  dispose(): void {
    this.clear();
    this.resampler?.destroy();
    this.resampler = null;
  }
}
