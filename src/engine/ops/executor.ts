import type { AdjustmentNode, AdjustmentParamValue, CurveControlPoint, CurveMap, LevelsMap } from '@/model/AdjustmentNode';

import type { GLTextureFormats } from '../gl/context';
import { FboPool } from '../gl/fboPool';
import { Framebuffer } from '../gl/framebuffer';
import { Program } from '../gl/program';
import { FullscreenQuad } from '../gl/quad';
import { Texture } from '../gl/texture';
import { colorManagementGLSL, fullscreenVertexShader } from '../shaders/common';
import { gaussianPyramidPlan } from './gaussianPyramid';
import { defaultCurveMap, defaultLevelsMap, effectsHash, isCurveMap, isLevelsMap, stableParamHash } from './registry';

interface CachedLayerEffects {
  key: string;
  framebuffer: Framebuffer;
}

interface LutCacheEntry {
  key: string;
  texture: Texture;
}

export interface EffectResult {
  texture: Texture;
  framebuffer: Framebuffer | null;
}

export interface SelectionClip {
  texture: Texture;
  documentSize: readonly [number, number];
  layerOffset: readonly [number, number];
  layerSize: readonly [number, number];
  layerRotation: number;
  layerIsDocument: boolean;
  cacheKey: string;
}

const copyFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'out vec4 outColor;',
  'void main() { outColor = texture(uSource, vUv); }',
].join('\n');

const selectionClipFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uOriginal;',
  'uniform sampler2D uAdjusted;',
  'uniform sampler2D uSelection;',
  'uniform vec2 uSourceSize;',
  'uniform vec2 uDocumentSize;',
  'uniform vec2 uLayerOffset;',
  'uniform vec2 uLayerSize;',
  'uniform float uLayerRotation;',
  'uniform int uLayerIsDocument;',
  'out vec4 outColor;',
  'vec2 rotatePoint(vec2 p, float angle) {',
  '  float s = sin(angle);',
  '  float c = cos(angle);',
  '  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);',
  '}',
  'float selectionCoverage() {',
  '  vec2 docPx;',
  '  if (uLayerIsDocument == 1) {',
  '    docPx = vec2(vUv.x * uDocumentSize.x, (1.0 - vUv.y) * uDocumentSize.y);',
  '  } else {',
  '    vec2 localPx = vec2(vUv.x * uSourceSize.x, (1.0 - vUv.y) * uSourceSize.y);',
  '    vec2 center = uLayerOffset + uLayerSize * 0.5;',
  '    docPx = center + rotatePoint(localPx - uLayerSize * 0.5, uLayerRotation);',
  '  }',
  '  if (docPx.x < 0.0 || docPx.y < 0.0 || docPx.x >= uDocumentSize.x || docPx.y >= uDocumentSize.y) {',
  '    return 0.0;',
  '  }',
  '  vec2 selectionUv = vec2(docPx.x / uDocumentSize.x, 1.0 - docPx.y / uDocumentSize.y);',
  '  return texture(uSelection, selectionUv).r;',
  '}',
  'void main() {',
  '  vec4 original = texture(uOriginal, vUv);',
  '  vec4 adjusted = texture(uAdjusted, vUv);',
  '  outColor = mix(original, adjusted, clamp(selectionCoverage(), 0.0, 1.0));',
  '}',
].join('\n');

const pointFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'const float PI = 3.141592653589793;',
  'const float EPSILON = 1e-6;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform int uOp;',
  'uniform float uBrightness;',
  'uniform float uContrast;',
  'uniform float uBlackLevel;',
  'uniform float uExposure;',
  'uniform float uLow;',
  'uniform float uHigh;',
  'uniform float uLevels;',
  'uniform int uMode;',
  'uniform vec4 uAmounts;',
  'uniform vec4 uFlags;',
  'uniform float uSeed;',
  'uniform float uHueDistance;',
  'uniform float uSaturationDistance;',
  'uniform float uValueDistance;',
  'uniform float uHoldness;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'float safe_srgb(float c) { return linear_to_srgb(clamp(c, 0.0, 1.0)); }',
  'vec3 safe_srgb(vec3 c) { return vec3(safe_srgb(c.r), safe_srgb(c.g), safe_srgb(c.b)); }',
  'vec3 rgb2hsl(vec3 c) {',
  '  float mx = max(c.r, max(c.g, c.b));',
  '  float mn = min(c.r, min(c.g, c.b));',
  '  float L = (mx + mn) * 0.5;',
  '  float h = 0.0;',
  '  float s = 0.0;',
  '  float d = mx - mn;',
  '  if (d > 1e-7) {',
  '    float sum = mx + mn;',
  '    s = (L > 0.5) ? d / (2.0 - sum) : d / sum;',
  '    if (mx == c.r) h = (c.g - c.b) / d + ((c.g < c.b) ? 6.0 : 0.0);',
  '    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;',
  '    else h = (c.r - c.g) / d + 4.0;',
  '    h /= 6.0;',
  '  }',
  '  return vec3(h, s, L);',
  '}',
  'float hue2cpn(float p, float q, float h) {',
  '  if (h < 0.0) h += 1.0;',
  '  if (h > 1.0) h -= 1.0;',
  '  if (h < 1.0 / 6.0) return p + (q - p) * 6.0 * h;',
  '  if (h < 1.0 / 2.0) return q;',
  '  if (h < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - h) * 6.0;',
  '  return p;',
  '}',
  'vec3 hsl2rgb(vec3 hsl) {',
  '  float h = fract(hsl.x);',
  '  float s = hsl.y;',
  '  float L = hsl.z;',
  '  if (s < 1e-7) return vec3(L);',
  '  float q = (L < 0.5) ? L * (1.0 + s) : L + s - L * s;',
  '  float p = 2.0 * L - q;',
  '  return vec3(hue2cpn(p, q, h + 1.0 / 3.0), hue2cpn(p, q, h), hue2cpn(p, q, h - 1.0 / 3.0));',
  '}',
  'vec3 rgb2hsv(vec3 c) {',
  '  float v;',
  '  float mn;',
  '  if (c.r > c.g) { v = max(c.r, c.b); mn = min(c.g, c.b); }',
  '  else { v = max(c.g, c.b); mn = min(c.r, c.b); }',
  '  float chroma = v - mn;',
  '  float s = (v < EPSILON) ? 0.0 : chroma / v;',
  '  float h = 0.0;',
  '  if (s >= EPSILON) {',
  '    if (abs(c.r - v) < EPSILON) { h = (c.g - c.b) / chroma; if (h < 0.0) h += 6.0; }',
  '    else if (abs(c.g - v) < EPSILON) h = 2.0 + (c.b - c.r) / chroma;',
  '    else h = 4.0 + (c.r - c.g) / chroma;',
  '    h /= 6.0;',
  '  }',
  '  return vec3(h, s, v);',
  '}',
  'vec3 hsv2rgb(vec3 hsv) {',
  '  float chroma = hsv.y * hsv.z;',
  '  float h = fract(hsv.x) * 6.0;',
  '  float x = chroma * (1.0 - abs(mod(h, 2.0) - 1.0));',
  '  vec3 rgb = vec3(0.0);',
  '  if (h < 1.0) rgb = vec3(chroma, x, 0.0);',
  '  else if (h < 2.0) rgb = vec3(x, chroma, 0.0);',
  '  else if (h < 3.0) rgb = vec3(0.0, chroma, x);',
  '  else if (h < 4.0) rgb = vec3(0.0, x, chroma);',
  '  else if (h < 5.0) rgb = vec3(x, 0.0, chroma);',
  '  else rgb = vec3(chroma, 0.0, x);',
  '  return rgb + (hsv.z - chroma);',
  '}',
  'float hash12(vec2 p) {',
  '  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.017);',
  '  p3 += dot(p3, p3.yzx + 33.33);',
  '  return fract((p3.x + p3.y) * p3.z);',
  '}',
  'float randomSigned(vec2 p) { return hash12(p) * 2.0 - 1.0; }',
  'float gaussianNoise(vec2 p) {',
  '  float u1 = max(hash12(p), 1e-6);',
  '  float u2 = hash12(p + vec2(19.19, 73.37));',
  '  return sqrt(-2.0 * log(u1)) * cos(2.0 * PI * u2);',
  '}',
  'float minHoldRandom(vec2 p, float holdness) {',
  '  float value = 1.0;',
  '  for (int i = 0; i < 8; i++) {',
  '    if (float(i) < holdness) value = min(value, hash12(p + vec2(float(i) * 17.0, float(i) * 29.0)));',
  '  }',
  '  return value;',
  '}',
  'vec4 brightnessContrast(vec4 source) {',
  '  vec3 rgb = safe_srgb(source.rgb);',
  '  float b = uBrightness * 0.5;',
  '  float slant = tan((uContrast + 1.0) * PI / 4.0);',
  '  rgb = mix(rgb * (1.0 + b), rgb + (1.0 - rgb) * b, step(0.0, b));',
  '  rgb = (rgb - 0.5) * slant + 0.5;',
  '  return vec4(srgb_to_linear(clamp(rgb, 0.0, 1.0)), source.a);',
  '}',
  'vec4 exposureMap(vec4 source) {',
  '  float white = exp2(-uExposure);',
  '  float gain = 1.0 / max(white - uBlackLevel, 1e-6);',
  '  return vec4((source.rgb - vec3(uBlackLevel)) * gain, source.a);',
  '}',
  'vec4 thresholdMap(vec4 source) {',
  '  vec3 rgb = safe_srgb(source.rgb);',
  '  float yp = dot(rgb, vec3(0.2126, 0.7152, 0.0722));',
  '  float v = (yp >= uLow && yp <= uHigh) ? 1.0 : 0.0;',
  '  return vec4(vec3(v), source.a);',
  '}',
  'vec4 invertMap(vec4 source, bool perceptual) {',
  '  if (perceptual) return vec4(srgb_to_linear(clamp(1.0 - safe_srgb(source.rgb), 0.0, 1.0)), source.a);',
  '  return vec4(1.0 - source.rgb, source.a);',
  '}',
  'vec4 desaturateMap(vec4 source) {',
  '  if (uMode == 0) {',
  '    float v = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));',
  '    return vec4(vec3(v), source.a);',
  '  }',
  '  vec3 rgb = safe_srgb(source.rgb);',
  '  float mx = max(rgb.r, max(rgb.g, rgb.b));',
  '  float mn = min(rgb.r, min(rgb.g, rgb.b));',
  '  float v = 0.0;',
  '  if (uMode == 1) v = dot(rgb, vec3(0.2126, 0.7152, 0.0722));',
  '  else if (uMode == 2) v = 0.5 * (mx + mn);',
  '  else if (uMode == 3) v = (rgb.r + rgb.g + rgb.b) / 3.0;',
  '  else v = mx;',
  '  return vec4(srgb_to_linear(vec3(clamp(v, 0.0, 1.0))), source.a);',
  '}',
  'vec4 posterizeMap(vec4 source) {',
  '  vec3 rgb = safe_srgb(source.rgb);',
  '  float levels = max(1.0, uLevels);',
  '  rgb = floor(rgb * levels + 0.5) / levels;',
  '  return vec4(srgb_to_linear(clamp(rgb, 0.0, 1.0)), source.a);',
  '}',
  'vec4 noiseRgbMap(vec4 source) {',
  '  bool gaussian = uFlags.x > 0.5;',
  '  bool independent = uFlags.y > 0.5;',
  '  bool correlated = uFlags.z > 0.5;',
  '  bool linear = uFlags.w > 0.5;',
  '  vec4 color = linear ? source : vec4(safe_srgb(source.rgb), source.a);',
  '  vec4 noise;',
  '  if (independent) {',
  '    noise = vec4(',
  '      gaussian ? gaussianNoise(gl_FragCoord.xy + vec2(1.0, 7.0)) : randomSigned(gl_FragCoord.xy + vec2(1.0, 7.0)),',
  '      gaussian ? gaussianNoise(gl_FragCoord.xy + vec2(13.0, 3.0)) : randomSigned(gl_FragCoord.xy + vec2(13.0, 3.0)),',
  '      gaussian ? gaussianNoise(gl_FragCoord.xy + vec2(5.0, 17.0)) : randomSigned(gl_FragCoord.xy + vec2(5.0, 17.0)),',
  '      gaussian ? gaussianNoise(gl_FragCoord.xy + vec2(23.0, 11.0)) : randomSigned(gl_FragCoord.xy + vec2(23.0, 11.0))',
  '    );',
  '  } else {',
  '    float shared = gaussian ? gaussianNoise(gl_FragCoord.xy) : randomSigned(gl_FragCoord.xy);',
  '    noise = vec4(shared);',
  '  }',
  '  vec4 delta = uAmounts * noise;',
  '  color = correlated ? color + color * delta : color + delta;',
  '  color = clamp(color, 0.0, 1.0);',
  '  if (!linear) color.rgb = srgb_to_linear(color.rgb);',
  '  return color;',
  '}',
  'vec4 noiseHsvMap(vec4 source) {',
  '  vec3 hsv = rgb2hsv(safe_srgb(source.rgb));',
  '  float hr = minHoldRandom(gl_FragCoord.xy + vec2(11.0, 3.0), uHoldness);',
  '  float sr = minHoldRandom(gl_FragCoord.xy + vec2(31.0, 5.0), uHoldness);',
  '  float vr = minHoldRandom(gl_FragCoord.xy + vec2(17.0, 29.0), uHoldness);',
  '  float hs = hash12(gl_FragCoord.xy + vec2(61.0, 43.0)) < 0.5 ? -1.0 : 1.0;',
  '  float ss = hash12(gl_FragCoord.xy + vec2(71.0, 47.0)) < 0.5 ? -1.0 : 1.0;',
  '  float vs = hash12(gl_FragCoord.xy + vec2(83.0, 53.0)) < 0.5 ? -1.0 : 1.0;',
  '  hsv.x = fract(hsv.x + hs * hr * (uHueDistance / 360.0));',
  '  hsv.y = clamp(hsv.y + ss * sr * uSaturationDistance, 0.0, 1.0);',
  '  hsv.z = clamp(hsv.z + vs * vr * uValueDistance, 0.0, 1.0);',
  '  return vec4(srgb_to_linear(hsv2rgb(hsv)), source.a);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  if (uOp == 0) outColor = brightnessContrast(source);',
  '  else if (uOp == 1) outColor = exposureMap(source);',
  '  else if (uOp == 2) outColor = thresholdMap(source);',
  '  else if (uOp == 3) outColor = invertMap(source, true);',
  '  else if (uOp == 4) outColor = invertMap(source, false);',
  '  else if (uOp == 5) outColor = desaturateMap(source);',
  '  else if (uOp == 6) outColor = posterizeMap(source);',
  '  else if (uOp == 7) outColor = noiseRgbMap(source);',
  '  else if (uOp == 8) outColor = noiseHsvMap(source);',
  '  else outColor = source;',
  '}',
].join('\n');

const levelsFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform int uPerceptual;',
  'uniform float uLevels[25];',
  'uniform float uClampIn[5];',
  'uniform float uClampOut[5];',
  'out vec4 outColor;',
  colorManagementGLSL,
  'float mapLevel(float v, int channel) {',
  '  int base = channel * 5;',
  '  float lowIn = uLevels[base];',
  '  float highIn = uLevels[base + 1];',
  '  float invGamma = uLevels[base + 2];',
  '  float lowOut = uLevels[base + 3];',
  '  float highOut = uLevels[base + 4];',
  '  if (highIn != lowIn) v = (v - lowIn) / (highIn - lowIn);',
  '  if (uClampIn[channel] > 0.5) v = clamp(v, 0.0, 1.0);',
  '  if (invGamma != 1.0 && v > 0.0) v = pow(v, invGamma);',
  '  if (highOut >= lowOut) v = v * (highOut - lowOut) + lowOut;',
  '  if (uClampOut[channel] > 0.5) v = clamp(v, 0.0, 1.0);',
  '  return v;',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec4 color = source;',
  '  if (uPerceptual == 1) color.rgb = linear_to_srgb(clamp(color.rgb, 0.0, 1.0));',
  '  color.r = mapLevel(mapLevel(color.r, 1), 0);',
  '  color.g = mapLevel(mapLevel(color.g, 2), 0);',
  '  color.b = mapLevel(mapLevel(color.b, 3), 0);',
  '  color.a = mapLevel(color.a, 4);',
  '  if (uPerceptual == 1) color.rgb = srgb_to_linear(clamp(color.rgb, 0.0, 1.0));',
  '  outColor = color;',
  '}',
].join('\n');

const curvesFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uCurveLut;',
  'uniform int uPerceptual;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'float lutChannel(vec4 row0, vec4 row1, int channel) {',
  '  if (channel == 0) return row0.r;',
  '  if (channel == 1) return row0.g;',
  '  if (channel == 2) return row0.b;',
  '  if (channel == 3) return row0.a;',
  '  return row1.r;',
  '}',
  'float curveMap(float v, int channel) {',
  '  float x = clamp(v, 0.0, 1.0) * 255.0;',
  '  float i = floor(min(x, 254.0));',
  '  float f = x - i;',
  '  float u0 = (i + 0.5) / 256.0;',
  '  float u1 = (i + 1.5) / 256.0;',
  '  vec4 rowA0 = texture(uCurveLut, vec2(u0, 0.25));',
  '  vec4 rowA1 = texture(uCurveLut, vec2(u1, 0.25));',
  '  vec4 rowB0 = texture(uCurveLut, vec2(u0, 0.75));',
  '  vec4 rowB1 = texture(uCurveLut, vec2(u1, 0.75));',
  '  return mix(lutChannel(rowA0, rowB0, channel), lutChannel(rowA1, rowB1, channel), f);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec4 color = source;',
  '  if (uPerceptual == 1) color.rgb = linear_to_srgb(clamp(color.rgb, 0.0, 1.0));',
  '  color.r = curveMap(curveMap(color.r, 1), 0);',
  '  color.g = curveMap(curveMap(color.g, 2), 0);',
  '  color.b = curveMap(curveMap(color.b, 3), 0);',
  '  color.a = curveMap(color.a, 4);',
  '  color = clamp(color, 0.0, 1.0);',
  '  if (uPerceptual == 1) color.rgb = srgb_to_linear(color.rgb);',
  '  outColor = color;',
  '}',
].join('\n');

const hueSaturationFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'const float EPSILON = 1e-6;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform float uHue[7];',
  'uniform float uSaturation[7];',
  'uniform float uLightness[7];',
  'uniform float uOverlap;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec3 rgb2hsl(vec3 c) {',
  '  float mx = max(c.r, max(c.g, c.b));',
  '  float mn = min(c.r, min(c.g, c.b));',
  '  float L = (mx + mn) * 0.5;',
  '  float h = 0.0;',
  '  float s = 0.0;',
  '  float d = mx - mn;',
  '  if (d > EPSILON) {',
  '    float sum = mx + mn;',
  '    s = (L > 0.5) ? d / (2.0 - sum) : d / sum;',
  '    if (mx == c.r) h = (c.g - c.b) / d + ((c.g < c.b) ? 6.0 : 0.0);',
  '    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;',
  '    else h = (c.r - c.g) / d + 4.0;',
  '    h /= 6.0;',
  '  }',
  '  return vec3(h, s, L);',
  '}',
  'float hue2cpn(float p, float q, float h) {',
  '  if (h < 0.0) h += 1.0;',
  '  if (h > 1.0) h -= 1.0;',
  '  if (h < 1.0 / 6.0) return p + (q - p) * 6.0 * h;',
  '  if (h < 1.0 / 2.0) return q;',
  '  if (h < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - h) * 6.0;',
  '  return p;',
  '}',
  'vec3 hsl2rgb(vec3 hsl) {',
  '  float h = fract(hsl.x);',
  '  float s = hsl.y;',
  '  float L = hsl.z;',
  '  if (s < 1e-7) return vec3(L);',
  '  float q = (L < 0.5) ? L * (1.0 + s) : L + s - L * s;',
  '  float p = 2.0 * L - q;',
  '  return vec3(hue2cpn(p, q, h + 1.0 / 3.0), hue2cpn(p, q, h), hue2cpn(p, q, h - 1.0 / 3.0));',
  '}',
  'vec3 hueSaturation(vec3 hsl) {',
  '  float h6 = hsl.x * 6.0;',
  '  int prim = 0;',
  '  int sec = 0;',
  '  float pI = 1.0;',
  '  float sI = 0.0;',
  '  bool useSec = false;',
  '  for (int n = 0; n < 7; n++) {',
  '    float thr = float(n) + 0.5;',
  '    if (h6 < thr + uOverlap) {',
  '      prim = n;',
  '      if (uOverlap > 0.0 && h6 > thr - uOverlap) {',
  '        useSec = true;',
  '        sec = n + 1;',
  '        sI = (h6 - thr + uOverlap) / (2.0 * uOverlap);',
  '        pI = 1.0 - sI;',
  '      }',
  '      break;',
  '    }',
  '  }',
  '  int pr = (prim % 6) + 1;',
  '  int sr = (sec % 6) + 1;',
  '  float hv = useSec ? (uHue[pr] * pI + uHue[sr] * sI) : uHue[pr];',
  '  float H = fract(hsl.x + (uHue[0] + hv) * 0.5);',
  '  float S = clamp(hsl.y * (1.0 + uSaturation[0] + uSaturation[pr]), 0.0, 1.0);',
  '  float lv = uLightness[0] + uLightness[pr];',
  '  float L = (lv < 0.0) ? hsl.z * (lv + 1.0) : hsl.z + lv * (1.0 - hsl.z);',
  '  return vec3(H, S, L);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec3 rgb = linear_to_srgb(clamp(source.rgb, 0.0, 1.0));',
  '  rgb = hsl2rgb(hueSaturation(rgb2hsl(rgb)));',
  '  outColor = vec4(srgb_to_linear(clamp(rgb, 0.0, 1.0)), source.a);',
  '}',
].join('\n');

const colorBalanceFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'const float EPSILON = 1e-6;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec3 uCyanRed;',
  'uniform vec3 uMagentaGreen;',
  'uniform vec3 uYellowBlue;',
  'uniform int uPreserveLuminosity;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec3 rgb2hsl(vec3 c) {',
  '  float mx = max(c.r, max(c.g, c.b));',
  '  float mn = min(c.r, min(c.g, c.b));',
  '  float L = (mx + mn) * 0.5;',
  '  float h = 0.0;',
  '  float s = 0.0;',
  '  float d = mx - mn;',
  '  if (d > EPSILON) {',
  '    float sum = mx + mn;',
  '    s = (L > 0.5) ? d / (2.0 - sum) : d / sum;',
  '    if (mx == c.r) h = (c.g - c.b) / d + ((c.g < c.b) ? 6.0 : 0.0);',
  '    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;',
  '    else h = (c.r - c.g) / d + 4.0;',
  '    h /= 6.0;',
  '  }',
  '  return vec3(h, s, L);',
  '}',
  'float hue2cpn(float p, float q, float h) {',
  '  if (h < 0.0) h += 1.0;',
  '  if (h > 1.0) h -= 1.0;',
  '  if (h < 1.0 / 6.0) return p + (q - p) * 6.0 * h;',
  '  if (h < 1.0 / 2.0) return q;',
  '  if (h < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - h) * 6.0;',
  '  return p;',
  '}',
  'vec3 hsl2rgb(vec3 hsl) {',
  '  float h = fract(hsl.x);',
  '  float s = hsl.y;',
  '  float L = hsl.z;',
  '  if (s < 1e-7) return vec3(L);',
  '  float q = (L < 0.5) ? L * (1.0 + s) : L + s - L * s;',
  '  float p = 2.0 * L - q;',
  '  return vec3(hue2cpn(p, q, h + 1.0 / 3.0), hue2cpn(p, q, h), hue2cpn(p, q, h - 1.0 / 3.0));',
  '}',
  'float cbMap(float v, float L, float sh, float mid, float hi) {',
  '  const float a = 0.25;',
  '  const float b = 0.333;',
  '  const float scale = 0.7;',
  '  sh *= clamp((L - b) / -a + 0.5, 0.0, 1.0) * scale;',
  '  mid *= clamp((L - b) / a + 0.5, 0.0, 1.0) * clamp((L + b - 1.0) / -a + 0.5, 0.0, 1.0) * scale;',
  '  hi *= clamp((L + b - 1.0) / a + 0.5, 0.0, 1.0) * scale;',
  '  return clamp(v + sh + mid + hi, 0.0, 1.0);',
  '}',
  'vec3 colorBalance(vec3 rgb, vec3 cr, vec3 mg, vec3 yb) {',
  '  float L = rgb2hsl(rgb).z;',
  '  return vec3(cbMap(rgb.r, L, cr.x, cr.y, cr.z), cbMap(rgb.g, L, mg.x, mg.y, mg.z), cbMap(rgb.b, L, yb.x, yb.y, yb.z));',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec3 rgb = linear_to_srgb(clamp(source.rgb, 0.0, 1.0));',
  '  vec3 cb = colorBalance(rgb, uCyanRed, uMagentaGreen, uYellowBlue);',
  '  if (uPreserveLuminosity == 1) {',
  '    vec3 adjustedHsl = rgb2hsl(cb);',
  '    adjustedHsl.z = rgb2hsl(rgb).z;',
  '    cb = hsl2rgb(adjustedHsl);',
  '  }',
  '  outColor = vec4(srgb_to_linear(clamp(cb, 0.0, 1.0)), source.a);',
  '}',
].join('\n');

// Photoshop-style Selective Color: per-hue-range CMYK ink adjustment. Nine ranges in a fixed
// order — Reds, Yellows, Greens, Cyans, Blues, Magentas (chromatic), then Whites, Neutrals,
// Blacks (tonal). Each pixel's membership in the six chromatic ranges is a saturation-weighted
// triangular blend of the two nearest hue sextants (mirrors the hue-saturation bucket logic);
// the three tonal ranges partition lightness and are weighted by desaturation, so the nine
// weights form a partition of unity. Deltas are applied to CMY inks (c=1-r, etc.); the Black
// slider shifts all three channels. Relative mode scales each delta by the ink already present
// (ink*(1+delta)); absolute adds directly. Alpha is preserved.
const selectiveColorFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'const float EPSILON = 1e-6;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform float uCyan[9];',
  'uniform float uMagenta[9];',
  'uniform float uYellow[9];',
  'uniform float uBlack[9];',
  'uniform int uRelative;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec3 rgb2hsl(vec3 c) {',
  '  float mx = max(c.r, max(c.g, c.b));',
  '  float mn = min(c.r, min(c.g, c.b));',
  '  float L = (mx + mn) * 0.5;',
  '  float h = 0.0;',
  '  float s = 0.0;',
  '  float d = mx - mn;',
  '  if (d > EPSILON) {',
  '    float sum = mx + mn;',
  '    s = (L > 0.5) ? d / (2.0 - sum) : d / sum;',
  '    if (mx == c.r) h = (c.g - c.b) / d + ((c.g < c.b) ? 6.0 : 0.0);',
  '    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;',
  '    else h = (c.r - c.g) / d + 4.0;',
  '    h /= 6.0;',
  '  }',
  '  return vec3(h, s, L);',
  '}',
  '// Circular distance between two positions on the 0..6 hue-sextant wheel.',
  'float hexDist(float a, float b) {',
  '  float d = abs(a - b);',
  '  return min(d, 6.0 - d);',
  '}',
  'float applyInk(float ink, float delta, bool relative) {',
  '  float next = relative ? ink + delta * ink : ink + delta;',
  '  return clamp(next, 0.0, 1.0);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec3 rgb = linear_to_srgb(clamp(source.rgb, 0.0, 1.0));',
  '  vec3 hsl = rgb2hsl(rgb);',
  '  float h6 = hsl.x * 6.0;',
  '  float s = hsl.y;',
  '  float L = hsl.z;',
  '  float w[9];',
  '  for (int k = 0; k < 6; k++) {',
  '    w[k] = max(0.0, 1.0 - hexDist(h6, float(k))) * s;',
  '  }',
  '  float blackTri = max(0.0, 1.0 - 2.0 * L);',
  '  float whiteTri = max(0.0, 2.0 * L - 1.0);',
  '  float neutralTri = 1.0 - blackTri - whiteTri;',
  '  float achroma = 1.0 - s;',
  '  w[6] = whiteTri * achroma;',
  '  w[7] = neutralTri * achroma;',
  '  w[8] = blackTri * achroma;',
  '  float dC = 0.0;',
  '  float dM = 0.0;',
  '  float dY = 0.0;',
  '  float dK = 0.0;',
  '  for (int r = 0; r < 9; r++) {',
  '    dC += w[r] * uCyan[r];',
  '    dM += w[r] * uMagenta[r];',
  '    dY += w[r] * uYellow[r];',
  '    dK += w[r] * uBlack[r];',
  '  }',
  '  bool relative = uRelative == 1;',
  '  float c = applyInk(1.0 - rgb.r, dC + dK, relative);',
  '  float m = applyInk(1.0 - rgb.g, dM + dK, relative);',
  '  float y = applyInk(1.0 - rgb.b, dY + dK, relative);',
  '  vec3 outRgb = clamp(vec3(1.0 - c, 1.0 - m, 1.0 - y), 0.0, 1.0);',
  '  outColor = vec4(srgb_to_linear(outRgb), source.a);',
  '}',
].join('\n');

const unsharpFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uBase;',
  'uniform sampler2D uBlurred;',
  'uniform float uScale;',
  'uniform float uThreshold;',
  'out vec4 outColor;',
  'void main() {',
  '  vec4 base = texture(uBase, vUv);',
  '  vec4 blurred = texture(uBlurred, vUv);',
  '  vec3 diff = base.rgb - blurred.rgb;',
  '  vec3 gate = (uThreshold <= 0.0) ? vec3(1.0) : step(vec3(uThreshold), abs(diff));',
  '  outColor = vec4(base.rgb + uScale * diff * gate, base.a);',
  '}',
].join('\n');

function gaussianFragmentShader(half: number): string {
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp sampler2D;',
    '#define HALF ' + half.toString(),
    'in vec2 vUv;',
    'uniform sampler2D uSource;',
    'uniform vec2 uTexel;',
    'uniform vec2 uDir;',
    'uniform float uSigma;',
    'uniform int uPremultiplyInput;',
    'uniform int uUnpremultiplyOutput;',
    'out vec4 outColor;',
    'void main() {',
    '  if (uSigma <= 0.000001) { outColor = texture(uSource, vUv); return; }',
    '  vec4 acc = vec4(0.0);',
    '  float wsum = 0.0;',
    '  float inv2s2 = 1.0 / (2.0 * uSigma * uSigma);',
    '  for (int i = -HALF; i <= HALF; i++) {',
    '    float fi = float(i);',
    '    float w = exp(-(fi * fi) * inv2s2);',
    '    vec4 sampleColor = texture(uSource, vUv + uDir * uTexel * fi);',
    '    if (uPremultiplyInput == 1) sampleColor.rgb *= sampleColor.a;',
    '    acc += sampleColor * w;',
    '    wsum += w;',
    '  }',
    '  vec4 result = acc / max(wsum, 0.000001);',
    '  if (uUnpremultiplyOutput == 1 && result.a > 0.000001) result.rgb /= result.a;',
    '  outColor = result;',
    '}',
  ].join('\n');
}

// Pyramid downsample: box-average the source region covered by each destination texel.
// uHalfTexel is a half-texel offset (in source UV) on whichever axes are being halved, and 0 on
// axes kept at full resolution, so the same shader serves uniform and single-axis reductions.
// CLAMP_TO_EDGE (pooled-texture default) reproduces GEGL's default `clamp` abyss at borders.
const downsampleFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uHalfTexel;',
  'uniform int uPremultiply;',
  'out vec4 outColor;',
  'vec4 grab(vec2 uv) {',
  '  vec4 c = texture(uSource, uv);',
  '  if (uPremultiply == 1) c.rgb *= c.a;',
  '  return c;',
  '}',
  'void main() {',
  '  vec2 h = uHalfTexel;',
  '  vec4 acc = grab(vUv + vec2(-h.x, -h.y))',
  '           + grab(vUv + vec2( h.x, -h.y))',
  '           + grab(vUv + vec2(-h.x,  h.y))',
  '           + grab(vUv + vec2( h.x,  h.y));',
  '  outColor = acc * 0.25;',
  '}',
].join('\n');

// Pyramid upsample: manual bilinear from the reduced-resolution texture. Done in the shader (not
// via a LINEAR sampler) so it works with the pool's NEAREST textures and never mutates their
// filter state. Data stays premultiplied through the chain; only the final full-res pass
// un-premultiplies. CLAMP_TO_EDGE handles the +texel taps at the far border.
const upsampleFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uSrcSize;',
  'uniform int uUnpremultiply;',
  'out vec4 outColor;',
  'void main() {',
  '  vec2 texel = 1.0 / uSrcSize;',
  '  vec2 st = vUv * uSrcSize - 0.5;',
  '  vec2 base = floor(st);',
  '  vec2 f = st - base;',
  '  vec2 uv00 = (base + 0.5) * texel;',
  '  vec4 s00 = texture(uSource, uv00);',
  '  vec4 s10 = texture(uSource, uv00 + vec2(texel.x, 0.0));',
  '  vec4 s01 = texture(uSource, uv00 + vec2(0.0, texel.y));',
  '  vec4 s11 = texture(uSource, uv00 + vec2(texel.x, texel.y));',
  '  vec4 result = mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);',
  '  if (uUnpremultiply == 1 && result.a > 0.000001) result.rgb /= result.a;',
  '  outColor = result;',
  '}',
].join('\n');

