import { Framebuffer } from './framebuffer';
import { Program } from './program';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';

/** Only allocate/sample the display pyramid once one screen pixel spans more than 2 source texels. */
export const DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD = 2.0;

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
  private disposed = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly quad: FullscreenQuad,
    private readonly internalFormat: number,
    private readonly format: number,
    private readonly type: number,
    private readonly minEdge = DISPLAY_PYRAMID_MIN_EDGE,
  ) {}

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

    if (!keysMatch(this.cachedKey, key)) {
      this.releaseLevels();
      this.cachedKey = key;
    }

    if (this.levels.length < neededLevels) {
      if (!this.buildLevels(key.source, neededLevels)) {
        return null;
      }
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

  private buildLevels(baseTexture: Texture, neededLevels: number): boolean {
    const canQueryEnabled = typeof this.gl.isEnabled === 'function';
    const hadScissor = canQueryEnabled && this.gl.isEnabled(this.gl.SCISSOR_TEST);
    const hadBlend = canQueryEnabled && this.gl.isEnabled(this.gl.BLEND);

    if (hadScissor) {
      this.gl.disable(this.gl.SCISSOR_TEST);
    }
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

      while (this.levels.length < neededLevels) {
        const levelIndex = this.levels.length;
        const source = levelIndex === 0 ? baseTexture : this.levels[levelIndex - 1]!.texture;
        const nextSize = nextDisplayPyramidLevelSize(source.width, source.height);
        const target = Framebuffer.create(this.gl, {
          width: nextSize.width,
          height: nextSize.height,
          internalFormat: this.internalFormat,
          format: this.format,
          type: this.type,
          filter: this.gl.NEAREST,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
        try {
          target.bind();
          source.bind(0);
          this.program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.program.setUniform('uDstSize', [nextSize.width, nextSize.height]);
          this.program.setUniform('uPremultiplyInput', { kind: 'int', value: levelIndex === 0 ? 1 : 0 });
          this.quad.drawFullscreen(this.program);
        } catch (error) {
          target.destroy();
          throw error;
        }
        this.levels.push(target);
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
      }
    }
  }
}
