/**
 * GLSL for the programs the Compositor itself links: upload conversion, texture copies,
 * layer blending, presentation, and the paint and resample passes. Effect shaders live
 * under `shaders/ops`; the lazily loaded GPU dab evaluator keeps its own in `gpuPaint.ts`.
 */
import { layerRimGLSL } from './layerRim';
import { blendModeGLSL, paintBlendGLSL, paintedUnderGLSL } from './shaders/blend';
import {
  blendIfGLSL,
  blendIfUniformsGLSL,
  colorManagementGLSL,
  premultipliedMixGLSL,
  utilityGLSL,
} from './shaders/common';
import { bilinearGLSL } from './shaders/ops/shared';

export const convertFragmentShader = `#version 300 es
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

export const copyFragmentShader = `#version 300 es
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
//
// Orientation: the grid is built on the CPU top-down (row 0 is the image top,
// +y points down) and uploaded without a flip, but layer textures are stored
// bottom-up (vUv.y = 0 is the image bottom; see convertFragmentShader). The grid
// is therefore read at the flipped row and its y offset negated; without that,
// a dab warps the rows mirrored about the horizontal centre line. A texel with
// no displacement is copied exactly, so the warp leaves everything outside the
// field's footprint bit-identical and Liquify history can keep only the tiles
// that footprint covers (`liquifyFieldPixelBounds`).
export const warpFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uDisplacement;
uniform vec2 uGridSize;
uniform int uKeepAlpha;
out vec4 outColor;

${bilinearGLSL}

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
  vec2 offset = sampleDisplacement(vec2(vUv.x, 1.0 - vUv.y));
  vec4 dst = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);
  if (offset == vec2(0.0) || (uKeepAlpha == 1 && dst.a <= 0.0)) {
    outColor = dst;
    return;
  }
  vec2 uv = clamp(vUv + vec2(offset.x, -offset.y) / uGridSize, vec2(0.0), vec2(1.0));
  // Premultiplied bilinear sampling keeps transparent neighbors' hidden RGB from bleeding into edges.
  vec4 moved = sampleBilinear(uSource, uv, vec2(1.0) / vec2(textureSize(uSource, 0)));
  outColor = uKeepAlpha == 1 ? (moved.a > 0.0 ? vec4(moved.rgb, dst.a) : dst) : moved;
}
`;

export const flipFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform int uFlipH;
uniform int uFlipV;
/** Left, bottom, right and top of the part that mirrors about its own middle; the rest is copied as it is. */
uniform vec4 uWithin;
out vec4 outColor;

void main() {
  vec2 uv = vUv;
  if (all(greaterThan(uv, uWithin.xy)) && all(lessThan(uv, uWithin.zw))) {
    if (uFlipH == 1) uv.x = uWithin.x + uWithin.z - uv.x;
    if (uFlipV == 1) uv.y = uWithin.y + uWithin.w - uv.y;
  }
  outColor = texture(uSource, uv);
}
`;

