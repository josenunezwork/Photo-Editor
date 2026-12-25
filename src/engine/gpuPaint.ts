import type { Document } from '@/model/Document';
import type { PaintCoverageEffect } from '@/model/EditorValueTypes';
import type { Selection } from '@/model/Selection';
import type { BlendMode } from '@/model/types';

import type { CompositeReadbackWitnessV1, DrawableKind } from './Compositor';
import type { RegionRect } from './compositeDirtyRegion';
import type { GLCaps, GLTextureFormats } from './gl/context';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import type { FullscreenQuad } from './gl/quad';
import { GPU_COVERAGE_BLEED_PX } from './gl/rawTextureTileSnapshot';
import { Texture } from './gl/texture';
import { makeWholeTexture } from './gl/wholeTexture';
import { paintBlendModeIndex } from './blendModes';
import { colorManagementGLSL, fullscreenVertexShader } from './shaders/common';

/**
 * GPU evaluation of batched brush, eraser, Dodge/Burn, Sponge, Blur/Sharpen and
 * Clone Stamp dabs. The Compositor fetches this module the first time a paint
 * tool is used (`Compositor.loadGpuPaint`); until then strokes take the CPU
 * coverage path, so painting never waits for it.
 */

const GPU_DAB_CHUNK_SIZE = 32;
/**
 * Coarsest float coverage grid a GPU stroke may use. LINEAR upsampling lets coverage
 * reach strictly less than this many texels past the analytic dab edge, which is what
 * GPU_COVERAGE_BLEED_PX (one more, for float32 edge rounding) pads the undo tiles by.
 */
const GPU_COVERAGE_MAX_SCALE = GPU_COVERAGE_BLEED_PX - 1;

/**
 * The active selection for a stroke whose layer maps to the document by translation
 * alone: source texel (x, y) reads selection texel (x + shiftX, y + shiftY).
 */
export interface GpuSelectionClip {
  readonly selection: Selection;
  readonly shiftX: number;
  readonly shiftY: number;
}

export interface GpuBrushDabInput {
  readonly x: number;
  readonly y: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly flow: number;
  /** See `BrushDab.buildUp`: above 0 the dab must run through the sequential program. */
  readonly buildUp: number;
  readonly hardness: number;
  readonly pencil: boolean;
}

/**
 * The selection scales each dab before it accumulates, as the CPU stamper does, so a
 * feathered edge under overlapping dabs builds toward the flow exactly as it does there.
 * Texels are fetched by integer index: the coverage grid is the source grid (scale 1)
 * whenever a selection is bound, and a filtered read would paint outside a hard edge.
 * These lines exist only in the selection variants; the plain programs must not declare
 * `uSelection`, because an unset sampler reads unit 0, which can hold the render target.
 */
const selectionUniformLines = [
  'uniform sampler2D uSelection;',
  'uniform vec2 uSelectionShift;',
];
const selectionFetchLines = [
  '  ivec2 selTexel = ivec2(floor(srcPos)) + ivec2(uSelectionShift);',
  '  ivec2 selSize = textureSize(uSelection, 0);',
  '  float sel = 0.0;',
  '  if (selTexel.x >= 0 && selTexel.y >= 0 && selTexel.x < selSize.x && selTexel.y < selSize.y) {',
  // ResourceManager uploads selection rows in document order, so row 0 is the top row.
  '    sel = clamp(texelFetch(uSelection, selTexel, 0).r, 0.0, 1.0);',
  '  }',
];

const gpuBrushDabBlendFragmentShader = (clipped: boolean): string => [
  '#version 300 es',
  'precision highp float;',
  ...(clipped ? ['precision highp sampler2D;', ...selectionUniformLines] : []),
  'uniform vec2 uTexSize;',
  'uniform vec2 uOrigin;',
  'uniform float uScale;',
  'uniform int uDabCount;',
  `uniform vec4 uDabCentersRadii[${GPU_DAB_CHUNK_SIZE}];`,
  `uniform vec4 uDabParams[${GPU_DAB_CHUNK_SIZE}];`,
  'out vec4 outColor;',
  'void main() {',
  '  vec2 coarsePos = vec2(uOrigin.x + gl_FragCoord.x, uOrigin.y + (uTexSize.y - gl_FragCoord.y));',
  '  vec2 srcPos = coarsePos * uScale;',
  ...(clipped ? [...selectionFetchLines, '  if (sel <= 0.0) { outColor = vec4(0.0); return; }'] : []),
  '  float batchMask = 0.0;',
  '  float flow = uDabParams[0].x;',
  `  for (int i = 0; i < ${GPU_DAB_CHUNK_SIZE}; i++) {`,
  '    if (i >= uDabCount) break;',
  '    vec4 cr = uDabCentersRadii[i];',
  '    vec2 delta = srcPos - cr.xy;',
  '    if (abs(delta.x) > cr.z || abs(delta.y) > cr.w) continue;',
  '    vec2 normD = delta / cr.zw;',
  '    float distSq = dot(normD, normD);',
  '    vec4 params = uDabParams[i];',
  '    float mask = 0.0;',
  '    if (params.z > 0.5) {',
  '      if (distSq <= 1.0) mask = 1.0;',
  '    } else if (distSq < 1.0) {',
  '      if (distSq <= 1e-12 || (params.y >= 1e5 && distSq < 0.9998)) {',
  '        mask = 1.0;',
  '      } else {',
  '        float f = clamp(pow(sqrt(distSq), params.y), 0.0, 1.0);',
  '        mask = f < 0.5 ? 1.0 - 2.0 * f * f : 2.0 * (1.0 - f) * (1.0 - f);',
  '      }',
  '    }',
  ...(clipped ? ['    mask *= sel;'] : []),
  '    if (mask > 0.0) {',
  '      batchMask = batchMask + (1.0 - batchMask) * mask;',
  '    }',
  '  }',
  '  outColor = vec4(flow * batchMask, 0.0, 0.0, batchMask);',
  '}',
].join('\n');

