/** GPU side of the edge-safe detail rule; the rule, its constants and its CPU twin are in `@/engine/ops/edgeSafeDetail`. */
import { EDGE_SAFE_CORE, EDGE_SAFE_GAIN, EDGE_SAFE_MARGIN } from '@/engine/ops/edgeSafeDetail';

/**
 * GLSL twin of `edgeSafeDetailLinear` (`@/engine/ops/edgeSafeDetail`) plus the neighbourhood read. Needs `uBase` (straight-alpha linear RGB) declared
 * before it. `edgeSafeNeighbourRange` returns the 3x3 lightness min/max with edge texels repeated.
 */
export const edgeSafeDetailGLSL = `
const float ES_CORE = ${EDGE_SAFE_CORE.toFixed(6)};
const float ES_MARGIN = ${EDGE_SAFE_MARGIN.toFixed(6)};
const float ES_GAIN = ${EDGE_SAFE_GAIN.toFixed(6)};
float es_encode(float y) {
  float v = max(y, 0.0);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055;
}
float es_decode(float l) {
  float v = max(l, 0.0);
  return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4);
}
float es_lightness(vec3 rgb) {
  return es_encode(dot(rgb, vec3(0.2126, 0.7152, 0.0722)));
}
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
vec3 edgeSafeDetail(vec3 base, float blurL, vec2 range, float gain, float threshold) {
  float y = max(dot(base, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  float l = es_encode(y);
  float d = l - blurL;
  float weight = gain > 0.0 ? (d * d) / (d * d + ES_CORE * ES_CORE) : 1.0;
  if (threshold > 0.0 && abs(d) < threshold) weight = 0.0;
  float target = clamp(l + gain * ES_GAIN * d * weight, range.x - ES_MARGIN, range.y + ES_MARGIN);
  float limit = max(1.0, max(base.r, max(base.g, base.b)));
  float y2 = min(limit, es_decode(target));
  vec3 o = y > 1e-5 ? base * (y2 / y) : base + vec3(y2 - y);
  float mx = max(o.r, max(o.g, o.b));
  if (mx > limit) o = mix(o, vec3(y2), (mx - limit) / (mx - y2));
  return o;
}
`;

/** Sharpen (uClarity 0) and Clarity (uClarity 1) under the edge-safe rule; reads the blurred texture of the old path. */
export const edgeSafeDetailFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBlurred;
uniform float uAmount;
uniform float uThreshold;
uniform float uClarity;
out vec4 outColor;
${edgeSafeDetailGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  float blurL = es_lightness(texture(uBlurred, vUv).rgb);
  float l = es_lightness(base.rgb);
  float gain = uAmount;
  if (uClarity > 0.5) {
    vec3 c = clamp(base.rgb, 0.0, 1.0);
    float luma = dot(vec3(es_encode(c.r), es_encode(c.g), es_encode(c.b)), vec3(0.2126, 0.7152, 0.0722));
    gain = uAmount * (0.5 + 0.5 * (1.0 - abs(luma * 2.0 - 1.0))) * 2.0;
  }
  vec2 range = edgeSafeNeighbourRange(vUv, l);
  outColor = vec4(edgeSafeDetail(base.rgb, blurL, range, gain, uThreshold), base.a);
}`;
