import { maskPropertiesFragmentShader } from './shaders/maskProperties';
import { documentForMaskOverlay, maskCompositeGeometry, maskGeometry } from '@/lib/layer/maskProperties';
import { documentToSourcePoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import type { CreativePartnerCaptureRegistryV1, CreativePartnerNativeCaptureV1 } from './gl/creativePartnerCaptureLease';
import type { CreativePartnerGpuProofV1, CreativePartnerGpuReducedNativeCaptureV1 } from './gl/creativePartnerGpuProof';
import type { SubjectCutoutGpuRefiner } from './gl/subjectCutoutGpuRefine';
import type { CreativePartnerTileBatchReadbackInputV1, CreativePartnerTileReadbackInputV1 } from './gl/creativePartnerTileReadback';
import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import { recordFrameTiming } from './gl/programDiagnostics';
import type { IdleProgramWarmup } from './gl/idleProgramWarmup';
import type { HistogramData } from '@/model/Histogram';
import {
  blendIfChannelIndex,
  blendIfRangeStops,
  isDefaultBlendIf,
  layerSourceSize,
  type Layer,
} from '@/model/Layer';
import { buildLayerSequence, type LayerSequenceEntry } from '@/model/LayerClipping';
import type { BlendMode } from '@/model/types';
import {
  ALL_CHANNELS_TARGETED,
  ALL_CHANNELS_VISIBLE,
  channelViewUniforms,
  channelWriteMask,
  type CanvasSize,
  type ChannelTarget,
  type ChannelView,
  type PaintCoverageEffect,
  type Viewport,
} from '@/model/EditorValueTypes';
import type { RgbaColor } from '@/lib/color/color';
import {
  effectComparisonCaptureKey,
  type TransientComparisonCheckpointHandleV1,
} from '@/lib/effect/effectComparison';
import { homographyFromRect, homographyToColumnMajor, invertHomography } from '@/lib/homography';
import { quadCorners, quadTransform } from '@/lib/layer/layerQuad';
import {
  createPerfAccumulator,
  pushPerfSample,
  recordCompositeMode,
  summarizePerf,
  type BenchmarkResult,
  type PerfStats,
} from '@/lib/platform/perfStats';

import { getBlendModeDefinition } from './blendModes';
import {
  planIncrementalComposite,
  unionDirtyState,
  type DocDirtyState,
  type RegionRect,
} from './compositeDirtyRegion';
import { CompositorReadback, type ReadbackPixels, type ReadbackPixels16 } from './CompositorReadback';
import { LayerStyleRenderer } from './LayerStyleRenderer';
import { passThroughGroupEligibility, passThroughGroupIsolationReasons } from './groupCompositing';
import { histogramFromPixels, paintBlendModeIndex } from './histogram';
import {
  ResourceManager,
  type LayerResourceSnapshot,
  type ResourceManagerSnapshot,
} from './ResourceManager';
import { createGL, type GLCaps, type GLTextureFormats } from './gl/context';
import { FboPool } from './gl/fboPool';
import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';

/** Opaque, read-only identity proof for one exact resident layer texture. */
export interface LayerResourceResidencyWitnessV1 {
  readonly __layerResourceResidencyWitnessV1?: never;
}
/** Opaque identity proof for every document-owned source texture and mask. */
export interface DocumentResourceResidencyWitnessV1 {
  readonly __documentResourceResidencyWitnessV1?: never;
}
/** Opaque identity proof that the rendered document composite pixels have not changed. */
export interface CompositeReadbackWitnessV1 {
  readonly __compositeReadbackWitnessV1?: never;
}
import { captureRawTextureSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from './gl/rawTextureSnapshot';
import type { AgentDocumentGeometryResourceBundle, AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import {
  GPU_COVERAGE_BLEED_PX,
  releaseCachedTileAtlas,
  warmHalfPacker,
  type AsyncRawTextureTilePairCapture,
  type CaptureRawTextureTilesOptions,
  type RawTextureTileSnapshot,
} from './gl/rawTextureTileSnapshot';
import { getTexImageSourceSize, Texture } from './gl/texture';
import {
  askDraftPreviewScale,
  askStarterThumbnailScale,
  resolveAskDraftPreviewWindow,
  scaleAdjustmentEffectsForPreview,
  scaleAskDraftDocument,
  shouldPreviewAtViewport,
  windowAskDraftDocument,
  type AskDraftPreviewWindow,
  type AskDraftSelectionCache,
} from './askDraftPreview';
import { OpExecutor, type SelectionClip } from './ops/executor';
import { effectsHash } from './ops/registry';
import { blendModeGLSL } from './shaders/blend';
import {
  blendIfGLSL,
  blendIfUniformsGLSL,
  colorManagementGLSL,
  fullscreenVertexShader,
  premultipliedMixGLSL,
  utilityGLSL,
} from './shaders/common';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Readback Exports and Shader Library — Compositor-specific GLSL stays beside the programs and readback types that consume it.
//   2. Drawable Contracts and Blend Uniforms — Drawable variants and Blend If uploads define the class's render inputs.
//   3. GPU Compositor                      — Resource ownership, mutation, compositing, presentation, readback, and cleanup share one GL lifecycle.
// Search for "── N." to jump. Readers that parse this file as text: Compositor.agentTextResource.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Readback Exports and Shader Library ────────────────────────────────────

export type { ReadbackPixels, ReadbackPixels16 } from './CompositorReadback';

export interface DraftThumbnailSampler {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  setMask?(layerId: string, topDownCoverage: Float32Array | null): void;
  sample(variant: Document): ReadbackPixels;
  dispose(): void;
}

const convertFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;

${colorManagementGLSL}

void main() {
  vec4 srgb = texture(uSource, vec2(vUv.x, 1.0 - vUv.y));
  outColor = vec4(srgb_to_linear(clamp(srgb.rgb, 0.0, 1.0)), srgb.a);
}
`;

const copyFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
out vec4 outColor;

void main() {
  outColor = texture(uSource, vUv);
}
`;

// Liquify warp: resample the source through a coarse RG32F displacement grid.
// The grid stores a per-cell backward offset in grid pixels; the shader reads it
// with manual bilinear interpolation (texelFetch — works on float textures with
// no linear-filter extension) and samples the source at `uv + offset/gridSize`.
const warpFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uDisplacement;
uniform vec2 uGridSize;
out vec4 outColor;

ivec2 clampCoord(ivec2 coord, ivec2 maxCoord) {
  return ivec2(clamp(coord.x, 0, maxCoord.x), clamp(coord.y, 0, maxCoord.y));
}

vec2 sampleDisplacement(vec2 uv) {
  vec2 grid = uv * uGridSize - 0.5;
  vec2 base = floor(grid);
  vec2 frac = grid - base;
  ivec2 origin = ivec2(base);
  ivec2 maxCoord = ivec2(uGridSize) - ivec2(1);
  vec2 d00 = texelFetch(uDisplacement, clampCoord(origin + ivec2(0, 0), maxCoord), 0).xy;
  vec2 d10 = texelFetch(uDisplacement, clampCoord(origin + ivec2(1, 0), maxCoord), 0).xy;
  vec2 d01 = texelFetch(uDisplacement, clampCoord(origin + ivec2(0, 1), maxCoord), 0).xy;
  vec2 d11 = texelFetch(uDisplacement, clampCoord(origin + ivec2(1, 1), maxCoord), 0).xy;
  return mix(mix(d00, d10, frac.x), mix(d01, d11, frac.x), frac.y);
}

void main() {
  vec2 offset = sampleDisplacement(vUv);
  vec2 uv = clamp(vUv + offset / uGridSize, vec2(0.0), vec2(1.0));
  outColor = texture(uSource, uv);
}
`;

const flipFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform int uFlipH;
uniform int uFlipV;
out vec4 outColor;

void main() {
  vec2 uv = vUv;
  if (uFlipH == 1) uv.x = 1.0 - uv.x;
  if (uFlipV == 1) uv.y = 1.0 - uv.y;
  outColor = texture(uSource, uv);
}
`;

const rotateFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform int uClockwise;
out vec4 outColor;

void main() {
  vec2 uv = (uClockwise == 1) ? vec2(1.0 - vUv.y, vUv.x) : vec2(vUv.y, 1.0 - vUv.x);
  outColor = texture(uSource, uv);
}
`;

// Layer styles: extract a (possibly offset) alpha-only coverage from the layer, for shadow/glow generation.
const blendCompositeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uLayer;
uniform sampler2D uMask;
uniform sampler2D uClipBase;
uniform vec2 uDocumentSize;
uniform vec2 uLayerOffset;
uniform vec2 uLayerSize;
uniform float uLayerRotation;
// Optional perspective quad (docs/adr/0012-layer-quad-transform.md): document px →
// layer px. Read only when uUseHomography is 1; rotation-only layers keep the
// cheaper branch below untouched.
uniform mat3 uInverseHomography;
uniform int uUseHomography;
uniform float uOpacity;
uniform int uHasMask;
uniform int uHasClipBase;
uniform int uLayerIsDocument;
uniform int uFIndex;
uniform int uBlendSpace;
uniform int uCompositeAtop;
uniform int uLegacyComposite;
uniform int uClampBlend;
// Blend If (Photoshop "Blending Options"). Stops arrive pre-divided by 255 and pre-sorted
// ascending as (blackFull, blackFade, whiteFade, whiteFull); see src/model/Layer.ts.
${blendIfUniformsGLSL}
out vec4 outColor;

${colorManagementGLSL}
${blendModeGLSL}

${blendIfGLSL}

vec2 rotatePoint(vec2 p, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void main() {
  vec4 base = texture(uBase, vUv);
  vec2 docPx = vec2(vUv.x * uDocumentSize.x, (1.0 - vUv.y) * uDocumentSize.y);
  vec2 layerUv;

  if (uLayerIsDocument == 1) {
    layerUv = vUv;
  } else {
    vec2 layerPx;

    if (uUseHomography == 1) {
      vec3 h = uInverseHomography * vec3(docPx, 1.0);

      if (h.z <= 1e-6) {
        // On or beyond the w = 0 horizon: this document pixel is not on the layer.
        outColor = base;
        return;
      }

      layerPx = h.xy / h.z;
    } else {
      vec2 layerCenter = uLayerOffset + uLayerSize * 0.5;
      layerPx = rotatePoint(docPx - layerCenter, -uLayerRotation) + uLayerSize * 0.5;
    }

    if (layerPx.x < 0.0 || layerPx.y < 0.0 || layerPx.x >= uLayerSize.x || layerPx.y >= uLayerSize.y) {
      outColor = base;
      return;
    }

    layerUv = vec2(layerPx.x / uLayerSize.x, 1.0 - layerPx.y / uLayerSize.y);
  }

  vec4 layer = texture(uLayer, layerUv);
  float mask = (uHasMask == 1) ? texture(uMask, layerUv).r : 1.0;
  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  // Blend If changes COVERAGE, never colour, so it folds into the same term as opacity/mask/clip
  // base. That is what makes every blend mode honour it — including the structural modes (erase,
  // merge, split, anti-erase, colour erase) that return before the ordinary blend path.
  // Where base.a is 0 the backdrop colour is undefined and reads as black; inert under the default.
  float blendIf = blend_if_factor(uHasBlendIf, uBlendIfChannel, uBlendIfThis, uBlendIfUnder, layer.rgb, base.rgb);
  outColor = blend_rgba(
    base,
    layer,
    clamp(uOpacity * mask * clipBase * blendIf, 0.0, 1.0),
    uFIndex,
    uBlendSpace,
    uCompositeAtop,
    uLegacyComposite,
    uClampBlend,
    docPx
  );
}
`;

const applyMaskFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uMask;
out vec4 outColor;

void main() {
  vec4 source = texture(uSource, vUv);
  float mask = texture(uMask, vUv).r;
  outColor = vec4(source.rgb, source.a * mask);
}
`;

const presentFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uAccumulator;
uniform vec2 uCanvasSize;
uniform vec2 uDocumentSize;
uniform vec2 uPan;
uniform float uZoom;
uniform float uDevicePixelRatio;
uniform vec3 uBackdropSrgb;
uniform sampler2D uInspectMask;
uniform int uMaskView;
uniform mat3 uDocumentToMask;
uniform vec2 uMaskSize;
// Channel view (IMP51). 0 = ordinary composite, 1 = one colour channel as grey, 2 = a colour subset
// with the hidden components zeroed, 3 = alpha as grey. Purely a VIEW: the accumulator, the
// readback, the histogram, and every export are untouched.
uniform int uChannelMode;
uniform vec3 uChannelMask;
out vec4 outColor;

${colorManagementGLSL}
${utilityGLSL}

void main() {
  vec2 screenPx = vec2(gl_FragCoord.x, uCanvasSize.y * uDevicePixelRatio - gl_FragCoord.y) / uDevicePixelRatio;
  vec2 imagePx = (screenPx - uPan) / uZoom;

  if (imagePx.x < 0.0 || imagePx.y < 0.0 || imagePx.x >= uDocumentSize.x || imagePx.y >= uDocumentSize.y) {
    outColor = vec4(uBackdropSrgb, 1.0);
    return;
  }

  vec2 imageUv = vec2(imagePx.x / uDocumentSize.x, 1.0 - imagePx.y / uDocumentSize.y);
  vec4 linearColor = texture(uAccumulator, imageUv);

  if (uMaskView != 0) {
    vec3 mapped = uDocumentToMask * vec3(imagePx, 1.0);
    vec2 px = mapped.xy / mapped.z;
    bool inside = mapped.z > 0.0 && all(greaterThanEqual(px, vec2(0.0))) && all(lessThan(px, uMaskSize));
    float coverage = inside ? texture(uInspectMask, vec2(px.x / uMaskSize.x, 1.0 - px.y / uMaskSize.y)).r : 0.0;
    if (uMaskView == 1) { outColor = vec4(vec3(coverage), 1.0); return; }
    vec3 checkerLinear = srgb_to_linear(checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio));
    vec3 display = linear_to_srgb(mix(checkerLinear, clamp(linearColor.rgb, 0.0, 1.0), clamp(linearColor.a, 0.0, 1.0)));
    outColor = vec4(mix(display, vec3(1.0, 0.0, 0.12), (1.0 - coverage) * 0.5), 1.0);
    return;
  }

  if (uChannelMode != 0) {
    // A channel is inspected in DISPLAY values — the same space the Histogram plots and the same
    // numbers Photoshop shows — so the encode happens before the component is picked. Channels are
    // presented opaque on their own, without the transparency checker, exactly as Photoshop does.
    vec3 srgb = linear_to_srgb(clamp(linearColor.rgb, 0.0, 1.0));

    if (uChannelMode == 3) {
      outColor = vec4(vec3(clamp(linearColor.a, 0.0, 1.0)), 1.0);
      return;
    }

    if (uChannelMode == 1) {
      outColor = vec4(vec3(dot(srgb, uChannelMask)), 1.0);
      return;
    }

    outColor = vec4(srgb * uChannelMask, 1.0);
    return;
  }

  vec3 checkerSrgb = checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio);
  vec3 checkerLinear = srgb_to_linear(checkerSrgb);
  vec3 compositedLinear = mix(checkerLinear, clamp(linearColor.rgb, 0.0, 1.0), clamp(linearColor.a, 0.0, 1.0));
  outColor = vec4(linear_to_srgb(compositedLinear), 1.0);
}
`;

// Repaint the captured, display-referred Before frame only on the left side of
// the document split. The full After frame is presented first; discarded
// fragments therefore leave its pixels untouched. Keeping this snapshot at
// drawing-buffer resolution avoids retaining another document-sized RGBA16F
// target just to support an on-screen comparison affordance.
const comparisonOverlayFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uBeforeScreen;
uniform vec2 uCanvasSize;
uniform vec2 uDocumentSize;
uniform vec2 uPan;
uniform float uZoom;
uniform float uDevicePixelRatio;
uniform float uSplit;
out vec4 outColor;

void main() {
  vec2 screenPx = vec2(gl_FragCoord.x, uCanvasSize.y * uDevicePixelRatio - gl_FragCoord.y) / uDevicePixelRatio;
  vec2 imagePx = (screenPx - uPan) / uZoom;
  bool outsideDocument = imagePx.x < 0.0 || imagePx.y < 0.0 || imagePx.x >= uDocumentSize.x || imagePx.y >= uDocumentSize.y;

  if (outsideDocument || imagePx.x >= uDocumentSize.x * uSplit) {
    discard;
  }

  outColor = texture(uBeforeScreen, vUv);
}
`;

const adjustmentMixFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uBase;',
  'uniform sampler2D uAdjusted;',
  'uniform sampler2D uMask;',
  'uniform sampler2D uClipBase;',
  'uniform float uOpacity;',
  'uniform int uHasMask;',
  'uniform int uHasClipBase;',
  blendIfUniformsGLSL,
  'out vec4 outColor;',
  colorManagementGLSL,
  blendIfGLSL,
  premultipliedMixGLSL,
  'void main() {',
  '  vec4 base = texture(uBase, vUv);',
  '  vec4 adjusted = texture(uAdjusted, vUv);',
  '  float mask = (uHasMask == 1) ? texture(uMask, vUv).r : 1.0;',
  '  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;',
  // An adjustment layer's "This Layer" band tests its own adjusted result and "Underlying Layer"
  // the backdrop it sits on, matching what Photoshop tests for an adjustment layer. This program
  // does not go through blend_rgba, so the factor is folded in here by hand.
  '  float blendIf = blend_if_factor(uHasBlendIf, uBlendIfChannel, uBlendIfThis, uBlendIfUnder, adjusted.rgb, base.rgb);',
  // Mask the completed stack once, in document space. Exact endpoints also retain native
  // negative/HDR values without cancellation from evaluating an unnecessary interpolation.
  '  float coverage = clamp(uOpacity * clipBase * blendIf * mask, 0.0, 1.0);',
  '  if (coverage == 0.0) { outColor = base; return; }',
  '  if (coverage == 1.0) { outColor = adjusted; return; }',
  // A straight-alpha mix here would reveal the hidden RGB of whichever operand is more
  // transparent (an alpha-changing effect such as Gradient Map makes them differ), so the
  // fractional case interpolates premultiplied and un-premultiplies once.
  '  outColor = mix_straight_alpha(base, adjusted, coverage);',
  '}',
].join('\n');

const histogramFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  outColor = vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);',
  '}',
].join('\n');

const paintCoverageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uCoverage;',
  'uniform vec4 uColor;',
  'uniform float uOpacity;',
  'uniform int uMode;',
  'uniform int uBlendMode;',
  'uniform float uExposure;',
  'uniform int uTransferRange;',
  'uniform int uSpongeMode;',
  'uniform float uSpongeRate;',
  // Per-component write mask, 1 = this component may change. All ones is the ordinary stroke.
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
  'vec3 paintBlend(vec4 dst, vec4 src) {',
  '  if (dst.a <= 1e-6 || uBlendMode == 0) return src.rgb;',
  '  if (uBlendMode == 1) return dst.rgb * src.rgb;',
  '  if (uBlendMode == 2) return 1.0 - (1.0 - dst.rgb) * (1.0 - src.rgb);',
  '  return src.rgb;',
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
  '  ivec2 fragPx = ivec2(gl_FragCoord.xy);',
  '  ivec2 texSize = textureSize(uSource, 0);',
  '  vec4 dst = texelFetch(uSource, fragPx, 0);',
  // Exact texel lookup and zero-coverage early exit keep uncovered pixels inside a
  // scissored or whole-drawable pass bit-identical to the backup texture, so tightened
  // stroke undo tiles never miss bilinear coverage bleed or zero-alpha srcOver rounding.
  '  float cov = texelFetch(uCoverage, ivec2(fragPx.x, texSize.y - 1 - fragPx.y), 0).r * clamp(uOpacity, 0.0, 1.0);',
  '  if (cov <= 0.0) {',
  '    outColor = dst;',
  '    return;',
  '  }',
  '  if (uMode == 1) {',
  '    outColor = vec4(dst.rgb, dst.a * (1.0 - cov));',
  '  } else if (uMode == 2) {',
  '    float value = mix(dst.r, uColor.r, cov);',
  '    outColor = vec4(vec3(value), 1.0);',
  '  } else if (uMode == 3) {',
  '    vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '    vec3 adjusted = clamp(dodgeBurn(encoded), 0.0, 1.0);',
  '    outColor = vec4(mix(dst.rgb, srgb_to_linear(adjusted), cov), dst.a);',
  '  } else if (uMode == 4) {',
  '    vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '    vec3 hsl = rgb2hsl(encoded);',
  '    hsl.y = uSpongeMode == 0 ? clamp(hsl.y * (1.0 + 0.333333 * uSpongeRate), 0.0, 1.0) : hsl.y * (1.0 - 0.333333 * uSpongeRate);',
  '    outColor = vec4(mix(dst.rgb, srgb_to_linear(clamp(hsl2rgb(hsl), 0.0, 1.0)), cov), dst.a);',
  '  } else {',
  '    outColor = srcOver(dst, vec4(paintBlend(dst, uColor), uColor.a), cov);',
  '  }',
  // Channel restriction (IMP51). Deliberately NOT gl.colorMask: the caller draws into a POOLED
  // framebuffer and then copies the whole thing back over the destination, so masked components
  // would be written from pool garbage rather than preserved. Selecting `dst` directly for
  // disabled components is exact, local, and leaks no GL state into later draws.
  '  outColor = vec4(',
  '    uChannelWrite.r > 0.5 ? outColor.r : dst.r,',
  '    uChannelWrite.g > 0.5 ? outColor.g : dst.g,',
  '    uChannelWrite.b > 0.5 ? outColor.b : dst.b,',
  '    uChannelWrite.a > 0.5 ? outColor.a : dst.a',
  '  );',
  '}',
].join('\n');

const GPU_DAB_CHUNK_SIZE = 32;
/**
 * Coarsest float coverage grid a GPU stroke may use. LINEAR upsampling lets coverage
 * reach strictly less than this many texels past the analytic dab edge, which is what
 * GPU_COVERAGE_BLEED_PX (one more, for float32 edge rounding) pads the undo tiles by.
 */
const GPU_COVERAGE_MAX_SCALE = GPU_COVERAGE_BLEED_PX - 1;

export interface GpuBrushDabInput {
  readonly x: number;
  readonly y: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly flow: number;
  readonly hardness: number;
  readonly pencil: boolean;
}

const gpuBrushDabBlendFragmentShader = [
  '#version 300 es',
  'precision highp float;',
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
  '    if (mask > 0.0) {',
  '      batchMask = batchMask + (1.0 - batchMask) * mask;',
  '    }',
  '  }',
  '  outColor = vec4(flow * batchMask, 0.0, 0.0, batchMask);',
  '}',
].join('\n');

const gpuBrushDabSeqFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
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
  '    if (mask > 0.0 && params.x > cov) {',
  '      cov = min(params.x, cov + (params.x - cov) * mask);',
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
  'vec3 paintBlend(vec4 dst, vec4 src) {',
  '  if (dst.a <= 1e-6 || uBlendMode == 0) return src.rgb;',
  '  if (uBlendMode == 1) return dst.rgb * src.rgb;',
  '  if (uBlendMode == 2) return 1.0 - (1.0 - dst.rgb) * (1.0 - src.rgb);',
  '  return src.rgb;',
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
  '  } else if (uMode == 3) {',
  '    vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '    vec3 adjusted = clamp(dodgeBurn(encoded), 0.0, 1.0);',
  '    outColor = vec4(mix(dst.rgb, srgb_to_linear(adjusted), cov), dst.a);',
  '  } else if (uMode == 4) {',
  '    vec3 encoded = linear_to_srgb(clamp(dst.rgb, 0.0, 1.0));',
  '    vec3 hsl = rgb2hsl(encoded);',
  '    hsl.y = uSpongeMode == 0 ? clamp(hsl.y * (1.0 + 0.333333 * uSpongeRate), 0.0, 1.0) : hsl.y * (1.0 - 0.333333 * uSpongeRate);',
  '    outColor = vec4(mix(dst.rgb, srgb_to_linear(clamp(hsl2rgb(hsl), 0.0, 1.0)), cov), dst.a);',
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

const paintImageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uPaint;',
  // Integer top-left origin of the uploaded paint sub-rectangle in drawable space.
  'uniform int uPaintOriginX;',
  'uniform int uPaintOriginY;',
  'uniform float uOpacity;',
  'uniform int uMode;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec4 srcOver(vec4 dst, vec4 src, float alpha) {',
  '  float srcA = clamp(src.a * alpha, 0.0, 1.0);',
  '  float outA = srcA + dst.a * (1.0 - srcA);',
  '  vec3 premul = src.rgb * srcA + dst.rgb * dst.a * (1.0 - srcA);',
  '  vec3 rgb = outA > 1e-6 ? premul / outA : vec3(0.0);',
  '  return vec4(rgb, outA);',
  '}',
  'void main() {',
  '  ivec2 fragPx = ivec2(gl_FragCoord.xy);',
  '  int targetHeight = textureSize(uSource, 0).y;',
  '  vec4 dst = texelFetch(uSource, fragPx, 0);',
  '  ivec2 paintPx = ivec2(fragPx.x - uPaintOriginX, (targetHeight - 1 - fragPx.y) - uPaintOriginY);',
  '  vec4 paint = texelFetch(uPaint, paintPx, 0);',
  '  if (uMode == 3) {',
  '    outColor = vec4(srgb_to_linear(clamp(paint.rgb, 0.0, 1.0)), paint.a);',
  '  } else if (uMode == 2) {',
  '    float alpha = paint.a * clamp(uOpacity, 0.0, 1.0);',
  '    if (alpha <= 0.0) {',
  '      outColor = dst;',
  '      return;',
  '    }',
  '    float value = mix(dst.r, dot(paint.rgb, vec3(0.2126, 0.7152, 0.0722)), alpha);',
  '    outColor = vec4(vec3(value), 1.0);',
  '  } else {',
  '    float alpha = clamp(uOpacity, 0.0, 1.0);',
  '    if (paint.a * alpha <= 0.0) {',
  '      outColor = dst;',
  '      return;',
  '    }',
  '    outColor = srcOver(dst, paint, alpha);',
  '  }',
  '}',
].join('\n');

/** Replace-only paint path. It has no destination sampler, so attaching the
 * destination texture cannot form an illegal WebGL feedback loop. */
const replaceImageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uPaint;',
  'uniform int uPaintOriginX;',
  'uniform int uPaintOriginY;',
  'uniform int uTargetHeight;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'void main() {',
  '  ivec2 fragPx = ivec2(gl_FragCoord.xy);',
  '  ivec2 paintPx = ivec2(fragPx.x - uPaintOriginX, (uTargetHeight - 1 - fragPx.y) - uPaintOriginY);',
  '  vec4 paint = texelFetch(uPaint, paintPx, 0);',
  '  outColor = vec4(srgb_to_linear(clamp(paint.rgb, 0.0, 1.0)), paint.a);',
  '}',
].join('\n');

const resampleFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uSourceSize;',
  'uniform vec4 uSourceRect;',
  'out vec4 outColor;',
  'void main() {',
  '  vec2 targetPx = vec2(vUv.x * uSourceRect.z, (1.0 - vUv.y) * uSourceRect.w);',
  '  vec2 sourcePx = uSourceRect.xy + targetPx;',
  '  if (sourcePx.x < 0.0 || sourcePx.y < 0.0 || sourcePx.x >= uSourceSize.x || sourcePx.y >= uSourceSize.y) {',
  '    outColor = vec4(0.0);',
  '    return;',
  '  }',
  '  vec2 sourceUv = vec2(sourcePx.x / uSourceSize.x, 1.0 - sourcePx.y / uSourceSize.y);',
  '  outColor = texture(uSource, sourceUv);',
  '}',
].join('\n');

// ── 2. Drawable Contracts and Blend Uniforms ──────────────────────────────────

export type DrawableKind = 'layer' | 'mask';

type CompositeVariant = 'full' | 'effects-bypassed';

/**
 * Blend If uniforms for any program that declares `blendIfUniformsGLSL`. A default (fully open)
 * Blend If takes the cheap branch and uploads nothing but the disable flag, so untouched layers
 * pay one `uniform1i` and no shader work.
 */
function setBlendIfUniforms(program: Program, layer: Layer): void {
  if (isDefaultBlendIf(layer.blendIf) || !layer.blendIf) {
    program.setUniform('uHasBlendIf', { kind: 'int', value: 0 });
    return;
  }

  program.setUniform('uHasBlendIf', { kind: 'int', value: 1 });
  program.setUniform('uBlendIfChannel', { kind: 'int', value: blendIfChannelIndex(layer.blendIf.channel) });
  program.setUniform('uBlendIfThis', blendIfRangeStops(layer.blendIf.thisLayer));
  program.setUniform('uBlendIfUnder', blendIfRangeStops(layer.blendIf.underlying));
}

// ── 3. GPU Compositor ─────────────────────────────────────────────────────────

export class Compositor {
  private readonly canvas: HTMLCanvasElement;
  private askDraftSourceDocument: Document | null = null;
  private askDraftDocument: Document | null = null;
  private askDraftScale = 1;
  private askDraftWindow: AskDraftPreviewWindow | null = null;
  private askDraftRenderer: Compositor | null = null;
  private thumbnailSamplerChild: Compositor | null = null;
  private thumbnailSamplerInUse = false;
  private readonly askDraftLayerCache = new Map<string, {
    sourceHandle: WebGLTexture | null;
    sourceGeneration: number;
    sourceRevision: number;
    maskHandle: WebGLTexture | null;
    maskGeneration: number;
    rectKey: string;
  }>();
  private readonly askDraftSelectionCache: { current: AskDraftSelectionCache | null } = { current: null };
  private readonly previewTargetSizes = new Map<string, { readonly width: number; readonly height: number }>();
  private askDraftModelCache: {
    source: Document;
    window: AskDraftPreviewWindow;
    preview: Document;
  } | null = null;
  private programWarmup: IdleProgramWarmup | null = null;
  private warmupBusy: (() => boolean) | null = null;
  private warmupStarted = false;
  private nextAtomicTextStageId = 0;
  private readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  readonly formats: GLTextureFormats;
  readonly pool: FboPool;
  readonly resources: ResourceManager;
  private readonly quad: FullscreenQuad;
  private readonly convertProgram: Program;
  private readonly copyProgram: Program;
  private readonly warpProgram: Program;
  private readonly flipProgram: Program;
  private readonly rotateProgram: Program;
  private readonly compositeProgram: Program;
  private readonly applyMaskProgram: Program;
  private readonly maskPropertiesProgram: Program;
  private readonly processedMasks = new Map<string, { key: string; raw: Texture; result: Framebuffer }>();
  private maskView: { documentId: string | null; layerId: string | null; mode: 'alone' | 'overlay' | null } | null = null;
  private readonly readback: CompositorReadback;
  private readonly layerStyles: LayerStyleRenderer;
  private readonly presentProgram: Program;
  private channelView: ChannelView = ALL_CHANNELS_VISIBLE;
  private channelTarget: ChannelTarget = ALL_CHANNELS_TARGETED;
  private readonly comparisonOverlayProgram: Program;
  private readonly adjustmentMixProgram: Program;
  private readonly histogramProgram: Program;
  private readonly paintCoverageProgram: Program;
  private readonly paintImageProgram: Program;
  private readonly replaceImageProgram: Program;
  private readonly resampleProgram: Program;
  private readonly ops: OpExecutor;
  private accumulatorA: Framebuffer | null = null;
  private accumulatorB: Framebuffer | null = null;
  private cachedComposite: Framebuffer | null = null;
  private cachedRootScopeKey: string | null = null;
  private cachedRootEntryKeys: readonly string[] | null = null;
  /**
   * The inactive ping-pong accumulator left untouched by the final root entry's
   * draw, holding the exact composite of `penultimateEntryKeys` at zero extra VRAM.
   */
  private penultimateComposite: Framebuffer | null = null;
  private penultimateEntryKeys: readonly string[] | null = null;
  private creativeSamplingMaskOnlyLayerId: string | null = null;
  private cachedDocumentId: string | null = null;
  /** Immutable render graph claimed by the whole-frame cache entry. */
  private cachedLayers: Document['layers'] | null = null;
  /** Selection is a rendered input independent of the immutable layer graph. */
  private cachedSelection: Document['selection'] = null;
  private cachedRevision = -1;
  private cachedVariant: CompositeVariant = 'full';
  private cachedExactSpatialOps = false;
  private cachedWidth = 0;
  private cachedHeight = 0;
  private comparisonSnapshot: Texture | null = null;
  private comparisonCaptureKey: string | null = null;
  private comparisonCaptureLayers: Document['layers'] | null = null;
  private comparisonCaptureSelection: Document['selection'] = null;
  /**
   * CR4 § 3.9 — the run-checkpoint before-source, deliberately NOT the effects
   * snapshot above. That one is invalidated by `render()` on every frame
   * because it is derived from the current document; this one is captured once
   * by an explicit caller and must survive every subsequent composite, which
   * is exactly what makes it a checkpoint rather than a comparison.
   */
  private checkpointTexture: Texture | null = null;
  private checkpointHandle: TransientComparisonCheckpointHandleV1 | null = null;
  private checkpointBindingKey: string | null = null;
  private contentGeneration = 0;
  private creativeCaptures: CreativePartnerCaptureRegistryV1 | null = null;
  private creativeGpuProof: CreativePartnerGpuProofV1 | null = null;
  private subjectCutoutGpuRefiner: SubjectCutoutGpuRefiner | null = null;
  private disposed = false;
  private backdropGeneration = 0;
  /**
   * Union of drawable region edits since the last composite (ADR 0016).
   * 'full' mirrors invalidate(); null means "nothing pending". Consumed
   * (nulled) by every composite, full or regional.
   */
  private pendingDirty: DocDirtyState | 'full' | null = null;
  /** True only while compositeRegion() replays under the document-space scissor. */
  private regionReplayActive = false;
  private readonly sourceRevisions = new Map<string, number>();
  private readonly textureIdentityIds = new WeakMap<object, number>();
  private nextTextureIdentityId = 1;
  private readonly layerResourceWitnesses = new WeakMap<object, Readonly<{
    layerId: string;
    texture: Texture;
    mask: Texture | null;
    textureStorageMutationGeneration: number;
    maskStorageMutationGeneration: number | null;
    sourceRevision: number;
    maskGeneration: number;
    width: number;
    height: number;
  }>>();
  private readonly documentResourceWitnesses = new WeakMap<object, Readonly<{
    document: Document;
    revision: number;
    layers: readonly Readonly<{
      id: string;
      texture: Texture | null;
      mask: Texture | null;
      textureStorageMutationGeneration: number | null;
      maskStorageMutationGeneration: number | null;
      sourceRevision: number;
      maskGeneration: number;
    }>[];
  }>>();
  /** Reused column-major upload buffer for the optional per-layer quad homography. */
  private readonly homographyScratch = new Float32Array(9);
  private syncedSelectionId: string | null = null;
  private pendingSelectionSync: { width: number; height: number; selection: Document['selection'] } | null = null;
  private readonly compositeReadbackWitnesses = new WeakMap<object, Readonly<{
    documentId: string;
    width: number;
    height: number;
    layers: Document['layers'];
    lutAssets: Document['lutAssets'];
    contentGeneration: number;
    readsSelectionTexture: boolean;
    selection: Document['selection'];
    layerResources: readonly Readonly<{
      id: string;
      texture: Texture | null;
      mask: Texture | null;
      textureStorageMutationGeneration: number | null;
      maskStorageMutationGeneration: number | null;
      sourceRevision: number;
      maskGeneration: number;
    }>[];
  }>>();
  private readonly perf = createPerfAccumulator(120);
  private liquifyTexture: Texture | null = null;
  // Reused per-stroke coverage texture for dirty-rect brush uploads (texSubImage2D per move).
  private coverageStrokeTexture: Texture | null = null;
  private coverageStrokeLayerId: string | null = null;
  /** Reused dirty-rectangle staging texture for {@link applyImageRegionToDrawable}. */
  private imageRegionTexture: Texture | null = null;
  /** Single-slot recycled GPU backup texture to avoid per-stroke 48 MP allocation and zero-fill. */
  private recycledBackupTexture: Texture | null = null;
  private recycledBackupSourceId: string | null = null;
  private recycledMaskBackupTexture: Texture | null = null;
  private recycledMaskBackupSourceId: string | null = null;
  private readonly maskBackupOrigins = new Map<string, string>();
  private gpuBrushDabProgram: Program | null = null;
  private gpuBrushDabSeqProgram: Program | null = null;
  private gpuPaintCoverageProgram: Program | null = null;
  private paintCloneCoverageProgram: Program | null = null;
  private readonly gpuDabCentersScratch = new Float32Array(GPU_DAB_CHUNK_SIZE * 4);
  private readonly gpuDabParamsScratch = new Float32Array(GPU_DAB_CHUNK_SIZE * 4);
  private gpuCoverageTexture: Texture | null = null;
  private gpuCoverageScratchTexture: Texture | null = null;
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
  private readonly lazyLayerBackups = new Map<string, {
    sourceId: string;
    kind: DrawableKind;
    width: number;
    height: number;
    tilesX: number;
    tilesY: number;
    copiedTiles: Uint8Array;
    dirtyTiles: Uint8Array;
  }>();
  // sRGB backdrop for the area around the document; theme-driven (see setBackdrop).
  private backdrop: readonly [number, number, number] = [0.094, 0.094, 0.094];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = createGL(canvas);
    this.gl = context.gl;
    this.caps = context.caps;
    this.formats = context.formats;
    this.pool = new FboPool(this.gl, this.formats);
    this.resources = new ResourceManager(this.gl, this.formats);
    this.quad = new FullscreenQuad(this.gl);
    this.convertProgram = new Program(this.gl, fullscreenVertexShader, convertFragmentShader);
    this.copyProgram = new Program(this.gl, fullscreenVertexShader, copyFragmentShader);
    this.warpProgram = new Program(this.gl, fullscreenVertexShader, warpFragmentShader);
    this.flipProgram = new Program(this.gl, fullscreenVertexShader, flipFragmentShader);
    this.rotateProgram = new Program(this.gl, fullscreenVertexShader, rotateFragmentShader);
    this.compositeProgram = new Program(this.gl, fullscreenVertexShader, blendCompositeFragmentShader);
    this.maskPropertiesProgram = new Program(this.gl, fullscreenVertexShader, maskPropertiesFragmentShader);
    this.applyMaskProgram = new Program(this.gl, fullscreenVertexShader, applyMaskFragmentShader);
    this.readback = new CompositorReadback(this.gl, this.quad);
    this.presentProgram = new Program(this.gl, fullscreenVertexShader, presentFragmentShader);
    this.comparisonOverlayProgram = new Program(this.gl, fullscreenVertexShader, comparisonOverlayFragmentShader);
    this.adjustmentMixProgram = new Program(this.gl, fullscreenVertexShader, adjustmentMixFragmentShader);
    this.histogramProgram = new Program(this.gl, fullscreenVertexShader, histogramFragmentShader);
    this.paintCoverageProgram = new Program(this.gl, fullscreenVertexShader, paintCoverageFragmentShader);
    this.paintImageProgram = new Program(this.gl, fullscreenVertexShader, paintImageFragmentShader);
    this.replaceImageProgram = new Program(this.gl, fullscreenVertexShader, replaceImageFragmentShader);
    this.resampleProgram = new Program(this.gl, fullscreenVertexShader, resampleFragmentShader);
    this.ops = new OpExecutor(this.gl, this.formats, this.pool, this.quad);
    this.layerStyles = new LayerStyleRenderer(this.gl, this.pool, this.quad, this.ops, (
      base, target, layerTexture, layer, document, layerIsDocument, clipBase,
    ) => this.drawTextureLayer(base, target, layerTexture, layer, document, layerIsDocument, clipBase),
    (source, destination) => this.copyTexture(source, destination));
  }

  uploadImageToLayer(layerId: string, source: TexImageSource): void {
    const sourceSize = getTexImageSourceSize(source);
    this.uploadScaledImageToLayer(layerId, source, sourceSize.width, sourceSize.height);
  }

  uploadScaledImageToLayer(layerId: string, source: TexImageSource, targetWidth: number, targetHeight: number): void {
    this.materializeLazyBackupsForSource(layerId);
    const sourceSize = getTexImageSourceSize(source);
    const exactMatch = sourceSize.width === targetWidth && sourceSize.height === targetHeight;
    if (exactMatch) {
      this.previewTargetSizes.delete(layerId);
    } else {
      this.previewTargetSizes.set(layerId, { width: targetWidth, height: targetHeight });
    }
    const destination = this.resources.ensureLayerTexture(layerId, sourceSize.width, sourceSize.height);
    const temp = new Texture(this.gl, {
      width: sourceSize.width,
      height: sourceSize.height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    temp.uploadImage(source);

    const target = new Framebuffer(this.gl, destination, false);
    target.bind();
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.convertProgram.use();
    temp.bind(0);
    this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.convertProgram);
    target.destroy();
    temp.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  private materializeLayerPreviewTexture(layerId: string): void {
    const target = this.previewTargetSizes?.get(layerId);
    if (!target) return;
    throw new Error(FULL_RESOLUTION_COPY.pending);
  }

  uploadPixelsToLayer(layerId: string, width: number, height: number, pixels: Uint8Array): void {
    this.materializeLazyBackupsForSource(layerId);
    this.previewTargetSizes.delete(layerId);
    const destination = this.resources.ensureLayerTexture(layerId, width, height);
    const temp = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    temp.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    const target = new Framebuffer(this.gl, destination, false);
    target.bind();
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.convertProgram.use();
    temp.bind(0);
    this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.convertProgram);
    target.destroy();
    temp.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  private ensureLiquifyTexture(width: number, height: number): Texture {
    const existing = this.liquifyTexture;

    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    existing?.destroy();
    const texture = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RG32F,
      format: this.gl.RG,
      type: this.gl.FLOAT,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.liquifyTexture = texture;
    return texture;
  }

  /**
   * Liquify warp: resample a layer from its pre-stroke backup through an accumulated
   * displacement grid, writing the warped result straight into the live layer texture.
   * Reading from the pristine backup makes the warp idempotent per pointer move, so the
   * caller just re-uploads the whole field each move (no restore step needed).
   */
  applyDisplacementWarp(layerId: string, backupId: string, gridWidth: number, gridHeight: number, displacement: Float32Array): void {
    this.materializeLazyBackup(backupId);
    this.materializeLazyBackupsForSource(layerId);
    const source = this.resources.getTexture(backupId);
    const destination = this.resources.getTexture(layerId);

    if (!source || !destination) {
      return;
    }

    const grid = this.ensureLiquifyTexture(gridWidth, gridHeight);
    grid.uploadPixels(displacement, this.gl.RG, this.gl.FLOAT);

    const target = new Framebuffer(this.gl, destination, false);
    target.bind();
    source.setFilter(this.gl.LINEAR);
    this.warpProgram.use();
    source.bind(0);
    grid.bind(1);
    this.warpProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.warpProgram.setUniform('uDisplacement', { kind: 'sampler2D', value: 1 });
    this.warpProgram.setUniform('uGridSize', [gridWidth, gridHeight]);
    this.quad.drawFullscreen(this.warpProgram);
    source.setFilter(this.gl.NEAREST);
    target.destroy();
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
  }

  clearLayer(layerId: string, color: readonly [number, number, number, number]): void {
    this.materializeLazyBackupsForSource(layerId);
    const texture = this.resources.getTexture(layerId);

    if (!texture) {
      throw new Error(`Missing texture for layer "${layerId}".`);
    }

    const target = new Framebuffer(this.gl, texture, false);
    target.bind();
    this.gl.clearColor(color[0], color[1], color[2], color[3]);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    target.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  render(document: Document, viewport: Viewport, canvasSize: CanvasSize): void {
    const start = performance.now();
    if (this.askDraftDocument) this.releaseAskDraftResources();
    this.releaseComparisonSnapshot();
    this.syncSelection(document);
    const compositeDocument = this.maskView?.documentId === document.id && this.maskView?.mode === 'overlay'
      ? documentForMaskOverlay(document, this.maskView?.layerId ?? null) : document;
    const direct = this.directSingleLayerSampleTexture(compositeDocument);
    if (direct) {
      this.presentTexture(direct, viewport, canvasSize, document);
    } else {
      const accumulator = this.composite(compositeDocument);
      this.present(accumulator, viewport, canvasSize, document);
    }
    // CPU-submit time per frame. Cheap to record every frame; the perf HUD reads
    // it via getPerfStats(). True end-to-end GPU time comes from runBenchmark().
    pushPerfSample(this.perf, performance.now() - start);
    recordFrameTiming(start, document.revision);
    this.startIdleProgramsAfterFrame();
  }

  /** True when the visible viewport region is meaningfully smaller than full document resolution. */
  shouldUseViewportPreview(document: Document, viewport: Viewport, canvasSize: CanvasSize): boolean {
    return shouldPreviewAtViewport(document, viewport, canvasSize, this.caps.maxTextureSize, this.askDraftWindow);
  }

  /** Render an isolated, screen-sized draft without changing document-owned resources. */
  renderDraftPreview(document: Document, viewport: Viewport, canvasSize: CanvasSize): void {
    const scale = askDraftPreviewScale(document, viewport, canvasSize, this.caps.maxTextureSize);
    const window = resolveAskDraftPreviewWindow(document, scale, viewport, canvasSize, this.askDraftWindow);
    const preview = this.askDraftModelCache?.source === document && this.askDraftModelCache.window === window
      ? this.askDraftModelCache.preview
      : windowAskDraftDocument(document, window, this.askDraftSelectionCache);
    this.askDraftModelCache = { source: document, window, preview };

    const child = this.askDraftRenderer ??= new Compositor(this.canvas);
    child.setBackdrop(this.backdrop);
    child.setChannelView(this.channelView);
    child.setChannelTarget(this.channelTarget);
    child.ops.setDocumentCoordFrame(
      window.cropped
        ? {
            glOriginX: window.x,
            glOriginY: window.fullHeight - window.y - window.height,
            fullWidth: window.fullWidth,
            fullHeight: window.fullHeight,
          }
        : null,
    );

    const activeIds = new Set(preview.layers.map(layer => layer.id));
    for (const cachedId of [...this.askDraftLayerCache.keys()]) {
      if (!activeIds.has(cachedId)) {
        child.resources.dispose(cachedId);
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
        this.askDraftLayerCache.delete(cachedId);
      }
    }
    for (const cachedId of [...child.ops.cachedLayerIds()]) {
      if (!activeIds.has(cachedId)) {
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
      }
    }

    for (const layer of preview.layers) {
      const source = this.resources.getTexture(layer.id);
      const mask = this.resources.getMask(layer.id);
      if (!source && !mask) {
        if (this.askDraftLayerCache.has(layer.id)) {
          child.resources.dispose(layer.id);
          child.ops.invalidateLayer(layer.id);
          child.invalidate();
          this.askDraftLayerCache.delete(layer.id);
        }
        continue;
      }
      const width = window.cropped
        ? window.width
        : Math.max(1, Math.round((source?.width ?? mask!.width) * scale));
      const height = window.cropped
        ? window.height
        : Math.max(1, Math.round((source?.height ?? mask!.height) * scale));
      const maskWidth = window.cropped
        ? window.width
        : mask ? Math.max(1, Math.round(mask.width * scale)) : 0;
      const maskHeight = window.cropped
        ? window.height
        : mask ? Math.max(1, Math.round(mask.height * scale)) : 0;
      if (width > this.caps.maxTextureSize || height > this.caps.maxTextureSize) {
        throw new Error('This photo is too large for this device to render.');
      }

      const rectKey = window.cropped
        ? `crop:${window.scale}:${window.x},${window.y},${window.width},${window.height}`
        : `full:${width},${height}:${maskWidth},${maskHeight}`;
      const sourceHandle = source?.handle ?? null;
      const sourceGeneration = source?.storageMutationGeneration ?? -1;
      const sourceRevision = this.getSourceRevision(layer.id);
      const maskHandle = mask?.handle ?? null;
      const maskGeneration = mask?.storageMutationGeneration ?? -1;
      const cached = this.askDraftLayerCache.get(layer.id);
      if (
        cached
        && cached.sourceHandle === sourceHandle
        && cached.sourceGeneration === sourceGeneration
        && cached.sourceRevision === sourceRevision
        && cached.maskHandle === maskHandle
        && cached.maskGeneration === maskGeneration
        && cached.rectKey === rectKey
      ) {
        continue;
      }

      const target = mask ? child.resources.ensureLayerTexture(layer.id, width, height) : child.resources.createLayerTexture(layer.id, width, height);
      if (source) {
        if (window.cropped) {
          this.resampleDraftTexture(source, target, {
            x: window.x / scale,
            y: window.y / scale,
            width: window.width / scale,
            height: window.height / scale,
          });
        } else {
          this.copyDraftTexture(source, target);
        }
      }
      if (mask) {
        const targetMask = child.resources.createMaskTexture(layer.id, maskWidth, maskHeight);
        if (window.cropped) {
          this.resampleDraftTexture(mask, targetMask, {
            x: window.x / scale,
            y: window.y / scale,
            width: window.width / scale,
            height: window.height / scale,
          });
        } else {
          this.copyDraftTexture(mask, targetMask);
        }
      }
      child.bumpLayerSourceRevision(layer.id);
      this.askDraftLayerCache.set(layer.id, {
        sourceHandle,
        sourceGeneration,
        sourceRevision,
        maskHandle,
        maskGeneration,
        rectKey,
      });
    }

    const previewZoom = viewport.zoom / scale;
    const adjustedViewport = window.cropped
      ? {
          zoom: previewZoom,
          panX: viewport.panX + window.x * previewZoom,
          panY: viewport.panY + window.y * previewZoom,
        }
      : { ...viewport, zoom: previewZoom };
    child.render(preview, adjustedViewport, canvasSize);
    const documentChanged = this.askDraftSourceDocument !== document;
    this.askDraftSourceDocument = document;
    this.askDraftDocument = preview;
    this.askDraftScale = scale;
    this.askDraftWindow = window;
    if (documentChanged) {
      this.programWarmup?.enqueue(document.layers.flatMap(layer => layer.effects), document.width, document.height);
    }
    this.startIdleProgramsAfterFrame();
  }

  private releaseAskDraftResources(): void {
    const child = this.askDraftRenderer;
    if (child) {
      child.ops.setDocumentCoordFrame(null);
      child.resources.disposeAll();
      child.ops.releaseDocumentResources();
      child.pool.releaseIdle();
      child.accumulatorA?.destroy();
      child.accumulatorB?.destroy();
      child.accumulatorA = null;
      child.accumulatorB = null;
      child.cachedComposite = null;
      child.cachedRootScopeKey = null;
      child.cachedRootEntryKeys = null;
      child.penultimateComposite = null;
      child.penultimateEntryKeys = null;
      child.syncedSelectionId = null;
      child.pendingSelectionSync = null;
      child.invalidate();
    }
    this.askDraftLayerCache.clear();
    this.askDraftSelectionCache.current = null;
    this.askDraftModelCache = null;
    this.askDraftWindow = null;
    this.askDraftDocument = null;
    this.askDraftSourceDocument = null;
  }

  captureDraftPreviewSample(maxEdge: number, rect?: Readonly<{ x: number; y: number; width: number; height: number }>): ReadbackPixels {
    const document = this.askDraftDocument, child = this.askDraftRenderer, window = this.askDraftWindow;
    if (!document || !child) throw new Error('No draft is displayed.');
    if (!rect) {
      if (window?.cropped && this.askDraftSourceDocument) {
        const sampler = this.createDraftThumbnailSampler(this.askDraftSourceDocument, maxEdge);
        if (sampler) {
          try {
            return sampler.sample(this.askDraftSourceDocument);
          } finally {
            sampler.dispose();
          }
        }
      }
      return child.captureCompositeSample(document, maxEdge);
    }
    const scaledX = Math.max(0, Math.floor(rect.x * this.askDraftScale));
    const scaledY = Math.max(0, Math.floor(rect.y * this.askDraftScale));
    const scaledW = Math.max(1, Math.round(rect.width * this.askDraftScale));
    const scaledH = Math.max(1, Math.round(rect.height * this.askDraftScale));
    if (window?.cropped) {
      if (
        scaledX >= window.x
        && scaledY >= window.y
        && scaledX + scaledW <= window.x + window.width
        && scaledY + scaledH <= window.y + window.height
      ) {
        return child.captureCompositeRectSample(document, {
          x: scaledX - window.x,
          y: scaledY - window.y,
          width: scaledW,
          height: scaledH,
        }, 65_536);
      }
      if (this.askDraftSourceDocument) {
        const tempScale = Math.min(1, this.caps.maxTextureSize / Math.max(this.askDraftSourceDocument.width, this.askDraftSourceDocument.height));
        const fullScaled = scaleAskDraftDocument(this.askDraftSourceDocument, tempScale);
        const temp = new Compositor(this.canvas);
        try {
          for (const layer of fullScaled.layers) {
            const source = this.resources.getTexture(layer.id);
            const mask = this.resources.getMask(layer.id);
            if (!source && !mask) continue;
            const target = temp.resources.createLayerTexture(
              layer.id,
              Math.max(1, Math.round((source?.width ?? mask!.width) * tempScale)),
              Math.max(1, Math.round((source?.height ?? mask!.height) * tempScale)),
            );
            if (source) this.copyDraftTexture(source, target);
            if (mask) {
              const targetMask = temp.resources.createMaskTexture(
                layer.id,
                Math.max(1, Math.round(mask.width * tempScale)),
                Math.max(1, Math.round(mask.height * tempScale)),
              );
              this.copyDraftTexture(mask, targetMask);
            }
          }
          const rx = Math.min(fullScaled.width - 1, Math.max(0, Math.floor(rect.x * tempScale)));
          const ry = Math.min(fullScaled.height - 1, Math.max(0, Math.floor(rect.y * tempScale)));
          return temp.captureCompositeRectSample(fullScaled, {
            x: rx,
            y: ry,
            width: Math.max(1, Math.min(fullScaled.width - rx, Math.round(rect.width * tempScale))),
            height: Math.max(1, Math.min(fullScaled.height - ry, Math.round(rect.height * tempScale))),
          }, 65_536);
        } finally {
          temp.dispose();
        }
      }
    }
    return child.captureCompositeRectSample(document, {
      x: Math.min(document.width - 1, scaledX),
      y: Math.min(document.height - 1, scaledY),
      width: Math.min(document.width - Math.min(document.width - 1, scaledX), scaledW),
      height: Math.min(document.height - Math.min(document.height - 1, scaledY), scaledH),
    }, 65_536);
  }

  private resampleDraftTexture(
    source: Texture,
    target: Texture,
    sourceRect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  ): void {
    const framebuffer = new Framebuffer(this.gl, target, false);
    try {
      framebuffer.bind();
      source.setFilter(this.gl.LINEAR);
      this.resampleProgram.use();
      source.bind(0);
      this.resampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.resampleProgram.setUniform('uSourceSize', [source.width, source.height]);
      this.resampleProgram.setUniform('uSourceRect', [sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height]);
      this.quad.drawFullscreen(this.resampleProgram);
    } finally {
      source.setFilter(this.gl.NEAREST);
      framebuffer.destroy();
    }
  }

  private copyDraftTexture(source: Texture, target: Texture): void {
    const framebuffer = new Framebuffer(this.gl, target, false);
    try {
      framebuffer.bind();
      source.setFilter(this.gl.LINEAR);
      this.copyProgram.use();
      source.bind(0);
      this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.copyProgram);
    } finally {
      source.setFilter(this.gl.NEAREST);
      framebuffer.destroy();
    }
  }

  getSourceRevision(layerId: string): number {
    return this.sourceRevisions.get(layerId) ?? 0;
  }

  private getTextureIdentityId(texture: object): number {
    const existing = this.textureIdentityIds.get(texture);
    if (existing !== undefined) {
      return existing;
    }
    const created = this.nextTextureIdentityId;
    this.nextTextureIdentityId += 1;
    this.textureIdentityIds.set(texture, created);
    return created;
  }

  /**
   * Monotonic token for a layer's pixel backing store so crash recovery can
   * retain already-persisted tile manifests when only metadata or other layers changed.
   */
  getLayerPixelRevisionToken(layerId: string): string | null {
    if (this.disposed || this.isContextLost()) {
      return null;
    }
    const texture = this.resources.getTexture(layerId);
    if (!texture) {
      return null;
    }
    const id = this.getTextureIdentityId(texture);
    return `${id}:${texture.width}x${texture.height}:${texture.storageMutationGeneration}:${this.getSourceRevision(layerId)}`;
  }

  /**
   * Monotonic token for a layer mask's pixel backing store so crash recovery
   * can retain already-persisted mask tiles when the mask itself did not change.
   */
  getMaskPixelRevisionToken(layerId: string): string | null {
    if (this.disposed || this.isContextLost()) {
      return null;
    }
    const mask = this.resources.getMask(layerId);
    if (!mask) {
      return null;
    }
    const id = this.getTextureIdentityId(mask);
    return `${id}:${mask.width}x${mask.height}:${mask.storageMutationGeneration}:${this.getSourceRevision(layerId)}:${this.resources.getMaskGeneration(layerId)}`;
  }

  getContentGeneration(): number {
    return this.contentGeneration;
  }

  /**
   * Builds an isolated, downscaled compositor whose resident layer textures are
   * shared across all Ask starter thumbnails for one photo, then freed together.
   */
  createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null {
    if (this.disposed || this.isContextLost() || document.width < 1 || document.height < 1 || document.layers.length === 0) {
      return null;
    }
    for (const layer of document.layers) {
      if (layer.type === 'raster' && layer.visible && !this.resources.getTexture(layer.id)) {
        return null;
      }
    }
    const scale = askStarterThumbnailScale(document, longEdge, this.caps.maxTextureSize);
    const width = Math.max(1, Math.round(document.width * scale));
    const height = Math.max(1, Math.round(document.height * scale));
    const reuseChild = !this.thumbnailSamplerInUse;
    const child = reuseChild
      ? (this.thumbnailSamplerChild ??= new Compositor(this.canvas))
      : new Compositor(this.canvas);
    if (reuseChild) this.thumbnailSamplerInUse = true;
    const releaseChild = () => {
      if (!reuseChild) {
        child.dispose();
        return;
      }
      child.ops.setDocumentCoordFrame(null);
      child.resources.disposeAll();
      child.ops.releaseDocumentResources();
      // The reused child keeps its compiled programs and quad geometry; every
      // render target it pooled for this sampler is returned to the driver.
      child.pool.releaseIdle();
      child.accumulatorA?.destroy();
      child.accumulatorB?.destroy();
      child.accumulatorA = null;
      child.accumulatorB = null;
      child.cachedComposite = null;
      child.syncedSelectionId = null;
      child.invalidate();
      this.thumbnailSamplerInUse = false;
    };
    child.setBackdrop(this.backdrop);
    child.setChannelView(ALL_CHANNELS_VISIBLE);

    try {
      this.withGlState(() => {
        this.gl.disable(this.gl.SCISSOR_TEST);
        for (const layer of document.layers) {
          const source = this.resources.getTexture(layer.id);
          const mask = this.resources.getMask(layer.id);
          if (!source && !mask) continue;
          const layerWidth = Math.max(1, Math.round((source?.width ?? mask!.width) * scale));
          const layerHeight = Math.max(1, Math.round((source?.height ?? mask!.height) * scale));
          if (layerWidth > this.caps.maxTextureSize || layerHeight > this.caps.maxTextureSize) {
            throw new Error('This photo is too large for this device to render.');
          }
          const target = child.resources.createLayerTexture(layer.id, layerWidth, layerHeight);
          if (source) this.downscaleDraftTexture(source, target);
          if (mask) {
            const targetMask = child.resources.createMaskTexture(
              layer.id,
              Math.max(1, Math.round(mask.width * scale)),
              Math.max(1, Math.round(mask.height * scale)),
            );
            this.downscaleDraftTexture(mask, targetMask);
          }
        }
      });
    } catch {
      releaseChild();
      return null;
    }

    let samplerDisposed = false;
    return {
      scale,
      width,
      height,
      sample: (variant: Document): ReadbackPixels => {
        if (samplerDisposed || this.disposed || this.isContextLost()) {
          throw new Error('The starter thumbnail sampler is no longer available.');
        }
        const scaled = scaleAskDraftDocument(variant, scale);
        return this.withGlState(() => {
          this.gl.disable(this.gl.SCISSOR_TEST);
          child.invalidate();
          return child.captureCompositeSample(scaled, Math.max(scaled.width, scaled.height));
        });
      },
      setMask: (layerId: string, topDownCoverage: Float32Array | null): void => {
        if (samplerDisposed || this.disposed || this.isContextLost()) return;
        this.withGlState(() => {
          if (!topDownCoverage) {
            child.resources.dispose(layerId);
            child.ops.invalidateLayer(layerId);
            child.invalidate();
            return;
          }
          child.resources.ensureLayerTexture(layerId, width, height);
          child.resources.uploadMaskDataTopDown(layerId, width, height, topDownCoverage);
          child.ops.invalidateLayer(layerId);
          child.invalidate();
        });
      },
      dispose: () => {
        if (samplerDisposed) return;
        samplerDisposed = true;
        releaseChild();
      },
    };
  }

  /**
   * Halves in linear-filtered steps before the final copy so a 12 MP source
   * resamples into a 160 px tile without single-pass decimation aliasing.
   */
  private downscaleDraftTexture(source: Texture, target: Texture): void {
    let previousStep: Framebuffer | null = null;
    try {
      let currentTexture: Texture = source;
      let currentWidth = source.width;
      let currentHeight = source.height;
      source.setFilter(this.gl.LINEAR);

      while (currentWidth > target.width * 2 || currentHeight > target.height * 2) {
        const nextWidth = Math.max(target.width, Math.ceil(currentWidth * 0.5));
        const nextHeight = Math.max(target.height, Math.ceil(currentHeight * 0.5));
        const step = Framebuffer.create(this.gl, {
          width: nextWidth,
          height: nextHeight,
          internalFormat: target.internalFormat,
          format: target.format,
          type: target.type,
          filter: this.gl.LINEAR,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
        step.bind();
        this.copyProgram.use();
        currentTexture.bind(0);
        this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(this.copyProgram);
        previousStep?.destroy();
        previousStep = step;
        currentTexture = step.texture;
        currentWidth = nextWidth;
        currentHeight = nextHeight;
      }

      this.copyDraftTexture(currentTexture, target);
    } finally {
      previousStep?.destroy();
      source.setFilter(this.gl.NEAREST);
    }
  }

  /**
   * Presents a draggable Before/After split without changing the canonical
   * document or any layer resource. The Before side bypasses only live effect
   * stacks and layer styles; all ordinary layer composition remains intact.
   */
  renderComparison(document: Document, viewport: Viewport, canvasSize: CanvasSize, split: number): void {
    const start = performance.now();
    const safeSplit = Number.isFinite(split) ? Math.min(1, Math.max(0, split)) : 0.5;
    const pixelWidth = Math.max(1, this.gl.drawingBufferWidth);
    const pixelHeight = Math.max(1, this.gl.drawingBufferHeight);
    const snapshot = this.ensureComparisonSnapshot(pixelWidth, pixelHeight);
    const captureKey = effectComparisonCaptureKey({
      documentId: document.id,
      documentRevision: document.revision,
      contentGeneration: this.contentGeneration,
      backdropGeneration: this.backdropGeneration,
      viewport,
      canvasSize,
      drawingBuffer: { width: pixelWidth, height: pixelHeight },
    });

    this.syncSelection(document);

    if (
      this.comparisonCaptureKey !== captureKey
      || this.comparisonCaptureLayers !== document.layers
      || this.comparisonCaptureSelection !== document.selection
    ) {
      const before = this.compositeVariant(document, 'effects-bypassed');
      this.present(before, viewport, canvasSize, document);
      snapshot.bind(0);
      this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, null);
      this.gl.copyTexSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, 0, 0, pixelWidth, pixelHeight);
      this.comparisonCaptureKey = captureKey;
      this.comparisonCaptureLayers = document.layers;
      this.comparisonCaptureSelection = document.selection;
    }

    const after = this.compositeVariant(document, 'full');
    this.present(after, viewport, canvasSize, document);
    this.presentComparisonOverlay(snapshot, viewport, canvasSize, document, safeSplit);
    pushPerfSample(this.perf, performance.now() - start);
  }

  /**
   * CR4 § 3.9 — captures the current composite as a persistent before-source,
   * bound to `handle` and `bindingKey`.
   *
   * Unlike the effects snapshot, this one is not derived from anything the
   * renderer can recompute later: after this returns, the document is expected
   * to change underneath it. Replacing a live checkpoint releases the previous
   * texture first, so at most one exists at a time.
   *
   * Returns false — capturing nothing — when there is no drawable surface, so
   * an admission that needs an exact before-image can refuse rather than
   * proceed with a blank one.
   */
  captureTransientComparisonCheckpoint(
    handle: TransientComparisonCheckpointHandleV1,
    bindingKey: string,
    document: Document,
    viewport: Viewport,
    canvasSize: CanvasSize,
  ): boolean {
    if (this.isContextLost()) return false;
    const pixelWidth = Math.max(1, this.gl.drawingBufferWidth);
    const pixelHeight = Math.max(1, this.gl.drawingBufferHeight);
    if (this.gl.drawingBufferWidth <= 0 || this.gl.drawingBufferHeight <= 0) return false;

    // A replacement is a release plus a capture, never a resize-in-place: the
    // old handle's holder must not be able to address the new pixels.
    this.releaseTransientComparisonCheckpoint();
    const texture = new Texture(this.gl, {
      width: pixelWidth,
      height: pixelHeight,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });

    try {
      this.syncSelection(document);
      const current = this.compositeVariant(document, 'full');
      this.present(current, viewport, canvasSize, document);
      texture.bind(0);
      this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, null);
      this.gl.copyTexSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, 0, 0, pixelWidth, pixelHeight);
    } catch (error) {
      texture.destroy();
      throw error;
    }

    this.checkpointTexture = texture;
    this.checkpointHandle = handle;
    this.checkpointBindingKey = bindingKey;
    return true;
  }

  /**
   * Presents the current pixels with the captured checkpoint split in beside
   * them, or refuses and presents nothing.
   *
   * Every refusal is a proof failure, not a fallback: a mismatched handle, a
   * moved viewport, a replaced document, a resized drawing buffer, or a lost
   * context all mean the stored pixels no longer describe "before" for what is
   * on screen, and a comparison that silently degrades to the effects snapshot
   * would be exactly the lie this separate resource exists to avoid.
   */
  renderTransientComparisonCheckpoint(
    handle: TransientComparisonCheckpointHandleV1,
    bindingKey: string,
    document: Document,
    viewport: Viewport,
    canvasSize: CanvasSize,
    split: number,
  ): boolean {
    const texture = this.checkpointTexture;
    if (!texture || this.checkpointHandle !== handle || this.checkpointBindingKey !== bindingKey) return false;
    if (this.isContextLost()) return false;
    const pixelWidth = Math.max(1, this.gl.drawingBufferWidth);
    const pixelHeight = Math.max(1, this.gl.drawingBufferHeight);
    if (texture.width !== pixelWidth || texture.height !== pixelHeight) return false;

    const start = performance.now();
    const safeSplit = Number.isFinite(split) ? Math.min(1, Math.max(0, split)) : 1;
    this.syncSelection(document);
    const after = this.compositeVariant(document, 'full');
    this.present(after, viewport, canvasSize, document);
    this.presentComparisonOverlay(texture, viewport, canvasSize, document, safeSplit);
    pushPerfSample(this.perf, performance.now() - start);
    return true;
  }

  /** True only while this exact capability still addresses live pixels. */
  hasTransientComparisonCheckpoint(handle: TransientComparisonCheckpointHandleV1): boolean {
    return this.checkpointTexture !== null && this.checkpointHandle === handle;
  }

  /**
   * Releases the checkpoint texture. Idempotent, and — when a handle is given —
   * scoped: a stale holder releasing its own dead capability must never free
   * the checkpoint a newer window is using.
   */
  releaseTransientComparisonCheckpoint(handle?: TransientComparisonCheckpointHandleV1 | null): void {
    if (handle !== undefined && handle !== null && this.checkpointHandle !== handle) return;
    this.checkpointTexture?.destroy();
    this.checkpointTexture = null;
    this.checkpointHandle = null;
    this.checkpointBindingKey = null;
  }

  /** Rolling frame-time statistics for the live performance HUD. */
  getPerfStats(): PerfStats {
    return summarizePerf(this.perf);
  }

  /**
   * Measure sustained composite throughput. Forces a full recomposite per
   * iteration (the cache is invalidated each pass) and brackets the run with
   * gl.finish() so the wall-clock time reflects real GPU work, not just queue
   * submission. Returns average ms/frame and the implied FPS.
   */
  runBenchmark(document: Document, iterations = 60): BenchmarkResult {
    const safeIterations = Math.max(1, Math.floor(iterations));

    // Warm up so shader/program first-use and target allocation are excluded.
    this.invalidate();
    this.composite(document);
    this.gl.finish();

    const start = performance.now();

    for (let i = 0; i < safeIterations; i += 1) {
      this.invalidate();
      this.composite(document);
    }

    this.gl.finish();
    const totalMs = performance.now() - start;
    const avgMs = totalMs / safeIterations;

    return {
      iterations: safeIterations,
      totalMs,
      avgMs,
      fps: avgMs > 0 ? 1000 / avgMs : 0,
      width: document.width,
      height: document.height,
      layerCount: document.layers.length,
    };
  }

  withExactSpatialOps<T>(fn: () => T): T {
    return this.ops.withExactSpatialOps(fn);
  }

  composite(document: Document): Framebuffer {
    return this.compositeVariant(document, 'full');
  }

  private compositeVariant(document: Document, variant: CompositeVariant): Framebuffer {
    this.ops.setDocumentLutAssets(document.lutAssets);
    this.syncSelection(document);
    this.ensureCompositeTargets(document.width, document.height);
    const exactSpatialOps = this.ops.isExactSpatialOps?.() ?? false;

    if (
      this.cachedComposite &&
      this.cachedDocumentId === document.id &&
      this.cachedLayers === document.layers &&
      this.cachedSelection === document.selection &&
      this.cachedRevision === document.revision &&
      this.cachedVariant === variant &&
      (this.cachedExactSpatialOps ?? false) === exactSpatialOps &&
      this.cachedWidth === document.width &&
      this.cachedHeight === document.height
    ) {
      const pending = this.pendingDirty;

      if (pending === null) {
        return this.cachedComposite;
      }

      // A matching cache key with pending region edits is the incremental
      // seam (ADR 0016): replay only the affected tiles when the pure planner
      // admits the graph; every bail falls through to the full path below.
      if (pending !== 'full' && variant === 'full') {
        const plan = planIncrementalComposite(document, pending.edits);

        if (plan.mode === 'region') {
          this.pendingDirty = null;
          this.compositeRegion(document, variant, plan.docRect);
          recordCompositeMode(this.perf, 'incremental');
          return this.cachedComposite;
        }
      }
    }

    this.pendingDirty = null;

    if (!this.accumulatorA || !this.accumulatorB) {
      throw new Error('Composite targets were not initialized.');
    }

    const roots = document.layers.filter((layer) => layer.parentId === null);
    if (!this.resources || this.renderLayerSequence !== Compositor.prototype.renderLayerSequence) {
      let read = this.accumulatorA;
      const write = this.accumulatorB;
      read.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      read = this.renderLayerSequence(roots, document, read, write, variant);
      this.cachedComposite = read;
      this.cachedRootScopeKey = null;
      this.cachedRootEntryKeys = null;
      this.penultimateComposite = null;
      this.penultimateEntryKeys = null;
      this.cachedDocumentId = document.id;
      this.cachedLayers = document.layers;
      this.cachedSelection = document.selection;
      this.cachedRevision = document.revision;
      this.cachedVariant = variant;
      this.cachedExactSpatialOps = exactSpatialOps;
      this.cachedWidth = document.width;
      this.cachedHeight = document.height;
      recordCompositeMode(this.perf, 'full');
      return read;
    }

    const parentById = new Map<string, string | null>();
    for (const layer of document.layers) {
      parentById.set(layer.id, layer.parentId ?? null);
    }
    const lutDigestKey = document.lutAssets
      ? Object.entries(document.lutAssets).map(([id, asset]) => `${id}:${asset.digest}`).sort().join(',')
      : '';
    const rootScopeKey = `doc:${document.id}:${document.width}x${document.height}:${variant}:${exactSpatialOps ? 'exact' : 'fast'}:sel:${document.selection?.id ?? 'none'}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}:luts:${lutDigestKey}`;
    const visibleEntries = buildLayerSequence(roots).filter((entry) => {
      const layer = entry.kind === 'layer' ? entry.layer : entry.base;
      return layer.visible && layer.opacity > 0;
    });
    const entryKeys = visibleEntries.map((entry) => this.describeSequenceEntry(entry, document, parentById));

    let read = this.accumulatorA;
    let write = this.accumulatorB;
    let startIndex = 0;
    let lastBackdropFb: Framebuffer | null = null;
    let lastBackdropLen = 0;

    if (entryKeys.length >= 2) {
      const prefixLen = entryKeys.length - 1;
      if (
        this.cachedComposite !== null
        && (this.cachedComposite === this.accumulatorA || this.cachedComposite === this.accumulatorB)
        && this.cachedRootScopeKey === rootScopeKey
        && this.cachedRootEntryKeys !== null
        && this.cachedRootEntryKeys.length === prefixLen
        && this.cachedRootEntryKeys.every((key, idx) => key === entryKeys[idx])
      ) {
        read = this.cachedComposite;
        write = read === this.accumulatorA ? this.accumulatorB : this.accumulatorA;
        startIndex = prefixLen;
        lastBackdropFb = read;
        lastBackdropLen = prefixLen;
      } else if (
        this.penultimateComposite !== null
        && (this.penultimateComposite === this.accumulatorA || this.penultimateComposite === this.accumulatorB)
        && this.cachedRootScopeKey === rootScopeKey
        && this.penultimateEntryKeys !== null
        && this.penultimateEntryKeys.length === prefixLen
        && this.penultimateEntryKeys.every((key, idx) => key === entryKeys[idx])
      ) {
        read = this.penultimateComposite;
        write = read === this.accumulatorA ? this.accumulatorB : this.accumulatorA;
        startIndex = prefixLen;
        lastBackdropFb = read;
        lastBackdropLen = prefixLen;
      }
    }

    if (startIndex === 0) {
      read.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }

    let backdropKey = startIndex > 0
      ? `${rootScopeKey}|${entryKeys.slice(0, startIndex).join('|')}`
      : rootScopeKey;
    for (let i = startIndex; i < visibleEntries.length; i += 1) {
      const entry = visibleEntries[i];
      const beforeDrawFb = read;
      const beforeDrawLen = i;
      const didDraw = entry.kind === 'clipping-run'
        ? this.drawClippingRun(read, write, entry.base, entry.clipped, document, variant, parentById)
        : this.drawLayerEntry(read, write, entry.layer, document, variant, null, backdropKey, parentById);
      if (didDraw) {
        const nextRead = write;
        write = read;
        read = nextRead;
        lastBackdropFb = beforeDrawLen >= 1 ? beforeDrawFb : null;
        lastBackdropLen = beforeDrawLen >= 1 ? beforeDrawLen : 0;
        backdropKey += '|' + entryKeys[i];
      }
    }

    this.cachedComposite = read;
    this.cachedRootScopeKey = rootScopeKey;
    this.cachedRootEntryKeys = entryKeys;
    this.penultimateComposite = lastBackdropFb;
    this.penultimateEntryKeys = lastBackdropFb ? entryKeys.slice(0, lastBackdropLen) : null;
    this.cachedDocumentId = document.id;
    this.cachedLayers = document.layers;
    this.cachedSelection = document.selection;
    this.cachedRevision = document.revision;
    this.cachedVariant = variant;
    this.cachedExactSpatialOps = exactSpatialOps;
    this.cachedWidth = document.width;
    this.cachedHeight = document.height;
    recordCompositeMode(this.perf, 'full');

    return read;
  }

  /**
   * Scissored replay of the whole layer sequence over one tile-snapped
   * document rect (ADR 0016 §4). Reuses the existing accumulator ping-pong —
   * zero new persistent GPU memory: `read` starts as the cached composite, so
   * out-of-region texels are preserved by the scissor throughout, and the
   * presented/readback texture stays full-document correct.
   *
   * Space discipline: the scissor gates document-space accumulator work only.
   * `withScissorDisabled` carves out every `applyLayerEffects` call (layer
   * texture space + the cross-frame layerCache), and `copyTexture` keeps the
   * scissor only while `regionReplayActive` (its doc-space pool copies are
   * confined to the replayed rect by design; everywhere else it still
   * force-disables so history snapshots can never be partial).
   */
  private compositeRegion(document: Document, variant: CompositeVariant, docRect: RegionRect): void {
    const cached = this.cachedComposite;
    const a = this.accumulatorA;
    const b = this.accumulatorB;

    if (!cached || !a || !b || (cached !== a && cached !== b)) {
      throw new Error('Region composite requires initialized accumulator targets.');
    }

    const other = cached === a ? b : a;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    // docRect is top-left-origin document space; the GL scissor origin is bottom-left.
    const scissorY = document.height - (docRect.y + docRect.h);

    try {
      this.withGlState(() => {
        this.regionReplayActive = true;

        try {
          this.gl.enable(this.gl.SCISSOR_TEST);
          this.gl.scissor(docRect.x, scissorY, docRect.w, docRect.h);
          let read: Framebuffer = cached;
          const write: Framebuffer = other;
          read.bind();
          this.gl.clearColor(0, 0, 0, 0);
          this.gl.clear(this.gl.COLOR_BUFFER_BIT);

          const roots = document.layers.filter((layer) => layer.parentId === null);
          read = this.renderLayerSequence(roots, document, read, write, variant);

          if (read !== cached) {
            // Odd number of ping-pong swaps: land the replayed rect back in
            // the cached target. The scissor is still active, so texels
            // outside docRect keep their previous (still-correct) values.
            this.copyTextureRegion(read.texture, cached);
          }
        } finally {
          this.regionReplayActive = false;
        }
      });
    } catch (error) {
      // A failed replay may have left partial region writes in the cached
      // composite; never serve it — force the next composite to full.
      this.invalidate();
      throw error;
    }
  }

  /** Scissor-respecting copy draw used only by the region replay's copy-back. */
  private copyTextureRegion(source: Texture, destination: Framebuffer): void {
    destination.bind();
    this.copyProgram.use();
    source.bind(0);
    this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.copyProgram);
  }

  /**
   * Runs `operation` with SCISSOR_TEST disabled, restoring it afterwards
   * (including the throw path). Wraps every `applyLayerEffects` call: effect
   * passes run in layer texture space and write the cross-frame layerCache,
   * so they must never be gated by the document-space replay scissor
   * (ADR 0016 §5 — the cache-poisoning invariant). Outside a replay the
   * scissor is already disabled and this is a passthrough.
   */
  private withScissorDisabled<T>(operation: () => T): T {
    const gl = this.gl;

    if (!gl.isEnabled(gl.SCISSOR_TEST)) {
      return operation();
    }

    gl.disable(gl.SCISSOR_TEST);

    try {
      return operation();
    } finally {
      gl.enable(gl.SCISSOR_TEST);
    }
  }

  /** Set the sRGB backdrop color drawn around the document (theme-aware). */
  setBackdrop(color: readonly [number, number, number]): void {
    if (
      this.backdrop[0] !== color[0]
      || this.backdrop[1] !== color[1]
      || this.backdrop[2] !== color[2]
    ) {
      this.backdropGeneration += 1;
      this.invalidateComparisonCapture();
    }

    this.backdrop = color;
  }

  /**
   * Channel view is a presentation setting, so it lives beside `setBackdrop` rather than widening
   * `present()`'s signature. It deliberately does NOT invalidate any cache or bump a revision: the
   * accumulator it reads is unchanged, and only the final present pass differs.
   */
  setChannelView(view: ChannelView): void {
    if (
      this.channelView.red === view.red
      && this.channelView.green === view.green
      && this.channelView.blue === view.blue
      && this.channelView.alpha === view.alpha
    ) {
      return;
    }

    this.channelView = view;
    // The Before/After comparison snapshots the FIRST present, so a live capture would keep showing
    // the previous channel filter. `effectComparisonCaptureKey` carries no channel term, so the
    // capture has to be dropped explicitly — the same thing `setBackdrop` does for the same reason.
    this.invalidateComparisonCapture();
  }

  /** Which channels a stroke may write. Independent of visibility, exactly as Photoshop keeps it. */
  setChannelTarget(target: ChannelTarget): void {
    this.channelTarget = target;
  }

  present(accumulator: Framebuffer, viewport: Viewport, canvasSize: CanvasSize, document: Document): void {
    this.presentTexture(accumulator.texture, viewport, canvasSize, document);
  }

  private presentTexture(texture: Texture, viewport: Viewport, canvasSize: CanvasSize, document: Document): void {
    const viewLayer = this.maskView?.documentId === document.id && this.maskView?.mode
      ? document.layers.find(layer => layer.id === this.maskView?.layerId && layer.hasMask) : null;
    const inspectMask = viewLayer ? this.effectiveMask(viewLayer) : null;
    const maskSize = viewLayer ? layerSourceSize(viewLayer) : { w: 1, h: 1 };
    const viewGeometry = viewLayer ? maskCompositeGeometry(viewLayer) : null;
    const corners = viewGeometry ? [sourceToDocumentPoint(viewGeometry, { x: 0, y: 0 }), sourceToDocumentPoint(viewGeometry, { x: maskSize.w, y: 0 }),
      sourceToDocumentPoint(viewGeometry, { x: maskSize.w, y: maskSize.h }), sourceToDocumentPoint(viewGeometry, { x: 0, y: maskSize.h })] as const : null;
    const forward = corners ? homographyFromRect(maskSize.w, maskSize.h, corners) : null;
    const inverse = forward ? invertHomography(forward) : null;
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(this.backdrop[0], this.backdrop[1], this.backdrop[2], 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    const scaledPreview = typeof texture.width === 'number'
      && typeof texture.height === 'number'
      && (texture.width !== document.width || texture.height !== document.height);
    try {
      texture.setFilter(viewport.zoom >= 1 && !scaledPreview ? this.gl.NEAREST : this.gl.LINEAR);
      this.presentProgram.use();
      texture.bind(0);
      this.presentProgram.setUniform('uAccumulator', { kind: 'sampler2D', value: 0 });
      this.presentProgram.setUniform('uCanvasSize', [canvasSize.width, canvasSize.height]);
      this.presentProgram.setUniform('uDocumentSize', [document.width, document.height]);
      this.presentProgram.setUniform('uPan', [viewport.panX, viewport.panY]);
      this.presentProgram.setUniform('uZoom', viewport.zoom);
      this.presentProgram.setUniform('uDevicePixelRatio', canvasSize.dpr);
      this.presentProgram.setUniform('uBackdropSrgb', this.backdrop);
      this.presentProgram.setUniform('uMaskView', { kind: 'int', value: inspectMask && inverse ? this.maskView?.mode === 'alone' ? 1 : 2 : 0 });
      this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: inspectMask ? 1 : 0 });
      if (inspectMask && inverse) {
        inspectMask.bind(1);
        this.presentProgram.setUniform('uMaskSize', [maskSize.w, maskSize.h]);
        this.presentProgram.setUniform('uDocumentToMask', homographyToColumnMajor(inverse, this.homographyScratch));
      }
      const channels = channelViewUniforms(this.channelView);
      this.presentProgram.setUniform('uChannelMode', { kind: 'int', value: channels.mode });
      this.presentProgram.setUniform('uChannelMask', channels.mask);
      this.quad.drawFullscreen(this.presentProgram);
    } finally {
      texture.setFilter(this.gl.NEAREST);
    }
  }

  private presentComparisonOverlay(
    snapshot: Texture,
    viewport: Viewport,
    canvasSize: CanvasSize,
    document: Document,
    split: number,
  ): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.comparisonOverlayProgram.use();
    snapshot.bind(0);
    this.comparisonOverlayProgram.setUniform('uBeforeScreen', { kind: 'sampler2D', value: 0 });
    this.comparisonOverlayProgram.setUniform('uCanvasSize', [canvasSize.width, canvasSize.height]);
    this.comparisonOverlayProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.comparisonOverlayProgram.setUniform('uPan', [viewport.panX, viewport.panY]);
    this.comparisonOverlayProgram.setUniform('uZoom', viewport.zoom);
    this.comparisonOverlayProgram.setUniform('uDevicePixelRatio', canvasSize.dpr);
    this.comparisonOverlayProgram.setUniform('uSplit', split);
    this.quad.drawFullscreen(this.comparisonOverlayProgram);
  }

  /**
   * Frees the reused per-gesture staging textures and drops the references.
   *
   * Both are scratch buffers deliberately kept alive across the flushes of one
   * gesture so the hot path uploads a dirty rect instead of reallocating — do
   * NOT call this from `applyCoverageRegionToDrawable` /
   * `applyImageRegionToDrawable`. Until now nothing ever freed them, so the
   * full-drawable RGBA8 coverage buffer outlived the stroke, the document and
   * the tab switch: the compositor's lifetime is the canvas mount's, not the
   * document's.
   *
   * The fields MUST be nulled, not merely destroyed. `Texture.destroy()` frees
   * the GL handle but leaves `width`/`height` intact, so a destroyed-but-
   * retained reference both keeps billing its bytes in
   * {@link creativeNativeAllocationStats} and — worse — still satisfies the
   * dimensions check in `applyCoverageRegionToDrawable`, which would then skip
   * the allocate branch and bind a deleted GL name on the very next paint.
   */
  private releaseStrokeStagingTextures(): void {
    this.coverageStrokeTexture?.destroy();
    this.coverageStrokeTexture = null;
    this.coverageStrokeLayerId = null;
    this.imageRegionTexture?.destroy();
    this.imageRegionTexture = null;
    this.recycledBackupTexture?.destroy();
    this.recycledBackupTexture = null;
    this.recycledBackupSourceId = null;
    this.recycledMaskBackupTexture?.destroy();
    this.recycledMaskBackupTexture = null;
    this.recycledMaskBackupSourceId = null;
    this.gpuCoverageTexture?.destroy();
    this.gpuCoverageTexture = null;
    this.gpuCoverageScratchTexture?.destroy();
    this.gpuCoverageScratchTexture = null;
    this.cloneMergedSourceTexture?.destroy();
    this.cloneMergedSourceTexture = null;
    this.cloneMergedDocumentId = null;
    this.cloneMergedWitness = null;
    this.gpuCoverageState = null;
    this.readback?.releaseTransientResources?.();
    releaseCachedTileAtlas(this.gl);
  }

  /**
   * Materializes any demand-paged backups whose source or backup id belongs to
   * a document about to be paged out, so cold storage receives complete pixels
   * before source textures are evicted.
   */
  prepareForDocumentPaging(documentId: string, resourceIds?: readonly string[]): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) {
      return;
    }
    const owned = new Set(resourceIds ?? (this.resources.documentResourceIds?.(documentId) ?? []));
    for (const [backupId, lazy] of [...this.lazyLayerBackups.entries()]) {
      if (owned.size === 0 || owned.has(backupId) || owned.has(lazy.sourceId)) {
        this.materializeLazyBackup(backupId);
      }
    }
  }

  /**
   * Releases Compositor-owned recycled backups, stroke staging buffers, and
   * transient composite targets when a document pages out. Active-tab
   * transitions pass `releaseAllTransient = true` so the outgoing document's
   * unmanaged textures leave VRAM alongside its ResourceManager entries;
   * background visits pass `false` so the visible document keeps its warm state.
   */
  releaseDocumentPagingResources(
    documentId: string,
    resourceIds?: readonly string[],
    releaseAllTransient = false,
  ): void {
    const owned = new Set(resourceIds ?? (this.resources.documentResourceIds?.(documentId) ?? []));
    if (this.processedMasks && owned.size > 0) {
      for (const id of owned) {
        const cached = this.processedMasks.get(id);
        if (cached) {
          this.pool.release(cached.result);
          this.processedMasks.delete(id);
        }
      }
    }
    if (releaseAllTransient) {
      this.releaseStrokeStagingTextures();
      this.accumulatorA?.destroy();
      this.accumulatorB?.destroy();
      this.accumulatorA = null;
      this.accumulatorB = null;
      this.cachedComposite = null;
      this.cachedRootScopeKey = null;
      this.cachedRootEntryKeys = null;
      this.penultimateComposite = null;
      this.penultimateEntryKeys = null;
      this.cachedWidth = 0;
      this.cachedHeight = 0;
      this.pendingDirty = null;
      this.pool?.releaseIdle();
      this.invalidate();
      return;
    }
    if (this.recycledBackupTexture && this.recycledBackupSourceId && owned.has(this.recycledBackupSourceId)) {
      this.recycledBackupTexture.destroy();
      this.recycledBackupTexture = null;
      this.recycledBackupSourceId = null;
    }
    if (this.recycledMaskBackupTexture && this.recycledMaskBackupSourceId && owned.has(this.recycledMaskBackupSourceId)) {
      this.recycledMaskBackupTexture.destroy();
      this.recycledMaskBackupTexture = null;
      this.recycledMaskBackupSourceId = null;
    }
    if (this.coverageStrokeTexture && this.coverageStrokeLayerId && owned.has(this.coverageStrokeLayerId)) {
      this.coverageStrokeTexture.destroy();
      this.coverageStrokeTexture = null;
      this.coverageStrokeLayerId = null;
    }
    if (this.cloneMergedSourceTexture && this.cloneMergedDocumentId === documentId) {
      this.cloneMergedSourceTexture.destroy();
      this.cloneMergedSourceTexture = null;
      this.cloneMergedDocumentId = null;
      this.cloneMergedWitness = null;
    }
  }

  /**
   * Retained bytes of the staging textures above. Coverage and region staging
   * use `gl.RGBA8`/`UNSIGNED_BYTE`; GPU stroke coverage uses `R16F` when float
   * color buffers are available; backups and merged clone sources use `formats`.
   */
  private strokeStagingBytes(): number {
    const coverage = this.coverageStrokeTexture;
    const region = this.imageRegionTexture;
    const recycled = this.recycledBackupTexture;
    const recycledMask = this.recycledMaskBackupTexture;
    const gpuCov = this.gpuCoverageTexture;
    const gpuScratch = this.gpuCoverageScratchTexture;
    const cloneMerged = this.cloneMergedSourceTexture;
    const backupPixelBytes = this.formats?.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    const gpuCovBytes = this.caps?.colorBufferFloat ? 2 : 4;
    return (coverage ? coverage.width * coverage.height * 4 : 0)
      + (region ? region.width * region.height * 4 : 0)
      + (recycled ? recycled.width * recycled.height * backupPixelBytes : 0)
      + (recycledMask ? recycledMask.width * recycledMask.height * 4 : 0)
      + (gpuCov ? gpuCov.width * gpuCov.height * gpuCovBytes : 0)
      + (gpuScratch ? gpuScratch.width * gpuScratch.height * gpuCovBytes : 0)
      + (cloneMerged ? cloneMerged.width * cloneMerged.height * backupPixelBytes : 0);
  }

  clear(canvasSize: CanvasSize): void {
    const start = performance.now();
    this.creativeCaptures?.revokeAll();
    this.releaseComparisonSnapshot();
    // No document means no "before" for anything: the checkpoint's binding
    // could never match again, so hold its screen-sized texture no longer.
    this.releaseTransientComparisonCheckpoint();
    // Nor is there a drawable to stage a stroke onto. The next paint takes the
    // allocate branch and uploads its rect before the first sample, so the
    // released buffer costs one texImage2D, not a frame of correctness.
    this.releaseStrokeStagingTextures();
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(this.backdrop[0], this.backdrop[1], this.backdrop[2], 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    recordFrameTiming(start, null);
    this.startIdleProgramsAfterFrame();
  }

  scheduleProgramWarmup(isBusy: () => boolean): void {
    this.warmupBusy = isBusy;
  }

  private startIdleProgramsAfterFrame(): void {
    if (!this.warmupBusy || this.warmupStarted) return;
    this.warmupStarted = true;
    // Let the submitted frame reach the screen before importing or preparing shaders.
    requestAnimationFrame(() => {
      if (this.disposed || this.isContextLost()) return;
      // Best effort: a refused link here is retried by the first GPU stroke and must
      // not cost the idle warmup below.
      try { this.ensureGpuPaintPrograms(); } catch { /* compiled on first use instead */ }
      void import('./gl/idleProgramWarmup').then(({ IdleProgramWarmup }) => {
        if (this.disposed || this.isContextLost() || !this.warmupBusy) return;
        this.programWarmup = new IdleProgramWarmup(this.gl, this.ops.programCache, this.warmupBusy);
      }).catch(() => { this.warmupStarted = false; });
    });
  }

  invalidate(): void {
    this.creativeCaptures?.revokeAll();
    this.contentGeneration += 1;
    this.cachedRevision = -1;
    this.cachedDocumentId = null;
    this.cachedLayers = null;
    this.cachedSelection = null;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.invalidateComparisonCapture();
    this.pendingDirty = 'full';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseAskDraftResources();
    this.askDraftRenderer?.dispose();
    this.askDraftRenderer = null;
    this.thumbnailSamplerChild?.dispose();
    this.thumbnailSamplerChild = null;
    this.thumbnailSamplerInUse = false;
    this.programWarmup?.dispose();
    this.creativeGpuProof?.dispose();
    this.creativeGpuProof = null;
    this.subjectCutoutGpuRefiner?.dispose();
    this.subjectCutoutGpuRefiner = null;
    this.creativeCaptures?.dispose();
    this.releaseComparisonSnapshot();
    this.releaseTransientComparisonCheckpoint();
    for (const cached of this.processedMasks.values()) this.pool.release(cached.result);
    this.processedMasks.clear();
    this.resources.disposeAll();
    this.pool.dispose();
    this.accumulatorA?.destroy();
    this.accumulatorB?.destroy();
    this.accumulatorA = null; this.accumulatorB = null; this.cachedComposite = null;
    this.cachedRootScopeKey = null; this.cachedRootEntryKeys = null;
    this.penultimateComposite = null; this.penultimateEntryKeys = null;
    this.convertProgram.destroy();
    this.copyProgram.destroy();
    this.warpProgram.destroy();
    this.liquifyTexture?.destroy();
    // Routed through the helper so the fields are nulled: a bare destroy leaves
    // the dimensions readable and `estimatedMainTextureBytes` non-zero after
    // dispose (experiments/cp10/cp10-tile.agent-run.browser.spec.ts).
    this.releaseStrokeStagingTextures();
    this.flipProgram.destroy();
    this.rotateProgram.destroy();
    this.compositeProgram.destroy();
    this.applyMaskProgram.destroy();
    this.maskPropertiesProgram.destroy();
    this.readback.dispose();
    this.layerStyles.dispose();
    this.presentProgram.destroy();
    this.comparisonOverlayProgram.destroy();
    this.adjustmentMixProgram.destroy();
    this.histogramProgram.destroy();
    this.paintCoverageProgram.destroy();
    this.gpuBrushDabProgram?.destroy();
    this.gpuBrushDabSeqProgram?.destroy();
    this.gpuPaintCoverageProgram?.destroy();
    this.paintCloneCoverageProgram?.destroy();
    this.paintImageProgram.destroy();
    this.replaceImageProgram.destroy();
    this.resampleProgram.destroy();
    this.ops.dispose();
    this.quad.destroy();
  }

  isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  captureLayerResourceSnapshot(layerId: string, maxBytes: number): LayerResourceSnapshot | null {
    this.materializeLayerPreviewTexture(layerId);
    return this.resources.captureLayerResourceSnapshot(layerId, maxBytes);
  }

  restoreLayerResourceSnapshot(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    this.resources.restoreLayerResourceSnapshot(snapshot, maxBytes);
    this.bumpLayerSourceRevision(snapshot.id);
  }

  /** Restore and read back an agent resource transaction before publishing it. */
  restoreLayerResourceSnapshotChecked(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    const layerId = this.resources.restoreLayerResourceSnapshotChecked(snapshot, maxBytes);
    this.bumpLayerSourceRevision(layerId);
  }

  layerResourceSnapshotMatchesChecked(snapshot: LayerResourceSnapshot, maxBytes: number): boolean {
    return this.resources.layerResourceSnapshotMatchesChecked(snapshot, maxBytes);
  }

  async prepareBoundedDocumentGeometry(): Promise<import('./boundedDocumentGeometry').BoundedDocumentGeometry> {
    const { BoundedDocumentGeometry } = await import('./boundedDocumentGeometry');
    if (this.disposed || this.isContextLost()) throw new Error('The raster renderer is unavailable.');
    return new BoundedDocumentGeometry(this.gl, this.formats, this.resources);
  }

  finishBoundedDocumentGeometry(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): void {
    for (const entry of plan) this.bumpLayerSourceRevision(entry.layerId);
    this.invalidate();
  }

  captureAgentDocumentGeometryResources(
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    maxBytes: number,
  ): AgentDocumentGeometryResourceBundle {
    return this.resources.captureAgentDocumentGeometryResources(plan, maxBytes);
  }

  /** Prepares the fixed private geometry codec before the Canvas transaction isolates the document. */
  async prepareAgentDocumentGeometryResources(): Promise<void> {
    if (this.disposed || this.isContextLost()) {
      throw new Error('The raster renderer is unavailable.');
    }
    await this.resources.prepareAgentDocumentGeometryResources();
    if (this.disposed || this.isContextLost()) {
      throw new Error('The raster renderer changed while preparing document geometry resources.');
    }
  }

  restoreAgentDocumentGeometryResourcesChecked(
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundle: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ): void {
    const layerIds = this.resources.restoreAgentDocumentGeometryResourcesChecked(plan, bundle, maxBytes);
    for (const layerId of layerIds) {
      this.sourceRevisions.set(layerId, (this.sourceRevisions.get(layerId) ?? 0) + 1);
      this.ops.invalidateLayer(layerId);
    }
    this.invalidate();
  }

  /**
   * Captures live layer sources, masks, retained history backup ids, and the
   * selection texture without color conversion or row flipping.
   */
  captureResourceSnapshot(maxBytes: number): ResourceManagerSnapshot {
    this.materializeAllLazyBackups();
    this.flushPendingSelectionSync();
    return this.resources.captureSnapshot(maxBytes);
  }

  /** Context recovery pairs this resident checkpoint with the unchanged cold-page registry. */
  captureResidentResourceSnapshot(maxBytes: number): ResourceManagerSnapshot {
    this.materializeAllLazyBackups();
    return this.resources.captureSnapshot(maxBytes, { residentOnly: true });
  }

  /** Restore a complete raw checkpoint after constructing a fresh context. */
  restoreResourceSnapshot(snapshot: ResourceManagerSnapshot, maxBytes: number): void {
    this.resources.restoreSnapshot(snapshot, maxBytes);
    this.sourceRevisions.clear();
    this.ops.invalidateAll();

    for (const resource of snapshot.resources) {
      this.sourceRevisions.set(resource.id, 1);
    }

    this.syncedSelectionId = null;
    this.pendingSelectionSync = null;
    this.releaseComparisonSnapshot();
    // A restored snapshot is a fresh GL context: every texture handle from the
    // previous one is dead, and the checkpoint's is no exception.
    this.releaseTransientComparisonCheckpoint();
    this.invalidate();
  }

  captureDrawableTiles(
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): RawTextureTileSnapshot[] {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(sourceId, rects);
    return this.resources.captureDrawableTiles(layerId, kind, sourceId, rects, options);
  }

  captureDrawableTilePair(
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(beforeSourceId, rects);
    this.ensureLazyBackupForRead(afterSourceId, rects);
    return this.resources.captureDrawableTilePair(layerId, kind, beforeSourceId, afterSourceId, rects, options);
  }

  beginCaptureDrawableTilePairAsync(
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): AsyncRawTextureTilePairCapture | null {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(beforeSourceId, rects);
    this.ensureLazyBackupForRead(afterSourceId, rects);
    return this.resources.beginCaptureDrawableTilePairAsync(layerId, kind, beforeSourceId, afterSourceId, rects, options);
  }

  restoreDrawableTiles(layerId: string, kind: DrawableKind, tiles: readonly RawTextureTileSnapshot[]): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    this.resources.restoreDrawableTiles(layerId, kind, tiles);
    this.bumpLayerSourceRevision(layerId);
  }

  restoreDrawableTilesChecked(layerId: string, kind: DrawableKind, desired: readonly RawTextureTileSnapshot[], expectedCurrent: readonly RawTextureTileSnapshot[]): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    this.resources.restoreDrawableTilesChecked(layerId, kind, desired, expectedCurrent);
    this.bumpLayerSourceRevision(layerId);
  }

  invalidateLayerCache(layerId: string): void {
    this.ops.invalidateLayer(layerId);
    this.invalidate();
  }

  disposeLayerResource(layerId: string): void {
    this.materializeLazyBackupsForSource(layerId);
    this.lazyLayerBackups?.delete(layerId);
    const cachedMask = this.processedMasks?.get(layerId);
    if (cachedMask) { this.pool.release(cachedMask.result); this.processedMasks.delete(layerId); }
    this.previewTargetSizes?.delete(layerId);
    this.resources.dispose(layerId);
    this.sourceRevisions.delete(layerId);
    this.ops.invalidateLayer(layerId);
    if (this.isRenderedLayerId(layerId)) {
      this.invalidate();
    }
  }

  /**
   * Frees an ephemeral snapshot texture (an undo/redo backup id that is not a live layer). No revision/op-cache
   * bookkeeping or recomposite is needed because the id never participates in rendering.
   */
  disposeBackupResource(backupId: string): void {
    if (this.lazyLayerBackups?.has(backupId)) {
      const entry = this.lazyLayerBackups.get(backupId);
      const sourceId = entry?.sourceId ?? null;
      const entryKind = entry?.kind ?? 'layer';
      this.lazyLayerBackups.delete(backupId);
      this.maskBackupOrigins?.delete(backupId);
      const recycled = this.resources.takeLayerTexture?.(backupId) ?? null;
      if (recycled) {
        if (entryKind === 'mask') {
          this.recycledMaskBackupTexture?.destroy();
          this.recycledMaskBackupTexture = recycled;
          this.recycledMaskBackupSourceId = sourceId;
        } else {
          this.recycledBackupTexture?.destroy();
          this.recycledBackupTexture = recycled;
          this.recycledBackupSourceId = sourceId;
        }
        this.sourceRevisions?.delete(backupId);
        return;
      }
    }
    if (this.maskBackupOrigins?.has(backupId)) {
      const sourceId = this.maskBackupOrigins.get(backupId) ?? null;
      this.maskBackupOrigins.delete(backupId);
      const recycled = this.resources.takeLayerTexture?.(backupId) ?? null;
      if (recycled) {
        this.recycledMaskBackupTexture?.destroy();
        this.recycledMaskBackupTexture = recycled;
        this.recycledMaskBackupSourceId = sourceId;
        this.sourceRevisions?.delete(backupId);
        return;
      }
    }
    this.resources.dispose(backupId);
  }

  deleteMaskResource(layerId: string): void {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const cached = this.processedMasks?.get(layerId);
    if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layerId); }
    this.resources.setMask(layerId, undefined);
    this.invalidate();
  }

  uploadMaskData(layerId: string, width: number, height: number, data: Float32Array): Texture {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    return this.resources.uploadMaskData(layerId, width, height, data);
  }

  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): Texture {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    return this.resources.uploadMaskDataTopDown(layerId, width, height, data);
  }

  invalidateEffectCache(nodeId: string): void {
    this.ops.invalidateEffectCache(nodeId);
    this.invalidate();
  }

  invalidateEffectCaches(nodeIds: Iterable<string>): void {
    this.ops.invalidateEffectCaches(nodeIds);
    this.invalidate();
  }

  createLayerTexture(layer: Layer, fill: readonly [number, number, number, number] = [0, 0, 0, 0]): void {
    if (layer.type !== 'raster') {
      return;
    }

    this.resources.createLayerSourceTexture(layer);
    this.clearLayer(layer.id, fill);
  }

  /**
   * Closed resource-install primitive for Agent-generated text. It owns the
   * complete allocation/upload transaction and reports success only after the
   * exact live raster resource is resident at the requested dimensions.
   */
  installLayerPixelsChecked(layer: Layer, width: number, height: number, pixels: Uint8Array): boolean {
    const expected = layerSourceSize(layer);
    const expectedBytes = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height * 4
      : -1;
    if (this.gl.isContextLost() || layer.type !== 'raster' || expected.w !== width || expected.h !== height
      || expectedBytes < 0 || !Number.isSafeInteger(expectedBytes) || pixels.byteLength !== expectedBytes
      || this.resources.getTexture(layer.id) !== null || this.gl.getError() !== this.gl.NO_ERROR) {
      return false;
    }

    try {
      const destination = this.resources.createLayerSourceTexture(layer);
      if (destination.width !== width || destination.height !== height || this.gl.getError() !== this.gl.NO_ERROR) throw new Error('allocation-failed');

      const upload = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        upload.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
        if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('upload-failed');
        const target = new Framebuffer(this.gl, destination, false);
        try {
          target.bind();
          this.gl.clearColor(0, 0, 0, 0);
          this.gl.clear(this.gl.COLOR_BUFFER_BIT);
          this.convertProgram.use();
          upload.bind(0);
          this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.quad.drawFullscreen(this.convertProgram);
          if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('conversion-failed');
        } finally {
          target.destroy();
        }
      } finally {
        upload.destroy();
      }

      const installed = this.resources.getTexture(layer.id);
      if (this.gl.isContextLost() || !installed || installed !== destination || installed.width !== width || installed.height !== height
        || !this.textureMatchesRgba8(installed, width, height, pixels)
        || this.gl.getError() !== this.gl.NO_ERROR) throw new Error('residency-failed');
      this.bumpLayerSourceRevision(layer.id);
      return true;
    } catch {
      // This primitive only accepts a fresh Agent layer ID, so every retained
      // allocation at this point is partial work owned by this failed call.
      this.disposeLayerResource(layer.id);
      return false;
    }
  }

  /** Stages a replacement before swapping it into an existing live source. */
  replaceLayerPixelsChecked(layer: Layer, width: number, height: number, pixels: Uint8Array): boolean {
    const stageId = '__text-stage-' + layer.id + '-' + (this.nextAtomicTextStageId++).toString();
    const stage = { ...layer, id: stageId };
    if (!this.installLayerPixelsChecked(stage, width, height, pixels)) return false;
    let transferred = false;
    try {
      this.sourceRevisions.delete(stageId);
      this.bumpLayerSourceRevision(layer.id);
      if (!this.resources.replaceLayerSourceFromStage(layer.id, stageId)) return false;
      transferred = true;
      return true;
    } catch {
      return false;
    } finally {
      if (!transferred) this.disposeLayerResource(stageId);
    }
  }

  /**
   * Read-only residency witness for a checked raster install. It deliberately
   * exposes neither the texture nor generic ResourceManager authority.
   */
  layerResourceMatches(layerId: string, width: number, height: number): boolean {
    const texture = this.resources.getTexture(layerId);
    return !this.gl.isContextLost()
      && texture !== null
      && texture.width === width
      && texture.height === height
      && this.gl.getError() === this.gl.NO_ERROR;
  }

  /** Captures identity only; the opaque proof cannot read or mutate the texture. */
  /** Native full-resolution evidence; callers must admit allocation before capture. */
  captureCreativeNativeSnapshot(document: Document, sourceLayerId?: string, samplingMaskOnlyLayerId?: string) {
    if (this.isContextLost()) return null;
    this.creativeSamplingMaskOnlyLayerId = samplingMaskOnlyLayerId ?? null;
    if (samplingMaskOnlyLayerId) this.invalidate();
    try {
      const texture = sourceLayerId ? this.resources.getTexture(sourceLayerId) : this.composite(document).texture;
      return texture ? captureRawTextureSnapshot(this.gl, texture, 'resource-color') : null;
    } finally {
      this.creativeSamplingMaskOnlyLayerId = null;
      if (samplingMaskOnlyLayerId) this.invalidate();
    }
  }

  /** Private native evidence path. Settles once and transfers its accumulator, never its pixels. */
  async openCreativeNativeCapture(document: Document, input: Readonly<{
    signal: AbortSignal; isCurrent: () => boolean; maxRetainedBytes: number; localPreview?: boolean;
  }>): Promise<CreativePartnerNativeCaptureV1 | null> {
    const { signal, isCurrent, maxRetainedBytes } = input;
    const { createCreativePartnerCaptureRegistryV1, withCreativePartnerCaptureGlStateV1 } = await import('./gl/creativePartnerCaptureLease');
    try { if (this.disposed || signal.aborted || !isCurrent() || this.isContextLost()) return null; } catch { return null; }
    this.creativeCaptures ??= createCreativePartnerCaptureRegistryV1(this.gl);
    const bytes = document.width * document.height * (this.formats.internalFormat === this.gl.RGBA16F ? 8 : 4);
    if (!Number.isSafeInteger(document.width) || !Number.isSafeInteger(document.height) || document.width < 1 || document.height < 1
      || document.width > this.caps.maxTextureSize || document.height > this.caps.maxTextureSize
      || (!input.localPreview && document.width * document.height > 24_000_000)
      || !this.creativeCaptures.canRetain(bytes, maxRetainedBytes, input.localPreview)) return null;
    let ownedTicket: CreativePartnerNativeCaptureV1 | null = null;
    try {
      return withCreativePartnerCaptureGlStateV1(this.gl, () => {
        const witness = this.captureDocumentResourceWitness(document);
        if (!witness) return null;
        const accumulator = this.composite(document);
        if (accumulator !== this.accumulatorA && accumulator !== this.accumulatorB) return null;
        const layers = document.layers, revision = document.revision, generation = this.contentGeneration;
        const ticket = this.creativeCaptures!.retain(accumulator, { signal, maxRetainedBytes, localPreview: input.localPreview,
          isCurrent: () => isCurrent() && !this.disposed && generation === this.contentGeneration
            && document.layers === layers && document.revision === revision && this.documentResourceWitnessMatches(witness) });
        if (!ticket) return null;
        ownedTicket = ticket;
        if (accumulator === this.accumulatorA) this.accumulatorA = null;
        if (accumulator === this.accumulatorB) this.accumulatorB = null;
        this.cachedComposite = null; this.cachedRevision = -1; this.cachedLayers = null;
        this.cachedDocumentId = null; this.cachedSelection = null; this.pendingDirty = null;
        this.cachedRootScopeKey = null; this.cachedRootEntryKeys = null;
        this.penultimateComposite = null; this.penultimateEntryKeys = null;
        return ticket;
      });
    } catch { if (ownedTicket) this.creativeCaptures.release(ownedTicket); return null; }
  }

  /** R106. Reports the pixels the readback wrote into `input.target`, or `false`. The count is the
   * engine's own, never a restatement of `input.tile`: a read that covers fewer pixels than the tile
   * it accepted is reported short, and the caller's completeness tally is what refuses it. */
  async readCreativeNativeCaptureTileInto(ticket: CreativePartnerNativeCaptureV1,
    input: Omit<CreativePartnerTileReadbackInputV1, 'gl' | 'texture'>): Promise<number | false> {
    const { readCreativePartnerNativeTileV1 } = await import('./gl/creativePartnerTileReadback');
    let written: number | false = false;
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      written = readCreativePartnerNativeTileV1({ ...input, gl: this.gl, texture });
      return written !== false;
      // `withTexture` rechecks the capture after the read; a lease revoked mid-read discards the count.
    }) ?? false;
    if (!accepted) {
      written = false;
      try {
        if (input.target instanceof Float32Array) Float32Array.prototype.fill.call(input.target, 0);
        else Uint8Array.prototype.fill.call(input.target, 0);
      } catch { /* A detached or invalid target has no accepted readback. */ }
    }
    return written;
  }

  /** MAGIC1 S2. The batched form: one lease check before and after, one GL error scope for every
   * tile in `input.reads` (see `readCreativePartnerNativeTilesV1`). Per-read counts are the engine's
   * own, as above; any refusal zeroes every destination and reports `false` for the batch. */
  async readCreativeNativeCaptureTilesInto(ticket: CreativePartnerNativeCaptureV1,
    input: Omit<CreativePartnerTileBatchReadbackInputV1, 'gl' | 'texture'>): Promise<readonly number[] | false> {
    const { readCreativePartnerNativeTilesV1 } = await import('./gl/creativePartnerTileReadback');
    let written: readonly number[] | false = false;
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      written = readCreativePartnerNativeTilesV1({ ...input, gl: this.gl, texture });
      return written !== false;
    }) ?? false;
    if (!accepted) {
      written = false;
      for (const read of input.reads) {
        try {
          if (read.target instanceof Float32Array) Float32Array.prototype.fill.call(read.target, 0);
          else Uint8Array.prototype.fill.call(read.target, 0);
        } catch { /* A detached or invalid target has no accepted readback. */ }
      }
    }
    return written;
  }

  creativeNativeCaptureIsCurrent(ticket: CreativePartnerNativeCaptureV1): boolean {
    return !this.disposed && (this.creativeCaptures?.isCurrent(ticket) ?? false);
  }

  releaseCreativeNativeCapture(ticket: CreativePartnerNativeCaptureV1): void {
    if (!this.creativeCaptures) return;
    if (!this.disposed && !this.isContextLost()) {
      const fb = this.creativeCaptures.take(ticket);
      if (fb) {
        if (fb.texture.internalFormat === this.formats.internalFormat) {
          if (!this.accumulatorA && fb !== this.accumulatorB) {
            this.accumulatorA = fb;
            return;
          }
          if (
            !this.accumulatorB
            && fb !== this.accumulatorA
            && (!this.accumulatorA || (fb.texture.width === this.accumulatorA.texture.width && fb.texture.height === this.accumulatorA.texture.height))
          ) {
            this.accumulatorB = fb;
            return;
          }
        }
        fb.destroy();
        return;
      }
    }
    this.creativeCaptures.release(ticket);
  }

  /**
   * Reclaims a proven final Keep capture as the live composite cache for `revision`, avoiding
   * a second full-resolution Gaussian blur or adjustment pass when Keep commits immediately after.
   */
  promoteCreativeNativeCaptureToComposite(
    ticket: CreativePartnerNativeCaptureV1,
    document: Document,
    revision: number,
  ): void {
    if (this.disposed || this.isContextLost() || !this.creativeCaptures) {
      this.creativeCaptures?.release(ticket);
      return;
    }
    const fb = this.creativeCaptures.take(ticket);
    if (!fb) return;
    if (
      fb.texture.internalFormat !== this.formats.internalFormat
      || fb.texture.width !== document.width
      || fb.texture.height !== document.height
    ) {
      fb.destroy();
      return;
    }
    if (this.accumulatorA && this.accumulatorA !== fb) {
      if (
        !this.accumulatorB
        && this.accumulatorA.texture.width === document.width
        && this.accumulatorA.texture.height === document.height
      ) {
        this.accumulatorB = this.accumulatorA;
      } else {
        this.accumulatorA.destroy();
      }
    }
    this.accumulatorA = fb;
    if (
      this.accumulatorB
      && (this.accumulatorB.texture.width !== document.width || this.accumulatorB.texture.height !== document.height)
    ) {
      this.accumulatorB.destroy();
      this.accumulatorB = null;
    }
    this.accumulatorB ??= Framebuffer.create(this.gl, {
      width: document.width,
      height: document.height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.cachedComposite = fb;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.cachedDocumentId = document.id;
    this.cachedLayers = document.layers;
    this.cachedSelection = document.selection;
    this.cachedRevision = revision;
    this.cachedVariant = 'full';
    this.cachedExactSpatialOps = this.ops.isExactSpatialOps();
    this.cachedWidth = document.width;
    this.cachedHeight = document.height;
    this.pendingDirty = null;
  }

  /**
   * Advances the cached composite's revision marker when a completed regional
   * resource edit publishes its History entry without changing the layer graph,
   * selection, or canvas dimensions. Any pending regional replay stays intact.
   */
  adoptCachedCompositeRevision(document: Document): void {
    if (
      this.cachedComposite &&
      this.cachedRevision >= 0 &&
      this.cachedDocumentId === document.id &&
      this.cachedLayers === document.layers &&
      this.cachedSelection === document.selection &&
      this.cachedWidth === document.width &&
      this.cachedHeight === document.height
    ) {
      this.cachedRevision = document.revision;
    }
  }

  /**
   * Exhaustive GPU native-frame reduction for large local Ask sessions (ADR 0124).
   * Every native texel is inspected on the GPU for finiteness and exact opacity before
   * hashing the bounded reduced pyramid into a SHA-256 source identity.
   */
  async reduceCreativeNativeCapture(
    ticket: CreativePartnerNativeCaptureV1,
    input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean }>,
  ): Promise<CreativePartnerGpuReducedNativeCaptureV1 | null> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    try {
      if (this.disposed || input.signal.aborted || !input.isCurrent() || this.isContextLost()) return null;
    } catch {
      return null;
    }
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    const gpuProof = this.creativeGpuProof;
    const holder: { current: ReturnType<CreativePartnerGpuProofV1['submitReduceCapture']> } = { current: null };
    const current = () => !this.disposed && !input.signal.aborted && input.isCurrent() && this.creativeNativeCaptureIsCurrent(ticket);
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      holder.current = gpuProof.submitReduceCapture(texture, { signal: input.signal, isCurrent: current });
      return holder.current !== null;
    }) ?? false;
    const pending = holder.current;
    if (!accepted || !pending) {
      pending?.dispose();
      return null;
    }
    const hashed = await gpuProof.finishReducedCapture(pending, { signal: input.signal, isCurrent: current });
    return hashed && current() ? hashed : null;
  }

  async isLayerResourceOpaqueGpu(
    layerId: string,
    witness: LayerResourceResidencyWitnessV1,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    const check = () => {
      try {
        return !this.disposed && !this.isContextLost() && isCurrent() && this.layerResourceWitnessMatches(witness);
      } catch {
        return false;
      }
    };
    if (!check()) return false;
    const texture = this.resources.getTexture(layerId);
    if (!texture) return false;
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    return (await this.creativeGpuProof.isTextureOpaque(texture, check)) && check();
  }

  async verifyCreativeNativeComplementGpu(
    beforeTicket: CreativePartnerNativeCaptureV1,
    afterTicket: CreativePartnerNativeCaptureV1,
    coverageValues: Uint8Array | Float32Array,
    input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean }>,
  ): Promise<boolean> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    const check = () => {
      try {
        return !this.disposed
          && !this.isContextLost()
          && !input.signal.aborted
          && input.isCurrent()
          && this.creativeNativeCaptureIsCurrent(beforeTicket)
          && this.creativeNativeCaptureIsCurrent(afterTicket);
      } catch {
        return false;
      }
    };
    if (!check()) return false;
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    const gpuProof = this.creativeGpuProof;
    const holder: { current: ReturnType<CreativePartnerGpuProofV1['submitComplement']> } = { current: null };
    const submitted = this.creativeCaptures?.withTexture(beforeTicket, beforeTex =>
      this.creativeCaptures?.withTexture(afterTicket, afterTex => {
        holder.current = gpuProof.submitComplement(beforeTex, afterTex, coverageValues, { signal: input.signal, isCurrent: check });
        return holder.current !== null;
      }) ?? false,
    ) ?? false;
    const pending = holder.current;
    if (!submitted || !pending) {
      pending?.dispose();
      return false;
    }
    return (await gpuProof.finishComplement(pending)) && check();
  }

  warmSubjectCutoutGpuRefiner(): void {
    if (this.disposed || this.isContextLost()) return;
    if (this.subjectCutoutGpuRefiner) {
      this.subjectCutoutGpuRefiner.warm();
      return;
    }
    void import('./gl/subjectCutoutGpuRefine').then(({ createSubjectCutoutGpuRefiner }) => {
      if (!this.disposed && !this.isContextLost()) {
        this.subjectCutoutGpuRefiner ??= createSubjectCutoutGpuRefiner(this.gl);
        this.subjectCutoutGpuRefiner.warm();
      }
    }).catch(() => undefined);
  }

  /**
   * Refines a working-size subject cutout seed directly against `document`'s resident GPU composite,
   * returning canonical top-left alpha8 bytes without reading back a full-resolution RGBA8 copy.
   */
  async refineSubjectCutoutGpu(
    document: Document,
    seed: Uint8Array,
    grid: Readonly<{ width: number; height: number }>,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || document.width < 1 || document.height < 1) {
      return null;
    }
    const { createSubjectCutoutGpuRefiner } = await import('./gl/subjectCutoutGpuRefine');
    if (signal?.aborted || this.disposed || this.isContextLost()) return null;
    this.subjectCutoutGpuRefiner ??= createSubjectCutoutGpuRefiner(this.gl);
    const texture = this.directSingleLayerSampleTexture(document) ?? this.composite(document).texture;
    if (texture.width !== document.width || texture.height !== document.height) return null;
    return this.subjectCutoutGpuRefiner.refineAsync(texture, seed, grid, signal);
  }

  /** Main native pixel allocations. Driver/shader overhead and incidental presentation owners are separate. */
  creativeNativeAllocationStats() {
    const resources = this.resources.allocationStats(), pool = this.pool.allocationStats();
    const captures = this.creativeCaptures?.snapshot() ?? { captures: 0, retainedBytes: 0, disposed: this.disposed };
    const pixelBytes = this.formats.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    let accumulatorBytes = 0;
    for (const framebuffer of new Set([this.accumulatorA, this.accumulatorB])) if (framebuffer) accumulatorBytes += framebuffer.texture.width * framebuffer.texture.height * pixelBytes;
    const effectCacheBytes = this.ops.layerCacheRetainedBytes() + this.ops.prefixCacheRetainedBytes();
    // Per-gesture staging is a main pixel allocation like any other: the
    // coverage buffer is drawable-sized, so omitting it under-reported the
    // renderer by tens of MiB for the whole life of a stroke.
    const stagingBytes = this.strokeStagingBytes();
    return Object.freeze({ resources, pool, captures, accumulatorBytes, effectCacheBytes, stagingBytes,
      estimatedMainTextureBytes: resources.estimatedTextureBytes + pool.estimatedTextureBytes + captures.retainedBytes + accumulatorBytes + effectCacheBytes + stagingBytes });
  }


  captureLayerResourceWitness(layerId: string, width: number, height: number): LayerResourceResidencyWitnessV1 | null {
    const texture = this.resources.getTexture(layerId);
    const mask = this.resources.getMask(layerId);
    if (this.gl.isContextLost() || texture === null || texture.width !== width || texture.height !== height
      || this.gl.getError() !== this.gl.NO_ERROR) return null;
    const witness = Object.freeze(Object.create(null)) as LayerResourceResidencyWitnessV1;
    this.layerResourceWitnesses.set(witness, Object.freeze({
      layerId,
      texture,
      mask,
      textureStorageMutationGeneration: texture.storageMutationGeneration,
      maskStorageMutationGeneration: mask?.storageMutationGeneration ?? null,
      sourceRevision: this.sourceRevisions.get(layerId) ?? 0,
      maskGeneration: this.resources.getMaskGeneration(layerId),
      width,
      height,
    }));
    return witness;
  }

  /** Exact object/revision check after synchronous subscribers have run. */
  layerResourceWitnessMatches(witness: LayerResourceResidencyWitnessV1): boolean {
    const record = this.layerResourceWitnesses.get(witness as object);
    const texture = record && this.resources.getTexture(record.layerId);
    return record !== undefined
      && !this.gl.isContextLost()
      && texture === record.texture
      && this.resources.getMask(record.layerId) === record.mask
      && texture.storageMutationGeneration === record.textureStorageMutationGeneration
      && (record.mask?.storageMutationGeneration ?? null) === record.maskStorageMutationGeneration
      && texture.width === record.width
      && texture.height === record.height
      && (this.sourceRevisions.get(record.layerId) ?? 0) === record.sourceRevision
      && this.resources.getMaskGeneration(record.layerId) === record.maskGeneration
      && this.gl.getError() === this.gl.NO_ERROR;
  }

  /** Exact resource-map absence proof; dimensions and GL error cannot masquerade as cleanup. */
  layerResourceAbsent(layerId: string): boolean {
    return this.resources.getTexture(layerId) === null;
  }

  /**
   * Captures document-owned layer resources. The compositor selection texture
   * is a global derived cache and is deliberately excluded: transient Studio
   * candidates have no selection and may rotate that cache without changing
   * the source. The paired exact model witness binds selection id and bytes.
   */
  captureDocumentResourceWitness(document: Document): DocumentResourceResidencyWitnessV1 | null {
    if (this.gl.isContextLost() || this.gl.getError() !== this.gl.NO_ERROR) return null;
    const layers = document.layers.map((layer) => Object.freeze({
      id: layer.id,
      texture: this.resources.getTexture(layer.id),
      mask: this.resources.getMask(layer.id),
      textureStorageMutationGeneration: this.resources.getTexture(layer.id)?.storageMutationGeneration ?? null,
      maskStorageMutationGeneration: this.resources.getMask(layer.id)?.storageMutationGeneration ?? null,
      sourceRevision: this.sourceRevisions.get(layer.id) ?? 0,
      maskGeneration: this.resources.getMaskGeneration(layer.id),
    }));
    if (this.gl.getError() !== this.gl.NO_ERROR) return null;
    const witness = Object.freeze(Object.create(null)) as DocumentResourceResidencyWitnessV1;
    this.documentResourceWitnesses.set(witness, Object.freeze({
      document,
      revision: document.revision,
      layers: Object.freeze(layers),
    }));
    return witness;
  }

  /** Exact source resource identity/revision proof after arbitrary subscribers. */
  documentResourceWitnessMatches(witness: DocumentResourceResidencyWitnessV1): boolean {
    const record = this.documentResourceWitnesses.get(witness as object);
    if (!record || this.gl.isContextLost() || record.document.revision !== record.revision
      || record.document.layers.length !== record.layers.length) return false;
    for (let index = 0; index < record.layers.length; index += 1) {
      const expected = record.layers[index];
      const layer = record.document.layers[index];
      if (!expected || !layer || layer.id !== expected.id
        || this.resources.getTexture(expected.id) !== expected.texture
        || this.resources.getMask(expected.id) !== expected.mask
        || (expected.texture?.storageMutationGeneration ?? null) !== expected.textureStorageMutationGeneration
        || (expected.mask?.storageMutationGeneration ?? null) !== expected.maskStorageMutationGeneration
        || (this.sourceRevisions.get(expected.id) ?? 0) !== expected.sourceRevision
        || this.resources.getMaskGeneration(expected.id) !== expected.maskGeneration) return false;
    }
    return this.gl.getError() === this.gl.NO_ERROR;
  }

  duplicateLayerTexture(sourceId: string, target: Layer): void {
    if (target.type !== 'raster' && !target.hasMask) {
      return;
    }

    const source = this.resources.getTexture(sourceId);
    const sourceMask = target.hasMask ? this.resources.getMask(sourceId) : null;

    if (target.type === 'raster') {
      if (source) {
        const destination = this.resources.createLayerSourceTexture(target);
        this.copyTexture(source, destination);
        this.bumpLayerSourceRevision(target.id);
      } else {
        this.createLayerTexture(target);
      }
    } else {
      // Group/adjustment masks share a ResourceManager entry with a dummy
      // source texture. They have no raster source to copy, but the owner entry
      // must exist before its mask can be recreated below.
      this.resources.createLayerSourceTexture(target);
    }

    if (target.hasMask) {
      const sourceSize = layerSourceSize(target);
      const mask = this.resources.createMaskTexture(target.id, sourceSize.w, sourceSize.h);

      if (sourceMask) {
        this.copyTexture(sourceMask, mask);
      } else {
        // Keep metadata and GPU state coherent even if an older/corrupt source
        // document declared a mask without retaining its texture.
        const targetFramebuffer = new Framebuffer(this.gl, mask, false);
        targetFramebuffer.bind();
        this.gl.clearColor(1, 1, 1, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        targetFramebuffer.destroy();
      }
    }

    this.invalidate();
  }

  /**
   * Strict same-context duplicate for an independently editable document.
   * Unlike the legacy duplicate helper, it never invents blank pixels or a
   * white mask when source residency is incomplete. The copy shader preserves
   * the existing texture storage format; no CPU readback or colour conversion
   * crosses this boundary.
   */
  duplicateLayerResourceChecked(source: Layer, target: Layer): LayerResourceResidencyWitnessV1 | null | false {
    const size = layerSourceSize(source);
    const targetSize = layerSourceSize(target);
    if (this.gl.isContextLost() || source.id === target.id || source.type !== target.type || size.w !== targetSize.w || size.h !== targetSize.h
      || this.resources.getTexture(target.id) !== null || (source.type !== 'raster' && !source.hasMask)
      || (target.type !== 'raster' && !target.hasMask)) return null;
    const sourceWitness = this.captureLayerResourceWitness(source.id, size.w, size.h);
    const sourceTexture = this.resources.getTexture(source.id);
    const sourceMask = this.resources.getMask(source.id);
    if (!sourceWitness || (source.type === 'raster' && sourceTexture === null) || (source.hasMask && sourceMask === null)
      || source.hasMask !== target.hasMask) return null;
    try {
      if (target.type === 'raster') {
        if (!sourceTexture) return null;
        const destination = this.resources.createLayerSourceTexture(target);
        if (destination.width !== size.w || destination.height !== size.h) throw new Error('target-size');
        this.copyTexture(sourceTexture, destination);
        this.bumpLayerSourceRevision(target.id);
      } else {
        this.resources.createLayerSourceTexture(target);
      }
      if (target.hasMask) {
        if (!sourceMask) throw new Error('source-mask');
        const mask = this.resources.createMaskTexture(target.id, size.w, size.h);
        if (mask.width !== size.w || mask.height !== size.h) throw new Error('mask-size');
        this.copyTexture(sourceMask, mask);
      }
      const witness = this.captureLayerResourceWitness(target.id, size.w, size.h);
      if (!witness || !this.layerResourceWitnessMatches(sourceWitness) || !this.layerResourceWitnessMatches(witness) || this.gl.getError() !== this.gl.NO_ERROR) throw new Error('witness');
      this.invalidate();
      return witness;
    } catch {
      try { this.disposeLayerResource(target.id); } catch { return false; }
      return this.layerResourceAbsent(target.id) ? null : false;
    }
  }

  /**
   * Non-blocking sibling of {@link installLayerPixelsChecked} for large raster
   * publications. Uploads source pixels in row bands with event-loop yields and
   * verifies exact texel-by-texel RGBA8 residency on the GPU via fenceSync so a
   * 12–48 MP Keep never stalls the main thread on a document-sized readback.
   */
  async installLayerPixelsCheckedAsync(
    layer: Layer,
    width: number,
    height: number,
    pixels: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
      readonly onProgress?: (fraction: number) => void;
    },
  ): Promise<boolean> {
    const signal = options?.signal;
    const expected = layerSourceSize(layer);
    const expectedBytes = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height * 4
      : -1;
    if (signal?.aborted || this.disposed || this.gl.isContextLost() || layer.type !== 'raster'
      || expected.w !== width || expected.h !== height
      || expectedBytes < 0 || !Number.isSafeInteger(expectedBytes) || pixels.byteLength !== expectedBytes
      || this.resources.getTexture(layer.id) !== null || this.gl.getError() !== this.gl.NO_ERROR) {
      return false;
    }

    const stripRows = Math.max(64, Math.floor(options?.stripRows ?? 1024));
    try {
      const destination = this.resources.createLayerSourceTexture(layer);
      if (destination.width !== width || destination.height !== height || this.gl.getError() !== this.gl.NO_ERROR) {
        throw new Error('allocation-failed');
      }

      const upload = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('upload-alloc-failed');
        const rowBytes = width * 4;
        let sliceStart = performance.now();
        for (let y = 0; y < height; y += stripRows) {
          if (signal?.aborted || this.disposed || this.gl.isContextLost()
            || this.resources.getTexture(layer.id) !== destination) {
            throw new Error('upload-aborted');
          }
          const bandH = Math.min(stripRows, height - y);
          const band = pixels.subarray(y * rowBytes, (y + bandH) * rowBytes);
          this.withGlState(() => {
            upload.uploadSubPixels(0, y, width, bandH, band, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
          });
          if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('upload-failed');
          options?.onProgress?.(((y + bandH) / height) * 0.6);
          if (y + bandH < height && performance.now() - sliceStart >= 8) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            sliceStart = performance.now();
          }
        }

        if (signal?.aborted || this.disposed || this.gl.isContextLost()
          || this.resources.getTexture(layer.id) !== destination) {
          throw new Error('conversion-aborted');
        }

        this.withGlState(() => {
          this.gl.disable(this.gl.SCISSOR_TEST);
          const target = new Framebuffer(this.gl, destination, false);
          try {
            target.bind();
            this.gl.clearColor(0, 0, 0, 0);
            this.gl.clear(this.gl.COLOR_BUFFER_BIT);
            this.convertProgram.use();
            upload.bind(0);
            this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
            this.quad.drawFullscreen(this.convertProgram);
            if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('conversion-failed');
          } finally {
            target.destroy();
          }
        });
        options?.onProgress?.(0.8);

        const installed = this.resources.getTexture(layer.id);
        if (signal?.aborted || this.disposed || this.gl.isContextLost()
          || !installed || installed !== destination || installed.width !== width || installed.height !== height) {
          throw new Error('residency-failed');
        }
        const verified = typeof this.gl.fenceSync === 'function' && typeof this.gl.getBufferSubData === 'function'
          ? await this.readback.verifyTextureMatchesUploadRgba8Async(installed, upload, width, height, signal)
          : this.textureMatchesRgba8(installed, width, height, pixels);
        if (!verified) throw new Error('residency-failed');
      } finally {
        upload.destroy();
      }

      const finalInstalled = this.resources.getTexture(layer.id);
      if (signal?.aborted || this.disposed || this.gl.isContextLost()
        || !finalInstalled || finalInstalled !== destination
        || finalInstalled.width !== width || finalInstalled.height !== height
        || this.gl.getError() !== this.gl.NO_ERROR) {
        throw new Error('residency-failed');
      }
      this.bumpLayerSourceRevision(layer.id);
      options?.onProgress?.(1);
      return true;
    } catch {
      this.disposeLayerResource(layer.id);
      return false;
    }
  }

  createMask(layer: Layer, fill: number): void {
    const resourceLayer = this.resources.ensureLayerSourceTexture(layer);
    const mask = this.resources.createMaskTexture(layer.id, resourceLayer.width, resourceLayer.height);
    const target = new Framebuffer(this.gl, mask, false);
    target.bind();
    this.gl.clearColor(fill, fill, fill, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    target.destroy();
    this.invalidate();
  }

  /**
   * Non-blocking checked mask installation for unpublished layers. Packs top-left
   * alpha8 rows into bottom-up RGBA8 bands with event-loop yields and verifies
   * every installed mask texel on the GPU against an R8 upload reference via
   * fenceSync, disposing any partial allocation on failure.
   */
  async installLayerMaskCheckedAsync(
    layer: Layer,
    width: number,
    height: number,
    alpha8: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
    },
  ): Promise<boolean> {
    const signal = options?.signal;
    const expected = layerSourceSize(layer);
    const expectedPixels = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height
      : -1;
    if (
      signal?.aborted
      || this.disposed
      || this.gl.isContextLost()
      || !layer.hasMask
      || expected.w !== width
      || expected.h !== height
      || expectedPixels < 0
      || !Number.isSafeInteger(expectedPixels)
      || !(alpha8 instanceof Uint8Array)
      || (typeof SharedArrayBuffer !== 'undefined' && alpha8.buffer instanceof SharedArrayBuffer)
      || alpha8.byteLength !== expectedPixels
      || this.resources.getMask(layer.id) !== null
      || this.gl.getError() !== this.gl.NO_ERROR
    ) {
      return false;
    }

    const sourceAlpha = alpha8.slice();
    if (expectedPixels >= 4_000_000) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (
        signal?.aborted
        || this.disposed
        || this.gl.isContextLost()
        || this.resources.getMask(layer.id) !== null
        || this.gl.getError() !== this.gl.NO_ERROR
      ) {
        return false;
      }
    }

    const hadLayerTexture = this.resources.getTexture(layer.id) !== null;
    const stripRows = Math.max(1, Math.floor(options?.stripRows ?? 512));
    const littleEndian = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;
    try {
      const source = this.resources.ensureLayerSourceTexture(layer);
      const destination = this.resources.createMaskTexture(layer.id, width, height);
      if (
        source.width !== width
        || source.height !== height
        || destination.width !== width
        || destination.height !== height
        || this.gl.getError() !== this.gl.NO_ERROR
      ) {
        throw new Error('mask-allocation-failed');
      }

      const upload = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.R8,
        format: this.gl.RED,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('mask-upload-alloc-failed');
        const maxBandPixels = Math.min(height, stripRows) * width;
        const packedBytes = new Uint8Array(maxBandPixels * 4);
        const packedWords = littleEndian ? new Uint32Array(packedBytes.buffer) : null;
        let sliceStart = performance.now();

        for (let y = 0; y < height; y += stripRows) {
          if (
            signal?.aborted
            || this.disposed
            || this.gl.isContextLost()
            || this.resources.getTexture(layer.id) !== source
            || this.resources.getMask(layer.id) !== destination
          ) {
            throw new Error('mask-upload-aborted');
          }
          const bandH = Math.min(stripRows, height - y);
          const bandAlpha = sourceAlpha.subarray(y * width, (y + bandH) * width);
          for (let row = 0; row < bandH; row += 1) {
            const srcRow = row * width;
            const dstRow = (bandH - 1 - row) * width;
            if (packedWords) {
              for (let x = 0; x < width; x += 1) {
                packedWords[dstRow + x] = 0xff000000 | (bandAlpha[srcRow + x]! * 0x010101);
              }
            } else {
              for (let x = 0; x < width; x += 1) {
                const v = bandAlpha[srcRow + x]!;
                const o = (dstRow + x) * 4;
                packedBytes[o] = v;
                packedBytes[o + 1] = v;
                packedBytes[o + 2] = v;
                packedBytes[o + 3] = 255;
              }
            }
          }
          const packedView = packedBytes.subarray(0, bandH * width * 4);
          this.withGlState(() => {
            const prevAlign = this.gl.getParameter(this.gl.UNPACK_ALIGNMENT) as number | null;
            this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
            try {
              upload.uploadSubPixels(0, y, width, bandH, bandAlpha, this.gl.RED, this.gl.UNSIGNED_BYTE);
            } finally {
              if (typeof prevAlign === 'number') {
                this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, prevAlign);
              }
            }
            destination.uploadSubPixels(0, height - y - bandH, width, bandH, packedView, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
          });
          if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error('mask-upload-failed');
          if (y + bandH < height && performance.now() - sliceStart >= 8) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            sliceStart = performance.now();
          }
        }

        const installed = this.resources.getMask(layer.id);
        if (
          signal?.aborted
          || this.disposed
          || this.gl.isContextLost()
          || this.resources.getTexture(layer.id) !== source
          || !installed
          || installed !== destination
          || installed.width !== width
          || installed.height !== height
        ) {
          throw new Error('mask-residency-failed');
        }
        const verified = typeof this.gl.fenceSync === 'function' && typeof this.gl.getBufferSubData === 'function'
          ? await this.readback.verifyMaskMatchesUploadAlpha8Async(installed, upload, width, height, signal)
          : this.maskMatchesAlpha8(layer, width, height, sourceAlpha);
        if (!verified) throw new Error('mask-residency-failed');
      } finally {
        upload.destroy();
      }

      const finalInstalled = this.resources.getMask(layer.id);
      if (
        signal?.aborted
        || this.disposed
        || this.gl.isContextLost()
        || this.resources.getTexture(layer.id) !== source
        || !finalInstalled
        || finalInstalled !== destination
        || finalInstalled.width !== width
        || finalInstalled.height !== height
        || this.gl.getError() !== this.gl.NO_ERROR
      ) {
        throw new Error('mask-residency-failed');
      }
      this.invalidate();
      return true;
    } catch {
      if (hadLayerTexture) {
        this.deleteMaskResource(layer.id);
      } else {
        this.disposeLayerResource(layer.id);
      }
      return false;
    }
  }

  copyLayerTexture(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);

    if (!source || sourceId === targetId) {
      return false;
    }

    // A checked copy must never discard an existing history resource before it
    // has proved it can replace it exactly. Existing backups are therefore only
    // writable when their dimensions already agree with the source.
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) return false;

    const destination = existing ?? this.resources.createLayerTexture(targetId, source.width, source.height);
    try {
      if (!this.copyTextureChecked(source, destination, existing !== null)) throw new Error('copy-failed');
      this.lazyLayerBackups?.delete(targetId);
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  /**
   * GPU-only pre-gesture backup copy for interactive raster strokes. Avoids
   * allocating a rollback texture or forcing a synchronous CPU readback stall
   * on pointerdown; stroke settlement verifies the retained tile diff (or runs
   * a checked restore on undo).
   */
  stageLayerBackup(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);
    if (!source || sourceId === targetId) {
      return false;
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    const destination = existing ?? this.resources.createLayerTexture(targetId, source.width, source.height);
    try {
      this.copyTexture(source, destination);
      this.lazyLayerBackups?.delete(targetId);
      if (typeof (this.gl as Partial<WebGL2RenderingContext>).flush === 'function') {
        this.gl.flush();
      }
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  /**
   * Pre-warms GPU paint programs and the single-slot recycled stroke backup
   * texture during pointer hover or after full-resolution presentation so the
   * first stroke on a newly opened 24–50 MP drawable pays neither shader link
   * nor ANGLE robust-resource zero-fill at pointer-down.
   */
  warmStrokeBackup(sourceId: string, kind: DrawableKind = 'layer'): boolean {
    if (this.disposed || this.isContextLost()) {
      return false;
    }
    this.ensureGpuPaintPrograms();
    warmHalfPacker(this.gl);
    if (kind === 'layer' && this.previewTargetSizes?.has(sourceId)) {
      return false;
    }
    if (this.lazyLayerBackups && this.lazyLayerBackups.size > 0) {
      for (const entry of this.lazyLayerBackups.values()) {
        if (entry.kind === kind) return true;
      }
    }
    const source = kind === 'mask' ? this.resources.getMask(sourceId) : this.resources.getTexture(sourceId);
    if (source && kind === 'layer') {
      this.readback?.warm?.(source);
    }
    const maybeGl = this.gl as Partial<WebGL2RenderingContext>;
    if (
      !source
      || typeof maybeGl.blitFramebuffer !== 'function'
      || typeof this.resources.takeLayerTexture !== 'function'
      || (kind === 'mask' && typeof this.resources.createMaskBackupTexture !== 'function')
    ) {
      return false;
    }
    const existing = kind === 'mask' ? this.recycledMaskBackupTexture : this.recycledBackupTexture;
    if (
      existing
      && existing.width === source.width
      && existing.height === source.height
      && existing.internalFormat === source.internalFormat
      && existing.format === source.format
      && existing.type === source.type
    ) {
      if (kind === 'mask') {
        this.recycledMaskBackupSourceId = sourceId;
      } else {
        this.recycledBackupSourceId = sourceId;
      }
      return true;
    }
    const warmId = kind === 'mask' ? '__warm_mask_stroke_backup__' : '__warm_stroke_backup__';
    try {
      if (kind === 'mask') {
        this.resources.createMaskBackupTexture(warmId, source.width, source.height);
      } else {
        this.resources.createLayerTexture(warmId, source.width, source.height);
      }
      const tex = this.resources.takeLayerTexture(warmId);
      if (!tex) return false;
      if (kind === 'mask') {
        this.recycledMaskBackupTexture?.destroy();
        this.recycledMaskBackupTexture = tex;
        this.recycledMaskBackupSourceId = sourceId;
      } else {
        this.recycledBackupTexture?.destroy();
        this.recycledBackupTexture = tex;
        this.recycledBackupSourceId = sourceId;
      }
      const gl = this.gl;
      const prevReadFbo = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const prevDrawFbo = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
      const readFbo = gl.createFramebuffer();
      const drawFbo = gl.createFramebuffer();
      try {
        if (readFbo && drawFbo) {
          if (prevScissor) gl.disable(gl.SCISSOR_TEST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
          gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.handle, 0);
          if (
            gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
            && gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
          ) {
            gl.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.flush();
          }
        }
      } finally {
        if (prevScissor) gl.enable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevReadFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
        if (readFbo) gl.deleteFramebuffer(readFbo);
        if (drawFbo) gl.deleteFramebuffer(drawFbo);
      }
      return true;
    } catch {
      this.resources.dispose(warmId);
      return false;
    }
  }

  /**
   * Demand-paged GPU stroke backup: adopts a recycled texture when dimensions match
   * and copies only touched 256 px tiles before each regional drawable write, so
   * pointer-down on 24–50 MP layers avoids zero-filling and copying hundreds of MBs.
   */
  beginLazyLayerBackup(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);
    if (!source || sourceId === targetId) {
      return false;
    }
    if (typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer !== 'function') {
      return this.stageLayerBackup(sourceId, targetId);
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    try {
      if (!existing) {
        const recycled = this.recycledBackupTexture;
        if (
          recycled
          && recycled.width === source.width
          && recycled.height === source.height
          && recycled.internalFormat === source.internalFormat
          && recycled.format === source.format
          && recycled.type === source.type
          && typeof this.resources.adoptLayerTexture === 'function'
        ) {
          this.recycledBackupTexture = null;
          this.recycledBackupSourceId = null;
          this.resources.adoptLayerTexture(targetId, recycled);
        } else {
          this.resources.createLayerTexture(targetId, source.width, source.height);
        }
      }
      const tilesX = Math.max(1, Math.ceil(source.width / 256));
      const tilesY = Math.max(1, Math.ceil(source.height / 256));
      this.lazyLayerBackups.set(targetId, {
        sourceId,
        kind: 'layer',
        width: source.width,
        height: source.height,
        tilesX,
        tilesY,
        copiedTiles: new Uint8Array(tilesX * tilesY),
        dirtyTiles: new Uint8Array(tilesX * tilesY),
      });
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      this.lazyLayerBackups?.delete(targetId);
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  /**
   * Demand-paged GPU mask stroke backup: adopts `recycledMaskBackupTexture` when
   * dimensions match and blits only touched 256 px mask tiles before each regional
   * mask write, eliminating whole-mask RGBA8 copies at pointer-down.
   */
  beginLazyMaskBackup(layerId: string, targetId: string): boolean {
    this.materializeLazyBackup(layerId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getMask(layerId);
    if (!source || layerId === targetId) {
      return false;
    }
    if (
      typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer !== 'function'
      || typeof this.resources.createMaskBackupTexture !== 'function'
    ) {
      this.copyMaskTexture(layerId, targetId);
      return Boolean(this.resources.getTexture(targetId));
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    try {
      if (!existing) {
        const recycled = this.recycledMaskBackupTexture;
        if (
          recycled
          && recycled.width === source.width
          && recycled.height === source.height
          && recycled.internalFormat === source.internalFormat
          && recycled.format === source.format
          && recycled.type === source.type
          && typeof this.resources.adoptLayerTexture === 'function'
        ) {
          this.recycledMaskBackupTexture = null;
          this.recycledMaskBackupSourceId = null;
          this.resources.adoptLayerTexture(targetId, recycled);
        } else {
          this.resources.createMaskBackupTexture(targetId, source.width, source.height);
        }
      }
      const tilesX = Math.max(1, Math.ceil(source.width / 256));
      const tilesY = Math.max(1, Math.ceil(source.height / 256));
      this.lazyLayerBackups.set(targetId, {
        sourceId: layerId,
        kind: 'mask',
        width: source.width,
        height: source.height,
        tilesX,
        tilesY,
        copiedTiles: new Uint8Array(tilesX * tilesY),
        dirtyTiles: new Uint8Array(tilesX * tilesY),
      });
      this.maskBackupOrigins?.set(targetId, layerId);
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      this.lazyLayerBackups?.delete(targetId);
      this.maskBackupOrigins?.delete(targetId);
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  restoreLayerTexture(sourceId: string, targetId: string): boolean {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (lazy && lazy.sourceId === targetId && typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer === 'function') {
      // Materialize any sibling lazy backup referencing `targetId` (such as a
      // full-layer post-stroke `finalId`) before restoring pre-stroke tiles over `targetId`.
      if (this.lazyLayerBackups) {
        for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
          if (otherId !== sourceId && otherLazy.sourceId === targetId) {
            this.materializeLazyBackup(otherId);
          }
        }
      }
      const backup = this.resources.getTexture(sourceId);
      const destination = this.resources.getTexture(targetId);
      if (
        !backup || !destination || sourceId === targetId
        || backup.width !== destination.width || backup.height !== destination.height
      ) {
        return false;
      }
      try {
        this.blitLazyBackupTiles(backup, destination, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.dirtyTiles, 1);
        lazy.dirtyTiles.fill(0);
        this.bumpLayerSourceRevision(targetId);
        return true;
      } catch {
        return false;
      }
    }
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getTexture(sourceId);
    const destination = this.resources.getTexture(targetId);

    if (!source || !destination || sourceId === targetId
      || source.width !== destination.width || source.height !== destination.height) {
      return false;
    }

    try {
      if (!this.copyTextureChecked(source, destination)) return false;
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      return false;
    }
  }

  replaceLayerTexture(sourceId: string, targetId: string): void {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getTexture(sourceId);

    if (!source) {
      return;
    }

    const destination = this.resources.createLayerTexture(targetId, source.width, source.height);
    this.copyTexture(source, destination);
    this.bumpLayerSourceRevision(targetId);
  }

  applyMaskToLayer(layerId: string, layer?: Layer): void {
    this.materializeLazyBackupsForSource(layerId);
    const layerTexture = this.resources.getTexture(layerId);
    const mask = layer ? this.effectiveMask(layer) : this.resources.getMask(layerId);

    if (!layerTexture || !mask) {
      return;
    }

    const temp = this.pool.acquire(layerTexture.width, layerTexture.height);
    temp.bind();
    this.applyMaskProgram.use();
    layerTexture.bind(0);
    mask.bind(1);
    this.applyMaskProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.applyMaskProgram.setUniform('uMask', { kind: 'sampler2D', value: 1 });
    this.quad.drawFullscreen(this.applyMaskProgram);
    this.copyTexture(temp.texture, layerTexture);
    this.pool.release(temp);
    this.deleteMaskResource(layerId);
    this.bumpLayerSourceRevision(layerId);
  }

  copyMaskTexture(layerId: string, targetId: string): void {
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getMask(layerId);

    if (!source) {
      return;
    }

    let destination: Texture;
    const recycled = this.recycledMaskBackupTexture;
    if (
      recycled
      && !this.resources.getTexture?.(targetId)
      && recycled.width === source.width
      && recycled.height === source.height
      && recycled.internalFormat === source.internalFormat
      && recycled.format === source.format
      && recycled.type === source.type
      && typeof this.resources.adoptLayerTexture === 'function'
    ) {
      this.recycledMaskBackupTexture = null;
      this.recycledMaskBackupSourceId = null;
      destination = this.resources.adoptLayerTexture(targetId, recycled);
    } else {
      destination = this.resources.createMaskBackupTexture(targetId, source.width, source.height);
    }
    this.lazyLayerBackups?.delete(targetId);
    this.maskBackupOrigins?.set(targetId, layerId);
    this.copyTexture(source, destination);
    this.bumpLayerSourceRevision(targetId);
  }

  restoreMaskTexture(sourceId: string, layerId: string): void {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (
      lazy
      && lazy.kind === 'mask'
      && lazy.sourceId === layerId
      && typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer === 'function'
    ) {
      if (this.lazyLayerBackups) {
        for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
          if (otherId !== sourceId && otherLazy.sourceId === layerId && otherLazy.kind === 'mask') {
            this.materializeLazyBackup(otherId);
          }
        }
      }
      const backup = this.resources.getTexture(sourceId);
      const destination = this.resources.getMask(layerId);
      if (backup && destination && backup.width === destination.width && backup.height === destination.height) {
        this.blitLazyBackupTiles(backup, destination, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.dirtyTiles, 1);
        lazy.dirtyTiles.fill(0);
        this.bumpLayerSourceRevision(layerId);
        return;
      }
    }
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const source = this.resources.getTexture(sourceId);
    const layerTexture = this.resources.getTexture(layerId);

    if (!source || !layerTexture) {
      return;
    }

    const destination = this.resources.getMask(layerId) ?? this.resources.createMaskTexture(layerId, source.width, source.height);
    this.copyTexture(source, destination);
    this.bumpLayerSourceRevision(layerId);
  }

  replaceMaskTexture(sourceId: string, layerId: string): void {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const source = this.resources.getTexture(sourceId);
    const layerTexture = this.resources.getTexture(layerId);

    if (!source || !layerTexture) {
      return;
    }

    const destination = this.resources.createMaskTexture(layerId, source.width, source.height);
    this.copyTexture(source, destination);
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * The paint write mask for the current channel selection.
   *
   * A MASK is edited as a single-component drawable, and the alpha channel view is an inspection
   * rather than a paint target, so both keep the ordinary all-ones mask — restricting them would
   * make the brush silently do nothing. Quick Mask routes strokes to a mask drawable and lands
   * here too.
   */
  private paintChannelWrite(kind: DrawableKind): [number, number, number, number] {
    return kind === 'mask' ? [1, 1, 1, 1] : channelWriteMask(this.channelTarget);
  }

  private setPaintCoverageUniforms(
    kind: DrawableKind,
    erase: boolean,
    effect?: PaintCoverageEffect,
    program: Program = this.paintCoverageProgram,
  ): void {
    const mode = effect?.type === 'dodge-burn' ? 3 : effect?.type === 'sponge' ? 4 : kind === 'mask' ? 2 : erase ? 1 : 0;
    const transferRange = effect?.type === 'dodge-burn'
      ? effect.range === 'shadows' ? 0 : effect.range === 'midtones' ? 1 : 2
      : 1;
    program.setUniform('uMode', { kind: 'int', value: mode });
    program.setUniform('uExposure', effect?.type === 'dodge-burn' ? effect.exposure : 0);
    program.setUniform('uTransferRange', { kind: 'int', value: transferRange });
    program.setUniform('uSpongeMode', { kind: 'int', value: effect?.type === 'sponge' && effect.mode === 'desaturate' ? 1 : 0 });
    program.setUniform('uSpongeRate', effect?.type === 'sponge' ? effect.rate : 0);
    program.setUniform('uChannelWrite', this.paintChannelWrite(kind));
  }

  applyCoverageToDrawable(
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase = false,
    blendMode: BlendMode = 'normal',
    effect?: PaintCoverageEffect,
  ): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    const destination = this.drawableTexture(layerId, kind);

    if (!destination || destination.width !== width || destination.height !== height) {
      return;
    }

    const coverageTexture = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    coverageTexture.uploadPixels(coverage, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    const temp = this.pool.acquire(width, height);
    temp.bind();
    this.paintCoverageProgram.use();
    destination.bind(0);
    coverageTexture.bind(1);
    this.paintCoverageProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.paintCoverageProgram.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
    this.paintCoverageProgram.setUniform('uColor', color);
    this.paintCoverageProgram.setUniform('uOpacity', opacity);
    this.setPaintCoverageUniforms(kind, erase, effect);
    this.paintCoverageProgram.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
    this.quad.drawFullscreen(this.paintCoverageProgram);
    this.copyTexture(temp.texture, destination);
    this.pool.release(temp);
    coverageTexture.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * Dirty-rect variant of {@link applyCoverageToDrawable}. Recomposites only the stroke's
   * `rect` (in source pixel space) directly from the pre-stroke `backupId` snapshot, using a
   * scissored draw so texels outside the rect keep their existing (pre-stroke) values. The
   * caller therefore does NOT restore the drawable first — reading the backup as the paint
   * source both restores and re-applies the accumulated coverage in a single pass. `coverage`
   * holds only the `rect.w * rect.h` sub-region bytes and is uploaded via texSubImage2D into a
   * reused per-stroke coverage texture. Selection masking is already baked into the coverage
   * values (see brush stampDab), so no additional selection handling is required here.
   */
  applyCoverageRegionToDrawable(
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase = false,
    blendMode: BlendMode = 'normal',
    effect?: PaintCoverageEffect,
  ): void {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.drawableTexture(layerId, kind);
    const backup = this.resources.getTexture(backupId);

    if (!destination || !backup || destination.width !== width || destination.height !== height) {
      return;
    }

    // Clamp the rect defensively; a degenerate rect means nothing to composite.
    const rx = Math.max(0, Math.min(rect.x, width - 1));
    const ry = Math.max(0, Math.min(rect.y, height - 1));
    const rw = Math.max(0, Math.min(rect.w, width - rx));
    const rh = Math.max(0, Math.min(rect.h, height - ry));

    if (rw <= 0 || rh <= 0 || coverage.length < rw * rh * 4) {
      return;
    }
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });

    let coverageTexture = this.coverageStrokeTexture;

    if (!coverageTexture) {
      coverageTexture = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      this.coverageStrokeTexture = coverageTexture;
    } else if (coverageTexture.width !== width || coverageTexture.height !== height) {
      coverageTexture.resize(width, height);
    }
    this.coverageStrokeLayerId = layerId;

    coverageTexture.uploadSubPixels(rx, ry, rw, rh, coverage, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    // The paint shader samples coverage flipped vertically (1.0 - vUv.y), so source row `ry`
    // lands at framebuffer rows measured from the top → scissor origin (bottom-left) flips Y.
    const scissorY = height - (ry + rh);

    this.withGlState(() => {
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        this.paintCoverageProgram.use();
        backup.bind(0);
        coverageTexture.bind(1);
        this.paintCoverageProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.paintCoverageProgram.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        this.paintCoverageProgram.setUniform('uColor', color);
        this.paintCoverageProgram.setUniform('uOpacity', opacity);
        this.setPaintCoverageUniforms(kind, erase, effect);
        this.paintCoverageProgram.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
        this.quad.drawFullscreen(this.paintCoverageProgram);
      } finally {
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
  }

  applyImageToDrawable(
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    pixels: Uint8Array,
    opacity: number,
    replace = false,
  ): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    const destination = this.drawableTexture(layerId, kind);

    if (!destination || destination.width !== width || destination.height !== height) {
      return;
    }

    const paintTexture = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    paintTexture.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    const temp = this.pool.acquire(width, height);
    temp.bind();
    const program = replace ? this.replaceImageProgram : this.paintImageProgram;
    program.use();
    if (replace) {
      paintTexture.bind(0);
      program.setUniform('uPaint', { kind: 'sampler2D', value: 0 });
      program.setUniform('uPaintOriginX', { kind: 'int', value: 0 });
      program.setUniform('uPaintOriginY', { kind: 'int', value: 0 });
      program.setUniform('uTargetHeight', { kind: 'int', value: height });
    } else {
      destination.bind(0);
      paintTexture.bind(1);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uPaint', { kind: 'sampler2D', value: 1 });
      program.setUniform('uPaintOriginX', { kind: 'int', value: 0 });
      program.setUniform('uPaintOriginY', { kind: 'int', value: 0 });
      program.setUniform('uOpacity', opacity);
      program.setUniform('uMode', { kind: 'int', value: kind === 'mask' ? 2 : 0 });
    }
    this.quad.drawFullscreen(program);
    this.copyTexture(temp.texture, destination);
    this.pool.release(temp);
    paintTexture.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * Dirty-rect variant of {@link applyImageToDrawable}, and the prerequisite for
   * byte-bounded undo on the image-buffer tools (blur/sharpen, smudge, region
   * fills). The fullscreen variant rewrites **every** texel of an RGBA16F layer
   * from an 8-bit buffer, so a stroke that touched 300 px silently requantised
   * the rest of the layer; a tile-diff undo would then leave those out-of-stroke
   * texels 8-bit forever. Scissoring the draw to `rect` means texels outside it
   * are never written at all, which is both the fidelity fix and what makes the
   * tile pair a complete description of the edit.
   *
   * `pixels` holds only the `rect.w * rect.h * 4` sub-region bytes and is
   * uploaded via texSubImage2D into a reused per-gesture paint texture. Like
   * {@link applyCoverageRegionToDrawable}, the shader samples the caller's
   * pre-gesture `sourceId` snapshot rather than the destination, so there is no
   * read/write feedback on the live texture and the caller does not restore
   * first. A missing/mismatched source or rect is a no-op: callers keep their
   * full-drawable fallback.
   */
  applyImageRegionToDrawable(
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array,
    opacity: number,
    replace = false,
  ): boolean {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.drawableTexture(layerId, kind);
    const source = replace ? null : this.resources.getTexture(sourceId);

    if (!destination || destination.width !== width || destination.height !== height
      || (!replace && (!source || source.width !== width || source.height !== height))) {
      return false;
    }

    // Region edits are checked transactions: silently clamping malformed
    // geometry could mutate a different rectangle than the readback/history
    // witness. Refuse it before allocating, binding, or writing anything.
    if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(rect.w) || !Number.isFinite(rect.h)
      || !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.w) || !Number.isInteger(rect.h)
      || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
      || rect.x + rect.w > width || rect.y + rect.h > height
      || pixels.byteLength !== rect.w * rect.h * 4) {
      return false;
    }
    const { x: rx, y: ry, w: rw, h: rh } = rect;
    this.ensureLazyBackupBeforeRegionWrite(sourceId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });

    let paintTexture = this.imageRegionTexture;
    const allocW = Math.min(width, Math.max(rw, Math.ceil(rw / 256) * 256));
    const allocH = Math.min(height, Math.max(rh, Math.ceil(rh / 256) * 256));

    if (!paintTexture) {
      paintTexture = new Texture(this.gl, {
        width: allocW,
        height: allocH,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      this.imageRegionTexture = paintTexture;
    } else if (
      paintTexture.width < rw
      || paintTexture.height < rh
      || paintTexture.width > width
      || paintTexture.height > height
    ) {
      paintTexture.resize(
        Math.min(width, Math.max(allocW, Math.min(width, paintTexture.width))),
        Math.min(height, Math.max(allocH, Math.min(height, paintTexture.height))),
      );
    }

    paintTexture.uploadSubPixels(0, 0, rw, rh, pixels.subarray(0, rw * rh * 4), this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    // Top-left row `ry` lands at framebuffer rows measured from the top, so the
    // bottom-left scissor origin flips Y.
    const scissorY = height - (ry + rh);

    this.withGlState(() => {
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        const program = replace ? this.replaceImageProgram : this.paintImageProgram;
        program.use();
        if (replace) {
          paintTexture.bind(0);
          program.setUniform('uPaint', { kind: 'sampler2D', value: 0 });
          program.setUniform('uPaintOriginX', { kind: 'int', value: rx });
          program.setUniform('uPaintOriginY', { kind: 'int', value: ry });
          program.setUniform('uTargetHeight', { kind: 'int', value: height });
        } else {
          source!.bind(0);
          paintTexture.bind(1);
          program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          program.setUniform('uPaint', { kind: 'sampler2D', value: 1 });
          program.setUniform('uPaintOriginX', { kind: 'int', value: rx });
          program.setUniform('uPaintOriginY', { kind: 'int', value: ry });
          program.setUniform('uOpacity', opacity);
          program.setUniform('uMode', { kind: 'int', value: kind === 'mask' ? 2 : 0 });
        }
        this.quad.drawFullscreen(program);
      } finally {
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    return true;
  }

  private ensureGpuPaintPrograms(): {
    dab: Program;
    paint: Program;
    clone: Program;
  } {
    this.gpuBrushDabProgram ??= new Program(this.gl, fullscreenVertexShader, gpuBrushDabBlendFragmentShader);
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
    return new Texture(this.gl, {
      width,
      height,
      internalFormat: useFloat ? this.gl.R16F : this.gl.RGBA8,
      format: useFloat ? this.gl.RED : this.gl.RGBA,
      type: useFloat ? this.gl.HALF_FLOAT : this.gl.UNSIGNED_BYTE,
      filter: scale === 1 ? this.gl.NEAREST : this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private stampGpuDabsIntoCoverage(
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly GpuBrushDabInput[],
    restyle: boolean,
    dabProgram: Program,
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
          if (!this.caps?.colorBufferFloat) return 1;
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
        tex = this.createGpuCoverageTexture(allocW, allocH, scale);
        this.gpuCoverageTexture = tex;
      } else {
        tex.setFilter(scale === 1 ? gl.NEAREST : gl.LINEAR);
      }
      this.withGlState(() => {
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
        this.withGlState(() => {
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
        this.withGlState(() => {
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

      this.withGlState(() => {
        const targetFbo = new Framebuffer(gl, coverageTexture, false);
        try {
          for (let offset = 0; offset < dabs.length; offset += GPU_DAB_CHUNK_SIZE) {
            const chunkLen = Math.min(GPU_DAB_CHUNK_SIZE, dabs.length - offset);
            const firstFlow = dabs[offset]!.flow;
            let uniformFlow = firstFlow >= activeState.maxFlow - 1e-6;
            for (let i = 0; i < chunkLen; i += 1) {
              const dab = dabs[offset + i]!;
              if (Math.abs(dab.flow - firstFlow) > 1e-6) {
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
              this.gpuDabParamsScratch[base + 3] = 0;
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
              const seqProgram = (this.gpuBrushDabSeqProgram ??= new Program(gl, fullscreenVertexShader, gpuBrushDabSeqFragmentShader));
              let scratch = this.gpuCoverageScratchTexture;
              if (!scratch || scratch.width < lw || scratch.height < lh) {
                const sw = Math.max(scratch?.width ?? 0, (lw + 255) & ~255);
                const sh = Math.max(scratch?.height ?? 0, (lh + 255) & ~255);
                scratch?.destroy();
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
   * GPU-only pre-gesture composite snapshot for Clone Stamp when `Sample Merged`
   * is enabled, avoiding a synchronous document-sized CPU readback on pointer-down.
   */
  stageCloneMergedSource(document: Document): boolean {
    if (this.disposed || this.isContextLost() || document.width < 1 || document.height < 1) {
      return false;
    }
    try {
      for (const layer of document.layers) {
        if (layer.type === 'raster' && layer.visible) {
          this.materializeLayerPreviewTexture(layer.id);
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
        && this.compositeReadbackWitnessMatches(this.cloneMergedWitness, document)
      ) {
        return true;
      }
      const source = this.directSingleLayerSampleTexture(document) ?? this.composite(document).texture;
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
      this.copyTexture(source, merged);
      this.cloneMergedDocumentId = document.id;
      this.cloneMergedWitness = this.captureCompositeReadbackWitness(document);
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
  applyGpuBrushDabsToDrawable(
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
  ): boolean {
    if (this.disposed || this.isContextLost()) {
      return false;
    }
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.drawableTexture(layerId, kind);
    const backup = this.resources.getTexture(backupId);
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
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    const programs = this.ensureGpuPaintPrograms();
    const stamped = this.stampGpuDabsIntoCoverage(
      strokeKey,
      width,
      height,
      { x: rx, y: ry, w: rw, h: rh },
      dabs,
      restyle,
      programs.dab,
    );
    if (!stamped) {
      return false;
    }

    const scissorY = height - (ry + rh);
    const validMinX = Math.max(0.5, stamped.originX + 0.5);
    const validMinY = Math.max(0.5, stamped.originY + 0.5);
    const validMaxX = Math.min(stamped.fullCoarseW - 0.5, stamped.originX + stamped.usedW - 0.5);
    const validMaxY = Math.min(stamped.fullCoarseH - 0.5, stamped.originY + stamped.usedH - 0.5);

    this.withGlState(() => {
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
        this.setPaintCoverageUniforms(kind, erase, effect, programs.paint);
        programs.paint.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
        this.quad.drawFullscreen(programs.paint);
      } finally {
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    return true;
  }

  /**
   * Evaluates batched analytic Clone Stamp dabs on the GPU and composites linear-light
   * texels directly from `backupId` (active layer) or `cloneMergedSourceTexture`
   * (Sample Merged) over the stroke's dirty rectangle.
   */
  applyGpuCloneDabsToDrawable(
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
  ): boolean {
    if (this.disposed || this.isContextLost()) {
      return false;
    }
    this.materializeLayerPreviewTexture(layerId);
    const destination = this.drawableTexture(layerId, 'layer');
    const backup = this.resources.getTexture(backupId);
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
    const extraReadRect = sampleMerged
      ? null
      : {
          x: Math.floor(rx + sampleOffset.x),
          y: Math.floor(ry + sampleOffset.y),
          w: rw + 2,
          h: rh + 2,
        };
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, 'layer', { x: rx, y: ry, w: rw, h: rh }, extraReadRect);

    const programs = this.ensureGpuPaintPrograms();
    const stamped = this.stampGpuDabsIntoCoverage(
      strokeKey,
      width,
      height,
      { x: rx, y: ry, w: rw, h: rh },
      dabs,
      restyle,
      programs.dab,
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

    this.withGlState(() => {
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
        programs.clone.setUniform('uChannelWrite', this.paintChannelWrite('layer'));
        this.quad.drawFullscreen(programs.clone);
      } finally {
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, 'layer', { x: rx, y: ry, w: rw, h: rh });
    return true;
  }

  /**
   * Keeps Clone's source fixed on the GPU while CPU sampling follows only the stroke footprint.
   * `reuseStagedMerged` shares the texture `stageCloneMergedSource` just filled instead of
   * compositing and copying the document a second time; that slot is rewritten only by the
   * next Clone press, after this gesture has retired its source.
   */
  createRasterStrokeSource(document: Document, layer: Layer, sampleMerged: boolean, backupId: string, reuseStagedMerged = false): {
    width: number;
    height: number;
    readRegion: (rect: { x: number; y: number; w: number; h: number }) => ReadbackPixels | null;
    dispose: () => void;
  } {
    const staged = sampleMerged && reuseStagedMerged ? this.cloneMergedSourceTexture : null;
    const shared = staged && staged.width === document.width && staged.height === document.height ? staged : null;
    const source = shared ?? (sampleMerged ? this.composite(document).texture : this.resources.getTexture(backupId));
    if (!source) throw new Error('Clone source is unavailable.');
    const { width, height } = source;
    const owned = sampleMerged && !shared;
    const retained = owned ? new Texture(this.gl, {
      width, height, internalFormat: this.formats.internalFormat, format: this.formats.format,
      type: this.formats.type, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
    }) : source;
    try {
      if (owned) this.copyTexture(source, retained);
    } catch (error) {
      retained.destroy();
      throw error;
    }
    let disposed = false;
    return {
      width, height,
      readRegion: (rect) => {
        if (disposed) throw new Error('Clone source has been retired.');
        // A demand-paged backup holds only the tiles the stroke has reached so far.
        if (!sampleMerged) this.ensureLazyBackupForRead(backupId, [{ x: rect.x, y: rect.y, width: rect.w, height: rect.h }]);
        return this.readback.readTextureRegionSrgb(retained, width, height, rect);
      },
      dispose: () => {
        if (!disposed && owned) retained.destroy();
        disposed = true;
      },
    };
  }

  readLayerPixelsSrgb(layer: Layer): ReadbackPixels | null {
    if (layer.type !== 'raster') {
      return null;
    }

    const texture = this.resources.getTexture(layer.id);

    if (!texture) {
      return null;
    }

    const sourceSize = layerSourceSize(layer);
    return this.readTextureSrgb(texture, sourceSize.w, sourceSize.h, false);
  }

  async readLayerPixelsSrgbAsync(layer: Layer, signal?: AbortSignal): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || layer.type !== 'raster') {
      return null;
    }

    const texture = this.resources.getTexture(layer.id);

    if (!texture) {
      return null;
    }

    const sourceSize = layerSourceSize(layer);
    return this.readback.readTextureSrgbAsync(texture, sourceSize.w, sourceSize.h, false, signal);
  }

  /**
   * Bounded top-left drawable readback for checked regional raster tools.
   * This refuses transformed quadrilateral layers: a source-space rectangle
   * cannot be truthfully represented by the reviewed document-space gesture
   * without a homography-aware sampling contract.
   */
  readLayerRegionPixelsSrgb(
    layer: Layer,
    rect: { x: number; y: number; w: number; h: number },
  ): ReadbackPixels | null {
    if (layer.type !== 'raster' || layer.quad) {
      return null;
    }
    const texture = this.resources.getTexture(layer.id);
    const sourceSize = layerSourceSize(layer);
    return texture
      ? this.readback.readTextureRegionSrgb(texture, sourceSize.w, sourceSize.h, rect, false)
      : null;
  }

  /**
   * Fixed, local-only GPU primitive for a reviewed Regional Blur. The caller
   * owns all authority/lease checks; this method deliberately exposes neither
   * a variable sigma nor arbitrary effect plumbing.
   */
  regionalGaussianBlurReviewedMask(layer: Layer, alpha8: Uint8Array, documentWidth: number, documentHeight: number, invertStoredMask = false): ReadbackPixels | null {
    if (layer.type !== 'raster' || !Number.isSafeInteger(documentWidth) || !Number.isSafeInteger(documentHeight)
      || documentWidth <= 0 || documentHeight <= 0 || documentWidth * documentHeight > 16_777_216
      || alpha8.length !== documentWidth * documentHeight) {
      return null;
    }
    const source = this.resources.getTexture(layer.id);
    const sourceSize = layerSourceSize(layer);
    if (!source || source.width !== sourceSize.w || source.height !== sourceSize.h) return null;

    const reviewedMask = new Texture(this.gl, {
      width: documentWidth,
      height: documentHeight,
      internalFormat: this.gl.R8,
      format: this.gl.RED,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      // alpha8 rows are tightly packed. WebGL's default unpack alignment of 4
      // corrupts/rejects R8 masks whose document width is not divisible by 4.
      const unpackAlignment = this.gl.getParameter(this.gl.UNPACK_ALIGNMENT) as number;
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
      try {
        reviewedMask.uploadPixels(alpha8, this.gl.RED, this.gl.UNSIGNED_BYTE);
      } finally {
        this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, unpackAlignment);
      }
      // Preserve the legacy call shape exactly; the polarity parameter is an
      // internal V2-only capability result.
      const result = invertStoredMask
        ? this.ops.applyFixedRegionalGaussianBlur(source, reviewedMask, [documentWidth, documentHeight], [layer.offset.x, layer.offset.y], [layer.size.w, layer.size.h], layer.rotation, true)
        : this.ops.applyFixedRegionalGaussianBlur(source, reviewedMask, [documentWidth, documentHeight], [layer.offset.x, layer.offset.y], [layer.size.w, layer.size.h], layer.rotation);
      try {
        return this.readTextureSrgb(result.texture, sourceSize.w, sourceSize.h, false);
      } finally {
        this.ops.release({ texture: result.texture, framebuffer: result });
      }
    } finally {
      reviewedMask.destroy();
    }
  }

  setMaskView(view: typeof this.maskView): void { this.maskView = view; }

  private effectiveMask(layer: Layer): Texture | null {
    const raw = this.resources.getMask(layer.id);
    if (!raw) return null;
    const properties = layer.maskProperties ?? {};
    const documentAlignedMove = layer.type !== 'raster' && (layer.offset.x !== 0 || layer.offset.y !== 0 || layer.rotation !== 0);
    const cached = this.processedMasks?.get(layer.id);
    if (!documentAlignedMove && !properties.inverted && !properties.feather && (properties.density ?? 1) === 1 && !properties.offset?.x && !properties.offset?.y) {
      if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layer.id); }
      return raw;
    }
    const key = JSON.stringify([raw.storageMutationGeneration, this.sourceRevisions.get(layer.id) ?? 0, properties, layer.offset, layer.size, layer.rotation, layer.quad]);
    if (cached?.raw === raw && cached.key === key) return cached.result.texture;
    if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layer.id); }
    const geometry = maskGeometry(layer);
    const { width, height } = raw;
    const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }] as const;
    const outputGeometry = maskCompositeGeometry(layer);
    const mapped = corners.map(point => documentToSourcePoint(geometry, sourceToDocumentPoint(outputGeometry, point)));
    const transform = homographyFromRect(width, height, [mapped[0]!, mapped[1]!, mapped[2]!, mapped[3]!]);
    if (!transform) return raw;
    const feather = properties.feather ?? 0;
    const blurred = feather > 0 ? this.ops.applyEffects(raw, [{ id: 'mask-feather', type: 'gaussian-blur', enabled: true,
      params: { stdDevX: feather, stdDevY: feather } }], width, height) : null;
    const result = this.pool.acquire(width, height);
    try {
      const input = blurred?.texture ?? raw;
      input.setFilter(this.gl.LINEAR);
      result.bind();
      this.maskPropertiesProgram.use();
      input.bind(0);
      this.maskPropertiesProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.maskPropertiesProgram.setUniform('uSize', [width, height]);
      this.maskPropertiesProgram.setUniform('uSourceToMask', homographyToColumnMajor(transform, this.homographyScratch));
      this.maskPropertiesProgram.setUniform('uDensity', properties.density ?? 1);
      this.maskPropertiesProgram.setUniform('uInverted', { kind: 'int', value: properties.inverted ? 1 : 0 });
      this.quad.drawFullscreen(this.maskPropertiesProgram);
      this.processedMasks.set(layer.id, { key, raw, result });
      return result.texture;
    } catch (error) { this.pool.release(result); throw error; }
    finally { if (blurred) this.ops.release(blurred); }
  }

  readEffectiveMaskPixelsSrgb(layer: Layer): ReadbackPixels | null {
    const texture = this.effectiveMask(layer);
    return texture ? this.readTextureSrgb(texture, texture.width, texture.height, true) : null;
  }

  readMaskPixelsSrgb(layer: Layer): ReadbackPixels | null {
    if (!layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    return this.readTextureSrgb(texture, texture.width, texture.height, true);
  }

  async readMaskPixelsSrgbAsync(layer: Layer, signal?: AbortSignal): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || !layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    return this.readback.readTextureSrgbAsync(texture, texture.width, texture.height, true, signal);
  }

  /**
   * One-texel sibling of {@link readMaskPixelsSrgb}, in mask coverage (0..1).
   *
   * The provenance inspector needs exactly one mask byte per masked layer.
   * Getting it from the full readback allocated a whole mask-sized CPU buffer
   * plus a mask-sized RGBA8 FBO per layer, and threw outright past
   * `MAX_RGBA8_BUFFER_BYTES` — which the inspector's outer catch turned into a
   * failed inspection. Measured on a 4096x4096 mask in headless Chromium:
   * 67,108,864 bytes and 68.1 ms for the full readback, 4 bytes and 2.2 ms
   * here (`src/engine/boundedReadbackParity.browser.test.ts` holds the
   * byte-identity proof).
   *
   * `readTexturePixelSrgb` is index-identical to `readTextureSrgb`: both
   * sample the source at `1.0 - v`, so texel (x, y) here is the same byte the
   * full readback puts at `(y * width + x) * 4`. The mask's established row
   * orientation is therefore carried through unchanged — deliberately,
   * because correcting it is a separate behavioural question
   * (`.codex/cr7-circle-it.md`), not part of a bounded readback.
   *
   * An out-of-texture coordinate returns 0 rather than throwing, matching what
   * the full-readback caller produced from an out-of-range index.
   */
  sampleMaskPixelSrgb(layer: Layer, x: number, y: number): number | null {
    if (!layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= texture.width || y >= texture.height) {
      return 0;
    }

    return (this.readback.readTexturePixelSrgb(texture, x, y, true)[0] ?? 0) / 255;
  }

  readCompositePixelsSrgb(document: Document): ReadbackPixels {
    const composite = this.composite(document);
    return this.readTextureSrgb(composite.texture, document.width, document.height, false);
  }

  async readCompositePixelsSrgbAsync(document: Document, signal?: AbortSignal): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost()) {
      return null;
    }

    const composite = this.composite(document);
    return this.readback.readTextureSrgbAsync(composite.texture, document.width, document.height, false, signal);
  }

  /**
   * Captures an exact GPU/model proof of the rendered document composite so
   * selection tools can reuse a composite readback across selection-only edits
   * while failing closed on any uncommitted GPU stroke, mask edit, or effect change.
   */
  captureCompositeReadbackWitness(document: Document): CompositeReadbackWitnessV1 | null {
    if (this.disposed || this.gl.isContextLost() || this.gl.getError() !== this.gl.NO_ERROR) {
      return null;
    }

    const layerResources = document.layers.map((layer) => {
      const texture = this.resources.getTexture(layer.id);
      const mask = this.resources.getMask(layer.id);
      return Object.freeze({
        id: layer.id,
        texture,
        mask,
        textureStorageMutationGeneration: texture?.storageMutationGeneration ?? null,
        maskStorageMutationGeneration: mask?.storageMutationGeneration ?? null,
        sourceRevision: this.sourceRevisions.get(layer.id) ?? 0,
        maskGeneration: this.resources.getMaskGeneration(layer.id),
      });
    });

    if (this.gl.getError() !== this.gl.NO_ERROR) {
      return null;
    }

    const witness = Object.freeze(Object.create(null)) as CompositeReadbackWitnessV1;
    this.compositeReadbackWitnesses.set(witness, Object.freeze({
      documentId: document.id,
      width: document.width,
      height: document.height,
      layers: document.layers,
      lutAssets: document.lutAssets,
      contentGeneration: this.contentGeneration,
      readsSelectionTexture: this.documentReadsSelectionTexture(document),
      selection: document.selection,
      layerResources: Object.freeze(layerResources),
    }));
    return witness;
  }

  compositeReadbackWitnessMatches(witness: CompositeReadbackWitnessV1, document: Document): boolean {
    const record = this.compositeReadbackWitnesses.get(witness as object);
    if (
      !record
      || this.disposed
      || this.gl.isContextLost()
      || document.id !== record.documentId
      || document.width !== record.width
      || document.height !== record.height
      || document.layers !== record.layers
      || document.lutAssets !== record.lutAssets
      || this.contentGeneration !== record.contentGeneration
    ) {
      return false;
    }

    if (
      (record.readsSelectionTexture || this.documentReadsSelectionTexture(document))
      && document.selection !== record.selection
    ) {
      return false;
    }

    for (let index = 0; index < record.layerResources.length; index += 1) {
      const expected = record.layerResources[index];
      if (
        !expected
        || this.resources.getTexture(expected.id) !== expected.texture
        || this.resources.getMask(expected.id) !== expected.mask
        || (expected.texture?.storageMutationGeneration ?? null) !== expected.textureStorageMutationGeneration
        || (expected.mask?.storageMutationGeneration ?? null) !== expected.maskStorageMutationGeneration
        || (this.sourceRevisions.get(expected.id) ?? 0) !== expected.sourceRevision
        || this.resources.getMaskGeneration(expected.id) !== expected.maskGeneration
      ) {
        return false;
      }
    }

    return this.gl.getError() === this.gl.NO_ERROR;
  }

  /**
   * Bounded sibling of {@link readCompositePixelsSrgb}. Retouch tools use this
   * instead of materialising a document-sized CPU buffer when Sample Merged is
   * selected for a small dab.
   */
  readCompositeRegionPixelsSrgb(
    document: Document,
    rect: { x: number; y: number; w: number; h: number },
  ): ReadbackPixels | null {
    const composite = this.composite(document);
    return this.readback.readTextureRegionSrgb(composite.texture, document.width, document.height, rect, false);
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link readCompositeRegionPixelsSrgb}
   * so strip-by-strip full-resolution Keep reads never stall the main thread.
   */
  async readCompositeRegionPixelsSrgbAsync(
    document: Document,
    rect: { x: number; y: number; w: number; h: number },
    signal?: AbortSignal,
    regions?: readonly { x: number; y: number; w: number; h: number }[],
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost()) return null;
    const direct = this.directSingleLayerSampleTexture(document);
    const texture = direct?.width === document.width && direct.height === document.height
      ? direct : this.composite(document).texture;
    const pixels = await this.readback.readTextureRegionSrgbAsync(
      texture,
      document.width,
      document.height,
      rect,
      false,
      signal,
      regions,
    );
    if (pixels && texture === direct) {
      // Normal compositing over clear removes hidden RGB at zero alpha; direct reads must match it.
      for (let index = 0; index < pixels.data.length; index += 4) {
        if (pixels.data[index + 3] === 0) pixels.data.fill(0, index, index + 3);
      }
    }
    return pixels;
  }

  /**
   * True when this engine can render and read back a float composite
   * (`EXT_color_buffer_float`), i.e. when the 16-bit export path is available
   * (ADR 0017). On the RGBA8 fallback engine callers must disable deep-color
   * options with a reason instead of silently degrading.
   */
  deepColorReadbackSupported(): boolean {
    return this.caps.colorBufferFloat;
  }

  /** Deep-color sibling of {@link readCompositePixelsSrgb} (ADR 0017). */
  readCompositePixelsSrgb16(document: Document): ReadbackPixels16 {
    const composite = this.composite(document);
    return this.readback.readTextureSrgb16(composite.texture, document.width, document.height);
  }

  /**
   * Read back a downscaled sRGB sample of the full composite. Used by the live
   * scopes panel: capping the longest edge keeps the GPU→CPU readback cheap
   * enough to run on every document revision (the histogram uses the same trick).
   */
  captureCompositeSample(document: Document, maxEdge = 256): ReadbackPixels {
    const longestEdge = Math.max(document.width, document.height);
    const scale = longestEdge > 0 ? Math.min(1, maxEdge / longestEdge) : 1;
    const width = Math.max(1, Math.round(document.width * scale));
    const height = Math.max(1, Math.round(document.height * scale));
    // A single unedited opaque raster layer equals its resident texture; reading or downsampling it
    // directly avoids reallocating and rendering a full-resolution float accumulator.
    const direct = this.directSingleLayerSampleTexture(document);
    if (direct) {
      if (width === direct.width && height === direct.height) {
        return this.readTextureSrgb(direct, width, height, false);
      }
      try {
        direct.setFilter(this.gl.LINEAR);
        return this.readTextureSrgb(direct, width, height, false);
      } finally {
        direct.setFilter(this.gl.NEAREST);
      }
    }
    const composite = this.composite(document);
    if (width === document.width && height === document.height) {
      return this.readTextureSrgb(composite.texture, width, height, false);
    }
    try {
      composite.texture.setFilter(this.gl.LINEAR);
      return this.readTextureSrgb(composite.texture, width, height, false);
    } finally {
      composite.texture.setFilter(this.gl.NEAREST);
    }
  }

  private directSingleLayerSampleTexture(document: Document): Texture | null {
    if (
      this.cachedComposite
      && this.pendingDirty === null
      && this.cachedDocumentId === document.id
      && this.cachedLayers === document.layers
      && this.cachedSelection === document.selection
      && this.cachedRevision === document.revision
      && this.cachedVariant === 'full'
      && this.cachedWidth === document.width
      && this.cachedHeight === document.height
    ) {
      return null;
    }
    if (!this.resources || document.selection || !Array.isArray(document.layers) || document.layers.length !== 1) {
      return null;
    }
    const layer = document.layers[0]!;
    if (
      layer.type !== 'raster'
      || !layer.visible
      || layer.parentId !== null
      || layer.blendMode !== 'normal'
      || layer.opacity !== 1
      || (layer.hasMask && layer.maskEnabled)
      || layer.clipToBelow
      || layer.blendIf
      || (layer.rotation ?? 0) !== 0
      || layer.quad
      || layer.offset.x !== 0
      || layer.offset.y !== 0
      || layer.size.w !== document.width
      || layer.size.h !== document.height
      || layer.effects.some(effect => effect.enabled)
      || layer.styles.some(style => style.enabled)
    ) {
      return null;
    }
    const texture = this.resources.getTexture(layer.id);
    if (!texture) return null;
    const previewTarget = this.previewTargetSizes?.get(layer.id);
    const matchesDocument = (texture.width === document.width && texture.height === document.height)
      || (previewTarget?.width === document.width && previewTarget.height === document.height);
    return matchesDocument ? texture : null;
  }

  /** Bounded direct rect resample; avoids global-grid phase dropping a 1px region. */
  captureCompositeRectSample(document: Document, rect: { x: number; y: number; width: number; height: number }, maxPixels = 65_536): ReadbackPixels {
    if (!Number.isSafeInteger(rect.x) || !Number.isSafeInteger(rect.y) || !Number.isSafeInteger(rect.width) || !Number.isSafeInteger(rect.height)
      || !Number.isSafeInteger(maxPixels) || maxPixels < 1 || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.x + rect.width > document.width || rect.y + rect.height > document.height) throw new Error('Invalid composite sample rect.');
    const scale = Math.min(1, Math.sqrt(maxPixels / (rect.width * rect.height)));
    let width = Math.max(1, Math.floor(rect.width * scale)); let height = Math.max(1, Math.floor(rect.height * scale));
    while (width * height > maxPixels) { if (width >= height && width > 1) width -= 1; else if (height > 1) height -= 1; else throw new Error('Composite sample cap is invalid.'); }
    const composite = this.composite(document);
    const target = Framebuffer.create(this.gl, { width, height, internalFormat: this.formats.internalFormat, format: this.gl.RGBA, type: this.formats.type, filter: this.gl.LINEAR, wrap: this.gl.CLAMP_TO_EDGE });
    try {
      target.bind(); this.resampleProgram.use(); composite.texture.setFilter(this.gl.LINEAR); composite.texture.bind(0);
      this.resampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 }); this.resampleProgram.setUniform('uSourceSize', [document.width, document.height]);
      this.resampleProgram.setUniform('uSourceRect', [rect.x, rect.y, rect.width, rect.height]); this.quad.drawFullscreen(this.resampleProgram);
      return this.readTextureSrgb(target.texture, width, height, false);
    } finally { composite.texture.setFilter(this.gl.NEAREST); target.destroy(); }
  }

  sampleCompositePixel(document: Document, x: number, y: number): RgbaColor | null {
    if (x < 0 || y < 0 || x >= document.width || y >= document.height) {
      return null;
    }

    return this.withGlState(() => {
      const composite = this.composite(document);
      const pixel = this.readback.readTexturePixelSrgb(composite.texture, Math.floor(x), Math.floor(y));

      return {
        r: (pixel[0] ?? 0) / 255,
        g: (pixel[1] ?? 0) / 255,
        b: (pixel[2] ?? 0) / 255,
        a: (pixel[3] ?? 255) / 255,
      };
    });
  }

  /**
   * One-pixel deep-colour readback for the human-only provenance inspector.
   * It is deliberately separate from the public 16-bit export path so callers
   * cannot accidentally allocate a full document-sized CPU buffer for a single
   * explanation checkpoint.
   */
  sampleCompositePixelSrgb16(document: Document, x: number, y: number): Uint16Array | null {
    if (!this.caps.colorBufferFloat || x < 0 || y < 0 || x >= document.width || y >= document.height) {
      return null;
    }

    return this.withGlState(() => {
      const composite = this.composite(document);
      return this.readback.readTexturePixelSrgb16(composite.texture, Math.floor(x), Math.floor(y));
    });
  }

  /** Renderer availability guard for explicit, best-effort read-only tools. */
  isRendererAvailable(): boolean {
    return !this.gl.isContextLost();
  }

  resampleDrawableToLayer(
    layerId: string,
    kind: DrawableKind,
    sourceRect: { x: number; y: number; w: number; h: number },
    nextWidth: number,
    nextHeight: number,
  ): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    const source = this.drawableTexture(layerId, kind);

    if (!source) {
      return;
    }

    const rendered = Framebuffer.create(this.gl, {
      width: nextWidth,
      height: nextHeight,
      internalFormat: kind === 'mask' ? this.gl.RGBA8 : this.formats.internalFormat,
      format: this.gl.RGBA,
      type: kind === 'mask' ? this.gl.UNSIGNED_BYTE : this.formats.type,
      filter: this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    rendered.bind();
    this.resampleProgram.use();
    source.setFilter(this.gl.LINEAR);
    source.bind(0);
    this.resampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.resampleProgram.setUniform('uSourceSize', [source.width, source.height]);
    this.resampleProgram.setUniform('uSourceRect', [sourceRect.x, sourceRect.y, sourceRect.w, sourceRect.h]);
    this.quad.drawFullscreen(this.resampleProgram);
    source.setFilter(this.gl.NEAREST);
    const destination = kind === 'mask'
      ? this.resources.createMaskTexture(layerId, nextWidth, nextHeight)
      : this.resources.createLayerTexture(layerId, nextWidth, nextHeight);
    this.copyTexture(rendered.texture, destination);
    rendered.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  captureLayerThumbnail(layer: Layer, maskOnly = false, width = 40, height = 32): string | null {
    const texture = maskOnly ? this.effectiveMask(layer) : this.resources.getTexture(layer.id);
    return texture ? this.readback.captureThumbnail(texture, maskOnly, width, height) : null;
  }

  captureLayerThumbnailAsync(
    layer: Layer,
    maskOnly = false,
    width = 40,
    height = 32,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const texture = maskOnly ? this.effectiveMask(layer) : this.resources.getTexture(layer.id);
    return texture ? this.readback.captureThumbnailAsync(texture, maskOnly, width, height, signal) : Promise.resolve(null);
  }

  /**
   * Captures one raster source after its own effect stack. Adjustment layers
   * intentionally return null: their pixels depend on a document/group/
   * clipping backdrop that this layer-only API cannot identify truthfully.
   */
  captureLayerHistogram(layer: Layer, bins = 256, maxSampleEdge = 192): HistogramData | null {
    const sample = this.captureLayerEffectSample(layer, maxSampleEdge);
    return sample ? histogramFromPixels(sample.data, bins) : null;
  }

  /** Samples the input of one curve, without the curve or effects above it. */
  captureCurveInput(document: Document, layerId: string, nodeId: string): ReadbackPixels | null {
    const layer = document.layers.find(entry => entry.id === layerId);
    const index = layer?.effects.findIndex(node => node.id === nodeId) ?? -1;
    if (!layer || index < 0) return null;
    const inputLayer = { ...layer, effects: layer.effects.slice(0, index) };
    if (layer.type === 'raster') return this.captureLayerEffectSample(inputLayer, 512);
    if (layer.type !== 'adjustment') return null;
    const ordered = flattenLayerTreeTopDown({ ...document, layers: document.layers.map(entry => entry.type === 'group' ? { ...entry, collapsed: false } : entry) });
    const below = new Set(ordered.slice(ordered.findIndex(entry => entry.id === layer.id)).map(entry => entry.id));
    let parentId = layer.parentId;
    while (parentId && !below.has(parentId)) {
      below.add(parentId);
      parentId = document.layers.find(entry => entry.id === parentId)?.parentId ?? null;
    }
    const inputDocument = { ...document, layers: document.layers.filter(entry => below.has(entry.id))
      .map(entry => entry.id === layer.id ? inputLayer : entry) };
    return this.captureCompositeSample(inputDocument, 512);
  }

  private captureLayerEffectSample(layer: Layer, maxSampleEdge: number): ReadbackPixels | null {
    if (layer.type !== 'raster') {
      return null;
    }

    const source = this.resources.getTexture(layer.id);

    if (!source) {
      return null;
    }

    const revision = this.sourceRevisions.get(layer.id) ?? 0;
    const scale = Math.min(1, maxSampleEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const cached = this.ops.peekCachedLayerEffects(layer.id, source, layer.effects, revision);
    const target = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    const pixels = new Uint8Array(width * height * 4);
    let smallSource: Framebuffer | null = null;
    let smallResult: { texture: Texture; framebuffer: Framebuffer | null } | null = null;

    try {
      let sampleTexture: Texture;
      if (cached !== null) {
        sampleTexture = cached;
      } else if (scale >= 0.999) {
        sampleTexture = this.withScissorDisabled(() => this.ops.applyLayerEffects(layer.id, source, layer.effects, revision));
      } else {
        // Evaluate uncached histograms at the sample grid (<= 192 px) rather than
        // blocking the commit frame on a full-resolution 24 MP effect pass + readback.
        smallSource = this.pool.acquire(width, height);
        this.withScissorDisabled(() => {
          this.copyDraftTexture(source, smallSource!.texture);
          const scaledEffects = scaleAdjustmentEffectsForPreview(layer.effects, scale, null);
          smallResult = this.ops.applyEffects(smallSource!.texture, scaledEffects, width, height);
        });
        sampleTexture = smallResult!.texture;
      }

      target.bind();
      this.histogramProgram.use();
      sampleTexture.bind(0);
      this.histogramProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.histogramProgram);

      this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
    } finally {
      if (smallResult) this.ops.release(smallResult);
      if (smallSource) this.pool.release(smallSource);
      target.destroy();
    }

    // Histogram order is immaterial, but the photo picker addresses top-left pixels.
    const data = new Uint8Array(pixels.length);
    const rowBytes = width * 4;
    for (let row = 0; row < height; row += 1) {
      data.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), (height - row - 1) * rowBytes);
    }
    return { width, height, data };
  }

  async captureLayerHistogramAsync(
    layer: Layer,
    bins = 256,
    maxSampleEdge = 192,
    signal?: AbortSignal,
  ): Promise<HistogramData | null> {
    if (signal?.aborted || layer.type !== 'raster') {
      return null;
    }

    const source = this.resources.getTexture(layer.id);
    if (!source) {
      return null;
    }

    const revision = this.sourceRevisions.get(layer.id) ?? 0;
    const scale = Math.min(1, maxSampleEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const cached = this.ops.peekCachedLayerEffects(layer.id, source, layer.effects, revision);
    const target = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    let smallSource: Framebuffer | null = null;
    let smallResult: { texture: Texture; framebuffer: Framebuffer | null } | null = null;
    let pending: ReturnType<CompositorReadback['submitBoundFramebufferPboRead']> = null;

    try {
      let sampleTexture: Texture;
      if (cached !== null) {
        sampleTexture = cached;
      } else if (scale >= 0.999) {
        sampleTexture = this.withScissorDisabled(() => this.ops.applyLayerEffects(layer.id, source, layer.effects, revision));
      } else {
        smallSource = this.pool.acquire(width, height);
        this.withScissorDisabled(() => {
          this.copyDraftTexture(source, smallSource!.texture);
          const scaledEffects = scaleAdjustmentEffectsForPreview(layer.effects, scale, null);
          smallResult = this.ops.applyEffects(smallSource!.texture, scaledEffects, width, height);
        });
        sampleTexture = smallResult!.texture;
      }

      target.bind();
      this.histogramProgram.use();
      sampleTexture.bind(0);
      this.histogramProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.histogramProgram);

      pending = this.readback.submitBoundFramebufferPboRead(width, height);
    } finally {
      if (smallResult) this.ops.release(smallResult);
      if (smallSource) this.pool.release(smallSource);
      target.destroy();
    }

    if (!pending) {
      return this.captureLayerHistogram(layer, bins, maxSampleEdge);
    }

    const pixels = await this.readback.finishPboReadRgba8Async(pending, signal);
    return pixels ? histogramFromPixels(pixels, bins) : null;
  }

  private buildParentById(document: Document): Map<string, string | null> {
    const parentById = new Map<string, string | null>();
    for (const layer of document.layers) {
      parentById.set(layer.id, layer.parentId ?? null);
    }
    return parentById;
  }

  private describeSingleLayerForBackdrop(layer: Layer): string {
    const corners = quadCorners(layer);
    const tex = this.resources.getTexture(layer.id);
    const mask = layer.hasMask ? this.resources.getMask(layer.id) : null;
    return [
      layer.id,
      layer.parentId ?? '',
      layer.type,
      layer.visible ? 1 : 0,
      layer.opacity,
      layer.blendMode,
      layer.clipToBelow ? 1 : 0,
      layer.adjustmentScope ?? '',
      layer.adjustmentSelection ?? '',
      layer.hasMask ? 1 : 0,
      layer.maskEnabled ? 1 : 0,
      JSON.stringify(layer.maskProperties ?? null),
      layer.offset.x,
      layer.offset.y,
      layer.size.w,
      layer.size.h,
      layer.rotation,
      corners ? corners.flatMap((corner) => [corner.x, corner.y]).join(',') : '',
      this.sourceRevisions.get(layer.id) ?? 0,
      tex ? `${tex.width}x${tex.height}@${tex.storageMutationGeneration}` : 'notex',
      mask ? `${mask.width}x${mask.height}@${mask.storageMutationGeneration}` : 'nomask',
      effectsHash(layer.effects.filter((effect) => effect.enabled)),
      layer.styles.length > 0 ? JSON.stringify(layer.styles) : '',
      layer.blendIf ? JSON.stringify(layer.blendIf) : '',
    ].join(':');
  }

  private describeLayerTreeForBackdrop(
    layer: Layer,
    document: Document,
    parentById: ReadonlyMap<string, string | null>,
  ): string {
    if (layer.type !== 'group') {
      return this.describeSingleLayerForBackdrop(layer);
    }
    const descendants = document.layers
      .filter((candidate) => candidate.id === layer.id || this.isGroupDescendant(candidate, layer.id, parentById))
      .map((candidate) => this.describeSingleLayerForBackdrop(candidate));
    return `group(${descendants.join(';')})`;
  }

  private describeSequenceEntry(
    entry: LayerSequenceEntry,
    document: Document,
    parentById: ReadonlyMap<string, string | null>,
  ): string {
    if (entry.kind === 'layer') {
      return this.describeLayerTreeForBackdrop(entry.layer, document, parentById);
    }
    const clippedKeys = entry.clipped.map((clipped) => this.describeLayerTreeForBackdrop(clipped, document, parentById));
    return `clip(${this.describeLayerTreeForBackdrop(entry.base, document, parentById)}=>[${clippedKeys.join(',')}])`;
  }

  private renderLayerSequence(
    layers: Layer[],
    document: Document,
    initialRead: Framebuffer,
    initialWrite: Framebuffer,
    variant: CompositeVariant,
    initialBackdropKey: string | null = null,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): Framebuffer {
    let read = initialRead;
    let write = initialWrite;
    let backdropKey = this.regionReplayActive ? null : initialBackdropKey;
    const parentById = backdropKey !== null ? (existingParentById ?? this.buildParentById(document)) : undefined;

    for (const entry of buildLayerSequence(layers)) {
      const layer = entry.kind === 'layer' ? entry.layer : entry.base;

      if (!layer.visible || layer.opacity <= 0) {
        continue;
      }

      const didDraw = entry.kind === 'clipping-run'
        ? this.drawClippingRun(read, write, entry.base, entry.clipped, document, variant, parentById)
        : this.drawLayerEntry(read, write, entry.layer, document, variant, null, backdropKey, parentById);

      if (didDraw) {
        const nextRead = write;
        write = read;
        read = nextRead;
        if (backdropKey !== null && parentById) {
          backdropKey += '|' + this.describeSequenceEntry(entry, document, parentById);
        }
      }
    }

    return read;
  }

  private drawLayerEntry(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
    parentById?: ReadonlyMap<string, string | null>,
  ): boolean {
    if (!layer.visible || layer.opacity <= 0) {
      return false;
    }

    return layer.type === 'group'
      ? this.drawGroup(base, target, layer, document, variant, clipBase, backdropKey, parentById)
      : layer.type === 'adjustment'
        ? this.drawAdjustmentLayer(base, target, layer, document, variant, clipBase, backdropKey)
        : this.drawLayer(base, target, layer, document, variant, clipBase);
  }

  /**
   * A clipping run is rendered as one isolated document-aligned source. The
   * base's mask/effects establish the retained alpha, clipped siblings compose
   * only inside that alpha, and the base blend mode/opacity are applied once
   * when the completed run meets the real backdrop.
   */
  private drawClippingRun(
    backdrop: Framebuffer,
    target: Framebuffer,
    baseLayer: Layer,
    clippedLayers: readonly Layer[],
    document: Document,
    variant: CompositeVariant,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): boolean {
    let runA: Framebuffer | null = null;
    let runB: Framebuffer | null = null;
    let clipBase: Framebuffer | null = null;

    try {
      runA = this.pool.acquire(document.width, document.height);
      runB = this.pool.acquire(document.width, document.height);
      clipBase = this.pool.acquire(document.width, document.height);
      runA.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);

      const isolatedBase: Layer = {
        ...baseLayer,
        adjustmentScope: 'backdrop',
        blendMode: 'normal',
        // Blend If joins blend mode and opacity here for the same reason: its Underlying-Layer band
        // must test the REAL backdrop, not the empty run buffer. `runLayer` below re-applies it
        // once, when the completed run meets that backdrop.
        blendIf: undefined,
        clipToBelow: false,
        opacity: 1,
      };
      let read = runA;
      let write = runB;
      const parentById = !this.regionReplayActive ? (existingParentById ?? this.buildParentById(document)) : undefined;
      let runBackdropKey: string | null = !this.regionReplayActive
        ? `clip:${baseLayer.id}:${document.id}:${document.width}x${document.height}:${variant}:sel:${document.selection?.id ?? 'none'}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}`
        : null;

      if (!this.drawLayerEntry(read, write, isolatedBase, document, variant, null, runBackdropKey, parentById)) {
        return false;
      }

      [read, write] = [write, read];
      this.copyTexture(read.texture, clipBase.texture);
      if (runBackdropKey !== null && parentById) {
        runBackdropKey += '|base:' + this.describeLayerTreeForBackdrop(isolatedBase, document, parentById);
      }

      for (const clipped of clippedLayers) {
        if (!this.drawLayerEntry(read, write, clipped, document, variant, clipBase.texture, runBackdropKey, parentById)) {
          continue;
        }

        [read, write] = [write, read];
        if (runBackdropKey !== null && parentById) {
          runBackdropKey += '|clipped:' + this.describeLayerTreeForBackdrop(clipped, document, parentById);
        }
      }

      const runLayer: Layer = {
        ...baseLayer,
        adjustmentScope: 'backdrop',
        blendMode: baseLayer.blendMode === 'pass-through' ? 'normal' : baseLayer.blendMode,
        clipToBelow: false,
        effects: [],
        hasMask: false,
        maskEnabled: false,
        offset: { x: 0, y: 0 },
        rotation: 0,
        size: { w: document.width, h: document.height },
        styles: [],
      };

      return this.drawTextureLayer(backdrop, target, read.texture, runLayer, document, true, null);
    } finally {
      if (clipBase) this.pool.release(clipBase);
      if (runB) this.pool.release(runB);
      if (runA) this.pool.release(runA);
    }
  }

  private drawGroup(
    base: Framebuffer,
    target: Framebuffer,
    group: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): boolean {
    const children = document.layers.filter((layer) => layer.parentId === group.id);

    if (children.length === 0) {
      return false;
    }

    const hasDrawableChild = children.some(
      (child) => child.visible && (child.type !== 'raster' || Boolean(this.resources.getTexture(child.id))),
    );
    if (!hasDrawableChild) {
      return false;
    }

    const parentById = !this.regionReplayActive ? (existingParentById ?? this.buildParentById(document)) : undefined;

    if (!clipBase && this.passThroughGroupEligible(group, variant, children)) {
      let groupRead: Framebuffer | null = null;
      let groupWrite: Framebuffer | null = null;
      try {
        groupRead = this.pool.acquire(document.width, document.height);
        groupWrite = this.pool.acquire(document.width, document.height);
        this.copyTexture(base.texture, groupRead.texture);
        const ptKey = !this.regionReplayActive && backdropKey !== null ? `${backdropKey}>pt:${group.id}` : null;
        const result = this.renderLayerSequence(children, document, groupRead, groupWrite, variant, ptKey, parentById);
        this.copyTexture(result.texture, target.texture);
        return true;
      } finally {
        if (groupRead) this.pool.release(groupRead);
        if (groupWrite) this.pool.release(groupWrite);
      }
    }

    let groupRead: Framebuffer | null = null;
    let groupWrite: Framebuffer | null = null;

    try {
      groupRead = this.pool.acquire(document.width, document.height);
      groupWrite = this.pool.acquire(document.width, document.height);
      groupRead.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      const isoKey = !this.regionReplayActive
        ? `group:${group.id}:${document.id}:${document.width}x${document.height}:${variant}:sel:${document.selection?.id ?? 'none'}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}`
        : null;
      const result = this.renderLayerSequence(children, document, groupRead, groupWrite, variant, isoKey, parentById);
      const effectedTexture = variant === 'full'
        ? this.withScissorDisabled(() => this.ops.applyLayerEffects(
            group.id,
            result.texture,
            group.effects,
            this.groupEffectSourceKey(document, group),
            this.selectionClip(document, group, true),
          ))
        : result.texture;
      return this.drawTextureLayer(base, target, effectedTexture, group, document, true, clipBase);
    } finally {
      if (groupRead) this.pool.release(groupRead);
      if (groupWrite) this.pool.release(groupWrite);
    }
  }

  /**
   * Group effects operate on a composed texture, so their cache cannot use
   * only the document revision. Include all rendered descendants' structural
   * identity and raster source generations to prevent stale group effects.
   */
  private groupEffectSourceKey(document: Document, group: Layer): string {
    // Built once per call instead of a `layers.find` per ancestor per layer:
    // this runs on every composite of a group with effects, so the ancestor
    // walk was O(layers x depth x layers).
    const parentById = new Map<string, string | null>();

    for (const layer of document.layers) {
      parentById.set(layer.id, layer.parentId ?? null);
    }

    const descendants = document.layers
      .filter((layer) => layer.id === group.id || this.isGroupDescendant(layer, group.id, parentById))
      .map((layer) => {
        const corners = quadCorners(layer);
        return [
          layer.id, layer.parentId ?? '', layer.type, layer.visible ? 1 : 0,
          layer.opacity, layer.blendMode, layer.clipToBelow ? 1 : 0,
          layer.adjustmentSelection ?? '',
          layer.offset.x, layer.offset.y, layer.size.w, layer.size.h, layer.rotation,
          corners ? corners.flatMap((corner) => [corner.x, corner.y]).join(',') : '',
          // Masks are independently mutable GPU resources, including masks on
          // nested groups. applyCoverageRegion bumps this same generation map
          // without necessarily changing Document.revision.
          layer.type === 'raster' || layer.hasMask ? this.sourceRevisions.get(layer.id) ?? 0 : '',
          JSON.stringify(layer.effects), JSON.stringify(layer.styles),
          // Blend If changes the composed result without changing any raster source, and this key
          // deliberately does not trust document.revision alone — omitting it renders a stale frame.
          layer.blendIf ? JSON.stringify(layer.blendIf) : '',
        ].join(':');
      });
    return `${document.id}:${document.revision}:${descendants.join('|')}`;
  }

  private isGroupDescendant(layer: Layer, groupId: string, parentById: ReadonlyMap<string, string | null>): boolean {
    let parentId = layer.parentId;
    // A cyclic parentId from an untrusted project file would otherwise spin
    // here exactly as it would have with the previous `find` walk.
    const seen = new Set<string>([layer.id]);
    while (parentId !== null) {
      if (parentId === groupId) return true;
      if (seen.has(parentId)) return false;
      seen.add(parentId);
      parentId = parentById.get(parentId) ?? null;
    }
    return false;
  }

  private passThroughGroupEligible(group: Layer, variant: CompositeVariant, children: readonly Layer[]): boolean {
    if (variant === 'full') {
      const activeGroupScopedAdjustment = children.some((layer) => (
        layer.type === 'adjustment'
        && layer.adjustmentScope === 'group'
        && layer.visible
        && layer.opacity > 0
        && layer.effects.some((effect) => effect.enabled)
      ));

      return !activeGroupScopedAdjustment && passThroughGroupEligibility(group).eligible;
    }

    if (group.type !== 'group' || group.blendMode !== 'pass-through') {
      return false;
    }

    return passThroughGroupIsolationReasons(group).every(
      (reason) => reason === 'has-effects' || reason === 'has-styles',
    );
  }

  private drawAdjustmentLayer(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
  ): boolean {
    if (variant === 'effects-bypassed') {
      return false;
    }

    const enabledEffects = layer.effects.filter((effect) => effect.enabled);

    if (enabledEffects.length === 0) {
      this.ops.invalidateLayer(layer.id);
      return false;
    }

    const selection = layer.adjustmentSelection === 'ignore' ? null : this.selectionClip(document, layer, true);
    const mask = layer.hasMask && layer.maskEnabled ? this.effectiveMask(layer) : null;
    // Document-aligned coverage uses nearest sampling. Finish filter changes before sampler
    // bindings: Texture.setFilter may bind unit 0 when a previous draw changed the filter.
    mask?.setFilter(this.gl.NEAREST);
    const uncachedResult = this.regionReplayActive || backdropKey === null
      ? this.ops.applyEffects(base.texture, enabledEffects, document.width, document.height, selection, mask)
      : null;
    const adjustedTexture = uncachedResult
      ? uncachedResult.texture
      : this.withScissorDisabled(() => this.ops.applyLayerEffects(
          layer.id,
          base.texture,
          enabledEffects,
          `${backdropKey}:selfMask:${this.sourceRevisions.get(layer.id) ?? 0}:${JSON.stringify(layer.maskProperties ?? null)}`,
          selection,
          mask,
        ));
    try {
      target.bind();
      this.adjustmentMixProgram.use();
      base.texture.bind(0);
      adjustedTexture.bind(1);
      this.adjustmentMixProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      this.adjustmentMixProgram.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
      this.adjustmentMixProgram.setUniform('uOpacity', layer.opacity);
      setBlendIfUniforms(this.adjustmentMixProgram, layer);

      if (clipBase) {
        clipBase.bind(2);
        this.adjustmentMixProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 2 });
        this.adjustmentMixProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
      } else {
        this.adjustmentMixProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
        this.adjustmentMixProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
      }

      if (mask && this.creativeSamplingMaskOnlyLayerId !== layer.id) {
        mask.bind(3);
        this.adjustmentMixProgram.setUniform('uMask', { kind: 'sampler2D', value: 3 });
        this.adjustmentMixProgram.setUniform('uHasMask', { kind: 'int', value: 1 });
      } else {
        this.adjustmentMixProgram.setUniform('uMask', { kind: 'sampler2D', value: 0 });
        this.adjustmentMixProgram.setUniform('uHasMask', { kind: 'int', value: 0 });
      }

      this.quad.drawFullscreen(this.adjustmentMixProgram);
      return true;
    } finally {
      if (uncachedResult) {
        this.ops.release(uncachedResult);
      }
    }
  }

  private drawLayer(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
  ): boolean {
    const layerTexture = this.resources.getTexture(layer.id);

    if (!layerTexture) {
      return false;
    }

    const effectedTexture = variant === 'full'
      ? this.withScissorDisabled(() => this.ops.applyLayerEffects(
          layer.id,
          layerTexture,
          layer.effects,
          this.sourceRevisions.get(layer.id) ?? 0,
          this.selectionClip(document, layer, false),
        ))
      : layerTexture;

    if (variant === 'full' && this.hasActiveStyles(layer)) {
      return this.layerStyles.render(base, target, layer, effectedTexture, document, clipBase);
    }

    return this.drawTextureLayer(base, target, effectedTexture, layer, document, false, clipBase);
  }

  private hasActiveStyles(layer: Layer): boolean {
    return (
      layer.type === 'raster' &&
      Array.isArray(layer.styles) &&
      layer.styles.some((style) => style.enabled)
    );
  }

  private drawTextureLayer(
    base: Framebuffer,
    target: Framebuffer,
    layerTexture: Texture,
    layer: Layer,
    document: Document,
    layerIsDocument: boolean,
    clipBase: Texture | null,
  ): boolean {
    const mask = layer.hasMask && layer.maskEnabled ? this.effectiveMask(layer) : null;
    const mode = getBlendModeDefinition(layer.blendMode === 'pass-through' ? 'normal' : layer.blendMode);
    target.bind();
    this.compositeProgram.use();
    // Groups and adjustment layers take the layerIsDocument short-circuit and never
    // carry a quad (ADR 0012); resolving it here keeps that exclusion in one place.
    const inverseHomography = layerIsDocument ? null : quadTransform(layer)?.inverse ?? null;
    const transformed = !layerIsDocument && (
      inverseHomography !== null ||
      Math.abs(layer.rotation) > 1e-6 ||
      Math.abs(layer.size.w - layerTexture.width) > 1e-6 ||
      Math.abs(layer.size.h - layerTexture.height) > 1e-6
    );
    const filter = transformed ? this.gl.LINEAR : this.gl.NEAREST;
    // Texture.setFilter binds the texture on unit 0 when the filter changes.
    // Finish every filter mutation before establishing the sampler bindings;
    // otherwise a linked mask changing NEAREST/LINEAR across quad + Undo can
    // replace the real backdrop on unit 0 immediately before the draw.
    layerTexture.setFilter(filter);
    mask?.setFilter(filter);
    base.texture.bind(0);
    layerTexture.bind(1);
    this.compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.compositeProgram.setUniform('uLayer', { kind: 'sampler2D', value: 1 });
    this.compositeProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.compositeProgram.setUniform('uLayerOffset', [layer.offset.x, layer.offset.y]);
    this.compositeProgram.setUniform('uLayerSize', [layer.size.w, layer.size.h]);
    this.compositeProgram.setUniform('uLayerRotation', layer.rotation);
    this.compositeProgram.setUniform('uUseHomography', { kind: 'int', value: inverseHomography ? 1 : 0 });

    if (inverseHomography) {
      this.compositeProgram.setUniform('uInverseHomography', homographyToColumnMajor(inverseHomography, this.homographyScratch));
    }

    this.compositeProgram.setUniform('uOpacity', layer.opacity);
    this.compositeProgram.setUniform('uLayerIsDocument', { kind: 'int', value: layerIsDocument ? 1 : 0 });
    this.compositeProgram.setUniform('uFIndex', { kind: 'int', value: mode.fIndex });
    this.compositeProgram.setUniform('uBlendSpace', { kind: 'int', value: mode.blendSpace });
    this.compositeProgram.setUniform('uCompositeAtop', { kind: 'int', value: mode.compositeAtop ? 1 : 0 });
    this.compositeProgram.setUniform('uLegacyComposite', { kind: 'int', value: mode.family === 'legacy' ? 1 : 0 });
    this.compositeProgram.setUniform('uClampBlend', { kind: 'int', value: mode.clampBlend ? 1 : 0 });

    setBlendIfUniforms(this.compositeProgram, layer);

    if (mask) {
      mask.bind(2);
      this.compositeProgram.setUniform('uMask', { kind: 'sampler2D', value: 2 });
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 1 });
    } else {
      // Active samplers still participate in feedback validation when their branch is disabled.
      this.compositeProgram.setUniform('uMask', { kind: 'sampler2D', value: 0 });
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 0 });
    }

    if (clipBase) {
      clipBase.bind(3);
      this.compositeProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 3 });
      this.compositeProgram.setUniform('uHasClipBase', { kind: 'int', value: 1 });
    } else {
      this.compositeProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.compositeProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    try {
      this.quad.drawFullscreen(this.compositeProgram);
    } finally {
      if (transformed) {
        layerTexture.setFilter(this.gl.NEAREST);
        mask?.setFilter(this.gl.NEAREST);
      }
    }
    return true;
  }

  flipLayerResources(layerId: string, horizontal: boolean, vertical: boolean): void {
    this.materializeLazyBackupsForSource(layerId);
    const flip = (texture: Texture | null) => {
      if (!texture) {
        return;
      }

      const temp = this.pool.acquire(texture.width, texture.height);

      try {
        temp.bind();
        this.flipProgram.use();
        texture.bind(0);
        this.flipProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.flipProgram.setUniform('uFlipH', { kind: 'int', value: horizontal ? 1 : 0 });
        this.flipProgram.setUniform('uFlipV', { kind: 'int', value: vertical ? 1 : 0 });
        this.quad.drawFullscreen(this.flipProgram);
        this.copyTexture(temp.texture, texture);
      } finally {
        this.pool.release(temp);
      }
    };

    flip(this.resources.getTexture(layerId));
    flip(this.resources.getMask(layerId));
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
  }

  rotateLayerResources(layerId: string, clockwise: boolean): void {
    this.materializeLazyBackupsForSource(layerId);
    const oldTexture = this.resources.getTexture(layerId);

    if (!oldTexture) {
      return;
    }

    const oldMask = this.resources.getMask(layerId);
    const newWidth = oldTexture.height;
    const newHeight = oldTexture.width;

    const tempTexture = this.pool.acquire(newWidth, newHeight);
    let tempMask: Framebuffer | null = null;

    try {
      this.renderRotate(oldTexture, tempTexture, clockwise);
      tempMask = oldMask ? this.pool.acquire(oldMask.height, oldMask.width) : null;

      if (oldMask && tempMask) {
        this.renderRotate(oldMask, tempMask, clockwise);
      }

      // Recreate at swapped dimensions (this disposes the old texture AND mask — already captured in temps).
      const newTexture = this.resources.createLayerTexture(layerId, newWidth, newHeight);
      this.copyTexture(tempTexture.texture, newTexture);

      if (tempMask) {
        const newMask = this.resources.createMaskTexture(layerId, newWidth, newHeight);
        this.copyTexture(tempMask.texture, newMask);
      }

      this.bumpLayerSourceRevision(layerId);
      this.invalidate();
    } finally {
      this.pool.release(tempTexture);

      if (tempMask) {
        this.pool.release(tempMask);
      }
    }
  }

  private renderRotate(source: Texture, target: Framebuffer, clockwise: boolean): void {
    target.bind();
    this.rotateProgram.use();
    source.bind(0);
    this.rotateProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.rotateProgram.setUniform('uClockwise', { kind: 'int', value: clockwise ? 1 : 0 });
    this.quad.drawFullscreen(this.rotateProgram);
  }

  private copyTexture(source: Texture, destination: Texture): void {
    if (source.width !== destination.width || source.height !== destination.height) {
      throw new Error(`Cannot copy textures with different dimensions: ${source.width} × ${source.height} → ${destination.width} × ${destination.height}.`);
    }

    this.withGlState(() => {
      this.assertNoGlError('before texture copy');
      // Copy is a whole-texture primitive. An inherited dirty-rect scissor
      // must never turn it into a partial history snapshot. The one exception
      // is the incremental region replay, whose document-space pool copies
      // (pass-through groups, clipping-run bases) are deliberately confined to
      // the replayed rect — see compositeRegion (ADR 0016 §4).
      if (!this.regionReplayActive) {
        this.gl.disable(this.gl.SCISSOR_TEST);
      }
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.copyProgram.use();
        source.bind(0);
        this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(this.copyProgram);
        this.assertNoGlError('during texture copy');
      } finally {
        target.destroy();
      }
    });
  }

  private copyTextureChecked(source: Texture, destination: Texture, preserveExisting = true): boolean {
    if (source.width !== destination.width || source.height !== destination.height) return false;
    if (!preserveExisting) {
      this.copyTexture(source, destination);
      return this.textureStorageMatches(source, destination);
    }
    // Preserve the destination until the candidate is byte-for-byte proven.
    // Undo resources routinely pre-exist, so an optimistic draw is not an
    // acceptable transaction boundary.
    const rollback = new Texture(this.gl, {
      width: destination.width,
      height: destination.height,
      internalFormat: destination.internalFormat,
      format: destination.format,
      type: destination.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      this.copyTexture(destination, rollback);
      this.copyTexture(source, destination);
      const matches = this.textureStorageMatches(source, destination);
      if (!matches) this.copyTexture(rollback, destination);
      return matches;
    } catch (error) {
      try {
        this.copyTexture(rollback, destination);
      } catch {
        // Preserve the original failure. A context/error fault can make a GL
        // rollback impossible; the caller still fails closed and never bumps
        // the revision or publishes the candidate.
      }
      throw error;
    } finally {
      rollback.destroy();
    }
  }

  private textureMatchesRgba8(texture: Texture, width: number, height: number, expected: Uint8Array): boolean {
    const readback = this.readTextureSrgb(texture, width, height, false);
    if (readback.width !== width || readback.height !== height || readback.data.length !== expected.length) {
      return false;
    }
    const actual = readback.data;
    const length = expected.length;
    for (let index = 0; index < length; index += 1) {
      if (actual[index] !== expected[index]) return false;
    }
    return true;
  }

  private maskMatchesAlpha8(layer: Layer, width: number, height: number, expected: Uint8Array): boolean {
    const readback = this.readMaskPixelsSrgb(layer);
    if (!readback || readback.width !== width || readback.height !== height || readback.data.length !== expected.length * 4) {
      return false;
    }
    const actual = readback.data;
    for (let index = 0; index < expected.length; index += 1) {
      const v = expected[index]!;
      const o = index * 4;
      if (actual[o] !== v || actual[o + 1] !== v || actual[o + 2] !== v || actual[o + 3] !== 255) {
        return false;
      }
    }
    return true;
  }

  /**
   * Exact native-carrier comparison for history copies. This intentionally
   * bypasses thumbnail conversion: RGBA16F values that quantize to the same
   * sRGB8 result must still fail a checked copy.
   */
  private textureStorageMatches(source: Texture, destination: Texture): boolean {
    if (source.width !== destination.width || source.height !== destination.height
      || source.internalFormat !== destination.internalFormat || source.format !== destination.format
      || source.type !== destination.type) return false;
    if (this.readback) {
      return this.readback.verifyTexturesMatchBitExact(source, destination);
    }
    const sourceSnapshot = captureRawTextureSnapshot(this.gl, source, 'resource-color', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    const destinationSnapshot = captureRawTextureSnapshot(this.gl, destination, 'resource-color', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    if (sourceSnapshot.storage !== destinationSnapshot.storage || sourceSnapshot.data.byteLength !== destinationSnapshot.data.byteLength) return false;

    const sourceBytes = new Uint8Array(sourceSnapshot.data.buffer, sourceSnapshot.data.byteOffset, sourceSnapshot.data.byteLength);
    const destinationBytes = new Uint8Array(destinationSnapshot.data.buffer, destinationSnapshot.data.byteOffset, destinationSnapshot.data.byteLength);
    const length = sourceBytes.length;
    for (let index = 0; index < length; index += 1) {
      if (sourceBytes[index] !== destinationBytes[index]) return false;
    }
    return true;
  }

  private assertNoGlError(stage: string): void {
    if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error(`WebGL error ${stage}.`);
  }

  private withGlState<T>(operation: () => T): T {
    const gl = this.gl;
    const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    const activeTextureBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    // All compositor draw paths sample on unit 0. Capture it independently
    // when the caller was active on another unit.
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
    const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(activeTexture);
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const scissor = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
    const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
    try {
      return operation();
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.useProgram(program);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
      gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
      if (scissorEnabled) gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture0);
      gl.activeTexture(activeTexture);
      gl.bindTexture(gl.TEXTURE_2D, activeTextureBinding);
    }
  }

  private drawableTexture(layerId: string, kind: DrawableKind): Texture | null {
    return kind === 'mask' ? this.resources.getMask(layerId) : this.resources.getTexture(layerId);
  }

  private readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {
    return this.readback.readTextureSrgb(texture, width, height, maskOnly);
  }

  private selectionClip(document: Document, layer: Layer, layerIsDocument: boolean): SelectionClip | null {
    const selection = document.selection;
    if (this.pendingSelectionSync) {
      this.flushPendingSelectionSync();
    }
    const texture = this.resources.getSelectionTexture();

    if (!selection || !texture) {
      return null;
    }

    const rotation = layerIsDocument ? 0 : layer.rotation;
    const offset: readonly [number, number] = layerIsDocument ? [0, 0] : [layer.offset.x, layer.offset.y];
    const size: readonly [number, number] = layerIsDocument ? [document.width, document.height] : [layer.size.w, layer.size.h];
    // The clip shader samples in the effect source's own texture grid, so the quad's
    // forward map is normalized by the source-pixel rect rather than the display rect.
    const corners = layerIsDocument ? null : quadCorners(layer);
    const sourceSize = corners ? layerSourceSize(layer) : null;
    const layerHomography = corners && sourceSize
      ? homographyFromRect(sourceSize.w, sourceSize.h, corners)
      : null;

    return {
      texture,
      documentSize: [document.width, document.height],
      layerOffset: offset,
      layerSize: size,
      layerRotation: rotation,
      layerIsDocument,
      layerHomography,
      cacheKey: [
        selection.id,
        layerIsDocument ? 'document' : 'layer',
        offset[0].toFixed(3),
        offset[1].toFixed(3),
        size[0].toFixed(3),
        size[1].toFixed(3),
        rotation.toFixed(6),
        layerHomography ? layerHomography.map((value) => value.toFixed(9)).join(',') : 'affine',
      ].join(':'),
    };
  }

  private documentReadsSelectionTexture(document: Document): boolean {
    return document.layers.some(
      (layer) =>
        layer.visible
        && layer.opacity > 0
        && layer.effects.some((effect) => effect.enabled)
        && (layer.type !== 'adjustment' || layer.adjustmentSelection !== 'ignore'),
    );
  }

  private flushPendingSelectionSync(): void {
    const pending = this.pendingSelectionSync;
    if (!pending) {
      return;
    }
    this.pendingSelectionSync = null;
    const selection = pending.selection;
    if (!selection) {
      if (this.syncedSelectionId !== null) {
        this.resources.updateSelectionTexture(pending.width, pending.height, null);
        this.syncedSelectionId = null;
      }
      return;
    }
    if (selection.id !== this.syncedSelectionId) {
      this.resources.updateSelectionTexture(selection.width, selection.height, selection.data);
      this.syncedSelectionId = selection.id;
    }
  }

  private syncSelection(document: Document): void {
    const selection = document.selection;

    if (!selection) {
      this.pendingSelectionSync = null;
      if (this.syncedSelectionId !== null) {
        this.resources.updateSelectionTexture(document.width, document.height, null);
        this.syncedSelectionId = null;
      }

      return;
    }

    if (selection.id === this.syncedSelectionId) {
      this.pendingSelectionSync = null;
      return;
    }

    if (!this.documentReadsSelectionTexture(document)) {
      this.pendingSelectionSync = {
        width: selection.width,
        height: selection.height,
        selection,
      };
      return;
    }

    this.pendingSelectionSync = null;
    this.resources.updateSelectionTexture(selection.width, selection.height, selection.data);
    this.syncedSelectionId = selection.id;
  }

  private ensureComparisonSnapshot(width: number, height: number): Texture {
    if (this.comparisonSnapshot) {
      if (this.comparisonSnapshot.width !== width || this.comparisonSnapshot.height !== height) {
        this.comparisonSnapshot.resize(width, height);
        this.invalidateComparisonCapture();
      }

      return this.comparisonSnapshot;
    }

    this.comparisonSnapshot = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.invalidateComparisonCapture();
    return this.comparisonSnapshot;
  }

  private invalidateComparisonCapture(): void {
    this.comparisonCaptureKey = null;
    this.comparisonCaptureLayers = null;
    this.comparisonCaptureSelection = null;
  }

  private releaseComparisonSnapshot(): void {
    this.comparisonSnapshot?.destroy();
    this.comparisonSnapshot = null;
    this.invalidateComparisonCapture();
  }

  private ensureCompositeTargets(width: number, height: number): void {
    if (this.accumulatorA && this.accumulatorB && this.cachedWidth === width && this.cachedHeight === height) {
      return;
    }

    if (this.accumulatorA && (this.accumulatorA.texture.width !== width || this.accumulatorA.texture.height !== height)) { this.accumulatorA.destroy(); this.accumulatorA = null; }
    if (this.accumulatorB && (this.accumulatorB.texture.width !== width || this.accumulatorB.texture.height !== height)) { this.accumulatorB.destroy(); this.accumulatorB = null; }
    this.accumulatorA ??= Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.accumulatorB ??= Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.cachedComposite = null;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.cachedDocumentId = null;
    this.cachedLayers = null;
    this.cachedSelection = null;
    this.cachedRevision = -1;
    this.cachedVariant = 'full';
    this.cachedWidth = width;
    this.cachedHeight = height;
    // Fresh targets carry no valid content — a pending region from the old
    // targets must never be trusted against them (ADR 0016 bail ladder).
    this.pendingDirty = null;
  }

  private isRenderedLayerId(layerId: string): boolean {
    return !this.cachedLayers || this.cachedLayers.some((layer) => layer.id === layerId);
  }

  /**
   * A content edit, not a resource teardown: the revision-bearing effect-cache
   * key already forces a recompute, so the cached framebuffer is marked stale
   * and reused rather than destroyed. `disposeLayerResource` still frees it.
   * Ephemeral backup resources that are not in the cached layer graph keep the
   * composite intact so starting a stroke does not force a full recomposite.
   */
  private bumpLayerSourceRevision(layerId: string): void {
    this.sourceRevisions.set(layerId, (this.sourceRevisions.get(layerId) ?? 0) + 1);
    this.ops.markLayerStale(layerId);
    if (this.isRenderedLayerId(layerId)) {
      this.invalidate();
    }
  }

  /**
   * Region-carrying variant of {@link bumpLayerSourceRevision} for the two
   * scissored drawable seams (ADR 0016 §1). Advances the same revision and
   * effect-cache staleness bookkeeping and bumps `contentGeneration` (the
   * comparison capture key reads it), but records the edit's geometry in
   * `pendingDirty` instead of resetting the whole-frame cache key — that is
   * what lets `compositeVariant` replay only the affected tiles.
   */
  private bumpLayerSourceRevisionRegion(layerId: string, kind: DrawableKind, rect: RegionRect): void {
    this.creativeCaptures?.revokeAll();
    this.sourceRevisions.set(layerId, (this.sourceRevisions.get(layerId) ?? 0) + 1);
    this.ops.markLayerStale(layerId);
    this.contentGeneration += 1;

    if (this.pendingDirty !== 'full') {
      this.pendingDirty = unionDirtyState(this.pendingDirty, { layerId, kind, rect });
    }
  }

  private blitLazyBackupTiles(
    source: Texture,
    destination: Texture,
    width: number,
    height: number,
    tilesX: number,
    tilesY: number,
    mask: Uint8Array,
    matchValue: number,
  ): void {
    const gl = this.gl;
    let anyMatch = false;
    for (let i = 0; i < mask.length; i += 1) {
      if (mask[i] === matchValue) {
        anyMatch = true;
        break;
      }
    }
    if (!anyMatch) return;
    this.withGlState(() => {
      gl.disable(gl.SCISSOR_TEST);
      const readFbo = gl.createFramebuffer();
      const drawFbo = gl.createFramebuffer();
      if (!readFbo || !drawFbo) {
        if (readFbo) gl.deleteFramebuffer(readFbo);
        if (drawFbo) gl.deleteFramebuffer(drawFbo);
        throw new Error('Unable to allocate framebuffers for lazy stroke backup.');
      }
      try {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, destination.handle, 0);
        for (let ty = 0; ty < tilesY; ty += 1) {
          const rowBase = ty * tilesX;
          const y0 = ty * 256;
          const th = Math.min(256, height - y0);
          const glY = height - (y0 + th);
          let tx = 0;
          while (tx < tilesX) {
            if (mask[rowBase + tx] !== matchValue) {
              tx += 1;
              continue;
            }
            const startTx = tx;
            while (tx < tilesX && mask[rowBase + tx] === matchValue) {
              tx += 1;
            }
            const x0 = startTx * 256;
            const x1 = Math.min(width, tx * 256);
            gl.blitFramebuffer(x0, glY, x1, glY + th, x0, glY, x1, glY + th, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          }
        }
      } finally {
        gl.deleteFramebuffer(readFbo);
        gl.deleteFramebuffer(drawFbo);
      }
    });
  }

  private ensureLazyBackupBeforeRegionWrite(
    backupId: string,
    layerId: string,
    kind: DrawableKind,
    writeRect: { x: number; y: number; w: number; h: number },
    extraReadRect?: { x: number; y: number; w: number; h: number } | null,
  ): void {
    if (this.lazyLayerBackups && this.lazyLayerBackups.size > 0) {
      for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
        if (otherId !== backupId && otherLazy.sourceId === layerId && otherLazy.kind === kind) {
          this.materializeLazyBackup(otherId);
        }
      }
    }
    const lazy = this.lazyLayerBackups?.get(backupId);
    if (!lazy) return;
    if (lazy.sourceId !== layerId || lazy.kind !== kind) {
      this.materializeLazyBackupsForSource(layerId, kind);
      return;
    }
    const source = kind === 'mask' ? this.resources.getMask(layerId) : this.resources.getTexture(layerId);
    const backup = this.resources.getTexture(backupId);
    if (!source || !backup) return;

    const toCopy = new Uint8Array(lazy.copiedTiles.length);
    let needCopy = false;
    const markForCopy = (rect: { x: number; y: number; w: number; h: number }) => {
      const x0 = Math.max(0, Math.floor(rect.x));
      const y0 = Math.max(0, Math.floor(rect.y));
      const x1 = Math.min(lazy.width, Math.ceil(rect.x + rect.w));
      const y1 = Math.min(lazy.height, Math.ceil(rect.y + rect.h));
      if (x1 <= x0 || y1 <= y0) return;
      const tx0 = x0 >>> 8;
      const tx1 = (x1 - 1) >>> 8;
      const ty0 = y0 >>> 8;
      const ty1 = (y1 - 1) >>> 8;
      for (let ty = ty0; ty <= ty1; ty += 1) {
        const row = ty * lazy.tilesX;
        for (let tx = tx0; tx <= tx1; tx += 1) {
          const idx = row + tx;
          if (lazy.copiedTiles[idx] === 0 && toCopy[idx] === 0) {
            toCopy[idx] = 1;
            needCopy = true;
          }
        }
      }
    };

    markForCopy(writeRect);
    if (extraReadRect) {
      markForCopy(extraReadRect);
    }

    if (needCopy) {
      this.blitLazyBackupTiles(source, backup, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, toCopy, 1);
      for (let i = 0; i < toCopy.length; i += 1) {
        if (toCopy[i] === 1) lazy.copiedTiles[i] = 1;
      }
    }

    const wx0 = Math.max(0, Math.floor(writeRect.x));
    const wy0 = Math.max(0, Math.floor(writeRect.y));
    const wx1 = Math.min(lazy.width, Math.ceil(writeRect.x + writeRect.w));
    const wy1 = Math.min(lazy.height, Math.ceil(writeRect.y + writeRect.h));
    if (wx1 > wx0 && wy1 > wy0) {
      const tx0 = wx0 >>> 8;
      const tx1 = (wx1 - 1) >>> 8;
      const ty0 = wy0 >>> 8;
      const ty1 = (wy1 - 1) >>> 8;
      for (let ty = ty0; ty <= ty1; ty += 1) {
        const row = ty * lazy.tilesX;
        for (let tx = tx0; tx <= tx1; tx += 1) {
          lazy.dirtyTiles[row + tx] = 1;
        }
      }
    }
  }

  private ensureLazyBackupForRead(
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
  ): void {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (!lazy || rects.length === 0) return;
    const source = lazy.kind === 'mask' ? this.resources.getMask(lazy.sourceId) : this.resources.getTexture(lazy.sourceId);
    const backup = this.resources.getTexture(sourceId);
    if (!source || !backup) return;

    const toCopy = new Uint8Array(lazy.copiedTiles.length);
    let needCopy = false;
    for (const rect of rects) {
      const x0 = Math.max(0, Math.floor(rect.x));
      const y0 = Math.max(0, Math.floor(rect.y));
      const x1 = Math.min(lazy.width, Math.ceil(rect.x + rect.width));
      const y1 = Math.min(lazy.height, Math.ceil(rect.y + rect.height));
      if (x1 <= x0 || y1 <= y0) continue;
      const tx0 = x0 >>> 8;
      const tx1 = (x1 - 1) >>> 8;
      const ty0 = y0 >>> 8;
      const ty1 = (y1 - 1) >>> 8;
      for (let ty = ty0; ty <= ty1; ty += 1) {
        const row = ty * lazy.tilesX;
        for (let tx = tx0; tx <= tx1; tx += 1) {
          const idx = row + tx;
          if (lazy.copiedTiles[idx] === 0 && lazy.dirtyTiles[idx] === 0 && toCopy[idx] === 0) {
            toCopy[idx] = 1;
            needCopy = true;
          }
        }
      }
    }

    if (needCopy) {
      this.blitLazyBackupTiles(source, backup, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, toCopy, 1);
      for (let i = 0; i < toCopy.length; i += 1) {
        if (toCopy[i] === 1) lazy.copiedTiles[i] = 1;
      }
    }
  }

  private materializeLazyBackup(backupId: string): void {
    const lazy = this.lazyLayerBackups?.get(backupId);
    if (!lazy) return;
    this.lazyLayerBackups.delete(backupId);
    const source = lazy.kind === 'mask' ? this.resources.getMask(lazy.sourceId) : this.resources.getTexture(lazy.sourceId);
    const backup = this.resources.getTexture(backupId);
    if (!source || !backup) return;
    let hadUncopied = false;
    for (let i = 0; i < lazy.copiedTiles.length; i += 1) {
      if (lazy.copiedTiles[i] === 0) {
        hadUncopied = true;
        break;
      }
    }
    if (!hadUncopied) return;
    this.blitLazyBackupTiles(source, backup, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.copiedTiles, 0);
    lazy.copiedTiles.fill(1);
    this.sourceRevisions?.set(backupId, (this.sourceRevisions.get(backupId) ?? 0) + 1);
  }

  private materializeLazyBackupsForSource(layerId: string, kind?: DrawableKind): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) return;
    for (const [backupId, lazy] of [...this.lazyLayerBackups.entries()]) {
      if (lazy.sourceId === layerId && (kind === undefined || lazy.kind === kind)) {
        this.materializeLazyBackup(backupId);
      }
    }
  }

  private materializeAllLazyBackups(): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) return;
    for (const backupId of [...this.lazyLayerBackups.keys()]) {
      this.materializeLazyBackup(backupId);
    }
  }
}
