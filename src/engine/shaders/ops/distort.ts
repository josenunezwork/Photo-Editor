import { bilinearGLSL } from './shared';

export const twirlFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAngle;
uniform float uRadius;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r = length(d);
  float maxR = uRadius * 0.5;
  float frac = 1.0 - clamp(r / maxR, 0.0, 1.0);
  float a = radians(uAngle) * frac * frac;
  float s = sin(a);
  float c = cos(a);
  vec2 rd = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  rd.x /= aspect;
  vec2 uv = 0.5 + rd;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const rippleFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmplitude;
uniform float uWavelength;
uniform int uOrient;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec2 px = vUv * uResolution;
  vec2 off = vec2(0.0);
  if (uOrient == 0 || uOrient == 2) off.x = sin(px.y / uWavelength * TAU) * uAmplitude;
  if (uOrient == 1 || uOrient == 2) off.y = sin(px.x / uWavelength * TAU) * uAmplitude;
  vec2 uv = vUv + off / uResolution;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

// Waves: concentric rings emanating from a center point (GIMP Distorts > Waves). Distance
// from the center is measured in pixels, so rings stay circular regardless of aspect. Each
// pixel is displaced radially (along the center->pixel direction) by a sine of that distance,
// mirroring ripple's displace-then-sample structure and out-of-bounds/abyss handling.
export const wavesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmplitude;
uniform float uWavelength;
uniform float uPhase;
uniform vec2 uCenter;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec2 px = vUv * uResolution;
  vec2 centerPx = uCenter * uResolution;
  vec2 d = px - centerPx;
  float dist = length(d);
  vec2 dir = dist > 1e-4 ? d / dist : vec2(0.0);
  float disp = sin(dist / uWavelength * TAU + uPhase * TAU) * uAmplitude;
  vec2 uv = vUv + (dir * disp) / uResolution;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const pinchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmount;
uniform float uRadius;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r = length(d);
  float maxR = uRadius * 0.5;
  if (r < maxR && r > 1e-5) {
    float pct = r / maxR;
    d *= pow(pct, uAmount);
  }
  d.x /= aspect;
  vec2 uv = 0.5 + d;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const lensDistortionFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uMain;
uniform float uEdge;
uniform float uZoom;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r2 = dot(d, d);
  float factor = 1.0 + uMain * r2 + uEdge * r2 * r2;
  d *= factor;
  d /= max(0.01, 1.0 + uZoom);
  d.x /= aspect;
  vec2 uv = 0.5 + d;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const polarFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float PI = 3.141592653589793;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform int uMode;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 uv;
  if (uMode == 0) {
    vec2 c = vUv - 0.5;
    c.x *= aspect;
    float r = clamp(length(c) * 2.0, 0.0, 1.0);
    float a = atan(c.y, c.x) / (2.0 * PI) + 0.5;
    uv = vec2(a, r);
  } else {
    float a = (vUv.x - 0.5) * 2.0 * PI;
    float r = vUv.y * 0.5;
    vec2 c = vec2(cos(a), sin(a)) * r;
    c.x /= aspect;
    uv = c + 0.5;
  }
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const chromaticAberrationFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmount;
uniform int uMode;
uniform float uAngle;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec2 dir = (uMode == 1) ? vec2(cos(radians(uAngle)), sin(radians(uAngle))) : (vUv - 0.5) * 2.0;
  vec2 off = dir * (uAmount / uResolution);
  vec4 base = sampleBilinear(uSource, vUv, uTexel);
  float r = sampleBilinear(uSource, vUv + off, uTexel).r;
  float b = sampleBilinear(uSource, vUv - off, uTexel).b;
  outColor = vec4(r, base.g, b, base.a);
}`;

export const kaleidoscopeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float PI = 3.141592653589793;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uSegments;
uniform float uAngle;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 c = vUv - 0.5;
  c.x *= aspect;
  float r = length(c);
  float a = atan(c.y, c.x) + radians(uAngle);
  float seg = (2.0 * PI) / max(3.0, uSegments);
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 uv = vec2(cos(a), sin(a)) * r;
  uv.x /= aspect;
  uv = clamp(uv + 0.5, 0.0, 1.0);
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;
