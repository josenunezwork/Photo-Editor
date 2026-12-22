import { colorManagementGLSL } from '@/engine/shaders/common';
import { bilinearGLSL } from './shared';

// Spread: displace each pixel by a random 2D offset within a per-axis radius (GIMP Noise >
// Spread). Uses the same hash12 as the point-op noise path (seeded via uSeed for per-instance
// variety, following the SEED_INJECTED_OPS convention) to draw a uniform [-1,1] offset on each
// axis, then samples the source at the clamped offset position so edges stay in-bounds.
export const spreadFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmountX;
uniform float uAmountY;
uniform float uSeed;
out vec4 outColor;
${bilinearGLSL}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.017);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec2 px = vUv * uResolution;
  float rx = hash12(px) * 2.0 - 1.0;
  float ry = hash12(px + vec2(37.0, 17.0)) * 2.0 - 1.0;
  vec2 offset = vec2(rx * uAmountX, ry * uAmountY);
  vec2 uv = clamp(vUv + offset / uResolution, vec2(0.0), vec2(1.0));
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const filmGrainFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uGlOrigin;
uniform float uIntensity;
uniform float uSize;
uniform float uSeed;
uniform int uMono;
uniform int uEven;
out vec4 outColor;
${colorManagementGLSL}
float grainHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// The hash above has multipliers with two decimals, so on whole numbers it repeats within 100 cells and close to it
// every few: a visible lattice. This one is Spread's.
float evenHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.017);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec2 cell = floor((uGlOrigin + gl_FragCoord.xy) / max(0.001, uSize));
  vec2 gp = cell + vec2(uSeed);
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  float w = uIntensity * (1.0 - abs(luma * 2.0 - 1.0) * 0.5);
  vec3 grain = uEven == 1
    ? (uMono == 1 ? vec3(evenHash(cell)) : vec3(evenHash(cell), evenHash(cell + vec2(37.0, 17.0)), evenHash(cell + vec2(59.0, 83.0))))
    : (uMono == 1 ? vec3(grainHash(gp)) : vec3(grainHash(gp), grainHash(gp + 11.0), grainHash(gp + 23.0)));
  vec3 o = p + (grain - 0.5) * w;
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

export const cloudsFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uScale;
uniform float uDetail;
uniform float uAmount;
uniform float uSeed;
uniform vec3 uColor1;
uniform vec3 uColor2;
out vec4 outColor;
${colorManagementGLSL}
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
void main() {
  vec4 src = texture(uSource, vUv);
  float ar = uResolution.x / max(1.0, uResolution.y);
  vec2 p = vec2(vUv.x * ar, vUv.y) * uScale + vec2(uSeed);
  float v = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  int octaves = int(clamp(uDetail, 1.0, 8.0));
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    v += amp * valueNoise(p);
    norm += amp;
    p *= 2.0;
    amp *= 0.5;
  }
  v = norm > 0.0 ? v / norm : v;
  vec3 cloud = mix(srgb_to_linear(clamp(uColor1, 0.0, 1.0)), srgb_to_linear(clamp(uColor2, 0.0, 1.0)), clamp(v, 0.0, 1.0));
  vec3 outc = mix(src.rgb, cloud, clamp(uAmount, 0.0, 1.0));
  outColor = vec4(outc, src.a);
}`;
