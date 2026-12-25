import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { FboPool } from './gl/fboPool';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { Texture } from './gl/texture';
import { styleBlurSigma, styledPhotoPart } from './layerPhotoPart';
import { OpExecutor } from './ops/executor';
import { fullscreenVertexShader } from './shaders/common';

// The pictures of a style hold only the part of the photo it can change, from `uPartOrigin` on, while `vUv` and every
// offset go on counting over the whole photo: so each number below is, bit for bit, what it is on a photo-sized picture.
// `sampleAt` rounds as the graphics card's NEAREST does, also for a sample exactly between two pixels, which
// coordinates counted within the part would round otherwise. On the whole photo the card itself does it, faster.
const stylePartGLSL = `
uniform vec2 uPhotoSize;
uniform vec2 uPartOrigin;
uniform int uWholePhoto;
vec4 sampleAt(sampler2D part, vec2 uv) {
  ivec2 texel = ivec2(floor(uv * uPhotoSize)) - ivec2(uPartOrigin);
  return texelFetch(part, clamp(texel, ivec2(0), textureSize(part, 0) - 1), 0);
}
`;

/** A shader body that samples both ways; asking once a pixel, not once a sample, keeps photo-sized layers as fast as they were. */
const onWholePhotoOrPart = (body: (sample: string) => string) => `if (uWholePhoto == 1) {${body('texture')}} else {${body('sampleAt')}}`;

const styleAlphaFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uOffset;
out vec4 outColor;
${stylePartGLSL}
void main() {
  vec2 uv = vUv - uOffset;
  float a = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : sampleAt(uSource, uv).a;
  outColor = vec4(0.0, 0.0, 0.0, a);
}
`;

// Composite a flat-colored style (using uStyle's red or alpha channel as coverage) over the backdrop, Normal/src-over.
const styleOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uStyle;
uniform sampler2D uClipBase;
uniform vec3 uColor;
uniform float uOpacity;
uniform int uHasClipBase;
uniform int uStyleRedChannel;
out vec4 outColor;
void main() {
  vec4 base = texelFetch(uBase, ivec2(gl_FragCoord.xy), 0);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  vec4 styleSample = texelFetch(uStyle, ivec2(gl_FragCoord.xy), 0);
  float styleCov = (uStyleRedChannel == 1) ? styleSample.r : styleSample.a;
  float a = clamp(styleCov * uOpacity * clipBase, 0.0, 1.0);
  float outA = a + base.a * (1.0 - a);
  vec3 outRgb = (outA > 1e-6) ? (uColor * a + base.rgb * base.a * (1.0 - a)) / outA : vec3(0.0);
  outColor = vec4(outRgb, outA);
}
`;

// Stroke pass 1 (exact Euclidean distance, separable): per pixel, the vertical distance in whole pixels to the
// nearest shape pixel (alpha >= 0.5) in .r and to the nearest non-shape pixel in .g, as n / 255; 255 = none
// within uRadius. Pixels beyond the document count as neither.
const styleStrokeColumnFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSource;
uniform vec2 uPhotoSize;
uniform vec2 uPartOrigin;
uniform int uRadius;
out vec4 outColor;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  int last = textureSize(uSource, 0).y - 1;
  int below = here.y + int(uPartOrigin.y);
  int above = int(uPhotoSize.y) - 1 - below;
  float nearIn = 255.0;
  float nearOut = 255.0;
  for (int k = 0; k <= 250; k++) {
    if (k > uRadius || (nearIn < 255.0 && nearOut < 255.0)) break;
    float fk = float(k);
    float aUp = k <= above ? texelFetch(uSource, ivec2(here.x, min(here.y + k, last)), 0).a : -1.0;
    float aDown = k <= below ? texelFetch(uSource, ivec2(here.x, max(here.y - k, 0)), 0).a : -1.0;
    if (nearIn == 255.0 && (aUp >= 0.5 || aDown >= 0.5)) nearIn = fk;
    if (nearOut == 255.0 && ((aUp >= 0.0 && aUp < 0.5) || (aDown >= 0.0 && aDown < 0.5))) nearOut = fk;
  }
  outColor = vec4(nearIn / 255.0, nearOut / 255.0, 0.0, 1.0);
}
`;

// Stroke pass 2: combine the column distances horizontally into the Euclidean distance to the shape edge, then
// cover a band of uWidth px (Center: uWidth / 2 on each side), anti-aliased by the fractional distance.
// Writes coverage to both .r (for R8 cache targets) and .a (for RGBA pool fallback targets).
const styleStrokeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uColumns;
uniform vec2 uPhotoSize;
uniform vec2 uPartOrigin;
uniform float uWidth;
uniform int uPlacement;
uniform int uRadius;
out vec4 outColor;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int last = textureSize(uColumns, 0).x - 1;
  int left = at.x + int(uPartOrigin.x);
  int right = int(uPhotoSize.x) - 1 - left;
  float here = texelFetch(uSource, at, 0).a;
  float bestIn = 1e9;
  float bestOut = 1e9;
  for (int k = -min(uRadius, left); k <= min(uRadius, right); k++) {
    float fk = float(k);
    vec2 column = floor(texelFetch(uColumns, ivec2(clamp(at.x + k, 0, last), at.y), 0).rg * 255.0 + 0.5);
    if (column.r < 255.0) bestIn = min(bestIn, fk * fk + column.r * column.r);
    if (column.g < 255.0) bestOut = min(bestOut, fk * fk + column.g * column.g);
  }
  float reach = (uPlacement == 2) ? uWidth * 0.5 : uWidth;
  float outsideCov = (1.0 - here) * clamp(reach + 1.0 - sqrt(bestIn), 0.0, 1.0);
  float insideCov = here * clamp(reach + 1.0 - sqrt(bestOut), 0.0, 1.0);
  float cov = 0.0;
  if (uPlacement == 0) cov = insideCov;
  else if (uPlacement == 1) cov = outsideCov;
  else cov = insideCov + outsideCov;
  float c = clamp(cov, 0.0, 1.0);
  outColor = vec4(c, 0.0, 0.0, c);
}
`;

// Color/gradient overlay alpha & blur-to-R8 pack: extracts uSource.a into both .r (R8 cache) and .a (RGBA fallback).
const styleOverlayAlphaFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;
void main() {
  float a = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0).a;
  outColor = vec4(a, 0.0, 0.0, a);
}
`;

// Inner shadow: coverage inside the shape where the alpha (sampled toward the light) has receded.
const styleInnerShadowFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform vec2 uOffset;
uniform float uSize;
out vec4 outColor;
${stylePartGLSL}
void main() {
  float a = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0).a;
  float s = 0.0;
  ${onWholePhotoOrPart((sample) => `
  for (int i = 0; i < 8; i++) {
    float ang = float(i) / 8.0 * TAU;
    vec2 d = uOffset + vec2(cos(ang), sin(ang)) * uTexel * uSize;
    s += ${sample}(uSource, vUv + d).a;
  }
  `)}
  s /= 8.0;
  float c = clamp(a - s, 0.0, 1.0);
  outColor = vec4(c, 0.0, 0.0, c);
}
`;