const gpuBrushDabSeqFragmentShader = (clipped: boolean): string => [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  ...(clipped ? selectionUniformLines : []),
  'uniform sampler2D uPrevCoverage;',
  'uniform vec2 uTexSize;',
  'uniform vec2 uOrigin;',
  'uniform float uScale;',
  'uniform ivec2 uScratchOffset;',
  'uniform int uDabCount;',
  `uniform vec4 uDabCentersRadii[${GPU_DAB_CHUNK_SIZE}];`,
  `uniform vec4 uDabParams[${GPU_DAB_CHUNK_SIZE}];`,
  'out vec4 outColor;',
  'void main() {',
  '  vec2 coarsePos = vec2(uOrigin.x + gl_FragCoord.x, uOrigin.y + (uTexSize.y - gl_FragCoord.y));',
  '  vec2 srcPos = coarsePos * uScale;',
  '  float cov = texelFetch(uPrevCoverage, ivec2(gl_FragCoord.xy) - uScratchOffset, 0).r;',
  ...(clipped ? [...selectionFetchLines, '  if (sel <= 0.0) { outColor = vec4(cov, 0.0, 0.0, 1.0); return; }'] : []),
  `  for (int i = 0; i < ${GPU_DAB_CHUNK_SIZE}; i++) {`,
  '    if (i >= uDabCount) break;',
  '    vec4 cr = uDabCentersRadii[i];',
  '    vec2 delta = srcPos - cr.xy;',
  '    if (abs(delta.x) > cr.z || abs(delta.y) > cr.w) continue;',
  '    vec2 normD = delta / cr.zw;',
  '    float distSq = dot(normD, normD);',
  '    vec4 params = uDabParams[i];',
  '    float mask = 0.0;',
  '    if (params.z > 0.5) {',
  '      if (distSq <= 1.0) mask = 1.0;',
  '    } else if (distSq < 1.0) {',
  '      if (distSq <= 1e-12 || (params.y >= 1e5 && distSq < 0.9998)) {',
  '        mask = 1.0;',
  '      } else {',
  '        float f = clamp(pow(sqrt(distSq), params.y), 0.0, 1.0);',
  '        mask = f < 0.5 ? 1.0 - 2.0 * f * f : 2.0 * (1.0 - f) * (1.0 - f);',
  '      }',
  '    }',
  ...(clipped ? ['    mask *= sel;'] : []),
  // coverageAfterDab in brush.ts, term for term.
  '    float toFlow = params.x - cov;',
  '    float toFull = (1.0 - cov) * params.w;',
  '    if (mask > 0.0) {',
  '      cov = toFlow >= toFull ? min(params.x, cov + toFlow * mask) : min(1.0, cov + toFull * mask);',
  '    }',
  '  }',
  '  outColor = vec4(cov, 0.0, 0.0, 1.0);',
  '}',
].join('\n');

const gpuPaintCoverageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uCoverage;',
  'uniform vec2 uDestSize;',
  'uniform vec2 uTexSize;',
  'uniform vec2 uOrigin;',
  'uniform vec2 uValidMin;',
  'uniform vec2 uValidMax;',
  'uniform float uScale;',
  'uniform vec4 uColor;',
  'uniform float uOpacity;',
  'uniform int uMode;',
  'uniform int uBlendMode;',
  'uniform float uExposure;',
  'uniform int uTransferRange;',
  'uniform int uSpongeMode;',
  'uniform float uSpongeRate;',
  'uniform sampler2D uConvolveAcross;',
  'uniform vec2 uConvolveOrigin;',
  'uniform int uConvolveRadius;',
  'uniform float uConvolveSigma;',
  'uniform float uConvolveGain;',
  'uniform vec4 uChannelWrite;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'const float EPSILON = 1e-6;',
  'vec4 srcOver(vec4 dst, vec4 src, float alpha) {',
  '  float srcA = clamp(src.a * alpha, 0.0, 1.0);',
  '  float outA = srcA + dst.a * (1.0 - srcA);',
  '  vec3 premul = src.rgb * srcA + dst.rgb * dst.a * (1.0 - srcA);',
  '  vec3 rgb = outA > 1e-6 ? premul / outA : vec3(0.0);',
  '  return vec4(rgb, outA);',
  '}',
  // Multiply/Screen blend only against the backdrop's opaque fraction; over the
  // transparent rest the paint lands unblended (union compositing), so a faint
  // edge does not become a solid black or white fringe. Opaque texels are unchanged.
  'vec3 paintBlend(vec4 dst, vec4 src) {',
  '  if (dst.a <= 1e-6 || uBlendMode == 0) return src.rgb;',
  '  vec3 blended = src.rgb;',
  '  if (uBlendMode == 1) blended = dst.rgb * src.rgb;',
  '  else if (uBlendMode == 2) blended = 1.0 - (1.0 - dst.rgb) * (1.0 - src.rgb);',
  '  return mix(src.rgb, blended, clamp(dst.a, 0.0, 1.0));',
  '}',
  'vec3 rgb2hsl(vec3 c) {',
  '  float mx = max(c.r, max(c.g, c.b)); float mn = min(c.r, min(c.g, c.b));',
  '  float lightness = (mx + mn) * 0.5; float hue = 0.0; float saturation = 0.0; float delta = mx - mn;',
  '  if (delta > EPSILON) {',
  '    float sum = mx + mn; saturation = lightness > 0.5 ? delta / (2.0 - sum) : delta / sum;',
  '    if (mx == c.r) hue = (c.g - c.b) / delta + (c.g < c.b ? 6.0 : 0.0);',
  '    else if (mx == c.g) hue = (c.b - c.r) / delta + 2.0;',
  '    else hue = (c.r - c.g) / delta + 4.0;',
  '    hue /= 6.0;',
  '  }',
  '  return vec3(hue, saturation, lightness);',
  '}',
  'float hue2cpn(float p, float q, float hue) {',
  '  if (hue < 0.0) hue += 1.0; if (hue > 1.0) hue -= 1.0;',
  '  if (hue < 1.0 / 6.0) return p + (q - p) * 6.0 * hue;',
  '  if (hue < 0.5) return q;',
  '  if (hue < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - hue) * 6.0;',
  '  return p;',
  '}',
  'vec3 hsl2rgb(vec3 hsl) {',
  '  if (hsl.y < 1e-7) return vec3(hsl.z);',
  '  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;',
  '  float p = 2.0 * hsl.z - q;',
  '  return vec3(hue2cpn(p, q, hsl.x + 1.0 / 3.0), hue2cpn(p, q, hsl.x), hue2cpn(p, q, hsl.x - 1.0 / 3.0));',
  '}',
  'vec3 dodgeBurn(vec3 value) {',
  '  float factor;',
  '  if (uTransferRange == 2) { factor = 1.0 + uExposure * 0.333333; return value * factor; }',
  '  if (uTransferRange == 1) { factor = uExposure < 0.0 ? 1.0 - uExposure * 0.333333 : 1.0 / (1.0 + uExposure); return pow(value, vec3(factor)); }',
  '  if (uExposure >= 0.0) { factor = 0.333333 * uExposure; return vec3(factor) + value - factor * value; }',
  '  factor = -0.333333 * uExposure;',
  '  return vec3(value.r < factor ? 0.0 : (value.r - factor) / (1.0 - factor), value.g < factor ? 0.0 : (value.g - factor) / (1.0 - factor), value.b < factor ? 0.0 : (value.b - factor) / (1.0 - factor));',
  '}',
  'void main() {',
  // Raster Undo exactness: the backup texel is fetched, never filtered, and a texel the
  // coverage does not reach is copied through untouched. The upsampled coverage can
  // still reach GPU_COVERAGE_BLEED_PX past the analytic dab edge; the retained undo
  // tiles are padded by that much (see recordDeferredStandardDab / tileRectsNearCoverage).
  '  vec4 dst = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);',
  '  vec2 srcPos = vec2(gl_FragCoord.x, uDestSize.y - gl_FragCoord.y);',
  '  vec2 coarseCoord = clamp(srcPos / uScale, uValidMin, uValidMax) - uOrigin;',
  '  vec2 covUv = vec2(coarseCoord.x / uTexSize.x, 1.0 - coarseCoord.y / uTexSize.y);',
  '  float cov = clamp(texture(uCoverage, covUv).r, 0.0, 1.0) * clamp(uOpacity, 0.0, 1.0);',
  '  if (cov <= 0.0) {',
  '    outColor = dst;',
  '    return;',
  '  }',
  '  if (uMode == 1) {',
  '    outColor = vec4(dst.rgb, dst.a * (1.0 - cov));',
  '  } else if (uMode == 2) {',
  '    float value = mix(dst.r, uColor.r, cov);',
  '    outColor = vec4(vec3(value), 1.0);',
  // Dodge/Burn and Sponge leave fully transparent texels and 0% strength exactly as stored.
  '  } else if (uMode == 3) {',
  '    if (dst.a <= 0.0 || uExposure == 0.0) {',
  '      outColor = dst;',
  '    } else {',
  '      vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '      vec3 adjusted = clamp(dodgeBurn(encoded), 0.0, 1.0);',
  '      outColor = vec4(mix(dst.rgb, srgb_to_linear(adjusted), cov), dst.a);',
  '    }',
  '  } else if (uMode == 4) {',
  '    if (dst.a <= 0.0 || uSpongeRate == 0.0) {',
  '      outColor = dst;',
  '    } else {',
  '      vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '      vec3 hsl = rgb2hsl(encoded);',
  '      hsl.y = uSpongeMode == 0 ? clamp(hsl.y * (1.0 + 0.333333 * uSpongeRate), 0.0, 1.0) : hsl.y * (1.0 - 0.333333 * uSpongeRate);',
  '      outColor = vec4(mix(dst.rgb, srgb_to_linear(clamp(hsl2rgb(hsl), 0.0, 1.0)), cov), dst.a);',
  '    }',
  '  } else if (uMode == 5) {',
  '    if (dst.a <= 0.0 || uConvolveRadius == 0) {',
  '      outColor = dst;',
  '    } else {',
  '      vec3 selfSrgb = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  // Down the columns of what `convolveAcrossFragmentShader` drew; what clear taps give up goes to the pixel's own colour.
  '      ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(uConvolveOrigin);',
  '      vec4 sum = vec4(0.0);',
  '      float total = 0.0;',
  '      for (int offset = -uConvolveRadius; offset <= uConvolveRadius; offset++) {',
  '        float weight = exp(-float(offset * offset) / (2.0 * uConvolveSigma * uConvolveSigma));',
  '        sum += texelFetch(uConvolveAcross, p + ivec2(0, offset), 0) * weight;',
  '        total += weight;',
  '      }',
  '      sum /= total;',
  '      vec3 convolved = clamp(selfSrgb + uConvolveGain * (sum.rgb - selfSrgb * sum.a), 0.0, 1.0);',
  '      outColor = vec4(srgb_to_linear(mix(selfSrgb, convolved, cov)), dst.a);',
  '    }',
  '  } else {',
  '    outColor = srcOver(dst, vec4(paintBlend(dst, uColor), uColor.a), cov);',
  '  }',
  '  outColor = vec4(',
  '    uChannelWrite.r > 0.5 ? outColor.r : dst.r,',
  '    uChannelWrite.g > 0.5 ? outColor.g : dst.g,',
  '    uChannelWrite.b > 0.5 ? outColor.b : dst.b,',
  '    uChannelWrite.a > 0.5 ? outColor.a : dst.a',
  '  );',
  '}',
].join('\n');

