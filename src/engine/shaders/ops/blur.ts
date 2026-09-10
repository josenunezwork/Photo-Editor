import { colorManagementGLSL, premultipliedMixGLSL } from '@/engine/shaders/common';

export const unsharpFragmentShader = [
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

export function gaussianFragmentShader(half: number): string {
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
    '  vec4 centerColor = texture(uSource, vUv);',
    '  if (uPremultiplyInput == 1) centerColor.rgb *= centerColor.a;',
    '  bvec4 constantChannels = bvec4(true);',
    '  vec4 acc = vec4(0.0);',
    '  float wsum = 0.0;',
    '  float inv2s2 = 1.0 / (2.0 * uSigma * uSigma);',
    '  for (int i = -HALF; i <= HALF; i++) {',
    '    float fi = float(i);',
    '    float w = exp(-(fi * fi) * inv2s2);',
    '    vec4 sampleColor = texture(uSource, vUv + uDir * uTexel * fi);',
    '    if (uPremultiplyInput == 1) sampleColor.rgb *= sampleColor.a;',
    '    constantChannels = bvec4(constantChannels.x && sampleColor.x == centerColor.x,',
    '      constantChannels.y && sampleColor.y == centerColor.y,',
    '      constantChannels.z && sampleColor.z == centerColor.z,',
    '      constantChannels.w && sampleColor.w == centerColor.w);',
    '    acc += sampleColor * w;',
    '    wsum += w;',
    '  }',
    '  vec4 result = acc / max(wsum, 0.000001);',
    // The normalized FIR has exact DC gain: sum(w*c)/sum(w) = c. Preserve that
    // identity per premultiplied channel before storage or unpremultiplication;
    // vector accumulation/division can otherwise round opaque alpha below 1.
    '  result = mix(result, centerColor, constantChannels);',
    '  if (uUnpremultiplyOutput == 1 && result.a > 0.000001) result.rgb /= result.a;',
    '  outColor = result;',
    '}',
  ].join('\n');
}

export function boxBlurFragmentShader(radius: number): string {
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

export function motionBlurFragmentShader(taps: number): string {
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
export const RADIAL_BLUR_TAPS = 24;
export const radialBlurFragmentShader = `#version 300 es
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

export const clarityFragmentShader = `#version 300 es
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

export const highPassFragmentShader = `#version 300 es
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

export const tiltShiftCompositeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uOriginal;
uniform sampler2D uBlurred;
uniform float uCenter;
uniform float uWidth;
uniform int uOrient;
out vec4 outColor;
${premultipliedMixGLSL}
void main() {
  float pos = (uOrient == 0) ? vUv.y : vUv.x;
  float t = smoothstep(uWidth, uWidth + 0.18, abs(pos - uCenter));
  // The blurred operand's alpha differs from the original's wherever the layer has a
  // transparent edge, so the transition band must interpolate premultiplied; a straight
  // mix would drag the hidden RGB of the more transparent side into the visible colour.
  outColor = mix_straight_alpha(texture(uOriginal, vUv), texture(uBlurred, vUv), t);
}`;
