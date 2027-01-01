import { colorManagementGLSL } from '@/engine/shaders/common';

// The sRGB↔HSL pair three adjustments share. Hue/Saturation, Color Balance and
// Selective Color must bucket hue identically, so the wrap and the `d > EPSILON`
// early-out are declared once here. `tone.ts` keeps its own copy on purpose: it
// tests `d > 1e-7` where EPSILON is 1e-6, so the two are not interchangeable.
const RGB2HSL_GLSL_LINES = [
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
] as const;

const HSL2RGB_GLSL_LINES = [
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
] as const;

/**
 * 3D LUTs declare their domain in encoded `.cube` values. The editor keeps
 * pixels and LUT payloads linear. Alpha is always passed through.
 * Exact lattice fetches and highp interpolation avoid driver-dependent filtering weights.
 */
export const lut3dFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'precision highp sampler3D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler3D uLut;',
  'uniform vec3 uDomainMin;',
  'uniform vec3 uDomainMax;',
  'uniform float uLutSize;',
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec3 lutSample(vec3 normalized) {',
  '  vec3 scaled = normalized * (uLutSize - 1.0);',
  '  ivec3 low = ivec3(floor(scaled)); ivec3 high = min(low + 1, ivec3(int(uLutSize) - 1)); vec3 fraction = fract(scaled);',
  '  vec3 a = mix(texelFetch(uLut, ivec3(low.x, low.y, low.z), 0).rgb, texelFetch(uLut, ivec3(high.x, low.y, low.z), 0).rgb, fraction.x);',
  '  vec3 b = mix(texelFetch(uLut, ivec3(low.x, high.y, low.z), 0).rgb, texelFetch(uLut, ivec3(high.x, high.y, low.z), 0).rgb, fraction.x);',
  '  vec3 c = mix(texelFetch(uLut, ivec3(low.x, low.y, high.z), 0).rgb, texelFetch(uLut, ivec3(high.x, low.y, high.z), 0).rgb, fraction.x);',
  '  vec3 d = mix(texelFetch(uLut, ivec3(low.x, high.y, high.z), 0).rgb, texelFetch(uLut, ivec3(high.x, high.y, high.z), 0).rgb, fraction.x);',
  '  return mix(mix(a, b, fraction.y), mix(c, d, fraction.y), fraction.z);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec3 domain = max(uDomainMax - uDomainMin, vec3(1e-6));',
  '  vec3 coordinate = clamp((source.rgb - uDomainMin) / domain, 0.0, 1.0);',
  '  vec3 lookedUp = lutSample(coordinate);',
  '  outColor = vec4(lookedUp, source.a);',
  '}',
].join('\n');

