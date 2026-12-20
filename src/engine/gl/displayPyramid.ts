import { Framebuffer } from './framebuffer';
import { Program } from './program';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';

/** Only allocate/sample the display pyramid once one screen pixel spans more than 2 source texels. */
export const DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD = 2.0;

/**
 * Footprints above this threshold (50 MP Fit ~7.1x, 100 MP Fit ~11.1x, 5%..2% zoom) pay back
 * pyramid build cost on the first frame. Moderate footprints in (2.0, 6.0] defer allocation
 * until a second present of the same composite so one-shot renders (e.g. Before/After comparison
 * snapshots or single settle frames) do not shade an unused pyramid.
 */
export const DISPLAY_PYRAMID_IMMEDIATE_FOOTPRINT_THRESHOLD = 6.0;

/** Stop halving once the longest level edge reaches 256 px (small enough that exact box taps are trivial). */
export const DISPLAY_PYRAMID_MIN_EDGE = 256;

const DISPLAY_PYRAMID_VERTEX_SHADER = `#version 300 es
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;

/**
 * Downsamples a linear-light RGBA texture by approximately 2x per level using an exact
 * continuous area-weighted box filter over `[cell * ratio, (cell + 1) * ratio]`.
 *
 * Level 0 -> 1 clamps inputs to `[0, 1]` and premultiplies `(rgb * a, a)` so transparent
 * cutout pixels contribute zero hidden RGB at every coarser level. Higher levels average
 * already-premultiplied texels directly. Using `floor(size / 2)` with exact fractional
 * box weights handles odd dimensions without darkening or shifting the right/bottom border.
 */
export const displayPyramidDownsampleFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uSource;
uniform vec2 uDstSize;
uniform int uPremultiplyInput;
out vec4 outColor;

void main() {
  ivec2 srcSize = textureSize(uSource, 0);
  ivec2 last = srcSize - 1;
  vec2 ratio = vec2(srcSize) / max(uDstSize, vec2(1.0));
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 lo = cell * ratio;
  vec2 hi = min((cell + vec2(1.0)) * ratio, vec2(srcSize));
  ivec2 from = max(ivec2(floor(lo)), ivec2(0));
  ivec2 to = min(ivec2(ceil(hi)) - 1, last);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int y = from.y; y <= to.y; y++) {
    float wy = min(hi.y, float(y + 1)) - max(lo.y, float(y));
    for (int x = from.x; x <= to.x; x++) {
      float wx = min(hi.x, float(x + 1)) - max(lo.x, float(x));
      float weight = wx * wy;
      vec4 texel = texelFetch(uSource, ivec2(x, y), 0);
      if (uPremultiplyInput == 1) {
        texel = clamp(texel, 0.0, 1.0);
        texel = vec4(texel.rgb * texel.a, texel.a);
      }
      sum += texel * weight;
      total += weight;
    }
  }
  outColor = total > 0.0 ? sum / total : vec4(0.0);
}`;

export interface DisplayPyramidKey {
  readonly source: Texture;
  readonly documentId: string;
  readonly revision: number;
  readonly contentGeneration: number;
  readonly storageMutationGeneration: number;
  readonly width: number;
  readonly height: number;
}

export interface DisplayPyramidRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface GlScissorRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Projects a GL bottom-up dirty rect `[x0, x1) × [y0, y1)` from `(srcW, srcH)` into `(dstW, dstH)`. */
export function projectDisplayPyramidDirtyRect(
  rect: GlScissorRect,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): GlScissorRect {
  return {
    x0: Math.max(0, Math.min(dstWidth - 1, Math.floor((rect.x0 * dstWidth) / srcWidth))),
    y0: Math.max(0, Math.min(dstHeight - 1, Math.floor((rect.y0 * dstHeight) / srcHeight))),
    x1: Math.max(1, Math.min(dstWidth, Math.ceil((rect.x1 * dstWidth) / srcWidth))),
    y1: Math.max(1, Math.min(dstHeight, Math.ceil((rect.y1 * dstHeight) / srcHeight))),
  };
}

/** Next halved level size; `floor(n / 2)` keeps UV-to-texel mapping shift-free under area-weighted box taps. */
export function nextDisplayPyramidLevelSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.floor(width / 2)),
    height: Math.max(1, Math.floor(height / 2)),
  };
}

/**
 * Returns how many halved levels are needed to bring `max(footprintX, footprintY)` within
 * {@link DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD}, stopping once `max(width, height) <= minEdge`.
 */