export const rotateFragmentShader = `#version 300 es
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
export const blendCompositeFragmentShader = `#version 300 es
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
uniform int uPremultiplied;
// 1: uLayer is as large as the photo. 2: it holds the part of it that begins at uLayerOffset (GL pixels), clear beyond.
uniform int uLayerIsDocument;
// 0: the layer's own box cuts whole pixels, or 1: its rim fades, 2: it fills every pixel its rim crosses.
uniform int uRim;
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
${layerRimGLSL}
vec2 rotatePoint(vec2 p, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void main() {
  // By pixel, not by vUv: the backdrop is as large as the target, which may be a part of the photo vUv counts over.
  vec4 base = texelFetch(uBase, ivec2(gl_FragCoord.xy), 0);
  vec2 docPx = vec2(vUv.x * uDocumentSize.x, (1.0 - vUv.y) * uDocumentSize.y);
  vec2 layerUv;
  float rim = 1.0;

  if (uLayerIsDocument != 0) {
    layerUv = vUv;
    // A finished clipping run fades by its base's rim.
    if (uRim == 1) rim = layer_rim(vUv);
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

    if (uRim != 0) {
      rim = layer_rim(vUv);
      if (uRim == 2) rim = ceil(rim);
      // A pixel the edge crosses may have its centre outside: it shows the layer's last row or column.
      layerPx = clamp(layerPx, vec2(0.0), uLayerSize);
    } else if (layerPx.x < 0.0 || layerPx.y < 0.0 || layerPx.x >= uLayerSize.x || layerPx.y >= uLayerSize.y) {
      rim = 0.0;
    }

    if (rim == 0.0) {
      outColor = base;
      return;
    }

    layerUv = vec2(layerPx.x / uLayerSize.x, 1.0 - layerPx.y / uLayerSize.y);
  }

  vec4 layer;
  if (uLayerIsDocument == 2) {
    ivec2 at = ivec2(gl_FragCoord.xy) - ivec2(uLayerOffset);
    layer = all(greaterThanEqual(at, ivec2(0))) && all(lessThan(at, textureSize(uLayer, 0))) ? texelFetch(uLayer, at, 0) : vec4(0.0);
  } else {
    layer = texture(uLayer, layerUv);
  }
  if (uPremultiplied == 1 && layer.a > 0.0) layer.rgb /= layer.a;
  float mask = (uHasMask == 1) ? texture(uMask, layerUv).r : 1.0;
  // 2: the clip base holds the same part of the photo as the target.
  float clipBase = (uHasClipBase == 2) ? texelFetch(uClipBase, ivec2(gl_FragCoord.xy), 0).a : (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;
  // Blend If changes COVERAGE, never colour, so it folds into the same term as opacity/mask/clip
  // base. That is what makes every blend mode honour it — including the structural modes (erase,
  // merge, split, anti-erase, colour erase) that return before the ordinary blend path.
  // Where base.a is 0 the backdrop colour is undefined and reads as black; inert under the default.
  float blendIf = blend_if_factor(uHasBlendIf, uBlendIfChannel, uBlendIfThis, uBlendIfUnder, layer.rgb, base.rgb);
  outColor = blend_rgba(
    base,
    layer,
    clamp(uOpacity * mask * clipBase * blendIf * rim, 0.0, 1.0),
    uFIndex,
    uBlendSpace,
    uCompositeAtop,
    uLegacyComposite,
    uClampBlend,
    docPx
  );
}
`;

export const applyMaskFragmentShader = `#version 300 es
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

export const presentFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uAccumulator;
uniform vec2 uCanvasSize;
uniform vec2 uDocumentSize;
uniform vec2 uPan;
uniform float uZoom;
uniform float uDevicePixelRatio;
// How many texels of the document one screen pixel covers.
uniform vec2 uFootprint;
// 1 when uAccumulator is read by photo pixel and these end within a screen pixel, see crispPan.ts.
uniform int uPixelsMeet;
// 1 when uAccumulator holds a premultiplied linear-light pyramid level; 0 on the exact base texture.
uniform int uAccumulatorPremul;
uniform vec3 uBackdropSrgb;
uniform sampler2D uInspectMask;
uniform int uMaskView;
uniform vec3 uMaskTint;
uniform mat3 uDocumentToMask;
uniform vec2 uMaskSize;
// Channel view (IMP51). 0 = ordinary composite, 1 = one colour channel as grey, 2 = a colour subset
// with the hidden components zeroed, 3 = alpha as grey. Purely a VIEW: the accumulator, the
// readback, the histogram, and every export are untouched.
uniform int uChannelMode;
uniform vec3 uChannelMask;
// Only for a picture laid over the canvas (screenPresent.ts); the canvas itself never sets it. 1: clear outside the
// picture and where it is clear (premultiplied), so the canvas beneath shows. 2: clear outside the picture, drawn inside
// exactly as the canvas draws a photo.
uniform int uKeepAlpha;
out vec4 outColor;

${colorManagementGLSL}
${utilityGLSL}

// The canvas averages half-float texels; a picture laid over it is read from 8-bit sRGB at full precision. In a smooth
// ramp the average of two neighbouring levels lies halfway between them, so that rounding decides the level shown.
vec4 asCanvasStores(vec4 texel) {
  return vec4(unpackHalf2x16(packHalf2x16(texel.rg)), unpackHalf2x16(packHalf2x16(texel.ba)));
}

// Zoomed out, a screen pixel shows the average of everything beneath it, and so does one in which photo pixels meet;
// otherwise the texture's own filter applies.
vec4 documentColor(vec2 uv) {
  if (uPixelsMeet == 0 && uFootprint.x <= 1.0 && uFootprint.y <= 1.0) {
    vec4 sampled = texture(uAccumulator, uv);
    if (uAccumulatorPremul == 1) {
      return sampled.a > 0.0 ? vec4(sampled.rgb / sampled.a, sampled.a) : vec4(0.0);
    }
    return sampled;
  }
  ivec2 last = textureSize(uAccumulator, 0) - 1;
  vec2 centre = uv * vec2(last + 1);
  // Barely zoomed out, a full-width average looks softer than the photo, so it starts narrower.
  vec2 reach = (uPixelsMeet == 1 ? uFootprint : max(uFootprint * mix(vec2(0.8), vec2(1.0), clamp((uFootprint - 1.5) / 1.5, 0.0, 1.0)), vec2(1.0))) * 0.5;
  ivec2 from = max(ivec2(floor(centre - reach)), ivec2(0));
  ivec2 to = min(ivec2(ceil(centre + reach)) - 1, last);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int y = from.y; y <= to.y; y++) {
    float rows = min(centre.y + reach.y, float(y + 1)) - max(centre.y - reach.y, float(y));
    for (int x = from.x; x <= to.x; x++) {
      float weight = rows * (min(centre.x + reach.x, float(x + 1)) - max(centre.x - reach.x, float(x)));
      vec4 texel = texelFetch(uAccumulator, ivec2(x, y), 0);
      if (uAccumulatorPremul == 1) {
        sum += texel * weight;
      } else {
        if (uKeepAlpha != 0) texel = asCanvasStores(texel);
        texel = clamp(texel, 0.0, 1.0);
        sum += vec4(texel.rgb * texel.a, texel.a) * weight;
      }
      total += weight;
    }
  }
  return sum.a > 0.0 ? vec4(sum.rgb / sum.a, sum.a / total) : vec4(0.0);
}

// Where a point of the photo lies in the inspected mask, in mask pixels from its top left. Quick Mask shows the selection,
// which lies on the photo pixel by pixel.
vec2 maskPoint(vec2 at) {
  if (uMaskView == 3) return at;
  vec3 mapped = uDocumentToMask * vec3(at, 1.0);
  return mapped.z > 0.0 ? mapped.xy / mapped.z : vec2(-1.0);
}

// How much the inspected mask lets through under one screen pixel. Zoomed out that is the average of all that lies there,
// as it is for the photo (documentColor); a single read drew every edge in steps. Outside its own rectangle a mask hides.
// A mask's rows run from the bottom, a selection's from the top. quickMaskOverlay.ts takes the same sum during a stroke.
float inspectedCoverage(vec2 at) {
  bool selection = uMaskView == 3;
  if (selection && uMaskSize.x < 1.0) return 0.0;
  float side = 0.5 / (uZoom * uDevicePixelRatio);
  // Cut off at the photo's border, but never to less than one of its pixels.
  vec2 low = clamp(at - side, vec2(0.0), uDocumentSize - 1.0), high = clamp(at + side, vec2(1.0), uDocumentSize), middle = 0.5 * (low + high);
  vec2 across = maskPoint(vec2(high.x, middle.y)) - maskPoint(vec2(low.x, middle.y));
  vec2 down = maskPoint(vec2(middle.x, high.y)) - maskPoint(vec2(middle.x, low.y));
  vec2 span = vec2(length(vec2(across.x, down.x)), length(vec2(across.y, down.y)));
  if (max(span.x, span.y) < 1.01) {
    vec2 px = maskPoint(at);
    if (any(lessThan(px, vec2(0.0))) || any(greaterThanEqual(px, uMaskSize))) return 0.0;
    if (selection) return clamp(texelFetch(uInspectMask, ivec2(px), 0).r, 0.0, 1.0);
    return texture(uInspectMask, vec2(px.x / uMaskSize.x, 1.0 - px.y / uMaskSize.y)).r;
  }
  ivec2 size = textureSize(uInspectMask, 0);
  vec2 texels = vec2(size) / uMaskSize, centre = maskPoint(middle) * texels, reach = 0.5 * max(span * texels, vec2(1.0));
  ivec2 from = ivec2(floor(centre - reach)), to = ivec2(ceil(centre + reach)) - 1;
  int stride = max(1, int(ceil(max(reach.x, reach.y) / (selection ? 2.5 : 4.0) - 0.01)));
  float sum = 0.0;
  float total = 0.0;
  for (int y = from.y; y <= to.y; y += stride) {
    float rows = min(centre.y + reach.y, float(y + 1)) - max(centre.y - reach.y, float(y));
    for (int x = from.x; x <= to.x; x += stride) {
      float weight = rows * (min(centre.x + reach.x, float(x + 1)) - max(centre.x - reach.x, float(x)));
      total += weight;
      if (x < 0 || y < 0 || x >= size.x || y >= size.y) continue;
      sum += clamp(texelFetch(uInspectMask, ivec2(x, selection ? y : size.y - 1 - y), 0).r, 0.0, 1.0) * weight;
    }
  }
  return sum / total;
}

void main() {
  vec2 screenPx = vec2(gl_FragCoord.x, uCanvasSize.y * uDevicePixelRatio - gl_FragCoord.y) / uDevicePixelRatio;
  vec2 imagePx = (screenPx - uPan) / uZoom;

  if (imagePx.x < 0.0 || imagePx.y < 0.0 || imagePx.x >= uDocumentSize.x || imagePx.y >= uDocumentSize.y) {
    outColor = uKeepAlpha != 0 ? vec4(0.0) : vec4(uBackdropSrgb, 1.0);
    return;
  }

  vec2 imageUv = vec2(imagePx.x / uDocumentSize.x, 1.0 - imagePx.y / uDocumentSize.y);
  vec4 linearColor = documentColor(imageUv);
  if (uKeepAlpha == 1) {
    float alpha = clamp(linearColor.a, 0.0, 1.0);
    outColor = vec4(linear_to_srgb(clamp(linearColor.rgb, 0.0, 1.0)) * alpha, alpha);
    return;
  }

  if (uMaskView == 1 || uMaskView == 2) {
    float coverage = inspectedCoverage(imagePx);
    if (uMaskView == 1) { outColor = vec4(vec3(coverage), 1.0); return; }
    vec3 checkerLinear = srgb_to_linear(checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio));
    vec3 display = linear_to_srgb(mix(checkerLinear, clamp(linearColor.rgb, 0.0, 1.0), clamp(linearColor.a, 0.0, 1.0)));
    outColor = vec4(mix(display, uMaskTint, (1.0 - coverage) * 0.5), 1.0);
    return;
  }

  vec3 display;
  if (uChannelMode != 0) {
    // A channel is inspected in DISPLAY values — the same space the Histogram plots and the same
    // numbers Photoshop shows — so the encode happens before the component is picked. Channels are
    // presented opaque on their own, without the transparency checker, exactly as Photoshop does.
    vec3 srgb = linear_to_srgb(clamp(linearColor.rgb, 0.0, 1.0));

    if (uChannelMode == 3) {
      display = vec3(clamp(linearColor.a, 0.0, 1.0));
    } else if (uChannelMode == 1) {
      display = vec3(dot(srgb, uChannelMask));
    } else {
      display = srgb * uChannelMask;
    }
  } else {
    vec3 checkerSrgb = checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio);
    vec3 checkerLinear = srgb_to_linear(checkerSrgb);
    vec3 compositedLinear = mix(checkerLinear, clamp(linearColor.rgb, 0.0, 1.0), clamp(linearColor.a, 0.0, 1.0));
    display = linear_to_srgb(compositedLinear);
  }

  if (uMaskView == 3) {
    // Quick Mask: the tint at (1 - coverage) * 0.5 over the display colour, as uMaskView == 2 does for a layer mask.
    float coverage = inspectedCoverage(imagePx);
    outColor = vec4(mix(display, uMaskTint, (1.0 - coverage) * 0.5), 1.0);
    return;
  }

  if (uMaskView > 3) {
    // A cut-out being mended: what is taken away stays faintly over the new backdrop (4: uMaskTint, linear) or over
    // clear (5), mixed in linear light. Four taps of the mask, whose first row is the top one, keep its edge smooth.
    vec2 reach = 0.25 / vec2(uZoom * uDevicePixelRatio);
    vec2 at = uZoom >= 1.0 ? floor(imagePx) + 0.5 : imagePx;
    if (uZoom >= 1.0) reach = vec2(0.0);
    float coverage = 0.25 * (texture(uInspectMask, (at + reach) / uMaskSize).r + texture(uInspectMask, (at - reach) / uMaskSize).r
      + texture(uInspectMask, (at + vec2(reach.x, -reach.y)) / uMaskSize).r + texture(uInspectMask, (at + vec2(-reach.x, reach.y)) / uMaskSize).r);
    vec3 behind = uMaskView == 4 ? uMaskTint : srgb_to_linear(checker(screenPx * uDevicePixelRatio, 8.0 * uDevicePixelRatio));
    outColor = vec4(linear_to_srgb(mix(behind, srgb_to_linear(display), mix(0.22, 1.0, coverage))), 1.0);
    return;
  }

  outColor = vec4(display, 1.0);
}
`;

// Repaint the captured, display-referred Before frame only on the left side of
// the document split. The full After frame is presented first; discarded
// fragments therefore leave its pixels untouched. Keeping this snapshot at
// drawing-buffer resolution avoids retaining another document-sized RGBA16F
// target just to support an on-screen comparison affordance.
export const comparisonOverlayFragmentShader = `#version 300 es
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