function pixelizeFragmentShader(blockX: number, blockY: number): string {
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp sampler2D;',
    '#define BLOCK_X ' + blockX.toString(),
    '#define BLOCK_Y ' + blockY.toString(),
    'in vec2 vUv;',
    'uniform sampler2D uSource;',
    'uniform vec2 uResolution;',
    'uniform vec2 uOffset;',
    'uniform vec2 uRatio;',
    'out vec4 outColor;',
    'void main() {',
    '  vec2 px = vUv * uResolution;',
    '  vec2 blockSize = vec2(float(BLOCK_X), float(BLOCK_Y));',
    '  vec2 origin = floor((px - uOffset) / blockSize) * blockSize + uOffset;',
    '  vec2 local = px - origin;',
    '  vec2 paintedSize = max(vec2(0.01), uRatio) * blockSize;',
    '  vec2 margin = (blockSize - paintedSize) * 0.5;',
    '  if (local.x < margin.x || local.y < margin.y || local.x >= margin.x + paintedSize.x || local.y >= margin.y + paintedSize.y) {',
    '    outColor = texture(uSource, vUv);',
    '    return;',
    '  }',
    '  vec4 acc = vec4(0.0);',
    '  float count = 0.0;',
    '  for (int y = 0; y < BLOCK_Y; y++) {',
    '    for (int x = 0; x < BLOCK_X; x++) {',
    '      vec2 samplePx = clamp(origin + vec2(float(x) + 0.5, float(y) + 0.5), vec2(0.5), uResolution - vec2(0.5));',
    '      vec4 sampleColor = texture(uSource, samplePx / uResolution);',
    '      sampleColor.rgb *= sampleColor.a;',
    '      acc += sampleColor;',
    '      count += 1.0;',
    '    }',
    '  }',
    '  vec4 result = acc / max(count, 1.0);',
    '  if (result.a > 0.000001) result.rgb /= result.a;',
    '  outColor = result;',
    '}',
  ].join('\n');
}

const vibranceFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uVibrance;
uniform float uSaturation;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(p.r, max(p.g, p.b)) - min(p.r, min(p.g, p.b));
  float amt = uSaturation + uVibrance * (1.0 - clamp(sat, 0.0, 1.0));
  vec3 o = mix(vec3(luma), p, max(0.0, 1.0 + amt));
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const colorTemperatureFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uTemperature;
uniform float uTint;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float t = uTemperature;
  float ti = uTint;
  vec3 gain = vec3(1.0 + 0.30 * t + 0.06 * ti, 1.0 - 0.12 * ti, 1.0 - 0.30 * t + 0.06 * ti);
  vec3 o = p * gain;
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const blackWhiteFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uWeights[6];
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float mx = max(p.r, max(p.g, p.b));
  float mn = min(p.r, min(p.g, p.b));
  float c = mx - mn;
  float hue = 0.0;
  if (c > 1e-6) {
    if (mx == p.r) hue = mod((p.g - p.b) / c, 6.0);
    else if (mx == p.g) hue = (p.b - p.r) / c + 2.0;
    else hue = (p.r - p.g) / c + 4.0;
    if (hue < 0.0) hue += 6.0;
  }
  int i0 = int(floor(hue));
  i0 = i0 - 6 * (i0 / 6);
  int i1 = i0 + 1;
  if (i1 > 5) i1 = 0;
  float hw = mix(uWeights[i0], uWeights[i1], fract(hue));
  float gray = clamp(mn + c * hw, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(vec3(gray)), src.a);
}`;

const channelMixerFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uRowR;
uniform vec3 uRowG;
uniform vec3 uRowB;
uniform int uMono;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 o = vec3(dot(uRowR, p), dot(uRowG, p), dot(uRowB, p));
  if (uMono == 1) {
    o = vec3(dot(uRowR, p));
  }
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const solarizeFragmentShader = `#version 300 es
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

const vignetteFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uAmount;
uniform float uMidpoint;
uniform float uRoundness;
uniform float uFeather;
out vec4 outColor;
void main() {
  vec4 src = texture(uSource, vUv);
  vec2 uv = vUv - 0.5;
  float aspect = uResolution.x / max(1.0, uResolution.y);
  uv.x *= mix(aspect, 1.0, clamp(uRoundness, 0.0, 1.0));
  float d = length(uv) * 1.41421356;
  float inner = uMidpoint;
  float outer = uMidpoint + max(0.001, uFeather);
  float v = 1.0 - smoothstep(inner, outer, d);
  float factor = 1.0 + uAmount * (1.0 - v);
  outColor = vec4(src.rgb * max(0.0, factor), src.a);
}`;

function boxBlurFragmentShader(radius: number): string {
  const r = Math.max(1, Math.round(radius));
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform int uPremultiplyInput;
uniform int uUnpremultiplyOutput;
out vec4 outColor;
void main() {
  vec4 acc = vec4(0.0);
  float n = 0.0;
  for (int i = -${r}; i <= ${r}; i++) {
    vec4 s = texture(uSource, vUv + uDir * uTexel * float(i));
    if (uPremultiplyInput == 1) s.rgb *= s.a;
    acc += s;
    n += 1.0;
  }
  vec4 r = acc / n;
  if (uUnpremultiplyOutput == 1 && r.a > 1e-6) r.rgb /= r.a;
  outColor = r;
}`;
}

function motionBlurFragmentShader(taps: number): string {
  const t = Math.max(1, Math.round(taps));
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uDelta;
out vec4 outColor;
void main() {
  vec4 acc = vec4(0.0);
  float n = 0.0;
  for (int i = 0; i < ${t}; i++) {
    float k = float(i) - float(${t} - 1) * 0.5;
    vec4 s = texture(uSource, vUv + uDelta * k);
    s.rgb *= s.a;
    acc += s;
    n += 1.0;
  }
  vec4 r = acc / n;
  if (r.a > 1e-6) r.rgb /= r.a;
  outColor = r;
}`;
}

// Radial blur: spin (rotate samples around center) or zoom (scale samples toward/away
// from center). Fixed tap count like motion-blur bounds its taps; accumulates in linear
// light and premultiplies alpha per tap (mirrors motionBlurFragmentShader exactly so
// transparency edges do not bleed). Aspect-corrects so the spin arc stays circular on
// non-square images.
const RADIAL_BLUR_TAPS = 24;
const radialBlurFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uCenter;
uniform float uAmount;
uniform int uMode;
uniform float uAspect;
out vec4 outColor;
void main() {
  vec4 acc = vec4(0.0);
  float n = 0.0;
  vec2 rel = vUv - uCenter;
  rel.x *= uAspect;
  for (int i = 0; i < ${RADIAL_BLUR_TAPS}; i++) {
    float t = float(i) / float(${RADIAL_BLUR_TAPS} - 1) - 0.5;
    vec2 sr;
    if (uMode == 0) {
      float a = uAmount * t;
      float c = cos(a);
      float s = sin(a);
      sr = vec2(rel.x * c - rel.y * s, rel.x * s + rel.y * c);
    } else {
      sr = rel * (1.0 + uAmount * t);
    }
    sr.x /= uAspect;
    vec4 samp = texture(uSource, uCenter + sr);
    samp.rgb *= samp.a;
    acc += samp;
    n += 1.0;
  }
  vec4 r = acc / n;
  if (r.a > 1e-6) r.rgb /= r.a;
  outColor = r;
}`;

const bilinearGLSL = `
vec4 sampleBilinear(sampler2D tex, vec2 uv, vec2 texel) {
  vec2 coord = uv / texel - 0.5;
  vec2 f = fract(coord);
  vec2 base = (floor(coord) + 0.5) * texel;
  vec4 a = mix(texture(tex, base), texture(tex, base + vec2(texel.x, 0.0)), f.x);
  vec4 b = mix(texture(tex, base + vec2(0.0, texel.y)), texture(tex, base + texel), f.x);
  return mix(a, b, f.y);
}`;

const embossFragmentShader = `#version 300 es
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
float lumAt(vec2 uv) {
  return dot(linear_to_srgb(clamp(texture(uSource, uv).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float az = radians(uAzimuth);
  vec2 dir = vec2(cos(az), sin(az)) * uTexel * uDepth;
  float g = lumAt(vUv - dir) - lumAt(vUv + dir);
  float e = 0.5 + g * (0.5 + uElevation / 180.0);
  outColor = vec4(srgb_to_linear(vec3(clamp(e, 0.0, 1.0))), src.a);
}`;

const edgeDetectFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
float l(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float gx = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(-1.0, 0.0)) + l(vec2(-1.0, 1.0)) - l(vec2(1.0, -1.0)) - 2.0 * l(vec2(1.0, 0.0)) - l(vec2(1.0, 1.0));
  float gy = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(0.0, -1.0)) + l(vec2(1.0, -1.0)) - l(vec2(-1.0, 1.0)) - 2.0 * l(vec2(0.0, 1.0)) - l(vec2(1.0, 1.0));
  float mag = clamp(length(vec2(gx, gy)) * uAmount, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(vec3(mag)), src.a);
}`;

const halftoneFragmentShader = `#version 300 es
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

const brightPassFragmentShader = `#version 300 es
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
  float k = smoothstep(uThreshold, min(1.0, uThreshold + 0.25), luma);
  outColor = vec4(src.rgb * k, src.a);
}`;

const glowCompositeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uGlow;
uniform float uStrength;
out vec4 outColor;
void main() {
  vec4 base = texture(uBase, vUv);
  vec4 glow = texture(uGlow, vUv);
  vec3 g = glow.rgb * glow.a * uStrength;
  vec3 o = 1.0 - (1.0 - clamp(base.rgb, 0.0, 1.0)) * (1.0 - clamp(g, 0.0, 1.0));
  outColor = vec4(o, base.a);
}`;

const twirlFragmentShader = `#version 300 es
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

const rippleFragmentShader = `#version 300 es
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
const wavesFragmentShader = `#version 300 es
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

// Spread: displace each pixel by a random 2D offset within a per-axis radius (GIMP Noise >
// Spread). Uses the same hash12 as the point-op noise path (seeded via uSeed for per-instance
// variety, following the SEED_INJECTED_OPS convention) to draw a uniform [-1,1] offset on each
// axis, then samples the source at the clamped offset position so edges stay in-bounds.
const spreadFragmentShader = `#version 300 es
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

const pinchFragmentShader = `#version 300 es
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

const lensDistortionFragmentShader = `#version 300 es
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

const polarFragmentShader = `#version 300 es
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

const gradientMapFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uShadow;
uniform vec3 uHighlight;
uniform float uMix;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  vec3 mapped = mix(uShadow, uHighlight, luma);
  vec3 o = mix(p, mapped, uMix);
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const tritoneFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uShadow;
uniform vec3 uMidtone;
uniform vec3 uHighlight;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  // Branchless piecewise map: shadows -> midtones over [0, 0.5], midtones -> highlights over [0.5, 1].
  float hi = step(0.5, luma);
  vec3 lowMap = mix(uShadow, uMidtone, clamp(luma * 2.0, 0.0, 1.0));
  vec3 highMap = mix(uMidtone, uHighlight, clamp((luma - 0.5) * 2.0, 0.0, 1.0));
  vec3 mapped = mix(lowMap, highMap, hi);
  vec3 o = mix(p, mapped, uAmount);
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const sepiaFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  // Classic sepia tone matrix (operates on perceptual sRGB values).
  vec3 sepia = vec3(
    dot(p, vec3(0.393, 0.769, 0.189)),
    dot(p, vec3(0.349, 0.686, 0.168)),
    dot(p, vec3(0.272, 0.534, 0.131))
  );
  vec3 o = mix(p, clamp(sepia, 0.0, 1.0), uAmount);
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const photoFilterFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uColor;
uniform float uDensity;
uniform int uPreserve;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float origLuma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  vec3 tint = uColor / max(1e-4, dot(uColor, vec3(0.2126, 0.7152, 0.0722)));
  vec3 tinted = mix(p, p * tint, uDensity);
  if (uPreserve == 1) {
    float newLuma = dot(tinted, vec3(0.2126, 0.7152, 0.0722));
    tinted *= origLuma / max(1e-4, newLuma);
  }
  outColor = vec4(srgb_to_linear(clamp(tinted, 0.0, 1.0)), src.a);
}`;

const colorFillFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uColor;
uniform float uOpacity;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 o = mix(p, uColor, uOpacity);
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const clarityFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBlurred;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec3 blur = texture(uBlurred, vUv).rgb;
  vec3 detail = base.rgb - blur;
  float luma = dot(linear_to_srgb(clamp(base.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));
  float midWeight = 1.0 - abs(luma * 2.0 - 1.0);
  vec3 o = base.rgb + uAmount * detail * (0.5 + 0.5 * midWeight) * 2.0;
  outColor = vec4(max(o, 0.0), base.a);
}`;

const splitToningFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uShadow;
uniform vec3 uHighlight;
uniform float uBalance;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 w = vec3(0.2126, 0.7152, 0.0722);
  float luma = dot(p, w);
  float t = clamp(luma + uBalance * 0.5, 0.0, 1.0);
  vec3 sCol = uShadow / max(1e-4, dot(uShadow, w));
  vec3 hCol = uHighlight / max(1e-4, dot(uHighlight, w));
  vec3 tintMul = mix(sCol, hCol, t);
  vec3 tinted = mix(p, p * tintMul, uAmount);
  outColor = vec4(srgb_to_linear(clamp(tinted, 0.0, 1.0)), src.a);
}`;

const chromaticAberrationFragmentShader = `#version 300 es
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

const filmGrainFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uIntensity;
uniform float uSize;
uniform float uSeed;
uniform int uMono;
out vec4 outColor;
${colorManagementGLSL}
float grainHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec2 gp = floor(vUv * uResolution / max(0.5, uSize)) + vec2(uSeed);
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  float w = uIntensity * (1.0 - abs(luma * 2.0 - 1.0) * 0.5);
  vec3 o = (uMono == 1)
    ? p + (grainHash(gp) - 0.5) * w
    : p + (vec3(grainHash(gp), grainHash(gp + 11.0), grainHash(gp + 23.0)) - 0.5) * w;
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

const kaleidoscopeFragmentShader = `#version 300 es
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

const comicFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uLevels;
uniform float uEdge;
out vec4 outColor;
${colorManagementGLSL}
float lumAt(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 q = floor(p * uLevels + 0.5) / uLevels;
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float e = clamp(length(vec2(gx, gy)) * uEdge, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(clamp(q * (1.0 - e), 0.0, 1.0)), src.a);
}`;

const sketchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uStrength;
out vec4 outColor;
${colorManagementGLSL}
float lumAt(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float ink = smoothstep(0.0, 0.35, length(vec2(gx, gy)) * uStrength);
  outColor = vec4(srgb_to_linear(vec3(1.0 - ink)), src.a);
}`;

const ditherFragmentShader = `#version 300 es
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

const lensFlareFragmentShader = `#version 300 es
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

const lightLeakFragmentShader = `#version 300 es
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

const glitchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uAmount;
uniform float uBlock;
uniform float uShift;
uniform float uSeed;
out vec4 outColor;
float hash11(float n) {
  return fract(sin(n * 78.233 + uSeed * 0.017) * 43758.5453);
}
void main() {
  float band = floor(vUv.y * uResolution.y / max(2.0, uBlock));
  float r = hash11(band);
  float gate = step(1.0 - clamp(uAmount, 0.0, 1.0) * 0.6, r);
  float offset = (hash11(band + 11.0) * 2.0 - 1.0) * clamp(uAmount, 0.0, 1.0) * 0.15 * gate;
  vec2 suv = vec2(clamp(vUv.x + offset, 0.0, 1.0), vUv.y);
  float sh = (uShift / uResolution.x) * (0.5 + gate);
  float rC = texture(uSource, vec2(clamp(suv.x + sh, 0.0, 1.0), suv.y)).r;
  vec4 g = texture(uSource, suv);
  float bC = texture(uSource, vec2(clamp(suv.x - sh, 0.0, 1.0), suv.y)).b;
  outColor = vec4(rC, g.g, bC, g.a);
}`;

const cloudsFragmentShader = `#version 300 es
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

const effectFadeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uInput;
uniform sampler2D uAdjusted;
uniform float uMix;
out vec4 outColor;
void main() {
  vec4 a = texture(uInput, vUv);
  vec4 b = texture(uAdjusted, vUv);
  outColor = mix(a, b, clamp(uMix, 0.0, 1.0));
}`;

function oilPaintFragmentShader(radius: number): string {
  const r = Math.max(1, Math.round(radius));
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
  float s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
  for (int dy = 0; dy <= ${r}; dy++) {
    for (int dx = 0; dx <= ${r}; dx++) {
      vec3 c0 = texture(uSource, vUv + vec2(float(-dx), float(-dy)) * uTexel).rgb;
      vec3 c1 = texture(uSource, vUv + vec2(float(dx), float(-dy)) * uTexel).rgb;
      vec3 c2 = texture(uSource, vUv + vec2(float(-dx), float(dy)) * uTexel).rgb;
      vec3 c3 = texture(uSource, vUv + vec2(float(dx), float(dy)) * uTexel).rgb;
      m0 += c0; s0 += lum(c0) * lum(c0);
      m1 += c1; s1 += lum(c1) * lum(c1);
      m2 += c2; s2 += lum(c2) * lum(c2);
      m3 += c3; s3 += lum(c3) * lum(c3);
    }
  }
  float n = float((${r} + 1) * (${r} + 1));
  vec3 best = m0 / n;
  float bestVar = s0 / n - lum(best) * lum(best);
  vec3 mean = m1 / n; float v = s1 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  mean = m2 / n; v = s2 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  mean = m3 / n; v = s3 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  outColor = vec4(best, src.a);
}`;
}

const tiltShiftCompositeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uOriginal;
uniform sampler2D uBlurred;
uniform float uCenter;
uniform float uWidth;
uniform int uOrient;
out vec4 outColor;
void main() {
  float pos = (uOrient == 0) ? vUv.y : vUv.x;
  float t = smoothstep(uWidth, uWidth + 0.18, abs(pos - uCenter));
  outColor = mix(texture(uOriginal, vUv), texture(uBlurred, vUv), t);
}`;

const scanlinesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uIntensity;
uniform float uLineSize;
uniform float uRgbOffset;
out vec4 outColor;
void main() {
  vec4 src = texture(uSource, vUv);
  float r = texture(uSource, vUv + vec2(uRgbOffset, 0.0) * uTexel).r;
  float b = texture(uSource, vUv - vec2(uRgbOffset, 0.0) * uTexel).b;
  float line = mod(floor(vUv.y * uResolution.y / max(1.0, uLineSize)), 2.0);
  float dark = mix(1.0, 1.0 - uIntensity, line);
  outColor = vec4(vec3(r, src.g, b) * dark, src.a);
}`;

const highPassFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBlurred;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec3 p = linear_to_srgb(clamp(base.rgb, 0.0, 1.0));
  vec3 b = linear_to_srgb(clamp(texture(uBlurred, vUv).rgb, 0.0, 1.0));
  vec3 hp = clamp(p - b + 0.5, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(hp), base.a);
}`;

export class OpExecutor {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool: FboPool;
  private readonly quad: FullscreenQuad;
  private readonly programs = new Map<string, Program>();
  private readonly layerCache = new Map<string, CachedLayerEffects>();
  private readonly lutCache = new Map<string, LutCacheEntry>();

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats, pool: FboPool, quad: FullscreenQuad) {
    this.gl = gl;
    this.formats = formats;
    this.pool = pool;
    this.quad = quad;
  }

  applyLayerEffects(layerId: string, source: Texture, effects: AdjustmentNode[], sourceRevision: number, selectionClip: SelectionClip | null = null): Texture {
    const enabled = effects.filter((effect) => effect.enabled);

    if (enabled.length === 0) {
      this.invalidateLayer(layerId);
      return source;
    }

    const selectionKey = selectionClip ? ':selection:' + selectionClip.cacheKey : ':selection:none';
    const key = String(sourceRevision) + ':' + String(source.width) + 'x' + String(source.height) + ':' + effectsHash(enabled) + selectionKey;
    const cached = this.layerCache.get(layerId);

    if (cached && cached.key === key) {
      return cached.framebuffer.texture;
    }

    const result = this.applyEffects(source, enabled, source.width, source.height, selectionClip);
    const framebuffer = cached?.framebuffer ?? this.createFramebuffer(source.width, source.height);

    if (framebuffer.texture.width !== source.width || framebuffer.texture.height !== source.height) {
      framebuffer.setSize(source.width, source.height);
    }

    this.copyInto(result.texture, framebuffer);
    this.release(result);
    this.layerCache.set(layerId, { key, framebuffer });

    return framebuffer.texture;
  }

  applyEffects(source: Texture, effects: AdjustmentNode[], width: number, height: number, selectionClip: SelectionClip | null = null): EffectResult {
    let current = source;
    let owned: Framebuffer | null = null;

    for (const effect of effects) {
      if (!effect.enabled) {
        continue;
      }

      const opacity = Math.min(1, Math.max(0, effect.opacity ?? 1));
      let adjusted = this.applyNode(effect, current, width, height);

      if (opacity < 1) {
        const faded = this.mixTextures(current, adjusted.texture, width, height, opacity);
        this.pool.release(adjusted);
        adjusted = faded;
      }

      const next = selectionClip
        ? this.applySelectionClip(current, adjusted.texture, width, height, selectionClip)
        : adjusted;

      if (selectionClip) {
        this.pool.release(adjusted);
      }

      if (owned) {
        this.pool.release(owned);
      }

      owned = next;
      current = next.texture;
    }

    return { texture: current, framebuffer: owned };
  }

  release(result: EffectResult): void {
    if (result.framebuffer) {
      this.pool.release(result.framebuffer);
    }
  }

  invalidateLayer(layerId: string): void {
    const cached = this.layerCache.get(layerId);

    if (!cached) {
      return;
    }

    cached.framebuffer.destroy();
    this.layerCache.delete(layerId);
  }

  invalidateEffectCache(nodeId: string): void {
    const cached = this.lutCache.get(nodeId);

    if (!cached) {
      return;
    }

    cached.texture.destroy();
    this.lutCache.delete(nodeId);
  }

  invalidateEffectCaches(nodeIds: Iterable<string>): void {
    for (const nodeId of nodeIds) {
      this.invalidateEffectCache(nodeId);
    }
  }

  invalidateAll(): void {
    for (const cached of this.layerCache.values()) {
      cached.framebuffer.destroy();
    }

    this.layerCache.clear();
  }

  dispose(): void {
    this.invalidateAll();

    for (const entry of this.lutCache.values()) {
      entry.texture.destroy();
    }

    this.lutCache.clear();

    for (const program of this.programs.values()) {
      program.destroy();
    }

    this.programs.clear();
  }

  private applyNode(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    switch (node.type) {
      case 'brightness-contrast':
        return this.applyPoint(node, source, width, height, 0);
      case 'exposure':
        return this.applyPoint(node, source, width, height, 1);
      case 'threshold':
        return this.applyPoint(node, source, width, height, 2);
      case 'invert-perceptual':
        return this.applyPoint(node, source, width, height, 3);
      case 'invert-linear':
        return this.applyPoint(node, source, width, height, 4);
      case 'desaturate':
        return this.applyPoint(node, source, width, height, 5);
      case 'posterize':
        return this.applyPoint(node, source, width, height, 6);
      case 'noise-rgb':
        return this.applyPoint(node, source, width, height, 7);
      case 'noise-hsv':
        return this.applyPoint(node, source, width, height, 8);
      case 'spread':
        return this.applySpread(node, source, width, height);
      case 'levels':
        return this.applyLevels(node, source, width, height);
      case 'curves':
        return this.applyCurves(node, source, width, height);
      case 'hue-saturation':
        return this.applyHueSaturation(node, source, width, height);
      case 'color-balance':
        return this.applyColorBalance(node, source, width, height);
      case 'selective-color':
        return this.applySelectiveColor(node, source, width, height);
      case 'gaussian-blur':
        return this.applyGaussianBlur(source, width, height, numberParam(node, 'stdDevX', 1.5), numberParam(node, 'stdDevY', 1.5));
      case 'unsharp-mask':
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 3), numberParam(node, 'scale', 0.5), numberParam(node, 'threshold', 0));
      case 'sharpen':
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 0.75), numberParam(node, 'scale', 0.6), numberParam(node, 'threshold', 0));
      case 'pixelize':
        return this.applyPixelize(node, source, width, height);
      case 'vibrance':
        return this.applyVibrance(node, source, width, height);
      case 'color-temperature':
        return this.applyColorTemperature(node, source, width, height);
      case 'black-white':
        return this.applyBlackWhite(node, source, width, height);
      case 'channel-mixer':
        return this.applyChannelMixer(node, source, width, height);
      case 'solarize':
        return this.applySolarize(node, source, width, height);
      case 'box-blur':
        return this.applyBoxBlur(source, width, height, numberParam(node, 'radiusX', 4), numberParam(node, 'radiusY', 4));
      case 'motion-blur':
        return this.applyMotionBlur(source, width, height, numberParam(node, 'distance', 20), numberParam(node, 'angle', 0));
      case 'radial-blur':
        return this.applyRadialBlur(node, source, width, height);
      case 'vignette':
        return this.applyVignette(node, source, width, height);
      case 'emboss':
        return this.applyEmboss(node, source, width, height);
      case 'edge-detect':
        return this.applyEdgeDetect(node, source, width, height);
      case 'glow':
        return this.applyGlow(node, source, width, height);
      case 'halftone':
        return this.applyHalftone(node, source, width, height);
      case 'twirl':
        return this.applyDistort(node, source, width, height, 'twirl', twirlFragmentShader);
      case 'ripple':
        return this.applyDistort(node, source, width, height, 'ripple', rippleFragmentShader);
      case 'waves':
        return this.applyDistort(node, source, width, height, 'waves', wavesFragmentShader);
      case 'pinch':
        return this.applyDistort(node, source, width, height, 'pinch', pinchFragmentShader);
      case 'lens-distortion':
        return this.applyDistort(node, source, width, height, 'lens-distortion', lensDistortionFragmentShader);
      case 'polar-coords':
        return this.applyDistort(node, source, width, height, 'polar-coords', polarFragmentShader);
      case 'gradient-map':
        return this.applyGradientMap(node, source, width, height);
      case 'tritone':
        return this.applyTritone(node, source, width, height);
      case 'sepia':
        return this.applySepia(node, source, width, height);
      case 'photo-filter':
        return this.applyPhotoFilter(node, source, width, height);
      case 'color-fill':
        return this.applyColorFill(node, source, width, height);
      case 'clarity':
        return this.applyClarity(node, source, width, height);
      case 'split-toning':
        return this.applySplitToning(node, source, width, height);
      case 'chromatic-aberration':
        return this.applyChromaticAberration(node, source, width, height);
      case 'film-grain':
        return this.applyFilmGrain(node, source, width, height);
      case 'kaleidoscope':
        return this.applyKaleidoscope(node, source, width, height);
      case 'oil-paint':
        return this.applyOilPaint(node, source, width, height);
      case 'tilt-shift':
        return this.applyTiltShift(node, source, width, height);
      case 'scanlines':
        return this.applyScanlines(node, source, width, height);
      case 'high-pass':
        return this.applyHighPass(node, source, width, height);
      case 'comic':
        return this.applyComic(node, source, width, height);
      case 'sketch':
        return this.applySketch(node, source, width, height);
      case 'dither':
        return this.applyDither(node, source, width, height);
      case 'lens-flare':
        return this.applyLensFlare(node, source, width, height);
      case 'light-leak':
        return this.applyLightLeak(node, source, width, height);
      case 'clouds':
        return this.applyClouds(node, source, width, height);
      case 'glitch':
        return this.applyGlitch(node, source, width, height);
      default: {
        // Exhaustiveness guard: adding a new AdjustmentOpType without a case above makes
        // this assignment fail to compile — turning what used to be a silent identity
        // no-op (a half-wired op that "applies" but renders nothing) into a build error.
        // The copyToTemp fallback remains as a runtime safety net for forward-compat data.
        const unhandled: never = node.type;
        void unhandled;

        return this.copyToTemp(source, width, height);
      }
    }
  }

  private applyPoint(node: AdjustmentNode, source: Texture, width: number, height: number, op: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('point', pointFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uOp', { kind: 'int', value: op });
    program.setUniform('uBrightness', numberParam(node, 'brightness', 0));
    program.setUniform('uContrast', numberParam(node, 'contrast', 0));
    program.setUniform('uBlackLevel', numberParam(node, 'blackLevel', 0));
    program.setUniform('uExposure', numberParam(node, 'exposure', 0));
    program.setUniform('uLow', numberParam(node, 'low', 0.5));
    program.setUniform('uHigh', numberParam(node, 'high', 1));
    program.setUniform('uLevels', numberParam(node, 'levels', 8));
    program.setUniform('uMode', { kind: 'int', value: desaturateMode(node.params.mode) });
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    program.setUniform('uHueDistance', numberParam(node, 'hueDistance', 3));
    program.setUniform('uSaturationDistance', numberParam(node, 'saturationDistance', 0.04));
    program.setUniform('uValueDistance', numberParam(node, 'valueDistance', 0.04));
    program.setUniform('uHoldness', numberParam(node, 'holdness', 2));
    program.setUniform('uAmounts', [
      numberParam(node, 'red', 0.2),
      numberParam(node, 'green', 0.2),
      numberParam(node, 'blue', 0.2),
      numberParam(node, 'alpha', 0),
    ]);
    program.setUniform('uFlags', [
      booleanParam(node, 'gaussian', true) ? 1 : 0,
      booleanParam(node, 'independent', true) ? 1 : 0,
      booleanParam(node, 'correlated', false) ? 1 : 0,
      booleanParam(node, 'linear', true) ? 1 : 0,
    ]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLevels(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const levels = levelsParam(node.params.levels);
    const values = new Float32Array(25);
    const clampIn = new Float32Array(5);
    const clampOut = new Float32Array(5);
    const channels = ['value', 'red', 'green', 'blue', 'alpha'] as const;

    channels.forEach((channel, index) => {
      const level = levels[channel];
      const offset = index * 5;
      values[offset] = level.lowInput;
      values[offset + 1] = level.highInput;
      values[offset + 2] = 1 / Math.max(level.gamma, 1e-6);
      values[offset + 3] = level.lowOutput;
      values[offset + 4] = level.highOutput;
      clampIn[index] = level.clampInput ? 1 : 0;
      clampOut[index] = level.clampOutput ? 1 : 0;
    });

    target.bind();
    const program = this.program('levels', levelsFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
    program.setUniform('uLevels', { kind: 'floatArray', value: values });
    program.setUniform('uClampIn', { kind: 'floatArray', value: clampIn });
    program.setUniform('uClampOut', { kind: 'floatArray', value: clampOut });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyCurves(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const lut = this.curveLut(node);
    target.bind();
    const program = this.program('curves', curvesFragmentShader);
    program.use();
    source.bind(0);
    lut.bind(1);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCurveLut', { kind: 'sampler2D', value: 1 });
    program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHueSaturation(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('hue-saturation', hueSaturationFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uHue', { kind: 'floatArray', value: floatArrayParam(node, 'hue', 7) });
    program.setUniform('uSaturation', { kind: 'floatArray', value: floatArrayParam(node, 'saturation', 7) });
    program.setUniform('uLightness', { kind: 'floatArray', value: floatArrayParam(node, 'lightness', 7) });
    program.setUniform('uOverlap', numberParam(node, 'overlap', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorBalance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('color-balance', colorBalanceFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCyanRed', tuple3Param(node, 'cyanRed'));
    program.setUniform('uMagentaGreen', tuple3Param(node, 'magentaGreen'));
    program.setUniform('uYellowBlue', tuple3Param(node, 'yellowBlue'));
    program.setUniform('uPreserveLuminosity', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySelectiveColor(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('selective-color', selectiveColorFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCyan', { kind: 'floatArray', value: floatArrayParam(node, 'cyan', 9) });
    program.setUniform('uMagenta', { kind: 'floatArray', value: floatArrayParam(node, 'magenta', 9) });
    program.setUniform('uYellow', { kind: 'floatArray', value: floatArrayParam(node, 'yellow', 9) });
    program.setUniform('uBlack', { kind: 'floatArray', value: floatArrayParam(node, 'black', 9) });
    program.setUniform('uRelative', { kind: 'int', value: stringParam(node, 'mode', 'relative') === 'absolute' ? 0 : 1 });
    this.quad.drawFullscreen(program);
    return target;
  }

  blurTexture(source: Texture, width: number, height: number, sigma: number): Framebuffer {
    return this.applyGaussianBlur(source, width, height, sigma, sigma);
  }

  private applyGaussianBlur(source: Texture, width: number, height: number, sigmaX: number, sigmaY: number): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    if (xSigma <= 1e-6 && ySigma <= 1e-6) {
      return this.copyToTemp(source, width, height);
    }

    // For sigma above the FIR kernel cap, blur via an image pyramid; otherwise run the direct
    // separable path unchanged (levels === 0 keeps sigma <= 40 bit-stable).
    const plan = gaussianPyramidPlan(xSigma, ySigma, width, height);

    if (plan.levels === 0) {
      return this.applyGaussianBlurDirect(source, width, height, xSigma, ySigma, true, true);
    }

    return this.applyGaussianBlurPyramid(source, plan);
  }

  // Separable FIR Gaussian (two 1D passes). `premultiplyInput` / `unpremultiplyOutput` bracket the
  // whole two-pass run so alpha is premultiplied once on entry and un-premultiplied once on exit;
  // the pyramid path threads them through (false/false) to stay premultiplied across levels.
  private applyGaussianBlurDirect(
    source: Texture,
    width: number,
    height: number,
    sigmaX: number,
    sigmaY: number,
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    if (xSigma > 1e-6) {
      const lastPass = ySigma <= 1e-6;
      owned = this.applyGaussianPass(current, width, height, xSigma, [1, 0], premultiplyInput, lastPass && unpremultiplyOutput);
      current = owned.texture;
    }

    if (ySigma > 1e-6) {
      const firstPass = owned === null;
      const pass = this.applyGaussianPass(current, width, height, ySigma, [0, 1], firstPass && premultiplyInput, unpremultiplyOutput);

      if (owned) {
        this.pool.release(owned);
      }

      owned = pass;
    }

    return owned ?? this.copyToTemp(source, width, height);
  }

  // Large-sigma path: downsample by powers of two (per axis) until the residual sigma fits the FIR
  // cap, blur there, then bilinear-upsample back. Stays in premultiplied space across every level
  // (premultiply on the first downsample, un-premultiply on the final upsample) so transparent
  // pixels never bleed dark fringes — matching the direct path's alpha handling.
  private applyGaussianBlurPyramid(source: Texture, plan: ReturnType<typeof gaussianPyramidPlan>): Framebuffer {
    const { levels, dims, residualSigmaX, residualSigmaY } = plan;

    let current: Texture = source;
    const downs: Framebuffer[] = [];

    for (let level = 0; level < levels; level += 1) {
      const src = dims[level];
      const dst = dims[level + 1];
      const fb = this.applyDownsample(current, src.width, src.height, dst.width, dst.height, level === 0);
      downs.push(fb);
      current = fb.texture;
    }

    const small = dims[levels];
    const blurred = this.applyGaussianBlurDirect(current, small.width, small.height, residualSigmaX, residualSigmaY, false, false);

    for (const fb of downs) {
      this.pool.release(fb);
    }

    let up = blurred;

    for (let level = levels - 1; level >= 0; level -= 1) {
      const src = dims[level + 1];
      const dst = dims[level];
      const fb = this.applyUpsample(up.texture, src.width, src.height, dst.width, dst.height, level === 0);
      this.pool.release(up);
      up = fb;
    }

    return up;
  }

  private applyDownsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    premultiply: boolean,
  ): Framebuffer {
    const target = this.pool.acquire(dstWidth, dstHeight);
    const program = this.program('gaussian-downsample', downsampleFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uHalfTexel', [dstWidth < srcWidth ? 0.5 / srcWidth : 0, dstHeight < srcHeight ? 0.5 / srcHeight : 0]);
    program.setUniform('uPremultiply', { kind: 'int', value: premultiply ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyUpsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    unpremultiply: boolean,
  ): Framebuffer {
    const target = this.pool.acquire(dstWidth, dstHeight);
    const program = this.program('gaussian-upsample', upsampleFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uSrcSize', [srcWidth, srcHeight]);
    program.setUniform('uUnpremultiply', { kind: 'int', value: unpremultiply ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGaussianPass(
    source: Texture,
    width: number,
    height: number,
    sigma: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const half = gaussianHalf(sigma);
    const target = this.pool.acquire(width, height);
    const program = this.program('gaussian-' + half.toString(), gaussianFragmentShader(half));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uDir', dir);
    program.setUniform('uSigma', sigma);
    program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
    program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyUnsharp(source: Texture, width: number, height: number, stdDev: number, scale: number, threshold: number): Framebuffer {
    const blurred = this.applyGaussianBlur(source, width, height, stdDev, stdDev);
    const target = this.pool.acquire(width, height);
    const program = this.program('unsharp', unsharpFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uScale', scale);
    program.setUniform('uThreshold', threshold);
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyPixelize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const sizeX = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeX', 16))));
    const sizeY = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeY', 16))));
    const target = this.pool.acquire(width, height);
    const program = this.program('pixelize-' + sizeX.toString() + 'x' + sizeY.toString(), pixelizeFragmentShader(sizeX, sizeY));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uOffset', [numberParam(node, 'offsetX', 0), numberParam(node, 'offsetY', 0)]);
    program.setUniform('uRatio', [
      Math.max(0.01, Math.min(1, numberParam(node, 'ratioX', 1))),
      Math.max(0.01, Math.min(1, numberParam(node, 'ratioY', 1))),
    ]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private copyToTemp(source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    this.copyInto(source, target);
    return target;
  }

  private copyInto(source: Texture, target: Framebuffer): void {
    const program = this.program('copy', copyFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(program);
  }

  private applyVibrance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('vibrance', vibranceFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uVibrance', numberParam(node, 'vibrance', 0));
    program.setUniform('uSaturation', numberParam(node, 'saturation', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorTemperature(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('color-temperature', colorTemperatureFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTemperature', numberParam(node, 'temperature', 0));
    program.setUniform('uTint', numberParam(node, 'tint', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyBlackWhite(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('black-white', blackWhiteFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uWeights', {
      kind: 'floatArray',
      value: new Float32Array([
        numberParam(node, 'red', 0.4),
        numberParam(node, 'yellow', 0.6),
        numberParam(node, 'green', 0.4),
        numberParam(node, 'cyan', 0.6),
        numberParam(node, 'blue', 0.2),
        numberParam(node, 'magenta', 0.8),
      ]),
    });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyChannelMixer(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('channel-mixer', channelMixerFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uRowR', [numberParam(node, 'rr', 1), numberParam(node, 'rg', 0), numberParam(node, 'rb', 0)]);
    program.setUniform('uRowG', [numberParam(node, 'gr', 0), numberParam(node, 'gg', 1), numberParam(node, 'gb', 0)]);
    program.setUniform('uRowB', [numberParam(node, 'br', 0), numberParam(node, 'bg', 0), numberParam(node, 'bb', 1)]);
    program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', false) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySolarize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('solarize', solarizeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uThreshold', numberParam(node, 'threshold', 0.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyBoxBlur(source: Texture, width: number, height: number, radiusX: number, radiusY: number): Framebuffer {
    const rx = Math.max(0, Math.min(50, Math.round(radiusX)));
    const ry = Math.max(0, Math.min(50, Math.round(radiusY)));

    if (rx <= 0 && ry <= 0) {
      return this.copyToTemp(source, width, height);
    }

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    if (rx > 0) {
      owned = this.applyBoxPass(current, width, height, rx, [1, 0], true, ry <= 0);
      current = owned.texture;
    }

    if (ry > 0) {
      const pass = this.applyBoxPass(current, width, height, ry, [0, 1], owned === null, true);

      if (owned) {
        this.pool.release(owned);
      }

      owned = pass;
    }

    return owned ?? this.copyToTemp(source, width, height);
  }

  private applyBoxPass(
    source: Texture,
    width: number,
    height: number,
    radius: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const r = Math.max(1, Math.round(radius));
    const target = this.pool.acquire(width, height);
    const program = this.program('box-' + r.toString(), boxBlurFragmentShader(r));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uDir', dir);
    program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
    program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyMotionBlur(source: Texture, width: number, height: number, distance: number, angle: number): Framebuffer {
    const dist = Math.max(0, distance);

    if (dist < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    const taps = Math.max(2, Math.min(128, Math.round(dist) + 1));
    const target = this.pool.acquire(width, height);
    const program = this.program('motion-' + taps.toString(), motionBlurFragmentShader(taps));
    const rad = (angle * Math.PI) / 180;
    const stepPx = dist / (taps - 1);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uDelta', [(Math.cos(rad) * stepPx) / width, (Math.sin(rad) * stepPx) / height]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyRadialBlur(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = Math.max(0, Math.min(100, numberParam(node, 'amount', 20)));
    if (amount < 0.5) {
      return this.copyToTemp(source, width, height);
    }
    const isZoom = stringParam(node, 'mode', 'spin') === 'zoom';
    // Map the 0..100 slider to a per-tap span: spin sweeps up to ~34° total arc,
    // zoom up to ±30% scale across the tap range.
    const scaled = (amount / 100) * 0.6;
    const target = this.pool.acquire(width, height);
    const program = this.program('radial-blur', radialBlurFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCenter', [numberParam(node, 'centerX', 0.5), numberParam(node, 'centerY', 0.5)]);
    program.setUniform('uAmount', scaled);
    program.setUniform('uMode', { kind: 'int', value: isZoom ? 1 : 0 });
    program.setUniform('uAspect', width / height);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyVignette(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('vignette', vignetteFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uAmount', numberParam(node, 'amount', -0.5));
    program.setUniform('uMidpoint', numberParam(node, 'midpoint', 0.5));
    program.setUniform('uRoundness', numberParam(node, 'roundness', 0.5));
    program.setUniform('uFeather', numberParam(node, 'feather', 0.4));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyEmboss(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('emboss', embossFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAzimuth', numberParam(node, 'azimuth', 135));
    program.setUniform('uElevation', numberParam(node, 'elevation', 45));
    program.setUniform('uDepth', numberParam(node, 'depth', 2));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyEdgeDetect(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('edge-detect', edgeDetectFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmount', numberParam(node, 'amount', 1.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHalftone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('halftone', halftoneFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uDotSize', Math.max(2, numberParam(node, 'dotSize', 8)));
    program.setUniform('uAngle', numberParam(node, 'angle', 45));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGlow(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = numberParam(node, 'radius', 8);
    const strength = numberParam(node, 'strength', 0.7);
    const threshold = numberParam(node, 'threshold', 0.4);

    const bright = this.pool.acquire(width, height);
    const brightProgram = this.program('bright-pass', brightPassFragmentShader);
    bright.bind();
    brightProgram.use();
    source.bind(0);
    brightProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    brightProgram.setUniform('uThreshold', threshold);
    this.quad.drawFullscreen(brightProgram);

    const blurred = this.applyGaussianBlur(bright.texture, width, height, radius, radius);
    this.pool.release(bright);

    const target = this.pool.acquire(width, height);
    const compositeProgram = this.program('glow-composite', glowCompositeFragmentShader);
    target.bind();
    compositeProgram.use();
    source.bind(0);
    blurred.texture.bind(1);
    compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    compositeProgram.setUniform('uGlow', { kind: 'sampler2D', value: 1 });
    compositeProgram.setUniform('uStrength', strength);
    this.quad.drawFullscreen(compositeProgram);
    this.pool.release(blurred);
    return target;
  }

  private applyDistort(
    node: AdjustmentNode,
    source: Texture,
    width: number,
    height: number,
    key: string,
    shader: string,
  ): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program(key, shader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAngle', numberParam(node, 'angle', 180));
    program.setUniform('uRadius', numberParam(node, 'radius', 0.6));
    program.setUniform('uAmplitude', numberParam(node, 'amplitude', 10));
    program.setUniform('uWavelength', Math.max(1, numberParam(node, 'wavelength', 40)));
    program.setUniform('uOrient', { kind: 'int', value: orientationCode(stringParam(node, 'orientation', 'horizontal')) });
    program.setUniform('uPhase', numberParam(node, 'phase', 0));
    program.setUniform('uCenter', [numberParam(node, 'centerX', 0.5), numberParam(node, 'centerY', 0.5)]);
    program.setUniform('uAmount', numberParam(node, 'amount', 0.5));
    program.setUniform('uMain', numberParam(node, 'main', 0));
    program.setUniform('uEdge', numberParam(node, 'edge', 0));
    program.setUniform('uZoom', numberParam(node, 'zoom', 0));
    program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'rect-to-polar') === 'polar-to-rect' ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySpread(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('spread', spreadFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmountX', Math.max(0, numberParam(node, 'amountX', 5)));
    program.setUniform('uAmountY', Math.max(0, numberParam(node, 'amountY', 5)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGradientMap(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('gradient-map', gradientMapFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadow', '#1b1b3a'));
    program.setUniform('uHighlight', colorParam(node, 'highlight', '#f3d9a4'));
    program.setUniform('uMix', numberParam(node, 'mix', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyTritone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('tritone', tritoneFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadow', '#241a33'));
    program.setUniform('uMidtone', colorParam(node, 'midtone', '#9c5f86'));
    program.setUniform('uHighlight', colorParam(node, 'highlight', '#f4dbaa'));
    program.setUniform('uAmount', numberParam(node, 'amount', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySepia(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('sepia', sepiaFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAmount', numberParam(node, 'amount', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyPhotoFilter(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('photo-filter', photoFilterFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uColor', colorParam(node, 'color', '#ec8a00'));
    program.setUniform('uDensity', numberParam(node, 'density', 0.25));
    program.setUniform('uPreserve', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorFill(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('color-fill', colorFillFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uColor', colorParam(node, 'color', '#3b82f6'));
    program.setUniform('uOpacity', numberParam(node, 'opacity', 0.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyClarity(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = numberParam(node, 'amount', 0.3);
    const radius = Math.max(1, numberParam(node, 'radius', 40));
    const blurred = this.applyGaussianBlur(source, width, height, radius, radius);
    const target = this.pool.acquire(width, height);
    const program = this.program('clarity', clarityFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uAmount', amount);
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applySplitToning(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('split-toning', splitToningFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadowColor', '#1f3a5f'));
    program.setUniform('uHighlight', colorParam(node, 'highlightColor', '#f0c060'));
    program.setUniform('uBalance', numberParam(node, 'balance', 0));
    program.setUniform('uAmount', numberParam(node, 'amount', 0.4));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyChromaticAberration(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('chromatic-aberration', chromaticAberrationFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmount', numberParam(node, 'amount', 6));
    program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'radial') === 'linear' ? 1 : 0 });
    program.setUniform('uAngle', numberParam(node, 'angle', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyFilmGrain(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('film-grain', filmGrainFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uIntensity', numberParam(node, 'intensity', 0.15));
    program.setUniform('uSize', Math.max(0.5, numberParam(node, 'size', 1)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyKaleidoscope(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('kaleidoscope', kaleidoscopeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uSegments', Math.max(3, numberParam(node, 'segments', 6)));
    program.setUniform('uAngle', numberParam(node, 'angle', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyOilPaint(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(1, Math.min(6, Math.round(numberParam(node, 'radius', 4))));
    const target = this.pool.acquire(width, height);
    const program = this.program('oil-paint-' + radius.toString(), oilPaintFragmentShader(radius));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyTiltShift(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const blur = Math.max(0, numberParam(node, 'blur', 14));

    if (blur < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    const blurred = this.applyGaussianBlur(source, width, height, blur, blur);
    const target = this.pool.acquire(width, height);
    const program = this.program('tilt-shift', tiltShiftCompositeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uCenter', numberParam(node, 'center', 0.5));
    program.setUniform('uWidth', numberParam(node, 'width', 0.22));
    program.setUniform('uOrient', { kind: 'int', value: stringParam(node, 'orientation', 'horizontal') === 'vertical' ? 1 : 0 });
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyScanlines(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('scanlines', scanlinesFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uIntensity', numberParam(node, 'intensity', 0.4));
    program.setUniform('uLineSize', Math.max(1, numberParam(node, 'lineSize', 2)));
    program.setUniform('uRgbOffset', numberParam(node, 'rgbOffset', 1.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHighPass(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(0.5, numberParam(node, 'radius', 10));
    const blurred = this.applyGaussianBlur(source, width, height, radius, radius);
    const target = this.pool.acquire(width, height);
    const program = this.program('high-pass', highPassFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyComic(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('comic', comicFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 4)));
    program.setUniform('uEdge', Math.max(0, numberParam(node, 'edge', 2)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySketch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('sketch', sketchFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uStrength', Math.max(0.01, numberParam(node, 'strength', 2)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyDither(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('dither', ditherFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 3)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGlitch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('glitch', glitchFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 0.5))));
    program.setUniform('uBlock', Math.max(2, numberParam(node, 'blockSize', 24)));
    program.setUniform('uShift', Math.max(0, numberParam(node, 'rgbShift', 8)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyClouds(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('clouds', cloudsFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uScale', Math.max(0.1, numberParam(node, 'scale', 8)));
    program.setUniform('uDetail', Math.max(1, numberParam(node, 'detail', 6)));
    program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 1))));
    program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
    program.setUniform('uColor1', colorParam(node, 'color1', '#10131c'));
    program.setUniform('uColor2', colorParam(node, 'color2', '#e8eefc'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private mixTextures(input: Texture, adjusted: Texture, width: number, height: number, mix: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('effect-fade', effectFadeFragmentShader);
    target.bind();
    program.use();
    input.bind(0);
    adjusted.bind(1);
    program.setUniform('uInput', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
    program.setUniform('uMix', mix);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLensFlare(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('lens-flare', lensFlareFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uPos', [
      Math.min(1, Math.max(0, numberParam(node, 'posX', 0.7))),
      Math.min(1, Math.max(0, numberParam(node, 'posY', 0.3))),
    ]);
    program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
    program.setUniform('uSize', Math.max(0.05, numberParam(node, 'size', 1)));
    program.setUniform('uColor', colorParam(node, 'color', '#fff0cc'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLightLeak(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('light-leak', lightLeakFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAngle', numberParam(node, 'angle', 45));
    program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
    program.setUniform('uCoverage', Math.min(1, Math.max(0.05, numberParam(node, 'coverage', 0.5))));
    program.setUniform('uColor', colorParam(node, 'color', '#ff7a3c'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySelectionClip(original: Texture, adjusted: Texture, width: number, height: number, selectionClip: SelectionClip): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('selection-clip', selectionClipFragmentShader);
    target.bind();
    program.use();
    original.bind(0);
    adjusted.bind(1);
    selectionClip.texture.bind(2);
    program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
    program.setUniform('uSelection', { kind: 'sampler2D', value: 2 });
    program.setUniform('uSourceSize', [width, height]);
    program.setUniform('uDocumentSize', selectionClip.documentSize);
    program.setUniform('uLayerOffset', selectionClip.layerOffset);
    program.setUniform('uLayerSize', selectionClip.layerSize);
    program.setUniform('uLayerRotation', selectionClip.layerRotation);
    program.setUniform('uLayerIsDocument', { kind: 'int', value: selectionClip.layerIsDocument ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private curveLut(node: AdjustmentNode): Texture {
    const curves = curveParam(node.params.curves);
    const key = stableParamHash(curves);
    const cached = this.lutCache.get(node.id);

    if (cached && cached.key === key) {
      return cached.texture;
    }

    const data = buildCurveLut(curves);
    const texture = cached?.texture ?? new Texture(this.gl, {
      width: 256,
      height: 2,
      internalFormat: this.gl.RGBA32F,
      format: this.gl.RGBA,
      type: this.gl.FLOAT,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    texture.uploadPixels(data, this.gl.RGBA, this.gl.FLOAT);
    this.lutCache.set(node.id, { key, texture });

    return texture;
  }

  private createFramebuffer(width: number, height: number): Framebuffer {
    return Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private program(key: string, fragmentShader: string): Program {
    const cached = this.programs.get(key);

    if (cached) {
      return cached;
    }

    const program = new Program(this.gl, fullscreenVertexShader, fragmentShader);
    this.programs.set(key, program);
    return program;
  }
}

function colorParam(node: AdjustmentNode, name: string, fallback: string): [number, number, number] {
  const raw = node.params[name];
  const hex = typeof raw === 'string' ? raw : fallback;
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

  if (!match) {
    return [0, 0, 0];
  }

  const value = parseInt(match[1], 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function orientationCode(value: string): number {
  if (value === 'vertical') {
    return 1;
  }

  if (value === 'both') {
    return 2;
  }

  return 0;
}

function numberParam(node: AdjustmentNode, name: string, fallback: number): number {
  const value = node.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringParam(node: AdjustmentNode, name: string, fallback: string): string {
  const value = node.params[name];
  return typeof value === 'string' ? value : fallback;
}

function booleanParam(node: AdjustmentNode, name: string, fallback: boolean): boolean {
  const value = node.params[name];
  return typeof value === 'boolean' ? value : fallback;
}

function floatArrayParam(node: AdjustmentNode, name: string, length: number): Float32Array {
  const value = node.params[name];
  const result = new Float32Array(length);

  if (Array.isArray(value)) {
    for (let index = 0; index < length; index += 1) {
      const item = value[index];
      result[index] = typeof item === 'number' && Number.isFinite(item) ? item : 0;
    }
  }

  return result;
}

function tuple3Param(node: AdjustmentNode, name: string): readonly [number, number, number] {
  const value = node.params[name];

  if (!Array.isArray(value)) {
    return [0, 0, 0];
  }

  return [
    typeof value[0] === 'number' ? value[0] : 0,
    typeof value[1] === 'number' ? value[1] : 0,
    typeof value[2] === 'number' ? value[2] : 0,
  ];
}

function desaturateMode(value: AdjustmentParamValue | undefined): number {
  if (value === 'luma') return 1;
  if (value === 'lightness') return 2;
  if (value === 'average') return 3;
  if (value === 'value') return 4;
  return 0;
}

function levelsParam(value: AdjustmentParamValue | undefined): LevelsMap {
  return isLevelsMap(value) ? value : defaultLevelsMap();
}

function curveParam(value: AdjustmentParamValue | undefined): CurveMap {
  return isCurveMap(value) ? value : defaultCurveMap();
}

function gaussianHalf(sigma: number): number {
  if (sigma <= 1e-6) {
    return 0;
  }

  let clen = Math.ceil(sigma * 6.5);
  clen += (clen + 1) % 2;
  return Math.min(160, Math.max(1, Math.floor((clen - 1) / 2)));
}

function buildCurveLut(curves: CurveMap): Float32Array {
  const data = new Float32Array(256 * 2 * 4);
  const value = bakeCurve(curves.value);
  const red = bakeCurve(curves.red);
  const green = bakeCurve(curves.green);
  const blue = bakeCurve(curves.blue);
  const alpha = bakeCurve(curves.alpha);

  for (let index = 0; index < 256; index += 1) {
    const row0 = index * 4;
    const row1 = 256 * 4 + index * 4;
    data[row0] = value[index] ?? index / 255;
    data[row0 + 1] = red[index] ?? index / 255;
    data[row0 + 2] = green[index] ?? index / 255;
    data[row0 + 3] = blue[index] ?? index / 255;
    data[row1] = alpha[index] ?? index / 255;
    data[row1 + 1] = 0;
    data[row1 + 2] = 0;
    data[row1 + 3] = 1;
  }

  return data;
}

function bakeCurve(points: CurveControlPoint[]): Float32Array {
  const sorted = normalizedPoints(points);
  const lut = new Float32Array(256);

  for (let index = 0; index < 256; index += 1) {
    const x = index / 255;
    let segment = 0;

    while (segment < sorted.length - 2 && x > sorted[segment + 1]!.x) {
      segment += 1;
    }

    const p0 = sorted[segment]!;
    const p3 = sorted[Math.min(segment + 1, sorted.length - 1)]!;
    const dx = Math.max(p3.x - p0.x, 1e-6);
    const t = Math.min(1, Math.max(0, (x - p0.x) / dx));
    const prev = sorted[Math.max(0, segment - 1)]!;
    const next = sorted[Math.min(sorted.length - 1, segment + 2)]!;
    const slope0 = slope(prev, p3);
    const slope3 = slope(p0, next);
    const x1 = p0.x + dx / 3;
    const x2 = p0.x + (2 * dx) / 3;
    const y1 = p0.y + slope0 * (x1 - p0.x);
    const y2 = p3.y - slope3 * (p3.x - x2);
    lut[index] = clamp01(cubic(p0.y, y1, y2, p3.y, t));
  }

  return lut;
}

function normalizedPoints(points: CurveControlPoint[]): CurveControlPoint[] {
  const valid = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) }))
    .sort((a, b) => a.x - b.x);
  const deduped: CurveControlPoint[] = [];

  for (const point of valid) {
    const last = deduped[deduped.length - 1];

    if (last && Math.abs(last.x - point.x) < 1e-6) {
      deduped[deduped.length - 1] = point;
    } else {
      deduped.push(point);
    }
  }

  if (deduped.length === 0 || deduped[0]!.x > 0) {
    deduped.unshift({ x: 0, y: deduped[0]?.y ?? 0 });
  }

  if (deduped[deduped.length - 1]!.x < 1) {
    deduped.push({ x: 1, y: deduped[deduped.length - 1]?.y ?? 1 });
  }

  return deduped.length >= 2 ? deduped : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
}

function slope(a: CurveControlPoint, b: CurveControlPoint): number {
  return (b.y - a.y) / Math.max(b.x - a.x, 1e-6);
}

function cubic(y0: number, y1: number, y2: number, y3: number, t: number): number {
  const omt = 1 - t;
  return y0 * omt * omt * omt + 3 * y1 * omt * omt * t + 3 * y2 * omt * t * t + y3 * t * t * t;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
