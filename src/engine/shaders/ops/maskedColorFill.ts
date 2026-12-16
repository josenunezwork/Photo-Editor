import { colorManagementGLSL } from '@/engine/shaders/common';

/**
 * Masked background replacement with linear-light foreground edge colour decontamination.
 *
 * `uMask` carries background coverage `m` in `[0, 1]` (`0` = interior subject, `1` = exterior
 * background, `0 < m < 1` = semi-transparent hair/soft edge or grounded product contact shadow).
 *
 * For solid fills (`uTransparent == 0`), `Compositor` mixes `base` and `adjusted` by `m`:
 *   `out = (1 - m) * src + m * adjusted`.
 * Outputting `adjusted.rgb = fillLinear + ((1 - m) / m) * (hatFgLinear - srcLinear)` makes the
 * composited pixel equal `(1 - m) * hatFgLinear + m * fillLinear` while keeping `m == 0` bit-exact
 * and `m == 1` equal to `fillLinear`, satisfying the stage-mix and complement proofs without a
 * special compositor path.
 *
 * `uGroundShadow` marks a mask that carries a shadow read from the photo's floor, where `1 - m` is light lost. Fills saved
 * before it existed lack the setting and draw as they did.
 *
 * For transparent fills (`uTransparent == 1`), `Compositor` sets `uPrecomposedMask = 1` so this
 * pass outputs straight-alpha `vec4(hatFgLinear, src.a * (1 - m * uOpacity))` directly: exact
 * `src` at `m == 0`, decontaminated straight-alpha edge at `0 < m < 1`, and `vec4(0.0)` at `m == 1`.
 */
let maskedColorFillSource: string | null = null;

/**
 * The fragment source, built on first use. Rollup places this module in a chunk that the engine chunk
 * and the engine chunk's own importers share, so a top-level read of `colorManagementGLSL` could run
 * before the engine chunk finishes evaluating (a temporal-dead-zone error on a cold lazy load).
 */
export function maskedColorFillFragmentShader(): string {
  maskedColorFillSource ??= buildMaskedColorFillFragmentShader();
  return maskedColorFillSource;
}

