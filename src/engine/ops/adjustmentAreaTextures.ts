import { Texture } from '@/engine/gl/texture';
import { adjustmentAreaBytes, composeHomography } from '@/model/AdjustmentArea';
import { resolveAdjustmentArea, type AdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { Homography } from '@/lib/homography';

/**
 * One R8 texture per adjustment area, uploaded once and only as large as the area itself. Changing the selection
 * makes no work here: a record never changes, so its texture never does either.
 */
export class AdjustmentAreaTextures {
  private readonly textures = new Map<string, Texture>();

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Null when the area's coverage is lost. */
  clip(area: AdjustmentArea): { readonly texture: Texture; readonly map: Homography } | null {
    const record = resolveAdjustmentArea(area);
    if (!record) return null;
    const { x, y, w, h } = record.bounds;
    let texture = this.textures.get(record.id);
    if (!texture) {
      const gl = this.gl;
      texture = new Texture(gl, {
        width: w,
        height: h,
        internalFormat: gl.R8,
        format: gl.RED,
        type: gl.UNSIGNED_BYTE,
        filter: gl.NEAREST,
        wrap: gl.CLAMP_TO_EDGE,
      });
      const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
      try {
        // Single-channel rows of odd width are not four-byte aligned.
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        texture.uploadPixels(adjustmentAreaBytes(record), gl.RED, gl.UNSIGNED_BYTE);
      } catch (error) {
        texture.destroy();
        throw error;
      } finally {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
      }
      this.textures.set(record.id, texture);
    }
    return { texture, map: composeHomography([1, 0, -x, 0, 1, -y, 0, 0, 1], area.map) };
  }

  /** Frees textures of areas the drawn document no longer uses. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const [id, texture] of this.textures) {
      if (ids.has(id)) continue;
      texture.destroy();
      this.textures.delete(id);
    }
  }

  dispose(): void {
    this.keepOnly(new Set());
  }
}