export const adjustmentMixFragmentShader = [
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
  'uniform int uPrecomposedMask;',
  'uniform int uCutoutColorFill;',
  'uniform int uHasClipBase;',
  blendIfUniformsGLSL,
  'out vec4 outColor;',
  colorManagementGLSL,
  blendIfGLSL,
  premultipliedMixGLSL,
  'void main() {',
  '  vec4 base = texture(uBase, vUv);',
  '  vec4 adjusted = texture(uAdjusted, vUv);',
  '  float mask = (uPrecomposedMask == 1) ? 1.0 : ((uHasMask == 1) ? texture(uMask, vUv).r : 1.0);',
  '  float clipBase = (uHasClipBase == 1) ? texture(uClipBase, vUv).a : 1.0;',
  // An adjustment layer's "This Layer" band tests its own adjusted result and "Underlying Layer"
  // the backdrop it sits on, matching what Photoshop tests for an adjustment layer. This program
  // does not go through blend_rgba, so the factor is folded in here by hand.
  '  float blendIf = blend_if_factor(uHasBlendIf, uBlendIfChannel, uBlendIfThis, uBlendIfUnder, adjusted.rgb, base.rgb);',
  // Mask the completed stack once, in document space. Exact endpoints also retain native
  // negative/HDR values without cancellation from evaluating an unnecessary interpolation.
  '  float coverage = clamp(uOpacity * clipBase * blendIf * mask, 0.0, 1.0);',
  '  if (coverage == 0.0) { outColor = base; return; }',
  '  if (uCutoutColorFill == 1 && base.a < 0.9995) { outColor = adjusted; return; }',
  '  if (coverage == 1.0) { outColor = adjusted; return; }',
  // A straight-alpha mix here would reveal the hidden RGB of whichever operand is more
  // transparent (an alpha-changing effect such as Gradient Map makes them differ), so the
  // fractional case interpolates premultiplied and un-premultiplies once.
  '  outColor = mix_straight_alpha(base, adjusted, coverage);',
  '}',
].join('\n');

