import type { Texture } from './texture';

/** What the photo is shown with while its cut-out is mended. It changes the screen only, never the document. */
export interface CutoutMendView {
  /** How much of each photo pixel is kept, top row first. */
  readonly mask: {
    readonly width: number;
    readonly height: number;
    readonly data: Float32Array;
    /** What changed since the last call. */
    readonly takeDirty: () => { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
  };
  /** What stands behind the kept part: a linear color, `null` for clear, or the mask tint over the whole photo. */
  readonly backdrop: readonly [number, number, number] | null | 'tint';
}

/** The present shader's `uMaskView` for it: the mask tint, over a color, or over clear. */
export function cutoutMendViewMode({ backdrop }: CutoutMendView): number {
  return backdrop === 'tint' ? 3 : backdrop ? 4 : 5;
}

/** The texture that follows a cut-out being mended: whole once, then only what a stroke changed. */
export class CutoutMendMask {
  private texture: Texture | null = null;
  private shown: CutoutMendView['mask'] | null = null;

  /** Takes the texture class from the renderer, so this file loads without the renderer's own. */
  constructor(private readonly gl: WebGL2RenderingContext, private readonly TextureClass: typeof Texture) {}

  /** The texture, brought up to `mask`. It binds texture unit 0. */
  follow(mask: CutoutMendView['mask']): Texture {
    const { gl } = this;
    const dirty = mask.takeDirty();
    if (!this.texture || this.shown !== mask) {
      this.release();
      this.texture = new this.TextureClass(gl, {
        width: mask.width, height: mask.height, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
      });
      this.shown = mask;
      this.upload(this.texture, mask, { x: 0, y: 0, w: mask.width, h: mask.height });
    } else if (dirty) this.upload(this.texture, mask, dirty);
    return this.texture;
  }

  release(): void {
    this.texture?.destroy();
    this.texture = null;
    this.shown = null;
  }

  private upload(texture: Texture, { data, width }: CutoutMendView['mask'], { x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
    const bytes = new Uint8Array(w * h);
    for (let row = 0; row < h; row += 1) {
      const from = (y + row) * width + x;
      for (let column = 0; column < w; column += 1) bytes[row * w + column] = Math.round(data[from + column]! * 255);
    }
    this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
    try { texture.uploadSubPixels(x, y, w, h, bytes); } finally { this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 4); }
  }
}
