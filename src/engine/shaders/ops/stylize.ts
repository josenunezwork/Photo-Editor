import { colorManagementGLSL, halfFloatRangeGLSL } from '@/engine/shaders/common';
import { bilinearGLSL } from './shared';

export const solarizeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uThreshold;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 o = mix(p, 1.0 - p, step(vec3(uThreshold), p));
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

export const vignetteFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uGlOrigin;
uniform vec2 uDocSize;
uniform float uAmount;
uniform vec2 uCenter;
uniform vec2 uRadius;
uniform float uMidpoint;
uniform float uRoundness;
uniform float uFeather;
out vec4 outColor;
${halfFloatRangeGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec2 fullSize = max(vec2(1.0), uDocSize);
  vec2 uv = ((uGlOrigin + gl_FragCoord.xy) / fullSize - uCenter) / max(vec2(0.001), uRadius);
  float aspect = fullSize.x / max(1.0, fullSize.y);
  uv.x *= mix(aspect, 1.0, clamp(uRoundness, 0.0, 1.0));
  float d = length(uv) * 1.41421356;
  float inner = uMidpoint;
  float outer = uMidpoint + max(0.001, uFeather);
  float v = 1.0 - smoothstep(inner, outer, d);
  float factor = 1.0 + uAmount * (1.0 - v);
  outColor = vec4(half_range(src.rgb * max(0.0, factor)), src.a);
}`;

// Emboss, Edge Detect, Comic and Sketch on cut-outs: a neighbour under alpha 0 reads as the centre's
// own luma (zero gradient, as `src/lib/pixelOps/normalMap.ts`), so hidden RGB never draws a false
// rim, and alpha-0 pixels pass through untouched. Opaque layers are unchanged.
export const embossFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uAzimuth;
uniform float uElevation;
uniform float uDepth;
out vec4 outColor;
${colorManagementGLSL}
float lumAt(vec2 uv, float centerLum) {
  vec4 s = texture(uSource, uv);
  if (s.a <= 0.000001) return centerLum;
  return dot(linear_to_srgb(clamp(s.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  if (src.a <= 0.000001) { outColor = src; return; }
  float centerLum = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
  float az = radians(uAzimuth);
  vec2 dir = vec2(cos(az), sin(az)) * uTexel * uDepth;
  float g = lumAt(vUv - dir, centerLum) - lumAt(vUv + dir, centerLum);
  float e = 0.5 + g * (0.5 + uElevation / 180.0);
  outColor = vec4(srgb_to_linear(vec3(clamp(e, 0.0, 1.0))), src.a);
}`;

export const edgeDetectFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
float centerLum;
float l(vec2 o) {
  vec4 s = texture(uSource, vUv + o * uTexel);
  if (s.a <= 0.000001) return centerLum;
  return dot(linear_to_srgb(clamp(s.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  if (src.a <= 0.000001) { outColor = src; return; }
  centerLum = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
  float gx = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(-1.0, 0.0)) + l(vec2(-1.0, 1.0)) - l(vec2(1.0, -1.0)) - 2.0 * l(vec2(1.0, 0.0)) - l(vec2(1.0, 1.0));
  float gy = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(0.0, -1.0)) + l(vec2(1.0, -1.0)) - l(vec2(-1.0, 1.0)) - 2.0 * l(vec2(0.0, 1.0)) - l(vec2(1.0, 1.0));
  float mag = clamp(length(vec2(gx, gy)) * uAmount, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(vec3(mag)), src.a);
}`;

export const halftoneFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uDotSize;
uniform float uAngle;
out vec4 outColor;
${colorManagementGLSL}
vec2 rot(vec2 p, float a) {
  float s = sin(a);
  float c = cos(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}
void main() {
  vec4 src = texture(uSource, vUv);
  float luma = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
  vec2 px = vUv * uResolution;
  vec2 rp = rot(px, radians(uAngle));
  vec2 cell = mod(rp, uDotSize) - uDotSize * 0.5;
  float d = length(cell) / (uDotSize * 0.5 + 1e-5);
  float radius = sqrt(clamp(1.0 - luma, 0.0, 1.0));
  float ink = 1.0 - smoothstep(radius - 0.12, radius + 0.12, d);
  outColor = vec4(srgb_to_linear(vec3(1.0 - ink)), src.a);
}`;

export const brightPassFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uThreshold;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  float luma = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));
  // smoothstep needs edge0 < edge1 (GLSL ES 3.00 leaves it undefined otherwise): Threshold 1 is no glow.
  float k = 0.0;
  if (uThreshold < 1.0) k = smoothstep(uThreshold, max(uThreshold + 0.001, min(1.0, uThreshold + 0.25)), luma);
  outColor = vec4(src.rgb * k, src.a);
}`;

export const comicFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uLevels;
uniform float uEdge;
uniform float uSpacing;
out vec4 outColor;
${colorManagementGLSL}
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
// Steps the brightness and keeps each color, so a plain wall stays one hue; the outline starts at a set contrast, so
// skin and grain draw none, and is as wide as the taps lie apart.
vec3 steppedBrightness(vec3 own) {
  vec3 mean = vec3(0.0);
  vec2 slope = vec2(0.0);
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(i % 3), float(i / 3)) - 1.0;
    vec4 s = texture(uSource, vUv + o * uSpacing * uTexel);
    vec3 c = s.a <= 0.000001 ? own : linear_to_srgb(clamp(s.rgb, 0.0, 1.0));
    vec2 w = 2.0 - abs(o);
    mean += c * w.x * w.y;
    slope += dot(c, LUMA) * o * w.yx;
  }
  mean /= 16.0;
  float contrast = length(slope), lum = dot(mean, LUMA);
  float at = lum * uLevels, below = floor(at);
  // A step as soft as the picture is there: grain does not fray it, an outline stays sharp.
  float soft = clamp(contrast / (8.0 * uSpacing) * uLevels, 0.15, 0.5);
  float level = (below + smoothstep(0.5 - soft, 0.5 + soft, at - below)) / uLevels;
  vec3 c = mean * (level / max(lum, 0.001));
  float most = max(c.r, max(c.g, c.b));
  if (most > 1.0) c = level + (c - level) * ((1.0 - level) / (most - level));
  return c * (1.0 - smoothstep(0.3, 0.9, contrast * uEdge));
}
float centerLum;
float lumAt(vec2 o) {
  vec4 s = texture(uSource, vUv + o * uTexel);
  if (s.a <= 0.000001) return centerLum;
  return dot(linear_to_srgb(clamp(s.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  if (src.a <= 0.000001) { outColor = src; return; }
  centerLum = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  if (uSpacing > 0.0) { outColor = vec4(srgb_to_linear(clamp(steppedBrightness(p), 0.0, 1.0)), src.a); return; }
  vec3 q = floor(p * uLevels + 0.5) / uLevels;
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float e = clamp(length(vec2(gx, gy)) * uEdge, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(clamp(q * (1.0 - e), 0.0, 1.0)), src.a);
}`;

