/** GPU side of the edge-safe detail rule; the rule, its constants and its CPU twin are in `@/engine/ops/edgeSafeDetail`. */
import {
  CLARITY_CORE, CLARITY_EPS, CLARITY_GAIN, CLARITY_MARGIN_ABS, CLARITY_MARGIN_REL,
  EDGE_SAFE_CALM_RAMP, EDGE_SAFE_CORE, EDGE_SAFE_GAIN, EDGE_SAFE_MARGIN_ABS, EDGE_SAFE_MARGIN_CAP, EDGE_SAFE_MARGIN_REL, EDGE_SAFE_ROLLOFF,
} from '@/engine/ops/edgeSafeDetail';

const f = (value: number): string => value.toFixed(6);

/** Oklab lightness of linear RGB; shared by the pack pass and the detail pass. */
const oklabLightnessGLSL = `
float es_cbrt(float x) { return sign(x) * pow(abs(x), 1.0 / 3.0); }
vec3 es_lms(vec3 c) {
  return vec3(
    es_cbrt(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929))),
    es_cbrt(dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566))),
    es_cbrt(dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005))));
}
float es_lightness(vec3 c) { return dot(es_lms(c), vec3(0.2104542553, 0.7936177850, -0.0040720468)); }
`;

/**
 * GLSL twin of `edgeSafeDetailLinear` (`@/engine/ops/edgeSafeDetail`) plus the neighbourhood read. Needs `uBase`
 * (straight-alpha linear RGB) declared before it. `edgeSafeNeighbourRange` returns the 3x3 lightness min/max with edge
 * texels repeated.
 */
export const edgeSafeDetailGLSL = `
${oklabLightnessGLSL}
vec2 edgeSafeNeighbourRange(vec2 uv, float centreL) {
  ivec2 size = textureSize(uBase, 0);
  ivec2 p = clamp(ivec2(floor(uv * vec2(size))), ivec2(0), size - 1);
  vec2 range = vec2(centreL);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec4 n = texelFetch(uBase, clamp(p + ivec2(dx, dy), ivec2(0), size - 1), 0);
      if (n.a <= 0.0) continue;
      float nl = es_lightness(n.rgb);
      range = vec2(min(range.x, nl), max(range.y, nl));
    }
  }
  return range;
}
float es_rollOff(float l, float u) {
  float room = max(1e-4, u >= 0.0 ? 1.0 - l : l) * ${f(EDGE_SAFE_ROLLOFF)};
  // tanh is clamped: some drivers return NaN for large arguments.
  float k = tanh(min(abs(u) / room, 10.0));
  return u >= 0.0 ? l + room * k : l - room * k;
}
vec3 edgeSafeDetail(vec3 base, float baseL, vec2 range, float amount, float threshold, bool clarity, float calm) {
  vec3 lms = es_lms(base);
  float l = dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468));
  float d = l - baseL;
  float target;
  if (clarity) {
    float weight = (d * d) / (d * d + ${f(CLARITY_CORE)} * ${f(CLARITY_CORE)});
    float mid = 1.0 - abs(clamp(l, 0.0, 1.0) * 2.0 - 1.0);
    float margin = ${f(CLARITY_MARGIN_REL)} * (range.y - range.x) + ${f(CLARITY_MARGIN_ABS)};
    target = l + amount * (amount >= 0.0 ? ${f(CLARITY_GAIN)} : 1.0) * (0.5 + 0.5 * mid) * d * weight;
    if (target > range.y) target = range.y + margin * tanh(min((target - range.y) / margin, 10.0));
    else if (target < range.x) target = range.x - margin * tanh(min((range.x - target) / margin, 10.0));
  } else {
    float weight = amount > 0.0 ? (d * d) / (d * d + ${f(EDGE_SAFE_CORE)} * ${f(EDGE_SAFE_CORE)}) : 1.0;
    if (amount > 0.0 && calm > 0.0) weight *= smoothstep(calm, ${f(EDGE_SAFE_CALM_RAMP)} * calm, range.y - range.x);
    if (threshold > 0.0 && abs(d) < threshold) weight = 0.0;
    float margin = min(${f(EDGE_SAFE_MARGIN_CAP)}, ${f(EDGE_SAFE_MARGIN_REL)} * (range.y - range.x) + ${f(EDGE_SAFE_MARGIN_ABS)});
    target = clamp(l + amount * ${f(EDGE_SAFE_GAIN)} * d * weight, range.x - margin, range.y + margin);
  }
  // Back to linear RGB with a and b kept, as a change to the pixel (see edgeSafeDetailLinear): M⁻¹ · ((c + δ)³ − c³).
  float delta = max(0.0, es_rollOff(l, target - l)) - l;
  vec3 dc = delta * (3.0 * lms * lms + 3.0 * lms * delta + delta * delta);
  vec3 o = base + vec3(
    dot(dc, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(dc, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(dc, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
  float ceiling = max(1.0, max(base.r, max(base.g, base.b)));
  float floorV = min(0.0, min(base.r, min(base.g, base.b)));
  vec3 tHi = mix(vec3(0.0), (o - ceiling) / max(o - base, vec3(1e-6)), greaterThan(o, vec3(ceiling)));
  vec3 tLo = mix(vec3(0.0), (floorV - o) / max(base - o, vec3(1e-6)), lessThan(o, vec3(floorV)));
  vec3 tc = max(tHi, tLo);
  return mix(o, base, clamp(max(tc.r, max(tc.g, tc.b)), 0.0, 1.0));
}
`;

/**
 * Sharpen (uClarity 0: uBlurred is the Gaussian blur of the layer) and Clarity (uClarity 1: uBlurred holds the
 * guided filter's blurred coefficients a, b, so the base lightness is a * L + b).
 */
export const edgeSafeDetailFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBlurred;
uniform float uAmount;
uniform float uThreshold;
uniform float uClarity;
uniform float uCalm;
out vec4 outColor;
${edgeSafeDetailGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec4 blurred = texture(uBlurred, vUv);
  float l = es_lightness(base.rgb);
  bool clarity = uClarity > 0.5;
  float baseL = clarity ? blurred.r * l + blurred.g : es_lightness(blurred.rgb);
  vec2 range = edgeSafeNeighbourRange(vUv, l);
  outColor = vec4(edgeSafeDetail(base.rgb, baseL, range, uAmount, uThreshold, clarity, uCalm), base.a);
}`;

/** Guided filter, step 1: lightness and its square; alpha stays, so the blur that follows averages opaque pixels only. */
export const edgeSafeGuidePackFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
out vec4 outColor;
${oklabLightnessGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  float l = es_lightness(base.rgb);
  outColor = vec4(l, l * l, 0.0, base.a);
}`;

/** Guided filter, step 2: from the blurred lightness and square, the per-window coefficients a and b (blurred next). */
export const edgeSafeGuideCoefficientsFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uMoments;
out vec4 outColor;
void main() {
  vec2 m = texture(uMoments, vUv).rg;
  float variance = max(m.g - m.r * m.r, 0.0);
  float a = variance / (variance + ${f(CLARITY_EPS)});
  outColor = vec4(a, m.r - a * m.r, 0.0, texture(uBase, vUv).a);
}`;