/**
 * Blur/Sharpen's first pass: alpha-weighted sRGB colour and alpha blurred along the rows of the write rect and of the
 * rows its second pass (`uMode == 5`) reads above and below it. Two passes keep a wide kernel's cost at its width, not
 * its area. `convolveRegion` in convolve.ts is the same arithmetic on the CPU.
 */
const convolveAcrossFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'uniform sampler2D uSource;',
  'uniform vec2 uConvolveOrigin;',
  'uniform int uConvolveRadius;',
  'uniform float uConvolveSigma;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'void main() {',
  '  ivec2 p = ivec2(gl_FragCoord.xy) + ivec2(uConvolveOrigin);',
  '  ivec2 maxP = textureSize(uSource, 0) - ivec2(1);',
  '  vec4 sum = vec4(0.0);',
  '  float total = 0.0;',
  '  for (int offset = -uConvolveRadius; offset <= uConvolveRadius; offset++) {',
  '    float weight = exp(-float(offset * offset) / (2.0 * uConvolveSigma * uConvolveSigma));',
  '    vec4 tap = texelFetch(uSource, clamp(p + ivec2(offset, 0), ivec2(0), maxP), 0);',
  '    float tapA = clamp(tap.a, 0.0, 1.0);',
  '    if (tapA > 0.0) sum += vec4(linear_to_srgb(clamp(tap.rgb, 0.0, 1.0)) * tapA, tapA) * weight;',
  '    total += weight;',
  '  }',
  '  outColor = sum / total;',
  '}',
].join('\n');

const paintCloneCoverageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uCoverage;',
  'uniform sampler2D uCloneSource;',
  'uniform vec2 uDestSize;',
  'uniform vec2 uCloneSourceSize;',
  'uniform vec2 uTexSize;',
  'uniform vec2 uOrigin;',
  'uniform vec2 uValidMin;',
  'uniform vec2 uValidMax;',
  'uniform float uScale;',
  'uniform float uOpacity;',
  'uniform int uSampleSpace;',
  'uniform vec2 uSampleOffset;',
  'uniform vec2 uLayerOffset;',
  'uniform vec2 uLayerDisplaySize;',
  'uniform vec2 uLayerCosSin;',
  'uniform vec4 uChannelWrite;',
  'out vec4 outColor;',
  'vec4 srcOver(vec4 dst, vec4 src, float alpha) {',
  '  float srcA = clamp(src.a * alpha, 0.0, 1.0);',
  '  float outA = srcA + dst.a * (1.0 - srcA);',
  '  vec3 premul = src.rgb * srcA + dst.rgb * dst.a * (1.0 - srcA);',
  '  vec3 rgb = outA > 1e-6 ? premul / outA : vec3(0.0);',
  '  return vec4(rgb, outA);',
  '}',
  'void main() {',
  // Same exactness contract as gpuPaintCoverageFragmentShader: fetched backup texel,
  // untouched pass-through wherever nothing is composited.
  '  vec4 dst = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);',
  '  vec2 srcPos = vec2(gl_FragCoord.x, uDestSize.y - gl_FragCoord.y);',
  '  vec2 coarseCoord = clamp(srcPos / uScale, uValidMin, uValidMax) - uOrigin;',
  '  vec2 covUv = vec2(coarseCoord.x / uTexSize.x, 1.0 - coarseCoord.y / uTexSize.y);',
  '  float cov = clamp(texture(uCoverage, covUv).r, 0.0, 1.0);',
  '  float opacity = clamp(uOpacity, 0.0, 1.0);',
  '  if (cov * opacity <= 0.0) { outColor = dst; return; }',
  '  float px = floor(gl_FragCoord.x);',
  '  float py = uDestSize.y - 1.0 - floor(gl_FragCoord.y);',
  '  vec2 samplePt;',
  '  if (uSampleSpace == 1) {',
  '    vec2 layerPt = vec2(px + 0.5, py + 0.5) * uLayerDisplaySize / max(uDestSize, vec2(1.0));',
  '    vec2 unrot = uLayerOffset + layerPt;',
  '    vec2 center = uLayerOffset + uLayerDisplaySize * 0.5;',
  '    vec2 rel = unrot - center;',
  '    vec2 docPt = center + vec2(uLayerCosSin.x * rel.x - uLayerCosSin.y * rel.y, uLayerCosSin.y * rel.x + uLayerCosSin.x * rel.y);',
  '    samplePt = docPt + uSampleOffset;',
  '  } else {',
  '    samplePt = vec2(px, py) + uSampleOffset;',
  '  }',
  '  int sx = int(floor(samplePt.x));',
  '  int sy = int(floor(samplePt.y));',
  '  int srcW = int(uCloneSourceSize.x);',
  '  int srcH = int(uCloneSourceSize.y);',
  '  if (sx < 0 || sy < 0 || sx >= srcW || sy >= srcH) { outColor = dst; return; }',
  '  vec4 cloneSample = texelFetch(uCloneSource, ivec2(sx, srcH - 1 - sy), 0);',
  '  float cloneAlpha = clamp(cloneSample.a * cov, 0.0, 1.0);',
  '  if (cloneAlpha * opacity <= 0.0) { outColor = dst; return; }',
  '  outColor = srcOver(dst, vec4(cloneSample.rgb, cloneAlpha), opacity);',
  '  outColor = vec4(',
  '    uChannelWrite.r > 0.5 ? outColor.r : dst.r,',
  '    uChannelWrite.g > 0.5 ? outColor.g : dst.g,',
  '    uChannelWrite.b > 0.5 ? outColor.b : dst.b,',
  '    uChannelWrite.a > 0.5 ? outColor.a : dst.a',
  '  );',
  '}',
].join('\n');

