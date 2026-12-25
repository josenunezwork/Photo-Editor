import type { PhotoPart } from './layerPhotoPart';

/**
 * The scissor of a composite. While only a part of the photo is drawn again (`replay`), draws into photo-sized pictures
 * keep to that part, and draws into a picture that holds another part of the photo keep to where the two overlap.
 */
export class DrawArea {
  private replayed = null as PhotoPart | null;
  private current = null as PhotoPart | null;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  private during<T>(area: PhotoPart | null, draw: () => T): T {
    const before = this.current;
    this.set(area);
    try { return draw(); } finally { this.set(before); }
  }

  private set(area: PhotoPart | null): void {
    const { gl } = this;
    this.current = area;
    if (!area) { gl.disable(gl.SCISSOR_TEST); return; }
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(area.x, area.y, area.width, area.height);
  }

  replay<T>(area: PhotoPart, draw: () => T): T {
    this.replayed = area;
    try { return this.during(area, draw); } finally { this.replayed = null; }
  }

  /** `draw` fills pictures that hold `part` of the photo; a pooled one may be larger, and stays as it is beyond the part. */
  within<T>(part: PhotoPart, draw: () => T): T {
    const only = this.replayed;
    const x = only ? Math.max(0, only.x - part.x) : 0, y = only ? Math.max(0, only.y - part.y) : 0;
    const right = only ? Math.min(part.width, only.x + only.width - part.x) : part.width;
    const top = only ? Math.min(part.height, only.y + only.height - part.y) : part.height;
    return this.during({ x, y, width: Math.max(0, right - x), height: Math.max(0, top - y) }, draw);
  }

  /** For pictures that outlive the frame, such as a style's coverage: they are always made whole. */
  everywhere<T>(draw: () => T): T {
    const { gl, current } = this;
    if (!gl.isEnabled(gl.SCISSOR_TEST)) return draw();
    this.set(null);
    try { return draw(); } finally {
      if (current) this.set(current); else gl.enable(gl.SCISSOR_TEST);
    }
  }

  /** Whether anything of `part` is drawn at all. */
  touches({ x, y, width, height }: PhotoPart): boolean {
    const only = this.replayed;
    return !only || (x < only.x + only.width && only.x < x + width && y < only.y + only.height && only.y < y + height);
  }
}