// Inner glow: coverage inside the shape near any edge (a ring neighbour falls outside the alpha).
const styleInnerGlowFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSize;
out vec4 outColor;
${stylePartGLSL}
void main() {
  float a = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0).a;
  float mn = 1.0;
  ${onWholePhotoOrPart((sample) => `
  for (int i = 0; i < 12; i++) {
    float ang = float(i) / 12.0 * TAU;
    mn = min(mn, ${sample}(uSource, vUv + vec2(cos(ang), sin(ang)) * uTexel * uSize).a);
  }
  `)}
  float c = clamp(a * (1.0 - mn), 0.0, 1.0);
  outColor = vec4(c, 0.0, 0.0, c);
}
`;

// Bevel & Emboss: estimate a faux surface normal from the alpha gradient over a `size` window, light it
// with a directional light, and pack highlight (toward light) into .r and shadow (away) into .g, clipped to
// the shape interior (inner bevel). .a carries the shape alpha for reference.
const styleBevelFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSize;
uniform float uDepth;
uniform vec2 uLight;
out vec4 outColor;
${stylePartGLSL}
void main() {
  float a = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0).a;
  vec2 s = uTexel * max(0.5, uSize);
  float aL, aR, aT, aB;
  ${onWholePhotoOrPart((sample) => `
  aL = ${sample}(uSource, vUv + vec2(-s.x, 0.0)).a;
  aR = ${sample}(uSource, vUv + vec2(s.x, 0.0)).a;
  aT = ${sample}(uSource, vUv + vec2(0.0, -s.y)).a;
  aB = ${sample}(uSource, vUv + vec2(0.0, s.y)).a;
  `)}
  vec2 grad = vec2(aR - aL, aB - aT);
  float mag = length(grad);
  float hi = 0.0;
  float sh = 0.0;
  if (mag > 0.001) {
    vec2 n = grad / mag;
    float lit = -dot(n, uLight);
    float edge = clamp(mag, 0.0, 1.0) * max(0.0, uDepth);
    hi = clamp(lit, 0.0, 1.0) * edge * a;
    sh = clamp(-lit, 0.0, 1.0) * edge * a;
  }
  outColor = vec4(hi, sh, 0.0, a);
}
`;

// Bevel composite: highlight (screen toward uHi) then shadow (multiply toward uSh) over the base, weighted by
// the packed bevel map and overall opacity. Output alpha is the base alpha (bevel adds no coverage).
const styleBevelOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBevel;
uniform sampler2D uClipBase;
uniform vec3 uHi;
uniform vec3 uSh;
uniform float uOpacity;
uniform int uHasClipBase;
out vec4 outColor;
void main() {
  vec4 base = texelFetch(uBase, ivec2(gl_FragCoord.xy), 0);
  vec4 bev = texelFetch(uBevel, ivec2(gl_FragCoord.xy), 0);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  float op = clamp(uOpacity * clipBase, 0.0, 1.0);
  float hi = clamp(bev.r, 0.0, 1.0) * op;
  float sh = clamp(bev.g, 0.0, 1.0) * op;
  vec3 c = base.rgb;
  vec3 screened = 1.0 - (1.0 - c) * (1.0 - uHi);
  c = mix(c, screened, hi);
  vec3 multiplied = c * uSh;
  c = mix(c, multiplied, sh);
  outColor = vec4(c, base.a);
}
`;

// Gradient overlay: fill the layer alpha with a linear gradient (linear-RGB colors), composited src-over.
// The gradient spans (min u, min v, span u, span v): the layer's visible pixels from uVisibleBounds (texels, GL rows)
// when given and not empty, otherwise uBoundsUv; so the whole gradient shows inside the visible shape.
const styleGradientOverFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uStyle;
uniform sampler2D uClipBase;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform float uAngle;
uniform float uOpacity;
uniform int uHasClipBase;
uniform int uStyleRedChannel;
uniform vec4 uBoundsUv;
uniform highp usampler2D uVisibleBounds;
uniform int uHasVisibleBounds;
uniform vec2 uPhotoSize;
uniform vec2 uPartOrigin;
out vec4 outColor;
void main() {
  vec4 base = texelFetch(uBase, ivec2(gl_FragCoord.xy), 0);
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  vec4 styleSample = texelFetch(uStyle, ivec2(gl_FragCoord.xy), 0);
  float styleCov = (uStyleRedChannel == 1) ? styleSample.r : styleSample.a;
  float a = clamp(styleCov * uOpacity * clipBase, 0.0, 1.0);
  float rad = radians(uAngle);
  vec2 dir = vec2(cos(rad), sin(rad));
  vec4 boundsUv = uBoundsUv;
  if (uHasVisibleBounds == 1) {
    uvec4 box = texelFetch(uVisibleBounds, ivec2(0), 0);
    if (box.z > box.x && box.w > box.y) {
      boundsUv = vec4((uPartOrigin + vec2(box.xy)) / uPhotoSize, vec2(box.zw - box.xy) / uPhotoSize);
    }
  }
  vec2 localUv = (vUv - boundsUv.xy) / boundsUv.zw;
  float t = clamp(dot(localUv - 0.5, dir) + 0.5, 0.0, 1.0);
  vec3 col = mix(uColor1, uColor2, t);
  float outA = a + base.a * (1.0 - a);
  vec3 outRgb = (outA > 1e-6) ? (col * a + base.rgb * base.a * (1.0 - a)) / outA : vec3(0.0);
  outColor = vec4(outRgb, outA);
}
`;

// Visible bounds for Gradient Overlay, kept on the GPU (no readback). Each RGBA16UI texel holds (min x, min y,
// max x + 1, max y + 1) of covered texels; empty is (65535, 65535, 0, 0). The first pass reads coverage (alpha
// above zero: 0.5/255, so R8 and float coverage agree) 8 x 8 texels per output texel; later passes fold 16 x 16
// boxes until one texel is left. Each pass reads each input texel once, so the cost is bounded by the texture
// size, and the result is exact integer texels.
const BOUNDS_BLOCK = 8;
const BOUNDS_FOLD = 16;
const styleBoundsBlockFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform int uRedChannel;
uniform int uSourceWidth;
uniform int uSourceHeight;
out uvec4 outBounds;
void main() {
  // Strided, not blocked: texel (i, j) of this output reads source (x + i * stride.x, y + j * stride.y), so
  // neighbouring fragments read neighbouring texels on every step. Clamped reads past the right/top edge revisit
  // the last real texel, which cannot change the box.
  ivec2 cell = ivec2(gl_FragCoord.xy);
  ivec2 size = ivec2(uSourceWidth, uSourceHeight);
  ivec2 stride = (size + ${BOUNDS_BLOCK} - 1) / ${BOUNDS_BLOCK};
  ivec2 last = size - 1;
  uvec4 box = uvec4(65535u, 65535u, 0u, 0u);
  for (int j = 0; j < ${BOUNDS_BLOCK}; ++j) {
    for (int i = 0; i < ${BOUNDS_BLOCK}; ++i) {
      ivec2 p = min(cell + ivec2(i, j) * stride, last);
      vec4 s = texelFetch(uSource, p, 0);
      float coverage = (uRedChannel == 1) ? s.r : s.a;
      if (coverage > 0.5 / 255.0) box = uvec4(min(box.xy, uvec2(p)), max(box.zw, uvec2(p + 1)));
    }
  }
  outBounds = box;
}
`;

const styleBoundsFoldFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D uBoxes;
uniform int uSourceWidth;
uniform int uSourceHeight;
out uvec4 outBounds;
void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * ${BOUNDS_FOLD};
  uvec4 box = uvec4(65535u, 65535u, 0u, 0u);
  for (int j = 0; j < ${BOUNDS_FOLD}; ++j) {
    int y = origin.y + j;
    if (y >= uSourceHeight) break;
    for (int i = 0; i < ${BOUNDS_FOLD}; ++i) {
      int x = origin.x + i;
      if (x >= uSourceWidth) break;
      uvec4 part = texelFetch(uBoxes, ivec2(x, y), 0);
      box = uvec4(min(box.xy, part.xy), max(box.zw, part.zw));
    }
  }
  outBounds = box;
}
`;