/** What the evaluator borrows from the Compositor that owns the GL context and the drawables. */
export interface GpuPaintHost {
  readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  readonly formats: GLTextureFormats;
  readonly quad: FullscreenQuad;
  /** True once the Compositor is disposed or its context is lost. */
  unavailable(): boolean;
  withGlState<T>(operation: () => T): T;
  sourceTexture(id: string): Texture | null;
  drawableTexture(layerId: string, kind: DrawableKind): Texture | null;
  materializeLayerPreviewTexture(layerId: string): void;
  ensureLazyBackupBeforeRegionWrite(
    backupId: string,
    layerId: string,
    kind: DrawableKind,
    writeRect: RegionRect,
    extraReadRect?: RegionRect | null,
  ): void;
  setPaintCoverageUniforms(kind: DrawableKind, erase: boolean, effect: PaintCoverageEffect | undefined, program: Program): void;
  paintChannelWrite(kind: DrawableKind): [number, number, number, number];
  bumpLayerSourceRevisionRegion(layerId: string, kind: DrawableKind, rect: RegionRect): void;
  /** The document's merged pixels as one document-sized texture. */
  mergedSampleTexture(document: Document): Texture;
  /** Witness of the inputs `mergedSampleTexture` reads, so an unchanged document reuses the staged copy. */
  captureMergedWitness(document: Document): CompositeReadbackWitnessV1 | null;
  mergedWitnessMatches(witness: CompositeReadbackWitnessV1, document: Document): boolean;
  copyTexture(source: Texture, destination: Texture): void;
  /** The selection as a texture that is current for `selection` now, uploading it if the document has not read it yet. */
  selectionTexture(selection: Selection): Texture | null;
}

export class GpuPaintEvaluator {
  private readonly gl: WebGL2RenderingContext;
  private readonly caps: GLCaps;
  private readonly formats: GLTextureFormats;
  private readonly quad: FullscreenQuad;
  private gpuBrushDabProgram: Program | null = null;
  private gpuBrushDabSeqProgram: Program | null = null;
  private gpuClippedDabProgram: Program | null = null;
  private gpuClippedDabSeqProgram: Program | null = null;
  private gpuPaintCoverageProgram: Program | null = null;
  private paintCloneCoverageProgram: Program | null = null;
  private readonly gpuDabCentersScratch = new Float32Array(GPU_DAB_CHUNK_SIZE * 4);
  private readonly gpuDabParamsScratch = new Float32Array(GPU_DAB_CHUNK_SIZE * 4);
  private gpuCoverageTexture: Texture | null = null;
  private gpuCoverageScratchTexture: Texture | null = null;
  private convolveAcrossTexture: Texture | null = null;
  private convolveAcrossProgram: Program | null = null;
  private gpuCoverageLayerId: string | null = null;
  private cloneMergedSourceTexture: Texture | null = null;
  private cloneMergedDocumentId: string | null = null;
  private cloneMergedWitness: CompositeReadbackWitnessV1 | null = null;
  private gpuCoverageState: {
    strokeKey: string;
    scale: number;
    originX: number;
    originY: number;
    usedW: number;
    usedH: number;
    maxFlow: number;
  } | null = null;

  constructor(private readonly host: GpuPaintHost) {
    this.gl = host.gl;
    this.caps = host.caps;
    this.formats = host.formats;
    this.quad = host.quad;
  }

  /** The merged Clone source staged by the last `stageCloneMergedSource`, shared with the CPU stroke source. */
  get stagedCloneMergedSource(): Texture | null {
    return this.cloneMergedSourceTexture;
  }

  /** Frees the per-stroke coverage and merged-source textures; programs stay linked. */
  releaseStagingTextures(): void {
    this.releaseCoverage();
    this.cloneMergedSourceTexture?.destroy();
    this.cloneMergedSourceTexture = null;
    this.cloneMergedDocumentId = null;
    this.cloneMergedWitness = null;
  }

  private releaseCoverage(): void {
    this.gpuCoverageTexture?.destroy();
    this.gpuCoverageTexture = null;
    this.gpuCoverageScratchTexture?.destroy();
    this.gpuCoverageScratchTexture = null;
    this.convolveAcrossTexture?.destroy();
    this.convolveAcrossTexture = null;
    this.gpuCoverageLayerId = null;
    this.gpuCoverageState = null;
  }

  /** Frees the stroke coverage when the last layer painted with it is one of `layerIds`. */
  releaseCoverageFor(layerIds: ReadonlySet<string>): void {
    if (this.gpuCoverageLayerId !== null && layerIds.has(this.gpuCoverageLayerId)) this.releaseCoverage();
  }

  /** Frees the staged merged Clone source when it belongs to a document that is paging out. */
  releaseCloneMergedSourceFor(documentId: string): void {
    if (this.cloneMergedSourceTexture && this.cloneMergedDocumentId === documentId) {
      this.cloneMergedSourceTexture.destroy();
      this.cloneMergedSourceTexture = null;
      this.cloneMergedDocumentId = null;
      this.cloneMergedWitness = null;
    }
  }

  /** Retained bytes: coverage is `R16F` when float color buffers exist, the merged source uses `formats`. */
  stagingBytes(): number {
    const gpuCov = this.gpuCoverageTexture;
    const gpuScratch = this.gpuCoverageScratchTexture;
    const cloneMerged = this.cloneMergedSourceTexture;
    const across = this.convolveAcrossTexture;
    const backupPixelBytes = this.formats?.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    const gpuCovBytes = this.caps?.colorBufferFloat ? 2 : 4;
    return (gpuCov ? gpuCov.width * gpuCov.height * gpuCovBytes : 0)
      + (gpuScratch ? gpuScratch.width * gpuScratch.height * gpuCovBytes : 0)
      + (across ? across.width * across.height * backupPixelBytes : 0)
      + (cloneMerged ? cloneMerged.width * cloneMerged.height * backupPixelBytes : 0);
  }