export const sketchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uStrength;
out vec4 outColor;
${colorManagementGLSL}
float centerLum;
float lumAt(vec2 o) {
  vec4 s = texture(uSource, vUv + o * uTexel);
  if (s.a <= 0.000001) return centerLum;
  return dot(linear_to_srgb(clamp(s.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  if (src.a <= 0.000001) { outColor = src; return; }
  centerLum = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float ink = smoothstep(0.0, 0.35, length(vec2(gx, gy)) * uStrength);
  outColor = vec4(srgb_to_linear(vec3(1.0 - ink)), src.a);
}`;

export const ditherFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uLevels;
out vec4 outColor;
${colorManagementGLSL}
const float bayer[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec2 cell = mod(floor(vUv * uResolution), 4.0);
  int idx = int(cell.y) * 4 + int(cell.x);
  float threshold = (bayer[idx] + 0.5) / 16.0 - 0.5;
  float steps = max(1.0, uLevels - 1.0);
  vec3 q = floor(p * steps + 0.5 + threshold) / steps;
  outColor = vec4(srgb_to_linear(clamp(q, 0.0, 1.0)), src.a);
}`;

export const lensFlareFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uPos;
uniform float uIntensity;
uniform float uSize;
uniform vec3 uColor;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  float ar = uResolution.x / max(1.0, uResolution.y);
  vec2 P = vec2(vUv.x * ar, vUv.y);
  vec2 F = vec2(uPos.x * ar, uPos.y);
  vec2 C = vec2(0.5 * ar, 0.5);
  float s = max(0.05, uSize);
  vec3 tint = srgb_to_linear(clamp(uColor, 0.0, 1.0));
  float d = length(P - F);
  float core = 0.5 / (1.0 + d * d * 120.0 / (s * s));
  float ring = 0.18 * exp(-pow((d - 0.32 * s) / (0.06 * s), 2.0));
  vec2 axis = C - F;
  vec3 ghosts = vec3(0.0);
  for (int i = 1; i <= 6; i++) {
    float fi = float(i);
    vec2 gp = F + axis * (fi * 0.32);
    float gd = length(P - gp);
    float gs = (0.035 + 0.02 * float(i - (i / 3) * 3)) * s;
    float g = 0.10 / (1.0 + (gd * gd) / (gs * gs));
    vec3 gc = 0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + fi * 1.3);
    ghosts += g * gc;
  }
  float sy = P.y - F.y;
  float sx = P.x - F.x;
  float streak = 0.16 * exp(-(sy * sy) / (0.0008 * s)) * exp(-abs(sx) * 2.2);
  vec3 light = (tint * (core + ring) + ghosts * tint * 0.8 + srgb_to_linear(vec3(0.7, 0.8, 1.0)) * streak) * max(0.0, uIntensity);
  outColor = vec4(src.rgb + light, src.a);
}`;

export const lightLeakFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uAngle;
uniform float uIntensity;
uniform float uCoverage;
uniform vec3 uColor;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  float a = radians(uAngle);
  vec2 dir = vec2(cos(a), sin(a));
  float proj = dot(vUv - vec2(0.5), dir) + 0.5;
  float cov = clamp(uCoverage, 0.05, 1.0);
  float leak = smoothstep(1.0 - cov, 1.0, proj);
  leak = pow(leak, 1.5) * max(0.0, uIntensity);
  vec3 tint = clamp(srgb_to_linear(clamp(uColor, 0.0, 1.0)) * leak, 0.0, 1.0);
  vec3 base = max(src.rgb, 0.0);
  vec3 outc = base + tint - base * tint;
  outColor = vec4(outc, src.a);
}`;

export const glitchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uAmount;
uniform float uBlock;
uniform float uShift;
uniform float uSeed;
uniform int uSmoothShift;
out vec4 outColor;
${bilinearGLSL}
float hash11(float n) {
  return fract(sin(n * 78.233 + uSeed * 0.017) * 43758.5453);
}
void main() {
  float band = floor(vUv.y * uResolution.y / max(2.0, uBlock));
  float r = hash11(band);
  float gate = step(1.0 - clamp(uAmount, 0.0, 1.0) * 0.6, r);
  float offset = (hash11(band + 11.0) * 2.0 - 1.0) * clamp(uAmount, 0.0, 1.0) * 0.15 * gate;
  vec2 texel = 1.0 / uResolution;
  vec2 suv = vec2(clamp(vUv.x + offset, 0.0, 1.0), vUv.y);
  float sh = (uShift / uResolution.x) * (0.5 + gate);
  if (uSmoothShift == 0) {
    // Older rule, kept for stored nodes: whole-pixel taps and no coverage check.
    vec4 o = texture(uSource, suv);
    outColor = vec4(texture(uSource, vec2(clamp(suv.x + sh, 0.0, 1.0), suv.y)).r, o.g, texture(uSource, vec2(clamp(suv.x - sh, 0.0, 1.0), suv.y)).b, o.a);
    return;
  }
  // Snap to the texel NEAREST picks, so only the RGB split is fractional. No upper clamp: at
  // suv.x == 1 the split must still count from the image's far edge.
  suv = (floor(suv * uResolution) + 0.5) * texel;
  vec4 g = texture(uSource, suv);
  vec4 rTap = sampleBilinear(uSource, vec2(clamp(suv.x + sh, 0.0, 1.0), suv.y), texel);
  vec4 bTap = sampleBilinear(uSource, vec2(clamp(suv.x - sh, 0.0, 1.0), suv.y), texel);
  // Cut-outs, as Chromatic Aberration: a tap moves a channel only as far as its own coverage.
  if (g.a <= 0.000001) { outColor = g; return; }
  float rC = rTap.a >= 1.0 ? rTap.r : mix(g.r, rTap.r, rTap.a);
  float bC = bTap.a >= 1.0 ? bTap.b : mix(g.b, bTap.b, bTap.a);
  outColor = vec4(rC, g.g, bC, g.a);
}`;

export const scanlinesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uIntensity;
uniform float uLineSize;
uniform float uRgbOffset;
uniform int uSmoothShift;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  float line = mod(floor(vUv.y * uResolution.y / max(1.0, uLineSize)), 2.0);
  float dark = mix(1.0, 1.0 - uIntensity, line);
  if (uSmoothShift == 0) {
    // Older rule, kept for stored nodes: whole-pixel taps and no coverage check.
    float r0 = texture(uSource, vUv + vec2(uRgbOffset, 0.0) * uTexel).r;
    float b0 = texture(uSource, vUv - vec2(uRgbOffset, 0.0) * uTexel).b;
    outColor = vec4(vec3(r0, src.g, b0) * dark, src.a);
    return;
  }
  // Cut-outs, as Chromatic Aberration: alpha-0 pixels pass through, and a tap moves a channel
  // only as far as its own coverage. Bilinear taps keep fractional offsets smooth.
  if (src.a <= 0.000001) { outColor = src; return; }
  vec2 centre = (floor(vUv * uResolution) + 0.5) * uTexel;
  vec4 rTap = sampleBilinear(uSource, centre + vec2(uRgbOffset, 0.0) * uTexel, uTexel);
  vec4 bTap = sampleBilinear(uSource, centre - vec2(uRgbOffset, 0.0) * uTexel, uTexel);
  float r = rTap.a >= 1.0 ? rTap.r : mix(src.r, rTap.r, rTap.a);
  float b = bTap.a >= 1.0 ? bTap.b : mix(src.b, bTap.b, bTap.a);
  outColor = vec4(vec3(r, src.g, b) * dark, src.a);
}`;