export function selectDisplayPyramidLevelCount(
  sourceWidth: number,
  sourceHeight: number,
  footprintX: number,
  footprintY: number,
  minEdge = DISPLAY_PYRAMID_MIN_EDGE,
): number {
  if (
    !Number.isFinite(footprintX)
    || !Number.isFinite(footprintY)
    || Math.max(footprintX, footprintY) <= DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD
    || Math.max(sourceWidth, sourceHeight) <= minEdge
  ) {
    return 0;
  }

  let width = sourceWidth;
  let height = sourceHeight;
  let levelFootprintX = footprintX;
  let levelFootprintY = footprintY;
  let levels = 0;

  while (
    Math.max(levelFootprintX, levelFootprintY) > DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD
    && Math.max(width, height) > minEdge
  ) {
    const next = nextDisplayPyramidLevelSize(width, height);
    if (next.width === width && next.height === height) {
      break;
    }
    width = next.width;
    height = next.height;
    levelFootprintX = footprintX * (width / sourceWidth);
    levelFootprintY = footprintY * (height / sourceHeight);
    levels += 1;
  }

  return levels;
}

/**
 * Exact CPU mirror of {@link displayPyramidDownsampleFragmentShader} for unit tests and
 * parity verification on odd dimensions and transparent cutout boundaries.
 */
export function downsamplePremultipliedBoxCpu(
  source: Float32Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
  premultiplyInput: boolean,
): Float32Array {
  const out = new Float32Array(dstWidth * dstHeight * 4);
  const ratioX = srcWidth / Math.max(1, dstWidth);
  const ratioY = srcHeight / Math.max(1, dstHeight);
  const lastX = srcWidth - 1;
  const lastY = srcHeight - 1;

  for (let dstY = 0; dstY < dstHeight; dstY += 1) {
    const loY = dstY * ratioY;
    const hiY = Math.min((dstY + 1) * ratioY, srcHeight);
    const fromY = Math.max(0, Math.floor(loY));
    const toY = Math.min(lastY, Math.ceil(hiY) - 1);

    for (let dstX = 0; dstX < dstWidth; dstX += 1) {
      const loX = dstX * ratioX;
      const hiX = Math.min((dstX + 1) * ratioX, srcWidth);
      const fromX = Math.max(0, Math.floor(loX));
      const toX = Math.min(lastX, Math.ceil(hiX) - 1);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let total = 0;

      for (let y = fromY; y <= toY; y += 1) {
        const wy = Math.min(hiY, y + 1) - Math.max(loY, y);
        for (let x = fromX; x <= toX; x += 1) {
          const wx = Math.min(hiX, x + 1) - Math.max(loX, x);
          const weight = wx * wy;
          const offset = (y * srcWidth + x) * 4;
          let r = source[offset] ?? 0;
          let g = source[offset + 1] ?? 0;
          let b = source[offset + 2] ?? 0;
          let a = source[offset + 3] ?? 0;
          if (premultiplyInput) {
            r = Math.min(1, Math.max(0, r));
            g = Math.min(1, Math.max(0, g));
            b = Math.min(1, Math.max(0, b));
            a = Math.min(1, Math.max(0, a));
            r *= a;
            g *= a;
            b *= a;
          }
          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          sumA += a * weight;
          total += weight;
        }
      }

      const dstOffset = (dstY * dstWidth + dstX) * 4;
      if (total > 0) {
        out[dstOffset] = sumR / total;
        out[dstOffset + 1] = sumG / total;
        out[dstOffset + 2] = sumB / total;
        out[dstOffset + 3] = sumA / total;
      }
    }
  }

  return out;
}

function keysMatch(a: DisplayPyramidKey | null, b: DisplayPyramidKey): boolean {
  return a !== null
    && a.source === b.source
    && a.documentId === b.documentId
    && a.revision === b.revision
    && a.contentGeneration === b.contentGeneration
    && a.storageMutationGeneration === b.storageMutationGeneration
    && a.width === b.width
    && a.height === b.height;
}

/**
 * Lazy cached premultiplied-alpha linear-light pyramid for zoomed-out canvas presentation.
 *
 * Levels are built only up to the depth needed by the current screen footprint and reused
 * across pan/zoom frames until the source texture, revision, or content generation changes.
 */