  destroyPrograms(): void {
    this.gpuBrushDabProgram?.destroy();
    this.gpuBrushDabSeqProgram?.destroy();
    this.gpuClippedDabProgram?.destroy();
    this.gpuClippedDabSeqProgram?.destroy();
    this.gpuPaintCoverageProgram?.destroy();
    this.paintCloneCoverageProgram?.destroy();
    this.convolveAcrossProgram?.destroy();
  }

  ensurePrograms(): {
    dab: Program;
    paint: Program;
    clone: Program;
  } {
    this.gpuBrushDabProgram ??= new Program(this.gl, fullscreenVertexShader, gpuBrushDabBlendFragmentShader(false));
    this.gpuPaintCoverageProgram ??= new Program(this.gl, fullscreenVertexShader, gpuPaintCoverageFragmentShader);
    this.paintCloneCoverageProgram ??= new Program(this.gl, fullscreenVertexShader, paintCloneCoverageFragmentShader);
    return {
      dab: this.gpuBrushDabProgram,
      paint: this.gpuPaintCoverageProgram,
      clone: this.paintCloneCoverageProgram,
    };
  }

  private createGpuCoverageTexture(width: number, height: number, scale: number): Texture {
    const useFloat = Boolean(this.caps?.colorBufferFloat);
    return makeWholeTexture(this.gl, (keep) => keep(new Texture(this.gl, {
      width,
      height,
      internalFormat: useFloat ? this.gl.R16F : this.gl.RGBA8,
      format: useFloat ? this.gl.RED : this.gl.RGBA,
      type: useFloat ? this.gl.HALF_FLOAT : this.gl.UNSIGNED_BYTE,
      filter: scale === 1 ? this.gl.NEAREST : this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    })));
  }