export const hueSaturationFragmentShader = [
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
  'uniform int uSmoothRanges;',
  'out vec4 outColor;',
  colorManagementGLSL,
  ...RGB2HSL_GLSL_LINES,
  ...HSL2RGB_GLSL_LINES,
  'vec3 hueSaturation(vec3 hsl) {',
  '  float h6 = hsl.x * 6.0;',
  '  if (uSmoothRanges == 1) {',
  '    float w = 0.25 + 0.25 * clamp(uOverlap, 0.0, 1.0);',
  '    float loF = floor(h6);',
  '    int lo = int(loF);',
  '    int pr = (lo % 6) + 1;',
  '    int sr = ((lo + 1) % 6) + 1;',
  '    float sI = smoothstep(-w, w, h6 - (loF + 0.5));',
  '    float hv = mix(uHue[pr], uHue[sr], sI);',
  '    float sv = mix(uSaturation[pr], uSaturation[sr], sI);',
  '    float lv = uLightness[0] + mix(uLightness[pr], uLightness[sr], sI);',
  '    float H = fract(hsl.x + (uHue[0] + hv) * 0.5);',
  '    float S = clamp(hsl.y * (1.0 + uSaturation[0] + sv), 0.0, 1.0);',
  '    float L = (lv < 0.0) ? hsl.z * (lv + 1.0) : hsl.z + lv * (1.0 - hsl.z);',
  '    return vec3(H, S, L);',
  '  }',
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

export const colorBalanceFragmentShader = [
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
  ...RGB2HSL_GLSL_LINES,
  ...HSL2RGB_GLSL_LINES,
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

/** The nine Selective Color slider rows (Reds, Yellows, Greens, Cyans, Blues, Magentas, Whites, Neutrals, Blacks). */
export interface SelectiveColorInks { cyan: readonly number[]; magenta: readonly number[]; yellow: readonly number[]; black: readonly number[] }

/**
 * Channel-bound Selective Color range weights for one sRGB pixel, in slider order. Each range applies only where its
 * channel is the largest (Reds, Greens, Blues: max - mid) or smallest (Cyans, Magentas, Yellows: mid - min); Whites
 * take 2*min - 1, Blacks 1 - 2*max and Neutrals 1 - |max - 0.5| - |min - 0.5|. Together they sum to 1.
 */
export function selectiveColorWeights(r: number, g: number, b: number): number[] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const md = Math.max(Math.min(r, g), Math.min(Math.max(r, g), b));
  const top = (v: number) => (v === mx ? mx - md : 0);
  const bottom = (v: number) => (v === mn ? md - mn : 0);
  return [
    top(r), bottom(b), top(g), bottom(r), top(b), bottom(g),
    Math.max(0, 2 * mn - 1), Math.max(0, 1 - Math.abs(mx - 0.5) - Math.abs(mn - 0.5)), Math.max(0, 1 - 2 * mx),
  ];
}

/**
 * One sRGB pixel through the channel-bound Selective Color: the TypeScript twin of
 * `selectiveColorChannelBoundFragmentShader`; they change together. Per range and channel the shift is
 * (-1 - ink) * black - ink, times the channel's own ink (1 - v) in Relative, clipped to [-v, 1 - v], then weighted.
 */
export function selectiveColorChannelBoundPixel(rgb: readonly [number, number, number], inks: SelectiveColorInks, relative: boolean): [number, number, number] {
  const w = selectiveColorWeights(...rgb);
  const rows = [inks.cyan, inks.magenta, inks.yellow];
  return rgb.map((v, channel) => {
    let shift = 0;
    for (let range = 0; range < 9; range++) {
      if (w[range]! <= 0) continue;
      const ink = rows[channel]![range] ?? 0;
      let step = (-1 - ink) * (inks.black[range] ?? 0) - ink;
      if (relative) step *= 1 - v;
      shift += w[range]! * Math.min(1 - v, Math.max(-v, step));
    }
    return Math.min(1, Math.max(0, v + shift));
  }) as [number, number, number];
}

// Photoshop-style Selective Color: per-hue-range CMYK ink adjustment. Nine ranges in a fixed
// order — Reds, Yellows, Greens, Cyans, Blues, Magentas (chromatic), then Whites, Neutrals,
// Blacks (tonal). Each pixel's membership in the six chromatic ranges is a saturation-weighted
// triangular blend of the two nearest hue sextants (mirrors the hue-saturation bucket logic);
// the three tonal ranges partition lightness and are weighted by desaturation, so the nine
// weights form a partition of unity. Deltas are applied to CMY inks (c=1-r, etc.); the Black
// slider shifts all three channels. Relative mode scales each delta by the ink already present
// (ink*(1+delta)); absolute adds directly. Alpha is preserved.
export const selectiveColorFragmentShader = [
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
  ...RGB2HSL_GLSL_LINES,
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

/**
 * Selective Color for nodes carrying the hidden `channelBound: 1` setting (see `selectiveColorChannelBoundPixel`). Same
 * nine ranges and uniforms as `selectiveColorFragmentShader`; nodes without the setting keep that shader.
 */
export const selectiveColorChannelBoundFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform float uCyan[9];',
  'uniform float uMagenta[9];',
  'uniform float uYellow[9];',
  'uniform float uBlack[9];',
  'uniform int uRelative;',
  'out vec4 outColor;',
  colorManagementGLSL,
  '// One channel of one range: the ink change, scaled by the ink present in Relative, kept inside [-v, 1 - v].',
  'float rangeShift(float v, float ink, float k, bool relative) {',
  '  float shift = (-1.0 - ink) * k - ink;',
  '  if (relative) shift *= 1.0 - v;',
  '  return clamp(shift, -v, 1.0 - v);',
  '}',
  'void main() {',
  '  vec4 source = texture(uSource, vUv);',
  '  vec3 rgb = linear_to_srgb(clamp(source.rgb, 0.0, 1.0));',
  '  float mx = max(rgb.r, max(rgb.g, rgb.b));',
  '  float mn = min(rgb.r, min(rgb.g, rgb.b));',
  '  float md = max(min(rgb.r, rgb.g), min(max(rgb.r, rgb.g), rgb.b));',
  '  float w[9];',
  '  w[0] = rgb.r == mx ? mx - md : 0.0;',
  '  w[1] = rgb.b == mn ? md - mn : 0.0;',
  '  w[2] = rgb.g == mx ? mx - md : 0.0;',
  '  w[3] = rgb.r == mn ? md - mn : 0.0;',
  '  w[4] = rgb.b == mx ? mx - md : 0.0;',
  '  w[5] = rgb.g == mn ? md - mn : 0.0;',
  '  w[6] = max(0.0, 2.0 * mn - 1.0);',
  '  w[7] = max(0.0, 1.0 - abs(mx - 0.5) - abs(mn - 0.5));',
  '  w[8] = max(0.0, 1.0 - 2.0 * mx);',
  '  bool relative = uRelative == 1;',
  '  vec3 shift = vec3(0.0);',
  '  for (int r = 0; r < 9; r++) {',
  '    if (w[r] <= 0.0) continue;',
  '    shift += w[r] * vec3(',
  '      rangeShift(rgb.r, uCyan[r], uBlack[r], relative),',
  '      rangeShift(rgb.g, uMagenta[r], uBlack[r], relative),',
  '      rangeShift(rgb.b, uYellow[r], uBlack[r], relative));',
  '  }',
  '  outColor = vec4(srgb_to_linear(clamp(rgb + shift, 0.0, 1.0)), source.a);',
  '}',
].join('\n');

export const vibranceFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uVibrance;
uniform float uSaturation;
uniform int uEvenSkin;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(p.r, max(p.g, p.b)) - min(p.r, min(p.g, p.b));
  // The same rule as vibranceColorfulness in engine/ops/curveMath.ts; change both.
  float most = max(p.r, max(p.g, p.b));
  if (uEvenSkin == 1 && p.r >= most && sat > 0.0) {
    float hue = 60.0 * (p.g - p.b) / sat;
    float skin = smoothstep(-15.0, 8.0, hue) * (1.0 - smoothstep(42.0, 60.0, hue));
    sat = max(sat, mix(sat, min(0.35, sat / most), skin));
  }
  float amt = uSaturation + uVibrance * (1.0 - clamp(sat, 0.0, 1.0));
  vec3 o = mix(vec3(luma), p, max(0.0, 1.0 + amt));
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

export const colorTemperatureFragmentShader = `#version 300 es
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

export const blackWhiteFragmentShader = `#version 300 es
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

export const channelMixerFragmentShader = `#version 300 es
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

export const gradientMapFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uGradientRamp;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  // GIMP's Gradient Map replaces the colour with the sampled ramp and carries
  // ramp transparency into the result. Do not silently reinterpret stop
  // opacity as a source-RGB blend; that is a different operation.
  // The ramp holds 256 float samples at luma i/255. Interpolating them here, not with hardware
  // filtering, keeps full precision and puts luma 0 and 1 exactly on the end samples. Colour is
  // weighted by alpha, so a fade into a transparent stop does not darken; where both samples are
  // fully transparent the colour stays the plain mix it was.
  float scaled = clamp(luma, 0.0, 1.0) * 255.0;
  int i0 = int(floor(scaled));
  int i1 = min(i0 + 1, 255);
  float f = scaled - float(i0);
  vec4 s0 = texelFetch(uGradientRamp, ivec2(i0, 0), 0);
  vec4 s1 = texelFetch(uGradientRamp, ivec2(i1, 0), 0);
  float rampAlpha = mix(s0.a, s1.a, f);
  vec3 rampRgb = rampAlpha > 1e-6 ? mix(s0.rgb * s0.a, s1.rgb * s1.a, f) / rampAlpha : mix(s0.rgb, s1.rgb, f);
  outColor = vec4(srgb_to_linear(clamp(rampRgb, 0.0, 1.0)), src.a * rampAlpha);
}`;

export const tritoneFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec3 uShadow;
uniform vec3 uMidtone;
uniform vec3 uHighlight;
uniform vec3 uSourceFinish;
uniform float uFinishLayers;
uniform float uAmount;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  float luma = dot(p, vec3(0.2126, 0.7152, 0.0722));
  if (uFinishLayers > 0.5) {
    // Two layers in linear light: light off a surface is its colour times its shading (diffuse) plus gloss in
    // the light's own colour. Above the lit tone (uSourceFinish) most extra light is gloss, so only a share of
    // it is diffuse; the paint scales the diffuse and the gloss stays at its own level, as on a real repaint.
    // A single gain on both (the ratio branch below) magnifies a black finish's gloss and grain into grit.
    const vec3 w = vec3(0.2126, 0.7152, 0.0722);
    float y = max(dot(src.rgb, w), 0.0);
    float reference = clamp(dot(srgb_to_linear(uSourceFinish), w), 1e-6, 1.0);
    vec3 mid = srgb_to_linear(uMidtone);
    float gain = max(dot(mid, w), 1e-6) / reference;
    float diffuse = y <= reference ? y : reference + 0.15 * (y - reference);
    // A light finish fills its own creases and a dark one deepens them: shading flattens as paint lightens.
    float shade = pow(diffuse / reference, pow(gain, -0.05));
    vec3 lit = mid * shade + (y - diffuse);
    // Gloss over a light colour rolls off toward white instead of clipping into a flat patch.
    // The argument is bounded: white paint on a black finish puts a glint near 70 (2000 at the reference floor),
    // where a driver that evaluates tanh as a ratio of exponentials returns NaN. At 10 the result is already 1.0 in a float.
    vec3 rolled = 0.8 + 0.2 * tanh(min((lit - 0.8) / 0.2, 10.0));
    lit = mix(lit, rolled, step(0.8, lit));
    outColor = vec4(mix(src.rgb, lit, uAmount), src.a);
    return;
  }
  if (any(greaterThan(uSourceFinish, vec3(0.0)))) {
    // Replace codec chroma with the measured diffuse finish while retaining the pixel's luma detail.
    const vec3 w = vec3(0.2126, 0.7152, 0.0722);
    float encodedReference = dot(uSourceFinish, w);
    float reference = clamp(dot(srgb_to_linear(uSourceFinish), w), 1e-6, 1.0 - 1e-6);
    vec3 diffuse = clamp(uSourceFinish + (luma - encodedReference), 0.0, 1.0);
    float light = dot(srgb_to_linear(diffuse), w);
    vec3 mid = srgb_to_linear(uMidtone);
    vec3 mapped = light <= reference
      ? mix(srgb_to_linear(uShadow), mid, light / reference)
      : mix(mid, srgb_to_linear(uHighlight), (light - reference) / (1.0 - reference));
    outColor = vec4(mix(src.rgb, mapped, uAmount), src.a);
    return;
  }
  // Branchless piecewise map: shadows -> midtones over [0, 0.5], midtones -> highlights over [0.5, 1].
  float hi = step(0.5, luma);
  vec3 lowMap = mix(uShadow, uMidtone, clamp(luma * 2.0, 0.0, 1.0));
  vec3 highMap = mix(uMidtone, uHighlight, clamp((luma - 0.5) * 2.0, 0.0, 1.0));
  vec3 mapped = mix(lowMap, highMap, hi);
  vec3 o = mix(p, mapped, uAmount);
  outColor = vec4(srgb_to_linear(clamp(o, 0.0, 1.0)), src.a);
}`;

export const sepiaFragmentShader = `#version 300 es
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

export const photoFilterFragmentShader = `#version 300 es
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

export const colorFillFragmentShader = `#version 300 es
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

export const splitToningFragmentShader = `#version 300 es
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