export class DisplayPyramid {
  private program: Program | null = null;
  private levels: Framebuffer[] = [];
  private cachedKey: DisplayPyramidKey | null = null;
  private deferredKey: DisplayPyramidKey | null = null;
  private pendingDirtyRect: GlScissorRect | null = null;
  private dirtyContentGeneration = -1;
  private needsFullRebuild = false;
  private disposed = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly quad: FullscreenQuad,
    private readonly internalFormat: number,
    private readonly format: number,
    private readonly type: number,
    private readonly minEdge = DISPLAY_PYRAMID_MIN_EDGE,
  ) {}

  /**
   * Records a top-down document-space region that was incrementally updated in `source`,
   * allowing the next zoomed-out present to update cached pyramid levels under a tight GL scissor
   * instead of reallocating or re-shading full-frame pyramid levels during paint/Liquify drags.
   */
  noteDirtyRegion(
    source: Texture,
    docRect: DisplayPyramidRect,
    docWidth: number,
    docHeight: number,
    contentGeneration: number,
  ): void {
    if (
      this.disposed
      || this.needsFullRebuild
      || !this.cachedKey
      || this.levels.length === 0
      || this.cachedKey.source !== source
      || this.cachedKey.width !== docWidth
      || this.cachedKey.height !== docHeight
    ) {
      return;
    }
    const x0 = Math.max(0, Math.min(docWidth, Math.floor(docRect.x)));
    const x1 = Math.max(x0, Math.min(docWidth, Math.ceil(docRect.x + docRect.w)));
    const topY0 = Math.max(0, Math.min(docHeight, Math.floor(docRect.y)));
    const topY1 = Math.max(topY0, Math.min(docHeight, Math.ceil(docRect.y + docRect.h)));
    const y0 = docHeight - topY1;
    const y1 = docHeight - topY0;
    if (x1 <= x0 || y1 <= y0) {
      return;
    }
    this.pendingDirtyRect = this.pendingDirtyRect
      ? {
          x0: Math.min(this.pendingDirtyRect.x0, x0),
          y0: Math.min(this.pendingDirtyRect.y0, y0),
          x1: Math.max(this.pendingDirtyRect.x1, x1),
          y1: Math.max(this.pendingDirtyRect.y1, y1),
        }
      : { x0, y0, x1, y1 };
    this.dirtyContentGeneration = contentGeneration;
  }

  /** Marks cached levels for a full redraw on the next zoomed-out present without freeing FBOs. */
  markFullDirty(): void {
    this.pendingDirtyRect = null;
    this.dirtyContentGeneration = -1;
    this.deferredKey = null;
    this.needsFullRebuild = true;
  }

  /** Releases cached levels when the tracked source texture itself is mutated or disposed outside composite(). */
  invalidateSource(source: Texture): void {
    if (this.cachedKey?.source === source) {
      this.releaseLevels();
    }
  }

  resolve(key: DisplayPyramidKey, footprintX: number, footprintY: number): Texture | null {
    if (this.disposed || this.gl.isContextLost()) {
      return null;
    }

    const neededLevels = selectDisplayPyramidLevelCount(
      key.width,
      key.height,
      footprintX,
      footprintY,
      this.minEdge,
    );
    if (neededLevels === 0) {
      return null;
    }

    const exactHit = keysMatch(this.cachedKey, key) && !this.pendingDirtyRect && !this.needsFullRebuild;
    if (exactHit) {
      if (this.levels.length < neededLevels && !this.buildLevels(key.source, this.levels.length, neededLevels, null)) {
        return null;
      }
      return this.levels[neededLevels - 1]?.texture ?? null;
    }

    const canIncrementalUpdate = this.cachedKey !== null
      && this.levels.length > 0
      && this.pendingDirtyRect !== null
      && !this.needsFullRebuild
      && this.dirtyContentGeneration === key.contentGeneration
      && this.cachedKey.source === key.source
      && this.cachedKey.documentId === key.documentId
      && this.cachedKey.revision === key.revision
      && this.cachedKey.storageMutationGeneration === key.storageMutationGeneration
      && this.cachedKey.width === key.width
      && this.cachedKey.height === key.height;

    if (canIncrementalUpdate) {
      const dirty = this.pendingDirtyRect!;
      const existingCount = this.levels.length;
      if (!this.buildLevels(key.source, 0, existingCount, dirty)) {
        return null;
      }
      if (existingCount < neededLevels && !this.buildLevels(key.source, existingCount, neededLevels, null)) {
        return null;
      }
      this.cachedKey = key;
      this.pendingDirtyRect = null;
      this.dirtyContentGeneration = -1;
      return this.levels[neededLevels - 1]?.texture ?? null;
    }

    // Full rebuild: reuse existing level FBOs in-place when dimensions match so edits never
    // trigger unnecessary texImage2D / checkFramebufferStatus stalls.
    const sameDimensions = this.cachedKey !== null
      && this.cachedKey.width === key.width
      && this.cachedKey.height === key.height
      && this.levels.length > 0;
    const shouldBuildNow = Math.max(footprintX, footprintY) > DISPLAY_PYRAMID_IMMEDIATE_FOOTPRINT_THRESHOLD
      || sameDimensions
      || keysMatch(this.deferredKey, key);
    if (!sameDimensions) {
      this.releaseLevels();
    } else {
      while (this.levels.length > neededLevels) {
        this.levels.pop()!.destroy();
      }
    }

    if (!shouldBuildNow) {
      this.deferredKey = key;
      return null;
    }

    this.deferredKey = null;
    this.cachedKey = key;
    this.pendingDirtyRect = null;
    this.dirtyContentGeneration = -1;
    this.needsFullRebuild = false;

    if (!this.buildLevels(key.source, 0, neededLevels, null)) {
      return null;
    }

    return this.levels[neededLevels - 1]?.texture ?? null;
  }

  get levelCount(): number {
    return this.levels.length;
  }

  retainedBytes(): number {
    if (this.disposed || this.levels.length === 0) {
      return 0;
    }
    const pixelBytes = this.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    let total = 0;
    for (const level of this.levels) {
      total += level.texture.width * level.texture.height * pixelBytes;
    }
    return total;
  }

  releaseLevels(): void {
    for (const level of this.levels) {
      level.destroy();
    }
    this.levels = [];
    this.cachedKey = null;
    this.deferredKey = null;
    this.pendingDirtyRect = null;
    this.dirtyContentGeneration = -1;
    this.needsFullRebuild = false;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.releaseLevels();
    this.program?.destroy();
    this.program = null;
  }

  private buildLevels(
    baseTexture: Texture,
    startIndex: number,
    endCount: number,
    dirtyBaseRect: GlScissorRect | null,
  ): boolean {
    const canQueryEnabled = typeof this.gl.isEnabled === 'function';
    const hadScissor = canQueryEnabled && this.gl.isEnabled(this.gl.SCISSOR_TEST);
    const hadBlend = canQueryEnabled && this.gl.isEnabled(this.gl.BLEND);
    const savedScissor = hadScissor && typeof this.gl.getParameter === 'function'
      ? (this.gl.getParameter(this.gl.SCISSOR_BOX) as Int32Array | null)
      : null;

    if (hadBlend) {
      this.gl.disable(this.gl.BLEND);
    }

    try {
      this.program ??= new Program(
        this.gl,
        DISPLAY_PYRAMID_VERTEX_SHADER,
        displayPyramidDownsampleFragmentShader,
        'display-pyramid-downsample',
      );
      this.program.use();

      let currentDirty = dirtyBaseRect;
      for (let levelIndex = startIndex; levelIndex < endCount; levelIndex += 1) {
        const source = levelIndex === 0 ? baseTexture : this.levels[levelIndex - 1]!.texture;
        const nextSize = nextDisplayPyramidLevelSize(source.width, source.height);
        let target = this.levels[levelIndex];
        let created = false;
        if (!target || target.texture.width !== nextSize.width || target.texture.height !== nextSize.height) {
          target?.destroy();
          target = Framebuffer.create(this.gl, {
            width: nextSize.width,
            height: nextSize.height,
            internalFormat: this.internalFormat,
            format: this.format,
            type: this.type,
            filter: this.gl.NEAREST,
            wrap: this.gl.CLAMP_TO_EDGE,
          });
          created = true;
        }
        try {
          target.bind();
          if (currentDirty && !created) {
            currentDirty = projectDisplayPyramidDirtyRect(
              currentDirty,
              source.width,
              source.height,
              nextSize.width,
              nextSize.height,
            );
            this.gl.enable(this.gl.SCISSOR_TEST);
            this.gl.scissor(
              currentDirty.x0,
              currentDirty.y0,
              currentDirty.x1 - currentDirty.x0,
              currentDirty.y1 - currentDirty.y0,
            );
          } else {
            this.gl.disable(this.gl.SCISSOR_TEST);
            currentDirty = null;
          }
          source.bind(0);
          this.program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.program.setUniform('uDstSize', [nextSize.width, nextSize.height]);
          this.program.setUniform('uPremultiplyInput', { kind: 'int', value: levelIndex === 0 ? 1 : 0 });
          this.quad.drawFullscreen(this.program);
        } catch (error) {
          if (created) {
            target.destroy();
          }
          throw error;
        }
        if (levelIndex < this.levels.length) {
          this.levels[levelIndex] = target;
        } else {
          this.levels.push(target);
        }
      }

      return true;
    } catch {
      this.releaseLevels();
      return false;
    } finally {
      if (hadBlend) {
        this.gl.enable(this.gl.BLEND);
      }
      if (hadScissor) {
        this.gl.enable(this.gl.SCISSOR_TEST);
        if (savedScissor && typeof this.gl.scissor === 'function') {
          this.gl.scissor(savedScissor[0]!, savedScissor[1]!, savedScissor[2]!, savedScissor[3]!);
        }
      } else {
        this.gl.disable(this.gl.SCISSOR_TEST);
      }
    }
  }
}