function buildMaskedColorFillFragmentShader(): string {
  return `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uMask;
uniform vec2 uTexelSize;
uniform float uSearchRadius;
uniform vec3 uColor;
uniform float uOpacity;
uniform int uTransparent;
uniform int uGroundShadow;
out vec4 outColor;

${colorManagementGLSL}

void main() {
  vec4 src = texture(uSource, vUv);
  float m = clamp(texture(uMask, vUv).r, 0.0, 1.0);
  if (m <= 0.0005) {
    outColor = src;
    return;
  }

  vec3 fillLin = srgb_to_linear(clamp(uColor, 0.0, 1.0));
  // Transparent cutout pixels carry straight-alpha foreground; composite the solid backdrop behind
  // them in linear light (Porter-Duff source-over) so alpha=0 corners never leak garbage RGB fringes.
  if (uTransparent == 0 && src.a < 0.9995) {
    float bgA = clamp(uOpacity, 0.0, 1.0);
    float outA = src.a + bgA * (1.0 - src.a);
    vec3 premul = clamp(src.rgb, 0.0, 1.0) * src.a + fillLin * bgA * (1.0 - src.a);
    vec3 outRgb = outA > 0.0001 ? premul / outA : vec3(0.0);
    outColor = vec4(clamp(outRgb, vec3(0.0), vec3(1.0)), outA);
    return;
  }
  if (m >= 0.9995) {
    if (uTransparent == 1) {
      outColor = (uOpacity >= 0.9999) ? vec4(0.0) : vec4(src.rgb, src.a * (1.0 - uOpacity));
      return;
    }
    vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
    vec3 o = mix(p, uColor, uOpacity);
    outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
    return;
  }

  float alpha = 1.0 - m;
  vec3 cSrc = clamp(src.rgb, 0.0, 1.0);

  // Sample local exterior background (m >= 0.94) and interior subject (m <= 0.06) across 3 concentric
  // 12-direction rings to unmix background colour spill from semi-transparent hair and soft edges.
  vec3 bgSum = vec3(0.0);
  float bgW = 0.0;
  vec3 fgSum = vec3(0.0);
  float fgW = 0.0;
  // The least light per share of background around this pixel: in a shadow that is the old floor's colour.
  vec3 floorLin = vec3(1.0);
  float floorLuma = 1e3;
  const float TWO_PI = 6.28318530718;
  for (int ring = 1; ring <= 3; ring++) {
    float frac = float(ring) / 3.0;
    float dist = max(1.5, uSearchRadius * frac);
    float ringW = 1.35 - 0.3 * frac;
    float phase = float(ring) * 0.2617993878;
    for (int dir = 0; dir < 12; dir++) {
      float ang = phase + TWO_PI * float(dir) / 12.0;
      vec2 uv = clamp(vUv + vec2(cos(ang), sin(ang)) * dist * uTexelSize, vec2(0.0), vec2(1.0));
      float nm = texture(uMask, uv).r;
      if (nm >= 0.96) {
        vec3 s = clamp(texture(uSource, uv).rgb, 0.0, 1.0);
        bgSum += s * ringW;
        bgW += ringW;
      } else if (nm <= 0.04) {
        vec3 s = clamp(texture(uSource, uv).rgb, 0.0, 1.0);
        fgSum += s * ringW;
        fgW += ringW;
      }
      if (uGroundShadow == 1 && nm > 0.15 && nm < 0.96) {
        vec3 s = clamp(texture(uSource, uv).rgb, 0.0, 1.0) / nm;
        float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
        if (luma < floorLuma) { floorLuma = luma; floorLin = s; }
      }
    }
  }

  vec3 hatFg = cSrc;
  if (bgW > 0.0) {
    vec3 bgLin = bgSum / bgW;
    vec3 unmixed = clamp((cSrc - m * bgLin) / max(alpha, 0.12), 0.0, 1.0);
    if (fgW > 0.0) {
      vec3 fgLin = fgSum / fgW;
      // Check whether this semi-transparent pixel is a neutral contact shadow on the backdrop rather
      // than a colour-contaminated subject edge: a shadow darkens bgLin neutrally and stays far from fgLin.
      float bgLuma = dot(bgLin, vec3(0.2126, 0.7152, 0.0722));
      float srcLuma = dot(cSrc, vec3(0.2126, 0.7152, 0.0722));
      vec3 bgChroma = bgLin / max(bgLuma, 0.01);
      vec3 srcChroma = cSrc / max(srcLuma, 0.01);
      bool neutralShadow = bgLuma > 0.12 && srcLuma < bgLuma * 0.96
        && length(srcChroma - bgChroma) < 0.22 && length(unmixed) < 0.14;
      if (neutralShadow) {
        hatFg = unmixed;
      } else {
        // Thin wisps (alpha < 0.35) lean smoothly on local interior hair/subject colour so dividing by
        // small alpha never amplifies JPEG/sensor noise into opposite-hue fringes.
        float trustUnmix = smoothstep(0.08, 0.42, alpha);
        vec3 blended = mix(fgLin, unmixed, trustUnmix);
        vec3 lo = min(fgLin, cSrc) * 0.45;
        vec3 hi = min(vec3(1.0), max(fgLin, cSrc) * 1.18 + vec3(0.02));
        hatFg = clamp(blended, lo, hi);
        // Suppress residual chromatic wall spill along the background's non-neutral colour axis.
        vec3 bgExcess = max(vec3(0.0), bgLin - vec3(min(bgLin.r, min(bgLin.g, bgLin.b))));
        float bgSat = length(bgExcess);
        if (bgSat > 0.025) {
          vec3 spillAxis = bgExcess / bgSat;
          float spillProj = dot(hatFg - fgLin, spillAxis);
          if (spillProj > 0.0) {
            hatFg = clamp(hatFg - spillAxis * spillProj * smoothstep(0.95, 0.20, alpha), vec3(0.0), vec3(1.0));
          }
        }
      }
    } else {
      hatFg = unmixed;
    }
  }
  if (uGroundShadow == 1 && (bgW > 0.0 || floorLuma < 1.5)) {
    // Inside a wide shadow no plain background is near enough to sample, and keeping the source there would lay the old
    // floor's colour over the new one.
    vec3 ground = bgW > 0.0 ? bgSum / bgW : floorLin;
    vec3 unexplained = max(cSrc - m * ground, vec3(0.0));
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    if (fgW > 0.0 && bgW == 0.0) hatFg = clamp(unexplained / max(alpha, 0.12), 0.0, 1.0);
    // The mask follows the shadow closely, not exactly: a little light over is floor still. Far more is product, or
    // something soft such as hair.
    if (fgW == 0.0 || bgW == 0.0) hatFg *= smoothstep(0.12, 0.35, dot(unexplained, LUMA) / max(dot(ground, LUMA), 0.02));
  }

  if (uTransparent == 1) {
    vec3 rgbOut = mix(cSrc, hatFg, uOpacity);
    outColor = vec4(rgbOut, src.a * (1.0 - m * uOpacity));
    return;
  }

  // The fill keeps the same faded colour on both sides of the opaque-mask threshold.
  // Only the edge decontamination correction scales with opacity here.
  vec3 srcSrgb = linear_to_srgb(cSrc);
  vec3 fadedPlain = srgb_to_linear(clamp(mix(srcSrgb, uColor, uOpacity), 0.0, 1.0));
  vec3 adjustedLin = fadedPlain + (uOpacity * alpha / max(m, 0.025)) * (hatFg - cSrc);
  outColor = vec4(clamp(adjustedLin, vec3(-8.0), vec3(8.0)), src.a);
}
`;
}