export const histogramFragmentShader = [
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

export const paintCoverageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uCoverage;',
  'uniform vec2 uCoverageOrigin;',
  'uniform int uSolidCoverage;',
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
  paintedUnderGLSL,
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
  paintBlendGLSL,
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
  '  ivec2 coveragePx = ivec2(fragPx.x, texSize.y - 1 - fragPx.y) - ivec2(uCoverageOrigin);',
  '  float cov = (uSolidCoverage == 1 ? 1.0 : texelFetch(uCoverage, coveragePx, 0).r) * clamp(uOpacity, 0.0, 1.0);',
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
  '    vec4 under = paintedUnder(dst);',
  '    outColor = srcOver(under, vec4(paintBlend(under, uColor), uColor.a), cov);',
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

export const paintImageFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uPaint;',
  // Integer top-left origin of the uploaded paint sub-rectangle in drawable space.
  'uniform int uPaintOriginX;',
  'uniform int uPaintOriginY;',
  // Bottom-left offset into `uSource` when drawing into a sub-rect scratch target (0 for drawable-sized draws).
  'uniform int uSourceOffsetX;',
  'uniform int uSourceOffsetY;',
  'uniform float uOpacity;',
  'uniform int uMode;',
  'uniform int uKeepAlpha;',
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
  '  ivec2 fragPx = ivec2(gl_FragCoord.xy) + ivec2(uSourceOffsetX, uSourceOffsetY);',
  '  int targetHeight = textureSize(uSource, 0).y;',
  '  vec4 dst = texelFetch(uSource, fragPx, 0);',
  '  ivec2 paintPx = ivec2(fragPx.x - uPaintOriginX, (targetHeight - 1 - fragPx.y) - uPaintOriginY);',
  '  vec4 paint = texelFetch(uPaint, paintPx, 0);',
  '  if (uMode == 3) {',
  '    if (uKeepAlpha == 1) {',
  '      outColor = dst.a > 0.0 && paint.a > 0.0 ? vec4(srgb_to_linear(clamp(paint.rgb, 0.0, 1.0)), dst.a) : dst;',
  '      return;',
  '    }',
  '    outColor = vec4(srgb_to_linear(clamp(paint.rgb, 0.0, 1.0)), paint.a);',
  '  } else if (uMode == 2) {',
  '    float alpha = paint.a * clamp(uOpacity, 0.0, 1.0);',
  '    if (alpha <= 0.0) {',
  '      outColor = dst;',
  '      return;',
  '    }',
  '    float value = mix(dst.r, dot(paint.rgb, vec3(0.2126, 0.7152, 0.0722)), alpha);',
  '    outColor = vec4(vec3(value), 1.0);',
  '  } else if (uMode == 1) {',
  '    float alpha = clamp(uOpacity, 0.0, 1.0);',
  '    if (paint.a * alpha <= 0.0) {',
  '      outColor = dst;',
  '      return;',
  '    }',
  '    vec4 linearPaint = vec4(srgb_to_linear(clamp(paint.rgb, 0.0, 1.0)), paint.a);',
  '    if (uKeepAlpha == 1) {',
  '      outColor = dst.a > 0.0 ? vec4(mix(dst.rgb, linearPaint.rgb, clamp(linearPaint.a * alpha, 0.0, 1.0)), dst.a) : dst;',
  '      return;',
  '    }',
  '    outColor = srcOver(dst, linearPaint, alpha);',
  '  } else {',
  '    float alpha = clamp(uOpacity, 0.0, 1.0);',
  '    if (paint.a * alpha <= 0.0) {',
  '      outColor = dst;',
  '      return;',
  '    }',
  '    if (uKeepAlpha == 1) {',
  '      outColor = dst.a > 0.0 ? vec4(mix(dst.rgb, paint.rgb, clamp(paint.a * alpha, 0.0, 1.0)), dst.a) : dst;',
  '      return;',
  '    }',
  '    outColor = srcOver(dst, paint, alpha);',
  '  }',
  '}',
].join('\n');

/** Replace-only paint path. It has no destination sampler, so attaching the
 * destination texture cannot form an illegal WebGL feedback loop. */
export const replaceImageFragmentShader = [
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

export const resampleFragmentShader = [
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