// Cuts the backdrop's part out for the style passes (`uTakeOut`), and at the end puts the styled part back. Each of the
// `uCovers` styles laid over the backdrop also changes it where it does not cover it: a clear pixel loses its colour, and
// a half-clear one is multiplied by its opacity and divided again, which graphics cards that store half floats rounded
// down make one step darker. Outside the part the same sum is done (`uNone` is 0; written as a constant the compiler
// would cancel the sum), rounded down between two styles as such a card does (`uHalfFloats`), so a layer's style leaves
// the pixels a photo-sized picture left. The layer's own opacity fades the finished stack once.
const stylePartOnPhotoFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uBackdrop;
uniform sampler2D uStyled;
uniform vec2 uPartOrigin;
uniform float uOpacity;
uniform int uTakeOut;
uniform int uCovers;
uniform int uHalfFloats;
uniform float uNone;
out vec4 outColor;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  ivec2 origin = ivec2(uPartOrigin);
  if (uTakeOut == 1) {
    outColor = texelFetch(uBackdrop, here + origin, 0);
    return;
  }
  vec4 backdrop = texelFetch(uBackdrop, here, 0);
  ivec2 inPart = here - origin;
  vec4 styled = backdrop;
  if (all(greaterThanEqual(inPart, ivec2(0))) && all(lessThan(inPart, textureSize(uStyled, 0)))) {
    styled = texelFetch(uStyled, inPart, 0);
  } else {
    for (int i = 0; i < uCovers; i++) {
      float outA = uNone + backdrop.a * (1.0 - uNone);
      styled.rgb = (outA > 1e-6) ? (vec3(uNone) + styled.rgb * backdrop.a * (1.0 - uNone)) / outA : vec3(0.0);
      if (uHalfFloats == 1 && (i < uCovers - 1 || uOpacity < 1.0)) {
        styled.rgb = uintBitsToFloat(floatBitsToUint(styled.rgb) & uvec3(0xFFFFE000u));
      }
    }
  }
  if (uOpacity >= 1.0 || all(equal(backdrop, styled))) {
    outColor = styled;
    return;
  }
  vec4 faded = mix(vec4(backdrop.rgb * backdrop.a, backdrop.a), vec4(styled.rgb * styled.a, styled.a), uOpacity);
  outColor = faded.a > 0.0 ? vec4(faded.rgb / faded.a, faded.a) : vec4(0.0);
}
`;

/** Default VRAM cap for cached layer-style coverage textures (128 MiB). */
export const DEFAULT_MAX_STYLE_CACHE_BYTES = 128 * 1024 * 1024;

export interface LayerStyleRenderContext {
  readonly sourceRevision?: number | string;
  readonly maskTexture?: Texture | null;
  readonly effectsKey?: string;
  readonly exactSpatialOps?: boolean;
}

interface StyleCacheFormatSpec {
  readonly internalFormat: number;
  readonly format: number;
  readonly type: number;
  readonly bytesPerPixel: number;
  readonly useRedChannel: boolean;
}

interface CachedStyleEntry {
  readonly layerId: string;
  readonly slotKey: string;
  fullKey: string;
  readonly framebuffer: Framebuffer;
  readonly width: number;
  readonly height: number;
  readonly internalFormat: number;
  readonly bytes: number;
  readonly useRedChannel: boolean;
}

interface CachedGradientBounds {
  readonly layerId: string;
  fullKey: string;
  /** 1 x 1 RGBA16UI: (min x, min y, max x + 1, max y + 1) of the visible texels, GL rows. */
  readonly box: Framebuffer;
}

/** The size and place of every picture the styles of one layer are made in; `x` and `y` count from the bottom left. */
interface StylePart {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly photo: { readonly width: number; readonly height: number };
}

function wholePhoto({ width, height }: StylePart['photo']): StylePart {
  return { x: 0, y: 0, width, height, photo: { width, height } };
}

function isWholePhoto({ width, height, photo }: StylePart): boolean {
  return width === photo.width && height === photo.height;
}

type DrawTarget = Pick<Framebuffer, 'bind'>;

interface ResolvedStyleCoverage {
  readonly texture: Texture;
  readonly pooled: Framebuffer | null;
  readonly useRedChannel: boolean;
}

/** Owns layer-style shaders, passes, cached coverage textures, and pooled intermediate resources. */
export class LayerStyleRenderer {
  private readonly styleAlphaProgram: Program;
  private readonly styleOverProgram: Program;
  private readonly styleStrokeProgram: Program;
  private readonly styleStrokeColumnProgram: Program;
  private readonly styleOverlayAlphaProgram: Program;
  private readonly styleGradientOverProgram: Program;
  private readonly styleInnerShadowProgram: Program;
  private readonly styleInnerGlowProgram: Program;
  private readonly styleBevelProgram: Program;
  private readonly styleBevelOverProgram: Program;
  private readonly stylePartOnPhotoProgram: Program;
  private readonly boundsBlockProgram: Program;
  private readonly boundsFoldProgram: Program;
  /** Shared RGBA16UI fold targets for the current document size (every level but the last 1 x 1). */
  private boundsLevels = null as { width: number; height: number; levels: Framebuffer[] } | null;
  /** Empty 1 x 1 RGBA16UI bound when a gradient has no visible-bounds box, so the usampler is always valid. */
  private noVisibleBounds = null as Framebuffer | null;
  /** Bounds measurements run (for tests and profiling). */
  visibleBoundsMeasurements = 0;
  private readonly maxCacheBytes: number;
  private readonly styleCache = new Map<string, CachedStyleEntry>();
  private readonly gradientBoundsCache = new Map<string, CachedGradientBounds>();
  private readonly layerSlotKeys = new Map<string, Set<string>>();
  private readonly textureHandleIds = new WeakMap<WebGLTexture, number>();
  private nextTextureHandleId = 1;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly pool: FboPool,
    private readonly quad: FullscreenQuad,
    private readonly ops: OpExecutor,
    private readonly drawTextureLayer: (
      base: Framebuffer,
      target: DrawTarget,
      layerTexture: Texture,
      layer: Layer,
      document: Document,
      layerIsDocument: boolean,
      clipBase: Texture | null,
    ) => boolean,
    _copyTexture?: (source: Texture, destination: Texture) => void,
    maxCacheBytes = DEFAULT_MAX_STYLE_CACHE_BYTES,
  ) {
    this.maxCacheBytes = Math.max(0, maxCacheBytes);
    this.styleAlphaProgram = new Program(gl, fullscreenVertexShader, styleAlphaFragmentShader);
    this.styleOverProgram = new Program(gl, fullscreenVertexShader, styleOverFragmentShader);
    this.styleStrokeProgram = new Program(gl, fullscreenVertexShader, styleStrokeFragmentShader);
    this.styleStrokeColumnProgram = new Program(gl, fullscreenVertexShader, styleStrokeColumnFragmentShader);
    this.styleOverlayAlphaProgram = new Program(gl, fullscreenVertexShader, styleOverlayAlphaFragmentShader);
    this.styleGradientOverProgram = new Program(gl, fullscreenVertexShader, styleGradientOverFragmentShader);
    this.styleInnerShadowProgram = new Program(gl, fullscreenVertexShader, styleInnerShadowFragmentShader);
    this.styleInnerGlowProgram = new Program(gl, fullscreenVertexShader, styleInnerGlowFragmentShader);
    this.styleBevelProgram = new Program(gl, fullscreenVertexShader, styleBevelFragmentShader);
    this.styleBevelOverProgram = new Program(gl, fullscreenVertexShader, styleBevelOverFragmentShader);
    this.stylePartOnPhotoProgram = new Program(gl, fullscreenVertexShader, stylePartOnPhotoFragmentShader);
    this.boundsBlockProgram = new Program(gl, fullscreenVertexShader, styleBoundsBlockFragmentShader);
    this.boundsFoldProgram = new Program(gl, fullscreenVertexShader, styleBoundsFoldFragmentShader);
  }

  /** Retained VRAM currently held by cached style coverage textures, in bytes. */
  retainedBytes(): number {
    let bytes = 0;
    for (const entry of this.styleCache.values()) {
      bytes += entry.bytes;
    }
    return bytes;
  }

  /**
   * Destroys and evicts every cached style coverage texture for `layerId`. O(1) when uncached. A `contentEdit` keeps
   * each Gradient Overlay box target and only marks it stale, so the next measurement reuses it instead of allocating.
   */
  invalidateLayer(layerId: string, contentEdit = false): void {
    for (const [slotKey, bounds] of this.gradientBoundsCache) {
      if (bounds.layerId !== layerId) continue;
      if (contentEdit) {
        bounds.fullKey = '';
      } else {
        this.gradientBoundsCache.delete(slotKey);
        bounds.box.destroy();
      }
    }
    const slotKeys = this.layerSlotKeys.get(layerId);
    if (!slotKeys) return;
    for (const slotKey of slotKeys) {
      const entry = this.styleCache.get(slotKey);
      if (entry) {
        this.styleCache.delete(slotKey);
        entry.framebuffer.destroy();
      }
    }
    this.layerSlotKeys.delete(layerId);
  }

  /** Destroys and evicts every cached style coverage texture across all layers. */
  invalidateAll(): void {
    for (const entry of this.styleCache.values()) {
      entry.framebuffer.destroy();
    }
    this.styleCache.clear();
    this.layerSlotKeys.clear();
    for (const bounds of this.gradientBoundsCache.values()) bounds.box.destroy();
    this.gradientBoundsCache.clear();
    this.releaseBoundsLevels();
    this.noVisibleBounds?.destroy();
    this.noVisibleBounds = null;
  }

  dispose(): void {
    this.invalidateAll();
    this.styleAlphaProgram.destroy();
    this.styleOverProgram.destroy();
    this.styleStrokeProgram.destroy();
    this.styleStrokeColumnProgram.destroy();
    this.styleOverlayAlphaProgram.destroy();
    this.styleGradientOverProgram.destroy();
    this.styleInnerShadowProgram.destroy();
    this.styleInnerGlowProgram.destroy();
    this.styleBevelProgram.destroy();
    this.styleBevelOverProgram.destroy();
    this.stylePartOnPhotoProgram.destroy();
    this.boundsBlockProgram.destroy();
    this.boundsFoldProgram.destroy();
  }

  private styleColorLinear(hex: string): [number, number, number] {
    const match = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    const value = match ? parseInt(match[1], 16) : 0;
    const toLinear = (channel: number) => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return [toLinear((value >> 16) & 255), toLinear((value >> 8) & 255), toLinear(value & 255)];
  }

  /** `target` for passes whose `vUv` counts over the whole photo, while it keeps only its part of it. */
  private onPart(target: Framebuffer, part: StylePart): DrawTarget {
    if (isWholePhoto(part)) return target;
    const { x, y, photo } = part;
    return {
      bind: () => {
        target.bind();
        this.gl.viewport(-x, -y, photo.width, photo.height);
      },
    };
  }

  private usePartProgram(program: Program, part: StylePart): void {
    const { x, y, photo } = part;
    program.use();
    program.setUniform('uWholePhoto', { kind: 'int', value: isWholePhoto(part) ? 1 : 0 });
    program.setUniform('uPhotoSize', [photo.width, photo.height]);
    program.setUniform('uPartOrigin', [x, y]);
  }

  private buildShadowOrGlow(effected: Texture, part: StylePart, style: Layer['styles'][number]): Framebuffer {
    const { width, height, photo } = part;
    const isShadow = style.type === 'drop-shadow';
    const distance = isShadow ? Number(style.params.distance ?? 8) : 0;
    const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
    const offsetAlpha = this.pool.acquire(width, height);

    try {
      this.onPart(offsetAlpha, part).bind();
      this.usePartProgram(this.styleAlphaProgram, part);
      effected.bind(0);
      this.styleAlphaProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleAlphaProgram.setUniform('uOffset', [(Math.cos(rad) * distance) / photo.width, (-Math.sin(rad) * distance) / photo.height]);
      this.quad.drawFullscreen(this.styleAlphaProgram);
      return this.ops.blurTexture(offsetAlpha.texture, width, height, styleBlurSigma(style), photo);
    } finally {
      this.pool.release(offsetAlpha);
    }
  }

  private renderStrokeOrOverlayInto(
    target: Framebuffer,
    effected: Texture,
    part: StylePart,
    style: Layer['styles'][number],
  ): void {
    const texel: [number, number] = [1 / part.photo.width, 1 / part.photo.height];
    const onPart = this.onPart(target, part);
    onPart.bind();

    if (style.type === 'stroke') {
      const placement = String(style.params.placement ?? 'outside');
      const strokeWidth = Math.max(1, Number(style.params.width ?? 3));
      // Search reach in whole pixels; 250 keeps every distance storable as n / 255 in 8-bit targets.
      const radius = Math.min(250, Math.ceil(placement === 'center' ? strokeWidth / 2 : strokeWidth));
      const columns = this.pool.acquire(part.width, part.height);
      try {
        this.onPart(columns, part).bind();
        this.usePartProgram(this.styleStrokeColumnProgram, part);
        effected.bind(0);
        this.styleStrokeColumnProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.styleStrokeColumnProgram.setUniform('uRadius', { kind: 'int', value: radius });
        this.quad.drawFullscreen(this.styleStrokeColumnProgram);
        onPart.bind();
        this.usePartProgram(this.styleStrokeProgram, part);
        effected.bind(0);
        columns.texture.bind(1);
        this.styleStrokeProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.styleStrokeProgram.setUniform('uColumns', { kind: 'sampler2D', value: 1 });
        this.styleStrokeProgram.setUniform('uWidth', strokeWidth);
        this.styleStrokeProgram.setUniform('uPlacement', { kind: 'int', value: placement === 'inside' ? 0 : placement === 'center' ? 2 : 1 });
        this.styleStrokeProgram.setUniform('uRadius', { kind: 'int', value: radius });
        this.quad.drawFullscreen(this.styleStrokeProgram);
      } finally {
        this.pool.release(columns);
      }
    } else if (style.type === 'inner-shadow') {
      const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
      const distance = Number(style.params.distance ?? 8);
      this.usePartProgram(this.styleInnerShadowProgram, part);
      effected.bind(0);
      this.styleInnerShadowProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleInnerShadowProgram.setUniform('uTexel', texel);
      this.styleInnerShadowProgram.setUniform('uOffset', [Math.cos(rad) * distance / part.photo.width, -Math.sin(rad) * distance / part.photo.height]);
      this.styleInnerShadowProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 6)));
      this.quad.drawFullscreen(this.styleInnerShadowProgram);
    } else if (style.type === 'inner-glow') {
      this.usePartProgram(this.styleInnerGlowProgram, part);
      effected.bind(0);
      this.styleInnerGlowProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleInnerGlowProgram.setUniform('uTexel', texel);
      this.styleInnerGlowProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 14)));
      this.quad.drawFullscreen(this.styleInnerGlowProgram);
    } else if (style.type === 'bevel-emboss') {
      const rad = (Number(style.params.angle ?? 135) * Math.PI) / 180;
      this.usePartProgram(this.styleBevelProgram, part);
      effected.bind(0);
      this.styleBevelProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.styleBevelProgram.setUniform('uTexel', texel);
      this.styleBevelProgram.setUniform('uSize', Math.max(0.5, Number(style.params.size ?? 8)));
      this.styleBevelProgram.setUniform('uDepth', Math.max(0, Number(style.params.depth ?? 1)));
      this.styleBevelProgram.setUniform('uLight', [Math.cos(rad), -Math.sin(rad)]);
      this.quad.drawFullscreen(this.styleBevelProgram);
    } else {
      this.styleOverlayAlphaProgram.use();
      effected.bind(0);
      this.styleOverlayAlphaProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.styleOverlayAlphaProgram);
    }
  }

  private buildStrokeOrOverlay(effected: Texture, part: StylePart, style: Layer['styles'][number]): Framebuffer {
    const target = this.pool.acquire(part.width, part.height);
    try {
      this.renderStrokeOrOverlayInto(target, effected, part, style);
      return target;
    } catch (error) {
      this.pool.release(target);
      throw error;
    }
  }

  private packAlphaToTarget(source: Texture, target: Framebuffer): void {
    target.bind();
    this.styleOverlayAlphaProgram.use();
    source.bind(0);
    this.styleOverlayAlphaProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.styleOverlayAlphaProgram);
  }

  private compositeGradientOver(
    base: Framebuffer,
    target: DrawTarget,
    styleAlpha: Texture,
    color1: [number, number, number],
    color2: [number, number, number],
    angle: number,
    opacity: number,
    clipBase: Texture | null,
    useRedChannel = false,
    boundsUv: [number, number, number, number] = [0, 0, 1, 1],
    visibleBounds: Texture | null = null,
    part = wholePhoto(styleAlpha),
  ): void {
    const gl = this.gl;
    const boundsTexture = visibleBounds ?? this.emptyVisibleBounds().texture;
    gl.activeTexture(gl.TEXTURE3);
    const previousUnit3 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    try {
      target.bind();
      this.usePartProgram(this.styleGradientOverProgram, part);
      base.texture.bind(0);
      styleAlpha.bind(1);
      this.styleGradientOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      this.styleGradientOverProgram.setUniform('uStyle', { kind: 'sampler2D', value: 1 });
      this.styleGradientOverProgram.setUniform('uColor1', color1);
      this.styleGradientOverProgram.setUniform('uColor2', color2);
      this.styleGradientOverProgram.setUniform('uAngle', angle);
      this.styleGradientOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));
      this.styleGradientOverProgram.setUniform('uStyleRedChannel', { kind: 'int', value: useRedChannel ? 1 : 0 });
      this.styleGradientOverProgram.setUniform('uBoundsUv', boundsUv);
      boundsTexture.bind(3);
      this.styleGradientOverProgram.setUniform('uVisibleBounds', { kind: 'sampler2D', value: 3 });
      this.styleGradientOverProgram.setUniform('uHasVisibleBounds', { kind: 'int', value: visibleBounds ? 1 : 0 });

      if (clipBase) {
        clipBase.bind(2);
        this.styleGradientOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
        this.styleGradientOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
      } else {
        this.styleGradientOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
        this.styleGradientOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
      }

      this.quad.drawFullscreen(this.styleGradientOverProgram);
    } finally {
      // The RGBA16UI box would fail any float sampler later pointed at unit 3 without rebinding it, even after a throw.
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, previousUnit3);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  /**
   * The layer's visible-pixel box (coverage alpha above zero, after the mask) as a 1 x 1 RGBA16UI texture that the
   * gradient shader reads, so nothing is read back to the CPU. Cached per style slot under the coverage cache's key
   * (content revision, mask, box, effects): angle, colour and opacity edits reuse it; exact renders re-measure.
   */
  private visibleBoundsTexture(
    layerId: string,
    slotKey: string,
    fullKey: string,
    coverage: ResolvedStyleCoverage,
    width: number,
    height: number,
    exactSpatialOps: boolean,
  ): Texture {
    let cached = this.gradientBoundsCache.get(slotKey);
    if (!exactSpatialOps && cached && cached.fullKey === fullKey) return cached.box.texture;
    if (!cached) {
      cached = { layerId, fullKey: '', box: this.createBoundsTarget(1, 1) };
      this.gradientBoundsCache.set(slotKey, cached);
    }
    cached.fullKey = '';
    this.measureVisibleBounds(cached.box, coverage.texture, coverage.useRedChannel, width, height);
    cached.fullKey = exactSpatialOps ? '' : fullKey;
    return cached.box.texture;
  }

  /**
   * The box of a layer source's pixels with any opacity, read back as (min x, min y, max x, max y) in GL rows; null
   * when every pixel is clear. Only one texel is read back. The caller saves GL state.
   */
  readVisibleBounds(source: Texture): readonly [number, number, number, number] | null {
    const gl = this.gl;
    const box = this.createBoundsTarget(1, 1);
    try {
      this.measureVisibleBounds(box, source, false, source.width, source.height);
      box.bind();
      const read = new Uint32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, read);
      const [x0, y0, x1, y1] = read as unknown as [number, number, number, number];
      return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
    } finally {
      box.destroy();
    }
  }

  private createBoundsTarget(width: number, height: number): Framebuffer {
    const gl = this.gl;
    return Framebuffer.create(gl, {
      width,
      height,
      internalFormat: gl.RGBA16UI,
      format: gl.RGBA_INTEGER,
      type: gl.UNSIGNED_SHORT,
      filter: gl.NEAREST,
      wrap: gl.CLAMP_TO_EDGE,
    });
  }

  private emptyVisibleBounds(): Framebuffer {
    this.noVisibleBounds ??= this.createBoundsTarget(1, 1);
    return this.noVisibleBounds;
  }

  private releaseBoundsLevels(): void {
    for (const level of this.boundsLevels?.levels ?? []) level.destroy();
    this.boundsLevels = null;
  }

  /** Fold targets for a width x height source: ceil(/8), then ceil(/16) per level, down to (not including) 1 x 1. */
  private foldLevels(width: number, height: number): Framebuffer[] {
    if (this.boundsLevels?.width === width && this.boundsLevels.height === height) return this.boundsLevels.levels;
    this.releaseBoundsLevels();
    const levels: Framebuffer[] = [];
    let levelWidth = Math.ceil(width / BOUNDS_BLOCK);
    let levelHeight = Math.ceil(height / BOUNDS_BLOCK);
    while (levelWidth > 1 || levelHeight > 1) {
      levels.push(this.createBoundsTarget(levelWidth, levelHeight));
      levelWidth = Math.ceil(levelWidth / BOUNDS_FOLD);
      levelHeight = Math.ceil(levelHeight / BOUNDS_FOLD);
    }
    this.boundsLevels = { width, height, levels };
    return levels;
  }

  /** Writes the exact visible box of `coverage` into the 1 x 1 `box` target, on the GPU. */
  private measureVisibleBounds(box: Framebuffer, coverage: Texture, useRedChannel: boolean, width: number, height: number): void {
    this.visibleBoundsMeasurements += 1;
    const levels = this.foldLevels(width, height);
    const targets = [...levels, box];
    targets[0]!.bind();
    this.boundsBlockProgram.use();
    coverage.bind(0);
    this.boundsBlockProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.boundsBlockProgram.setUniform('uRedChannel', { kind: 'int', value: useRedChannel ? 1 : 0 });
    this.boundsBlockProgram.setUniform('uSourceWidth', { kind: 'int', value: width });
    this.boundsBlockProgram.setUniform('uSourceHeight', { kind: 'int', value: height });
    this.quad.drawFullscreen(this.boundsBlockProgram);
    for (let index = 1; index < targets.length; index += 1) {
      const source = targets[index - 1]!.texture;
      targets[index]!.bind();
      this.boundsFoldProgram.use();
      source.bind(0);
      this.boundsFoldProgram.setUniform('uBoxes', { kind: 'sampler2D', value: 0 });
      this.boundsFoldProgram.setUniform('uSourceWidth', { kind: 'int', value: source.width });
      this.boundsFoldProgram.setUniform('uSourceHeight', { kind: 'int', value: source.height });
      this.quad.drawFullscreen(this.boundsFoldProgram);
    }
  }

  private compositeBevelOver(
    base: Framebuffer,
    target: DrawTarget,
    bevel: Texture,
    highlight: [number, number, number],
    shadow: [number, number, number],
    opacity: number,
    clipBase: Texture | null,
  ): void {
    target.bind();
    this.styleBevelOverProgram.use();
    base.texture.bind(0);
    bevel.bind(1);
    this.styleBevelOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.styleBevelOverProgram.setUniform('uBevel', { kind: 'sampler2D', value: 1 });
    this.styleBevelOverProgram.setUniform('uHi', highlight);
    this.styleBevelOverProgram.setUniform('uSh', shadow);
    this.styleBevelOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));

    if (clipBase) {
      clipBase.bind(2);
      this.styleBevelOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
      this.styleBevelOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.styleBevelOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.styleBevelOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.styleBevelOverProgram);
  }

  private compositeStyleOver(
    base: Framebuffer,
    target: DrawTarget,
    styleAlpha: Texture,
    color: [number, number, number],
    opacity: number,
    clipBase: Texture | null,
    useRedChannel = false,
  ): void {
    target.bind();
    this.styleOverProgram.use();
    base.texture.bind(0);
    styleAlpha.bind(1);
    this.styleOverProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.styleOverProgram.setUniform('uStyle', { kind: 'sampler2D', value: 1 });
    this.styleOverProgram.setUniform('uColor', color);
    this.styleOverProgram.setUniform('uOpacity', Math.min(1, Math.max(0, opacity)));
    this.styleOverProgram.setUniform('uStyleRedChannel', { kind: 'int', value: useRedChannel ? 1 : 0 });

    if (clipBase) {
      clipBase.bind(2);
      this.styleOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
      this.styleOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.styleOverProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.styleOverProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    this.quad.drawFullscreen(this.styleOverProgram);
  }

  private buildDocumentAlignedStyleSource(effected: Texture, layer: Layer, document: Document, part = wholePhoto(document)): Framebuffer {
    let transparent: Framebuffer | null = null;
    let aligned: Framebuffer | null = null;
    try {
      transparent = this.pool.acquire(part.width, part.height);
      aligned = this.pool.acquire(part.width, part.height);
      transparent.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      const sourceLayer: Layer = {
        ...layer,
        adjustmentScope: 'backdrop',
        blendMode: 'normal',
        // This draw lands on a framebuffer that was just cleared to transparent, so every texel's
        // backdrop reads (0,0,0). A non-default Underlying-Layer band would test against that black
        // and annihilate the style source. Blend If belongs to the final composite, not here.
        blendIf: undefined,
        clipToBelow: false,
        effects: [],
        opacity: 1,
        styles: [],
      };
      this.drawTextureLayer(transparent, this.onPart(aligned, part), effected, sourceLayer, document, false, null);
      // Transfer the aligned lease to render(); its finally owns the returned
      // source, while this finally continues to own only transparent.
      const result = aligned;
      aligned = null;
      return result;
    } finally {
      if (aligned) this.pool.release(aligned);
      if (transparent) this.pool.release(transparent);
    }
  }

  private textureHandleId(texture: Texture | null | undefined): number {
    if (!texture) return 0;
    let id = this.textureHandleIds.get(texture.handle);
    if (id === undefined) {
      id = this.nextTextureHandleId++;
      this.textureHandleIds.set(texture.handle, id);
    }
    return id;
  }

  private styleCacheFormat(styleType: Layer['styles'][number]['type']): StyleCacheFormatSpec {
    const gl = this.gl;
    if (styleType === 'bevel-emboss') {
      if (typeof gl.RG8 === 'number' && typeof gl.RG === 'number') {
        return { internalFormat: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE, bytesPerPixel: 2, useRedChannel: false };
      }
      return { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytesPerPixel: 4, useRedChannel: false };
    }
    if (typeof gl.R8 === 'number' && typeof gl.RED === 'number') {
      return { internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, bytesPerPixel: 1, useRedChannel: true };
    }
    return { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytesPerPixel: 4, useRedChannel: false };
  }

  private buildLayerBaseKey(
    layer: Layer,
    effected: Texture,
    document: Document,
    context: LayerStyleRenderContext | undefined,
    part: StylePart,
  ): string {
    const sourceRevision = context?.sourceRevision ?? 0;
    const effectsKey = context?.effectsKey !== undefined
      ? context.effectsKey
      : layer.effects.some((effect) => effect.enabled)
        ? JSON.stringify(layer.effects.filter((effect) => effect.enabled))
        : '';
    const quadKey = layer.quad
      ? layer.quad.corners.map((c) => `${c.x},${c.y}`).join(';')
      : '';
    let maskKey = '0';
    if (layer.hasMask && layer.maskEnabled) {
      const mask = context?.maskTexture ?? null;
      const mp = layer.maskProperties;
      maskKey = `1:${this.textureHandleId(mask)}:${mask?.width ?? 0}x${mask?.height ?? 0}:${mask?.storageMutationGeneration ?? 0}:${mp?.inverted ? 1 : 0}:${mp?.feather ?? 0}:${mp?.density ?? 1}:${mp?.offset?.x ?? 0},${mp?.offset?.y ?? 0}`;
    }
    return [
      layer.id,
      `${document.width}x${document.height}:${part.x},${part.y},${part.width}x${part.height}`,
      `${this.textureHandleId(effected)}:${effected.width}x${effected.height}:${effected.storageMutationGeneration}:${sourceRevision}`,
      effectsKey,
      `${layer.offset.x},${layer.offset.y},${layer.size.w},${layer.size.h},${layer.rotation},${quadKey}`,
      maskKey,
    ].join('|');
  }

  private buildStylePassKey(style: Layer['styles'][number]): string {
    if (style.type === 'drop-shadow') {
      return `drop-shadow:${Number(style.params.distance ?? 8)}:${Number(style.params.angle ?? 135)}:${Number(style.params.size ?? 8)}`;
    }
    if (style.type === 'outer-glow') {
      return `outer-glow:${Number(style.params.size ?? 14)}`;
    }
    if (style.type === 'stroke') {
      return `stroke:${String(style.params.placement ?? 'outside')}:${Math.max(1, Number(style.params.width ?? 3))}`;
    }
    if (style.type === 'inner-shadow') {
      return `inner-shadow:${Number(style.params.angle ?? 135)}:${Number(style.params.distance ?? 8)}:${Math.max(0.5, Number(style.params.size ?? 6))}`;
    }
    if (style.type === 'inner-glow') {
      return `inner-glow:${Math.max(0.5, Number(style.params.size ?? 14))}`;
    }
    if (style.type === 'bevel-emboss') {
      return `bevel-emboss:${Number(style.params.angle ?? 135)}:${Math.max(0.5, Number(style.params.size ?? 8))}:${Math.max(0, Number(style.params.depth ?? 1))}`;
    }
    return 'overlay-alpha';
  }

  private deleteCacheEntry(entry: CachedStyleEntry, destroyFramebuffer = true): void {
    this.styleCache.delete(entry.slotKey);
    const layerSlots = this.layerSlotKeys.get(entry.layerId);
    if (layerSlots) {
      layerSlots.delete(entry.slotKey);
      if (layerSlots.size === 0) {
        this.layerSlotKeys.delete(entry.layerId);
      }
    }
    if (destroyFramebuffer) {
      entry.framebuffer.destroy();
    }
  }

  private registerCacheEntry(entry: CachedStyleEntry): void {
    this.styleCache.set(entry.slotKey, entry);
    let layerSlots = this.layerSlotKeys.get(entry.layerId);
    if (!layerSlots) {
      layerSlots = new Set();
      this.layerSlotKeys.set(entry.layerId, layerSlots);
    }
    layerSlots.add(entry.slotKey);
  }

  private pruneRemovedLayerSlots(layerId: string, activeSlotKeys: ReadonlySet<string>): void {
    for (const [slotKey, bounds] of this.gradientBoundsCache) {
      if (bounds.layerId === layerId && !activeSlotKeys.has(slotKey)) {
        this.gradientBoundsCache.delete(slotKey);
        bounds.box.destroy();
      }
    }
    const layerSlots = this.layerSlotKeys.get(layerId);
    if (!layerSlots) return;
    for (const slotKey of [...layerSlots]) {
      if (!activeSlotKeys.has(slotKey)) {
        const entry = this.styleCache.get(slotKey);
        if (entry) {
          this.deleteCacheEntry(entry, true);
        } else {
          layerSlots.delete(slotKey);
        }
      }
    }
    if (layerSlots.size === 0) {
      this.layerSlotKeys.delete(layerId);
    }
  }

  private evictForIncoming(
    incomingBytes: number,
    protectedSlotKeys: ReadonlySet<string>,
    width: number,
    height: number,
    internalFormat: number,
  ): { fits: boolean; recycled: Framebuffer | null } {
    let totalBytes = this.retainedBytes();
    if (totalBytes + incomingBytes <= this.maxCacheBytes) {
      return { fits: true, recycled: null };
    }
    let recycled = null as Framebuffer | null;
    for (const entry of [...this.styleCache.values()]) {
      if (totalBytes + incomingBytes <= this.maxCacheBytes) break;
      if (protectedSlotKeys.has(entry.slotKey)) continue;
      totalBytes -= entry.bytes;
      const canRecycle =
        recycled === null
        && entry.width === width
        && entry.height === height
        && entry.internalFormat === internalFormat;
      this.deleteCacheEntry(entry, !canRecycle);
      if (canRecycle) {
        recycled = entry.framebuffer;
      }
    }
    if (totalBytes + incomingBytes <= this.maxCacheBytes) {
      return { fits: true, recycled };
    }
    recycled?.destroy();
    return { fits: false, recycled: null };
  }

  private resolveStyleCoverage(
    layerId: string,
    slotKey: string,
    fullKey: string,
    style: Layer['styles'][number],
    isBelow: boolean,
    part: StylePart,
    exactSpatialOps: boolean,
    protectedSlotKeys: ReadonlySet<string>,
    getStyleSource: () => Framebuffer,
  ): ResolvedStyleCoverage {
    const { width, height } = part;
    const spec = this.styleCacheFormat(style.type);
    const incomingBytes = width * height * spec.bytesPerPixel;
    const canCache = !exactSpatialOps && this.maxCacheBytes > 0 && incomingBytes <= this.maxCacheBytes;

    if (canCache) {
      const existing = this.styleCache.get(slotKey);
      if (existing && existing.fullKey === fullKey) {
        // Touch LRU order without recreating any GL resource.
        this.styleCache.delete(slotKey);
        this.styleCache.set(slotKey, existing);
        return { texture: existing.framebuffer.texture, pooled: null, useRedChannel: existing.useRedChannel };
      }

      const styleSource = getStyleSource();
      let reuseExisting = null as CachedStyleEntry | null;
      let targetFb = null as Framebuffer | null;

      if (
        existing
        && existing.width === width
        && existing.height === height
        && existing.internalFormat === spec.internalFormat
      ) {
        // Reuse the existing slot's FBO in place (zero createFramebuffer / checkFramebufferStatus while dragging sliders).
        existing.fullKey = '';
        reuseExisting = existing;
        targetFb = existing.framebuffer;
      } else {
        if (existing) {
          this.deleteCacheEntry(existing, true);
        }
        const { fits, recycled } = this.evictForIncoming(
          incomingBytes,
          protectedSlotKeys,
          width,
          height,
          spec.internalFormat,
        );
        if (fits) {
          targetFb = recycled ?? Framebuffer.create(this.gl, {
            width,
            height,
            internalFormat: spec.internalFormat,
            format: spec.format,
            type: spec.type,
            filter: this.gl.NEAREST,
            wrap: this.gl.CLAMP_TO_EDGE,
          });
        }
      }

      if (targetFb) {
        try {
          if (isBelow) {
            const blurred = this.buildShadowOrGlow(styleSource.texture, part, style);
            try {
              this.packAlphaToTarget(blurred.texture, targetFb);
            } finally {
              this.pool.release(blurred);
            }
          } else {
            this.renderStrokeOrOverlayInto(targetFb, styleSource.texture, part, style);
          }
        } catch (error) {
          if (reuseExisting) {
            this.deleteCacheEntry(reuseExisting, true);
          } else {
            targetFb.destroy();
          }
          throw error;
        }

        if (reuseExisting) {
          reuseExisting.fullKey = fullKey;
          this.styleCache.delete(slotKey);
          this.styleCache.set(slotKey, reuseExisting);
          return { texture: reuseExisting.framebuffer.texture, pooled: null, useRedChannel: reuseExisting.useRedChannel };
        }

        const entry: CachedStyleEntry = {
          layerId,
          slotKey,
          fullKey,
          framebuffer: targetFb,
          width,
          height,
          internalFormat: spec.internalFormat,
          bytes: incomingBytes,
          useRedChannel: spec.useRedChannel,
        };
        this.registerCacheEntry(entry);
        return { texture: entry.framebuffer.texture, pooled: null, useRedChannel: entry.useRedChannel };
      }
    }

    if (!exactSpatialOps && !canCache) {
      const stale = this.styleCache.get(slotKey);
      if (stale) {
        this.deleteCacheEntry(stale, true);
      }
    }

    // Uncached fallback (exactSpatialOps, single entry larger than cap, or same-render overflow).
    const styleSource = getStyleSource();
    const pooled = isBelow
      ? this.buildShadowOrGlow(styleSource.texture, part, style)
      : this.buildStrokeOrOverlay(styleSource.texture, part, style);
    return { texture: pooled.texture, pooled, useRedChannel: false };
  }

  /** Without `styled` it cuts the part out of the photo; with it, it draws the photo with the styled part in place. */
  private drawPartOnPhoto(target: Framebuffer, photo: Framebuffer, styled: Texture | null, part: StylePart, opacity: number, covers: number): void {
    const program = this.stylePartOnPhotoProgram;
    target.bind();
    program.use();
    photo.texture.bind(0);
    styled?.bind(1);
    program.setUniform('uBackdrop', { kind: 'sampler2D', value: 0 });
    program.setUniform('uStyled', { kind: 'sampler2D', value: styled ? 1 : 0 });
    program.setUniform('uPartOrigin', [part.x, part.y]);
    program.setUniform('uOpacity', opacity);
    program.setUniform('uTakeOut', { kind: 'int', value: styled ? 0 : 1 });
    program.setUniform('uNone', 0);
    program.setUniform('uHalfFloats', { kind: 'int', value: photo.texture.internalFormat === this.gl.RGBA16F ? 1 : 0 });
    program.setUniform('uCovers', { kind: 'int', value: covers });
    this.quad.drawFullscreen(program);
  }

  render(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    effected: Texture,
    document: Document,
    clipBase: Texture | null,
    context?: LayerStyleRenderContext,
  ): boolean {
    const styles = layer.styles.filter((style) => style.enabled);
    const seenIds = new Map<string, number>();
    const keyedStyles = styles.map((style) => {
      const rawId = style.id || style.type;
      const occurrence = seenIds.get(rawId) ?? 0;
      seenIds.set(rawId, occurrence + 1);
      const slotKey = `${layer.id}\0${rawId}#${occurrence}`;
      return { style, slotKey };
    });
    const activeSlotKeys = new Set(keyedStyles.map((item) => item.slotKey));
    this.pruneRemovedLayerSlots(layer.id, activeSlotKeys);

    const below = keyedStyles.filter(({ style }) => style.type === 'drop-shadow' || style.type === 'outer-glow');
    const above = keyedStyles.filter(
      ({ style }) =>
        style.type === 'inner-shadow' ||
        style.type === 'inner-glow' ||
        style.type === 'bevel-emboss' ||
        style.type === 'stroke' ||
        style.type === 'color-overlay' ||
        style.type === 'gradient-overlay',
    );
    const exactSpatialOps = context?.exactSpatialOps ?? (this.ops.isExactSpatialOps?.() ?? false);
    const small = styledPhotoPart(layer, styles, document);
    const part: StylePart = { ...wholePhoto(document), ...small };
    const { width, height } = part;
    const baseKey = this.buildLayerBaseKey(layer, effected, document, context, part);
    // The last pass writes the target itself, unless the result still has to be put back into the photo or faded.
    const directToTarget = !small && layer.opacity >= 1;

    let styleSource = null as Framebuffer | null;
    const getStyleSource = (): Framebuffer => {
      if (!styleSource) {
        styleSource = this.buildDocumentAlignedStyleSource(effected, layer, document, part);
      }
      return styleSource;
    };

    let acc: Framebuffer = base;
    const advance = (next: Framebuffer) => {
      if (acc !== base && acc !== target) {
        this.pool.release(acc);
      }
      acc = next;
    };

    try {
      if (small) {
        const backdrop = this.pool.acquire(width, height);
        advance(backdrop);
        this.drawPartOnPhoto(backdrop, base, null, part, 1, 0);
      }

      for (const { style, slotKey } of below) {
        const fullKey = `${baseKey}\0${this.buildStylePassKey(style)}`;
        const coverage = this.resolveStyleCoverage(
          layer.id,
          slotKey,
          fullKey,
          style,
          true,
          part,
          exactSpatialOps,
          activeSlotKeys,
          getStyleSource,
        );
        let next = null as Framebuffer | null;
        try {
          next = this.pool.acquire(width, height);
          this.compositeStyleOver(
            acc,
            this.onPart(next, part),
            coverage.texture,
            this.styleColorLinear(String(style.params.color ?? '#000000')),
            Number(style.params.opacity ?? 0.55),
            clipBase,
            coverage.useRedChannel,
          );
        } catch (error) {
          if (next) this.pool.release(next);
          throw error;
        } finally {
          if (coverage.pooled) this.pool.release(coverage.pooled);
        }
        advance(next);
      }

      const drawLayerIntoTarget = directToTarget && above.length === 0;
      const layerResult = drawLayerIntoTarget ? target : this.pool.acquire(width, height);
      try {
        const fullOpacityLayer = layer.opacity < 1 ? { ...layer, opacity: 1 } : layer;
        this.drawTextureLayer(acc, this.onPart(layerResult, part), effected, fullOpacityLayer, document, false, clipBase);
      } catch (error) {
        if (!drawLayerIntoTarget) {
          this.pool.release(layerResult);
        }
        throw error;
      }
      advance(layerResult);

      for (let index = 0; index < above.length; index += 1) {
        const { style, slotKey } = above[index]!;
        const writeIntoTarget = directToTarget && index === above.length - 1;
        const fullKey = `${baseKey}\0${this.buildStylePassKey(style)}`;
        const coverage = this.resolveStyleCoverage(
          layer.id,
          slotKey,
          fullKey,
          style,
          false,
          part,
          exactSpatialOps,
          activeSlotKeys,
          getStyleSource,
        );
        let next = null as Framebuffer | null;

        try {
          next = writeIntoTarget ? target : this.pool.acquire(width, height);
          if (style.type === 'gradient-overlay') {
            this.compositeGradientOver(
              acc,
              this.onPart(next, part),
              coverage.texture,
              this.styleColorLinear(String(style.params.color1 ?? '#ff5e7a')),
              this.styleColorLinear(String(style.params.color2 ?? '#5b8cff')),
              Number(style.params.angle ?? 90),
              Number(style.params.opacity ?? 0.85),
              clipBase,
              coverage.useRedChannel,
              [0, 0, 1, 1],
              this.visibleBoundsTexture(layer.id, slotKey, fullKey, coverage, width, height, exactSpatialOps),
              part,
            );
          } else if (style.type === 'bevel-emboss') {
            this.compositeBevelOver(
              acc,
              this.onPart(next, part),
              coverage.texture,
              this.styleColorLinear(String(style.params.highlightColor ?? '#ffffff')),
              this.styleColorLinear(String(style.params.shadowColor ?? '#000000')),
              Number(style.params.opacity ?? 0.75),
              clipBase,
            );
          } else {
            this.compositeStyleOver(
              acc,
              this.onPart(next, part),
              coverage.texture,
              this.styleColorLinear(String(style.params.color ?? '#ffffff')),
              Number(style.params.opacity ?? 1),
              clipBase,
              coverage.useRedChannel,
            );
          }
        } catch (error) {
          if (next && !writeIntoTarget) this.pool.release(next);
          throw error;
        } finally {
          if (coverage.pooled) this.pool.release(coverage.pooled);
        }
        advance(next);
      }

      if (!directToTarget) {
        // Keep the real backdrop in the style and layer passes so blend modes and Blend If see it.
        // Mixing the completed composite once prevents overlapping styles from stacking opacity.
        this.drawPartOnPhoto(target, base, acc.texture, part, layer.opacity, styles.filter((style) => style.type !== 'bevel-emboss').length);
      }
      return true;
    } finally {
      if (acc !== base && acc !== target) {
        this.pool.release(acc);
      }

      if (styleSource) {
        this.pool.release(styleSource);
      }
    }
  }

}
