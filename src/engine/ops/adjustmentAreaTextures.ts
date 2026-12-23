import { glWorkAccepted } from '@/engine/gl/glErrorPolicy';
import { Texture } from '@/engine/gl/texture';
import { adjustmentAreaBytes, composeHomography } from '@/model/AdjustmentArea';
import { resolveAdjustmentArea, type AdjustmentArea, type AdjustmentAreaRecord } from '@/model/adjustmentAreaRecords';
import type { Homography } from '@/lib/homography';

/** A picture that is read, saved or baked could not be drawn with every adjustment. */
export class AdjustmentAreaRefusedError extends Error {
  constructor() {
    super('This device is out of graphics memory, so the picture could not be drawn with all its adjustments. Close other documents, then try again.');
    this.name = 'AdjustmentAreaRefusedError';
  }
}

/**
 * One R8 texture per adjustment area, uploaded once and only as large as the area itself. Changing the selection
 * makes no work here: a record never changes, so its texture never does either.
 */
export class AdjustmentAreaTextures {
  private readonly textures = new Map<string, Texture>();
  private refused = false;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /**
   * Null when the area's coverage is lost, or when the graphics card refused its texture. A refused texture is not
   * kept, so the next draw uploads it again.
   */
  clip(area: AdjustmentArea): { readonly texture: Texture; readonly map: Homography } | null {
    const record = resolveAdjustmentArea(area);
    if (!record) return null;
    const { x, y } = record.bounds;
    let texture = this.textures.get(record.id) ?? null;
    if (!texture) {
      texture = this.upload(record);
      if (!texture) {
        this.refused = true;
        return null;
      }
      this.textures.set(record.id, texture);
    }
    return { texture, map: composeHomography([1, 0, -x, 0, 1, -y, 0, 0, 1], area.map) };
  }

  /** True while something drawn since the last {@link takeRefusal} lacks an adjustment, because its area was refused. */
  get drewWithout(): boolean {
    return this.refused;
  }

  /** True when a texture was refused since the last call: results drawn since then lack that adjustment. */
  takeRefusal(): boolean {
    const refused = this.refused;
    this.refused = false;
    return refused;
  }

  private upload(record: AdjustmentAreaRecord): Texture | null {
    const gl = this.gl;
    let texture: Texture | null = null;
    const accepted = glWorkAccepted(gl, () => {
      texture = new Texture(gl, {
        width: record.bounds.w,
        height: record.bounds.h,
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
      } finally {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
      }
    });
    // The callback assigns it, which the compiler cannot follow.
    const made = texture as Texture | null;
    if (accepted) return made;
    made?.destroy();
    return null;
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