  private stampGpuDabsIntoCoverage(
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly GpuBrushDabInput[],
    restyle: boolean,
    dabProgram: Program,
    selection: { readonly texture: Texture; readonly shiftX: number; readonly shiftY: number } | null = null,
  ): {
    coverageTexture: Texture;
    scale: number;
    originX: number;
    originY: number;
    usedW: number;
    usedH: number;
    fullCoarseW: number;
    fullCoarseH: number;
  } | null {
    const gl = this.gl;
    let state = this.gpuCoverageState;
    const isFreshStroke = restyle || !state || state.strokeKey !== strokeKey || !this.gpuCoverageTexture;

    if (isFreshStroke && dabs.length === 0) {
      return null;
    }

    const scale = isFreshStroke
      ? (() => {
          // A selection is fetched per source texel, so its strokes never use a coarse grid.
          if (!this.caps?.colorBufferFloat || selection) return 1;
          const first = dabs[0]!;
          const feather = first.pencil ? 0 : (1 - first.hardness) * Math.min(first.radiusX, first.radiusY);
          // Never above GPU_COVERAGE_MAX_SCALE: undo tiles are padded for that reach only.
          return feather >= 48 ? GPU_COVERAGE_MAX_SCALE : feather >= 16 ? 2 : 1;
        })()
      : state!.scale;

    const fullCoarseW = Math.max(1, Math.ceil(width / scale));
    const fullCoarseH = Math.max(1, Math.ceil(height / scale));
    const margin = scale > 1 ? 1 : 0;
    const cx0 = Math.max(0, Math.floor(rect.x / scale) - margin);
    const cy0 = Math.max(0, Math.floor(rect.y / scale) - margin);
    const cx1 = Math.min(fullCoarseW - 1, Math.floor((rect.x + rect.w - 1) / scale) + margin);
    const cy1 = Math.min(fullCoarseH - 1, Math.floor((rect.y + rect.h - 1) / scale) + margin);
    if (cx1 < cx0 || cy1 < cy0) {
      return null;
    }

    if (isFreshStroke) {
      const originX = Math.max(0, (cx0 - 64) & ~255);
      const originY = Math.max(0, (cy0 - 64) & ~255);
      const endX = Math.min(fullCoarseW, Math.max(originX + 512, ((cx1 + 320) & ~255)));
      const endY = Math.min(fullCoarseH, Math.max(originY + 512, ((cy1 + 320) & ~255)));
      const usedW = Math.max(1, endX - originX);
      const usedH = Math.max(1, endY - originY);
      let tex = this.gpuCoverageTexture;
      if (!tex || tex.width < usedW || tex.height < usedH) {
        const allocW = Math.max(tex?.width ?? 0, usedW);
        const allocH = Math.max(tex?.height ?? 0, usedH);
        tex?.destroy();
        // Let go of first: a refused texture kept here would spoil the next stroke, made when there is room again.
        this.gpuCoverageTexture = null;
        tex = this.createGpuCoverageTexture(allocW, allocH, scale);
        this.gpuCoverageTexture = tex;
      } else {
        tex.setFilter(scale === 1 ? gl.NEAREST : gl.LINEAR);
      }
      this.host.withGlState(() => {
        const fbo = new Framebuffer(gl, tex!, false);
        try {
          fbo.bind();
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, tex!.height - usedH, usedW, usedH);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        } finally {
          fbo.destroy();
        }
      });
      state = {
        strokeKey,
        scale,
        originX,
        originY,
        usedW,
        usedH,
        maxFlow: 0,
      };
      this.gpuCoverageState = state;
    } else if (
      cx0 < state!.originX
      || cy0 < state!.originY
      || cx1 >= state!.originX + state!.usedW
      || cy1 >= state!.originY + state!.usedH
    ) {
      const oldTex = this.gpuCoverageTexture!;
      const oldOriginX = state!.originX;
      const oldOriginY = state!.originY;
      const oldUsedW = state!.usedW;
      const oldUsedH = state!.usedH;
      const newOriginX = cx0 < oldOriginX ? Math.max(0, (cx0 - 512) & ~255) : oldOriginX;
      const newOriginY = cy0 < oldOriginY ? Math.max(0, (cy0 - 512) & ~255) : oldOriginY;
      const curEndX = oldOriginX + oldUsedW;
      const curEndY = oldOriginY + oldUsedH;
      const newEndX = cx1 >= curEndX ? Math.min(fullCoarseW, (cx1 + 768) & ~255) : curEndX;
      const newEndY = cy1 >= curEndY ? Math.min(fullCoarseH, (cy1 + 768) & ~255) : curEndY;
      const newUsedW = Math.max(1, newEndX - newOriginX);
      const newUsedH = Math.max(1, newEndY - newOriginY);

      if (newOriginX === oldOriginX && newOriginY === oldOriginY && newUsedW <= oldTex.width && newUsedH <= oldTex.height) {
        this.host.withGlState(() => {
          const fbo = new Framebuffer(gl, oldTex, false);
          try {
            fbo.bind();
            gl.enable(gl.SCISSOR_TEST);
            gl.clearColor(0, 0, 0, 0);
            if (newUsedW > oldUsedW) {
              gl.scissor(oldUsedW, oldTex.height - newUsedH, newUsedW - oldUsedW, newUsedH);
              gl.clear(gl.COLOR_BUFFER_BIT);
            }
            if (newUsedH > oldUsedH) {
              gl.scissor(0, oldTex.height - newUsedH, oldUsedW, newUsedH - oldUsedH);
              gl.clear(gl.COLOR_BUFFER_BIT);
            }
          } finally {
            fbo.destroy();
          }
        });
      } else {
        const allocW = Math.max(oldTex.width, newUsedW);
        const allocH = Math.max(oldTex.height, newUsedH);
        const newTex = this.createGpuCoverageTexture(allocW, allocH, scale);
        this.host.withGlState(() => {
          const readFbo = gl.createFramebuffer();
          const drawFbo = new Framebuffer(gl, newTex, false);
          try {
            drawFbo.bind();
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, newTex.height - newUsedH, newUsedW, newUsedH);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.disable(gl.SCISSOR_TEST);
            if (readFbo) {
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
              gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, oldTex.handle, 0);
              const dx = oldOriginX - newOriginX;
              const dy = oldOriginY - newOriginY;
              gl.blitFramebuffer(
                0,
                oldTex.height - oldUsedH,
                oldUsedW,
                oldTex.height,
                dx,
                newTex.height - (dy + oldUsedH),
                dx + oldUsedW,
                newTex.height - dy,
                gl.COLOR_BUFFER_BIT,
                gl.NEAREST,
              );
            }
          } finally {
            if (readFbo) gl.deleteFramebuffer(readFbo);
            drawFbo.destroy();
          }
        });
        oldTex.destroy();
        this.gpuCoverageTexture = newTex;
      }
      state!.originX = newOriginX;
      state!.originY = newOriginY;
      state!.usedW = newUsedW;
      state!.usedH = newUsedH;
    }

    const coverageTexture = this.gpuCoverageTexture!;
    const activeState = state!;

    if (dabs.length > 0) {
      const lx0 = cx0 - activeState.originX;
      const ly0 = cy0 - activeState.originY;
      const lw = cx1 - cx0 + 1;
      const lh = cy1 - cy0 + 1;
      const glScissorY = coverageTexture.height - (ly0 + lh);

      this.host.withGlState(() => {
        const targetFbo = new Framebuffer(gl, coverageTexture, false);
        try {
          for (let offset = 0; offset < dabs.length; offset += GPU_DAB_CHUNK_SIZE) {
            const chunkLen = Math.min(GPU_DAB_CHUNK_SIZE, dabs.length - offset);
            const firstFlow = dabs[offset]!.flow;
            let uniformFlow = firstFlow >= activeState.maxFlow - 1e-6;
            for (let i = 0; i < chunkLen; i += 1) {
              const dab = dabs[offset + i]!;
              // The blend program can only approach one flow; build-up reads the coverage back.
              if (dab.buildUp > 0 || Math.abs(dab.flow - firstFlow) > 1e-6) {
                uniformFlow = false;
              }
              if (dab.flow > activeState.maxFlow) {
                activeState.maxFlow = dab.flow;
              }
              const base = i * 4;
              this.gpuDabCentersScratch[base] = dab.x;
              this.gpuDabCentersScratch[base + 1] = dab.y;
              this.gpuDabCentersScratch[base + 2] = dab.radiusX;
              this.gpuDabCentersScratch[base + 3] = dab.radiusY;
              const exponent = 1 - dab.hardness < 4e-7 ? 1e6 : 0.4 / (1 - dab.hardness);
              this.gpuDabParamsScratch[base] = dab.flow;
              this.gpuDabParamsScratch[base + 1] = exponent;
              this.gpuDabParamsScratch[base + 2] = dab.pencil ? 1 : 0;
              this.gpuDabParamsScratch[base + 3] = dab.buildUp;
            }

            if (uniformFlow) {
              targetFbo.bind();
              gl.enable(gl.SCISSOR_TEST);
              gl.scissor(lx0, glScissorY, lw, lh);
              gl.enable(gl.BLEND);
              gl.blendEquation(gl.FUNC_ADD);
              gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
              try {
                dabProgram.use();
                if (selection) {
                  selection.texture.bind(0);
                  dabProgram.setUniform('uSelection', { kind: 'sampler2D', value: 0 });
                  dabProgram.setUniform('uSelectionShift', [selection.shiftX, selection.shiftY]);
                }
                dabProgram.setUniform('uTexSize', [coverageTexture.width, coverageTexture.height]);
                dabProgram.setUniform('uOrigin', [activeState.originX, activeState.originY]);
                dabProgram.setUniform('uScale', activeState.scale);
                dabProgram.setUniform('uDabCount', { kind: 'int', value: chunkLen });
                dabProgram.setUniform('uDabCentersRadii[0]', {
                  kind: 'vec4Array',
                  value: this.gpuDabCentersScratch.subarray(0, chunkLen * 4),
                });
                dabProgram.setUniform('uDabParams[0]', {
                  kind: 'vec4Array',
                  value: this.gpuDabParamsScratch.subarray(0, chunkLen * 4),
                });
                this.quad.drawFullscreen(dabProgram);
              } finally {
                gl.disable(gl.BLEND);
              }
            } else {
              const seqProgram = selection
                ? (this.gpuClippedDabSeqProgram ??= new Program(gl, fullscreenVertexShader, gpuBrushDabSeqFragmentShader(true)))
                : (this.gpuBrushDabSeqProgram ??= new Program(gl, fullscreenVertexShader, gpuBrushDabSeqFragmentShader(false)));
              let scratch = this.gpuCoverageScratchTexture;
              if (!scratch || scratch.width < lw || scratch.height < lh) {
                const sw = Math.max(scratch?.width ?? 0, (lw + 255) & ~255);
                const sh = Math.max(scratch?.height ?? 0, (lh + 255) & ~255);
                scratch?.destroy();
                this.gpuCoverageScratchTexture = null;
                scratch = this.createGpuCoverageTexture(sw, sh, 1);
                this.gpuCoverageScratchTexture = scratch;
              }
              const readFbo = gl.createFramebuffer();
              const drawFbo = gl.createFramebuffer();
              try {
                if (readFbo && drawFbo) {
                  gl.disable(gl.SCISSOR_TEST);
                  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
                  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, coverageTexture.handle, 0);
                  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
                  gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scratch.handle, 0);
                  gl.blitFramebuffer(lx0, glScissorY, lx0 + lw, glScissorY + lh, 0, 0, lw, lh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
                }
              } finally {
                if (readFbo) gl.deleteFramebuffer(readFbo);
                if (drawFbo) gl.deleteFramebuffer(drawFbo);
              }
              targetFbo.bind();
              gl.enable(gl.SCISSOR_TEST);
              gl.scissor(lx0, glScissorY, lw, lh);
              seqProgram.use();
              scratch.bind(0);
              seqProgram.setUniform('uPrevCoverage', { kind: 'sampler2D', value: 0 });
              if (selection) {
                selection.texture.bind(1);
                seqProgram.setUniform('uSelection', { kind: 'sampler2D', value: 1 });
                seqProgram.setUniform('uSelectionShift', [selection.shiftX, selection.shiftY]);
              }
              seqProgram.setUniform('uTexSize', [coverageTexture.width, coverageTexture.height]);
              seqProgram.setUniform('uOrigin', [activeState.originX, activeState.originY]);
              seqProgram.setUniform('uScale', activeState.scale);
              const scratchOffsetLoc = gl.getUniformLocation(seqProgram.handle, 'uScratchOffset');
              if (scratchOffsetLoc !== null) {
                gl.uniform2i(scratchOffsetLoc, lx0, glScissorY);
              }
              seqProgram.setUniform('uDabCount', { kind: 'int', value: chunkLen });
              seqProgram.setUniform('uDabCentersRadii[0]', {
                kind: 'vec4Array',
                value: this.gpuDabCentersScratch.subarray(0, chunkLen * 4),
              });
              seqProgram.setUniform('uDabParams[0]', {
                kind: 'vec4Array',
                value: this.gpuDabParamsScratch.subarray(0, chunkLen * 4),
              });
              this.quad.drawFullscreen(seqProgram);
            }
          }
        } finally {
          targetFbo.destroy();
        }
      });
    }

    return {
      coverageTexture,
      scale: activeState.scale,
      originX: activeState.originX,
      originY: activeState.originY,
      usedW: activeState.usedW,
      usedH: activeState.usedH,
      fullCoarseW,
      fullCoarseH,
    };
  }

  /**
   * The dab program and bound selection for a stroke. `undefined` means the selection
   * could not be put on the GPU: the caller must report failure so the stroke is
   * rasterized on the CPU, never painted unclipped.
   */
  private resolveSelectionClip(clip: GpuSelectionClip | null | undefined, plain: Program): {
    dab: Program;
    selection: { readonly texture: Texture; readonly shiftX: number; readonly shiftY: number } | null;
  } | undefined {
    if (!clip) {
      return { dab: plain, selection: null };
    }
    const texture = this.host.selectionTexture(clip.selection);
    if (!texture || !Number.isFinite(clip.shiftX) || !Number.isFinite(clip.shiftY)) {
      return undefined;
    }
    this.gpuClippedDabProgram ??= new Program(this.gl, fullscreenVertexShader, gpuBrushDabBlendFragmentShader(true));
    return { dab: this.gpuClippedDabProgram, selection: { texture, shiftX: clip.shiftX, shiftY: clip.shiftY } };
  }

  /**
   * GPU-only pre-gesture composite snapshot for Clone Stamp when `Sample Merged`
   * is enabled, avoiding a synchronous document-sized CPU readback on pointer-down.
   */
  stageCloneMergedSource(document: Document): boolean {
    if (this.host.unavailable() || document.width < 1 || document.height < 1) {
      return false;
    }
    try {
      for (const layer of document.layers) {
        if (layer.type === 'raster' && layer.visible) {
          this.host.materializeLayerPreviewTexture(layer.id);
        }
      }
      let merged = this.cloneMergedSourceTexture;
      if (
        merged
        && this.cloneMergedWitness
        && merged.width === document.width
        && merged.height === document.height
        && merged.internalFormat === this.formats.internalFormat
        && merged.format === this.formats.format
        && merged.type === this.formats.type
        && this.host.mergedWitnessMatches(this.cloneMergedWitness, document)
      ) {
        return true;
      }
      const source = this.host.mergedSampleTexture(document);
      if (source.width !== document.width || source.height !== document.height) {
        return false;
      }
      if (
        !merged
        || merged.internalFormat !== this.formats.internalFormat
        || merged.format !== this.formats.format
        || merged.type !== this.formats.type
      ) {
        merged?.destroy();
        merged = new Texture(this.gl, {
          width: document.width,
          height: document.height,
          internalFormat: this.formats.internalFormat,
          format: this.formats.format,
          type: this.formats.type,
          filter: this.gl.NEAREST,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
        this.cloneMergedSourceTexture = merged;
      } else if (merged.width !== document.width || merged.height !== document.height) {
        merged.resize(document.width, document.height);
      }
      this.host.copyTexture(source, merged);
      this.cloneMergedDocumentId = document.id;
      this.cloneMergedWitness = this.host.captureMergedWitness(document);
      return true;
    } catch {
      this.cloneMergedWitness = null;
      return false;
    }
  }

  /**
   * Evaluates batched analytic brush dabs into a windowed float16 coverage FBO and
   * composites the dirty rectangle from `backupId` into `destination` without CPU
   * coverage rasterization or RGBA8 byte uploads.
   */
  applyBrushDabs(
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly GpuBrushDabInput[],
    restyle: boolean,
    color: readonly [number, number, number, number],
    opacity: number,
    erase = false,
    blendMode: BlendMode = 'normal',
    effect?: PaintCoverageEffect,
    selectionClip?: GpuSelectionClip | null,
  ): boolean {
    if (this.host.unavailable()) {
      return false;
    }
    if (kind === 'layer') {
      this.host.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.host.drawableTexture(layerId, kind);
    const backup = this.host.sourceTexture(backupId);
    if (!destination || !backup || destination.width !== width || destination.height !== height) {
      return false;
    }
    const rx = Math.max(0, Math.min(rect.x, width - 1));
    const ry = Math.max(0, Math.min(rect.y, height - 1));
    const rw = Math.max(0, Math.min(rect.w, width - rx));
    const rh = Math.max(0, Math.min(rect.h, height - ry));
    if (rw <= 0 || rh <= 0) {
      return true;
    }
    const programs = this.ensurePrograms();
    const clipped = this.resolveSelectionClip(selectionClip, programs.dab);
    if (!clipped) {
      return false;
    }
    if (effect?.type === 'convolve') {
      // Blur/Sharpen's kernel reads past the write rect; pad the lazy-backup read rect so
      // boundary neighbours are materialized before the shader fetches them.
      const reach = effect.radius;
      const readX = Math.max(0, rx - reach);
      const readY = Math.max(0, ry - reach);
      const extraReadRect = {
        x: readX,
        y: readY,
        w: Math.min(width, rx + rw + reach) - readX,
        h: Math.min(height, ry + rh + reach) - readY,
      };
      this.host.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, { x: rx, y: ry, w: rw, h: rh }, extraReadRect);
    } else {
      this.host.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    }
    this.gpuCoverageLayerId = layerId;
    const stamped = this.stampGpuDabsIntoCoverage(
      strokeKey,
      width,
      height,
      { x: rx, y: ry, w: rw, h: rh },
      dabs,
      restyle,
      clipped.dab,
      clipped.selection,
    );
    if (!stamped) {
      return false;
    }

    const scissorY = height - (ry + rh);
    const validMinX = Math.max(0.5, stamped.originX + 0.5);
    const validMinY = Math.max(0.5, stamped.originY + 0.5);
    const validMaxX = Math.min(stamped.fullCoarseW - 0.5, stamped.originX + stamped.usedW - 0.5);
    const validMaxY = Math.min(stamped.fullCoarseH - 0.5, stamped.originY + stamped.usedH - 0.5);

    this.host.withGlState(() => {
      const across = effect?.type === 'convolve' && effect.radius > 0
        ? this.drawConvolveAcross(backup, { x: rx, y: scissorY, w: rw, h: rh }, effect.sigma, effect.radius) : null;
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        programs.paint.use();
        backup.bind(0);
        stamped.coverageTexture.bind(1);
        programs.paint.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        programs.paint.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        programs.paint.setUniform('uDestSize', [width, height]);
        programs.paint.setUniform('uTexSize', [stamped.coverageTexture.width, stamped.coverageTexture.height]);
        programs.paint.setUniform('uOrigin', [stamped.originX, stamped.originY]);
        programs.paint.setUniform('uValidMin', [validMinX, validMinY]);
        programs.paint.setUniform('uValidMax', [Math.max(validMinX, validMaxX), Math.max(validMinY, validMaxY)]);
        programs.paint.setUniform('uScale', stamped.scale);
        programs.paint.setUniform('uColor', color);
        programs.paint.setUniform('uOpacity', opacity);
        this.host.setPaintCoverageUniforms(kind, erase, effect, programs.paint);
        // Always named: an unset sampler reads unit 0.
        (across ?? stamped.coverageTexture).bind(2);
        programs.paint.setUniform('uConvolveAcross', { kind: 'sampler2D', value: 2 });
        if (effect?.type === 'convolve') {
          programs.paint.setUniform('uMode', { kind: 'int', value: 5 });
          programs.paint.setUniform('uConvolveSigma', effect.sigma);
          programs.paint.setUniform('uConvolveGain', effect.gain);
          programs.paint.setUniform('uConvolveOrigin', [rx, scissorY - effect.radius]);
        }
        programs.paint.setUniform('uConvolveRadius', { kind: 'int', value: effect?.type === 'convolve' ? effect.radius : 0 });
        programs.paint.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
        this.quad.drawFullscreen(programs.paint);
      } finally {
        target.destroy();
      }
    });
    this.host.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    return true;
  }

  /** Draws Blur/Sharpen's first pass for `rect` (in GL rows) and `radius` rows either side, from texel (0, 0) of the answer. */
  private drawConvolveAcross(source: Texture, rect: RegionRect, sigma: number, radius: number): Texture {
    const height = rect.h + 2 * radius;
    let texture = this.convolveAcrossTexture;
    if (!texture || texture.width < rect.w || texture.height < height) {
      const width = Math.max(rect.w, texture?.width ?? 0);
      const rows = Math.max(height, texture?.height ?? 0);
      texture?.destroy();
      this.convolveAcrossTexture = null;
      texture = new Texture(this.gl, { width, height: rows, ...this.formats, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE });
      this.convolveAcrossTexture = texture;
    }
    const program = this.convolveAcrossProgram ??= new Program(this.gl, fullscreenVertexShader, convolveAcrossFragmentShader);
    const target = new Framebuffer(this.gl, texture, false);
    try {
      target.bind();
      this.gl.enable(this.gl.SCISSOR_TEST);
      this.gl.scissor(0, 0, rect.w, height);
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uConvolveOrigin', [rect.x, rect.y - radius]);
      program.setUniform('uConvolveRadius', { kind: 'int', value: radius });
      program.setUniform('uConvolveSigma', sigma);
      this.quad.drawFullscreen(program);
    } finally {
      target.destroy();
    }
    return texture;
  }

  /**
   * Evaluates batched analytic Clone Stamp dabs on the GPU and composites linear-light
   * texels directly from `backupId` (active layer) or `cloneMergedSourceTexture`
   * (Sample Merged) over the stroke's dirty rectangle.
   */
  applyCloneDabs(
    layerId: string,
    backupId: string,
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly GpuBrushDabInput[],
    restyle: boolean,
    opacity: number,
    sampleMerged: boolean,
    sampleOffset: { readonly x: number; readonly y: number },
    layerGeometry: {
      readonly offset: { readonly x: number; readonly y: number };
      readonly rotation: number;
      readonly size: { readonly w: number; readonly h: number };
    },
    selectionClip?: GpuSelectionClip | null,
  ): boolean {
    if (this.host.unavailable()) {
      return false;
    }
    this.host.materializeLayerPreviewTexture(layerId);
    const destination = this.host.drawableTexture(layerId, 'layer');
    const backup = this.host.sourceTexture(backupId);
    const cloneSource = sampleMerged ? this.cloneMergedSourceTexture : backup;
    if (!destination || !backup || !cloneSource || destination.width !== width || destination.height !== height) {
      return false;
    }
    const rx = Math.max(0, Math.min(rect.x, width - 1));
    const ry = Math.max(0, Math.min(rect.y, height - 1));
    const rw = Math.max(0, Math.min(rect.w, width - rx));
    const rh = Math.max(0, Math.min(rect.h, height - ry));
    if (rw <= 0 || rh <= 0) {
      return true;
    }
    const programs = this.ensurePrograms();
    const clipped = this.resolveSelectionClip(selectionClip, programs.dab);
    if (!clipped) {
      return false;
    }
    const extraReadRect = sampleMerged
      ? null
      : {
          x: Math.floor(rx + sampleOffset.x),
          y: Math.floor(ry + sampleOffset.y),
          w: rw + 2,
          h: rh + 2,
        };
    this.host.ensureLazyBackupBeforeRegionWrite(backupId, layerId, 'layer', { x: rx, y: ry, w: rw, h: rh }, extraReadRect);

    this.gpuCoverageLayerId = layerId;
    const stamped = this.stampGpuDabsIntoCoverage(
      strokeKey,
      width,
      height,
      { x: rx, y: ry, w: rw, h: rh },
      dabs,
      restyle,
      clipped.dab,
      clipped.selection,
    );
    if (!stamped) {
      return false;
    }

    const scissorY = height - (ry + rh);
    const validMinX = Math.max(0.5, stamped.originX + 0.5);
    const validMinY = Math.max(0.5, stamped.originY + 0.5);
    const validMaxX = Math.min(stamped.fullCoarseW - 0.5, stamped.originX + stamped.usedW - 0.5);
    const validMaxY = Math.min(stamped.fullCoarseH - 0.5, stamped.originY + stamped.usedH - 0.5);
    const rotation = Number.isFinite(layerGeometry.rotation) ? layerGeometry.rotation : 0;

    this.host.withGlState(() => {
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        programs.clone.use();
        backup.bind(0);
        stamped.coverageTexture.bind(1);
        cloneSource.bind(2);
        programs.clone.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        programs.clone.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        programs.clone.setUniform('uCloneSource', { kind: 'sampler2D', value: 2 });
        programs.clone.setUniform('uDestSize', [width, height]);
        programs.clone.setUniform('uCloneSourceSize', [cloneSource.width, cloneSource.height]);
        programs.clone.setUniform('uTexSize', [stamped.coverageTexture.width, stamped.coverageTexture.height]);
        programs.clone.setUniform('uOrigin', [stamped.originX, stamped.originY]);
        programs.clone.setUniform('uValidMin', [validMinX, validMinY]);
        programs.clone.setUniform('uValidMax', [Math.max(validMinX, validMaxX), Math.max(validMinY, validMaxY)]);
        programs.clone.setUniform('uScale', stamped.scale);
        programs.clone.setUniform('uOpacity', opacity);
        programs.clone.setUniform('uSampleSpace', { kind: 'int', value: sampleMerged ? 1 : 0 });
        programs.clone.setUniform('uSampleOffset', [sampleOffset.x, sampleOffset.y]);
        programs.clone.setUniform('uLayerOffset', [layerGeometry.offset.x, layerGeometry.offset.y]);
        programs.clone.setUniform('uLayerDisplaySize', [layerGeometry.size.w, layerGeometry.size.h]);
        programs.clone.setUniform('uLayerCosSin', [Math.cos(rotation), Math.sin(rotation)]);
        programs.clone.setUniform('uChannelWrite', this.host.paintChannelWrite('layer'));
        this.quad.drawFullscreen(programs.clone);
      } finally {
        target.destroy();
      }
    });
    this.host.bumpLayerSourceRevisionRegion(layerId, 'layer', { x: rx, y: ry, w: rw, h: rh });
    return true;
  }
}
