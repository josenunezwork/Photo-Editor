import { colorManagementGLSL, halfFloatRangeGLSL, premultipliedMixGLSL } from '@/engine/shaders/common';
import { bilinearGLSL } from './shared';

// Unsharp Mask and per-channel Sharpen: never darker than zero (or than an already-negative input) and alpha-0
// pixels keep their hidden RGB; every other pixel is the older arithmetic unchanged (unsharpAlpha.browser.test.ts).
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
  halfFloatRangeGLSL,
  'void main() {',
  '  vec4 base = texture(uBase, vUv);',
  '  if (base.a <= 0.0) { outColor = base; return; }',
  '  vec4 blurred = texture(uBlurred, vUv);',
  '  vec3 diff = base.rgb - blurred.rgb;',
  '  vec3 gate = (uThreshold <= 0.0) ? vec3(1.0) : step(vec3(uThreshold), abs(diff));',
  '  outColor = vec4(half_range(max(base.rgb + uScale * diff * gate, min(base.rgb, 0.0))), base.a);',
  '}',
].join('\n');

// Static GLSL 3.00 ES Gaussian pass driven by `uniform int uHalf` so dragging radius never
// triggers synchronous main-thread shader compilation or ProgramCache churn.
export const gaussianFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uTexel;',
  'uniform vec2 uDir;',
  'uniform float uSigma;',
  'uniform int uHalf;',
  'uniform int uPremultiplyInput;',
  'uniform int uUnpremultiplyOutput;',
  'out vec4 outColor;',
  'void main() {',
  '  if (uSigma <= 0.000001 || uHalf <= 0) { outColor = texture(uSource, vUv); return; }',
  '  vec4 centerColor = texture(uSource, vUv);',
  '  if (uPremultiplyInput == 1) centerColor.rgb *= centerColor.a;',
  '  bvec4 constantChannels = bvec4(true);',
  '  vec4 acc = vec4(0.0);',
  '  float wsum = 0.0;',
  '  float inv2s2 = 1.0 / (2.0 * uSigma * uSigma);',
  '  for (int i = -uHalf; i <= uHalf; i++) {',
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
  '  if (uUnpremultiplyOutput == 1 && result.a > 0.000001) {',
  '    result.rgb = mix(result.rgb / result.a, vec3(1.0), equal(result.rgb, vec3(result.a)));',
  '  }',
  '  outColor = result;',
  '}',
].join('\n');

// Radii at or above this threshold factorize a (2r + 1) box into two ~sqrt(2r + 1) stages.
export const BOX_STRIDED_MIN_RADIUS = 8;

export const boxBlurFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform int uRadius;
uniform int uPremultiplyInput;
uniform int uUnpremultiplyOutput;
out vec4 outColor;
void main() {
  vec4 centerColor = texture(uSource, vUv);
  if (uPremultiplyInput == 1) centerColor.rgb *= centerColor.a;
  bvec4 constantChannels = bvec4(true);
  vec4 acc = vec4(0.0);
  for (int i = -uRadius; i <= uRadius; i++) {
    vec4 s = texture(uSource, vUv + uDir * uTexel * float(i));
    if (uPremultiplyInput == 1) s.rgb *= s.a;
    constantChannels = bvec4(
      constantChannels.x && s.x == centerColor.x,
      constantChannels.y && s.y == centerColor.y,
      constantChannels.z && s.z == centerColor.z,
      constantChannels.w && s.w == centerColor.w
    );
    acc += s;
  }
  vec4 result = acc / float(2 * uRadius + 1);
  result = mix(result, centerColor, constantChannels);
  if (uUnpremultiplyOutput == 1 && result.a > 1e-6) result.rgb /= result.a;
  outColor = result;
}`;

// Second stage of the exact strided box factorization: sums `uBlockCount` non-overlapping odd
// blocks of width `2 * uSubRadius + 1` from `uBlockAvg` plus any remainder taps from `uOriginal`,
// falling back to the direct `[-uRadius, uRadius]` loop on the `uRadius`-pixel border strip so
// CLAMP_TO_EDGE behavior matches the single-pass box identically.
export const boxBlurStridedFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBlockAvg;
uniform sampler2D uOriginal;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform int uAxisExtent;
uniform int uRadius;
uniform int uSubRadius;
uniform int uBlockCount;
uniform int uPremultiplyOriginal;
uniform int uUnpremultiplyOutput;
out vec4 outColor;
void main() {
  int axisCoord = (uDir.x > 0.5) ? int(gl_FragCoord.x) : int(gl_FragCoord.y);
  float totalLen = float(2 * uRadius + 1);
  if (axisCoord < uRadius || axisCoord >= uAxisExtent - uRadius) {
    vec4 centerColor = texture(uOriginal, vUv);
    if (uPremultiplyOriginal == 1) centerColor.rgb *= centerColor.a;
    bvec4 constantChannels = bvec4(true);
    vec4 acc = vec4(0.0);
    for (int i = -uRadius; i <= uRadius; i++) {
      vec4 s = texture(uOriginal, vUv + uDir * uTexel * float(i));
      if (uPremultiplyOriginal == 1) s.rgb *= s.a;
      constantChannels = bvec4(
        constantChannels.x && s.x == centerColor.x,
        constantChannels.y && s.y == centerColor.y,
        constantChannels.z && s.z == centerColor.z,
        constantChannels.w && s.w == centerColor.w
      );
      acc += s;
    }
    vec4 borderResult = mix(acc / totalLen, centerColor, constantChannels);
    if (uUnpremultiplyOutput == 1 && borderResult.a > 1e-6) borderResult.rgb /= borderResult.a;
    outColor = borderResult;
    return;
  }
  int blockSpan = 2 * uSubRadius + 1;
  float blockWeight = float(blockSpan);
  vec4 refSample = texture(uBlockAvg, vUv + uDir * uTexel * float(-uRadius + uSubRadius));
  bvec4 constantChannels = bvec4(true);
  vec4 acc = vec4(0.0);
  for (int q = 0; q < uBlockCount; q++) {
    int centerOffset = -uRadius + uSubRadius + q * blockSpan;
    vec4 b = texture(uBlockAvg, vUv + uDir * uTexel * float(centerOffset));
    constantChannels = bvec4(
      constantChannels.x && b.x == refSample.x,
      constantChannels.y && b.y == refSample.y,
      constantChannels.z && b.z == refSample.z,
      constantChannels.w && b.w == refSample.w
    );
    acc += b * blockWeight;
  }
  int remStart = -uRadius + uBlockCount * blockSpan;
  for (int i = remStart; i <= uRadius; i++) {
    vec4 s = texture(uOriginal, vUv + uDir * uTexel * float(i));
    if (uPremultiplyOriginal == 1) s.rgb *= s.a;
    constantChannels = bvec4(
      constantChannels.x && s.x == refSample.x,
      constantChannels.y && s.y == refSample.y,
      constantChannels.z && s.z == refSample.z,
      constantChannels.w && s.w == refSample.w
    );
    acc += s;
  }
  vec4 result = mix(acc / totalLen, refSample, constantChannels);
  if (uUnpremultiplyOutput == 1 && result.a > 1e-6) result.rgb /= result.a;
  outColor = result;
}`;

// Tap counts at or above this threshold factorize directional motion blur into two ~sqrt(N) stages.
export const MOTION_STRIDED_MIN_TAPS = 25;

export const motionBlurFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uDelta;
uniform float uPhase;
uniform int uTaps;
uniform int uPremultiplyInput;
uniform int uUnpremultiplyOutput;
uniform int uSmooth;
uniform vec2 uTexel;
out vec4 outColor;
${bilinearGLSL}
vec4 tap(vec2 uv) { return uSmooth == 1 ? sampleBilinear(uSource, uv, uTexel) : texture(uSource, uv); }
void main() {
  vec4 centerColor = tap(vUv - uDelta * uPhase);
  if (uPremultiplyInput == 1) centerColor.rgb *= centerColor.a;
  bvec4 constantChannels = bvec4(true);
  vec4 acc = vec4(0.0);
  float halfSpan = float(uTaps - 1) * 0.5 + uPhase;
  for (int i = 0; i < uTaps; i++) {
    float k = float(i) - halfSpan;
    vec4 s = tap(vUv + uDelta * k);
    if (uPremultiplyInput == 1) s.rgb *= s.a;
    constantChannels = bvec4(
      constantChannels.x && s.x == centerColor.x,
      constantChannels.y && s.y == centerColor.y,
      constantChannels.z && s.z == centerColor.z,
      constantChannels.w && s.w == centerColor.w
    );
    acc += s;
  }
  vec4 r = mix(acc / float(uTaps), centerColor, constantChannels);
  if (uUnpremultiplyOutput == 1 && r.a > 1e-6) r.rgb /= r.a;
  outColor = r;
}`;

export const motionBlurStridedFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBlockAvg;
uniform sampler2D uOriginal;
uniform vec2 uDelta;
uniform vec2 uBorderMargin;
uniform int uTaps;
uniform int uSubHalf;
uniform int uBlockCount;
uniform int uSmooth;
uniform vec2 uTexel;
out vec4 outColor;
${bilinearGLSL}
vec4 tap(vec2 uv) { return uSmooth == 1 ? sampleBilinear(uOriginal, uv, uTexel) : texture(uOriginal, uv); }
void main() {
  float halfSpan = float(uTaps - 1) * 0.5;
  int intHalf = (uTaps - 1) / 2;
  vec2 uvFirst = vUv - uDelta * halfSpan;
  vec2 uvLast = vUv + uDelta * halfSpan;
  bool nearBorder =
    uvFirst.x < uBorderMargin.x || uvFirst.x > 1.0 - uBorderMargin.x ||
    uvFirst.y < uBorderMargin.y || uvFirst.y > 1.0 - uBorderMargin.y ||
    uvLast.x < uBorderMargin.x || uvLast.x > 1.0 - uBorderMargin.x ||
    uvLast.y < uBorderMargin.y || uvLast.y > 1.0 - uBorderMargin.y;
  if (nearBorder) {
    vec4 centerColor = tap(vUv);
    centerColor.rgb *= centerColor.a;
    bvec4 constantChannels = bvec4(true);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < uTaps; i++) {
      vec4 s = tap(vUv + uDelta * (float(i) - halfSpan));
      s.rgb *= s.a;
      constantChannels = bvec4(
        constantChannels.x && s.x == centerColor.x,
        constantChannels.y && s.y == centerColor.y,
        constantChannels.z && s.z == centerColor.z,
        constantChannels.w && s.w == centerColor.w
      );
      acc += s;
    }
    vec4 r = mix(acc / float(uTaps), centerColor, constantChannels);
    if (r.a > 1e-6) r.rgb /= r.a;
    outColor = r;
    return;
  }
  int blockTaps = 2 * uSubHalf + 1;
  float blockWeight = float(blockTaps);
  vec4 refSample = texture(uBlockAvg, vUv + uDelta * float(-intHalf + uSubHalf));
  bvec4 constantChannels = bvec4(true);
  vec4 acc = vec4(0.0);
  for (int q = 0; q < uBlockCount; q++) {
    int centerStep = -intHalf + uSubHalf + q * blockTaps;
    vec4 b = texture(uBlockAvg, vUv + uDelta * float(centerStep));
    constantChannels = bvec4(
      constantChannels.x && b.x == refSample.x,
      constantChannels.y && b.y == refSample.y,
      constantChannels.z && b.z == refSample.z,
      constantChannels.w && b.w == refSample.w
    );
    acc += b * blockWeight;
  }
  for (int i = uBlockCount * blockTaps; i < uTaps; i++) {
    vec4 s = tap(vUv + uDelta * (float(i) - halfSpan));
    s.rgb *= s.a;
    constantChannels = bvec4(
      constantChannels.x && s.x == refSample.x,
      constantChannels.y && s.y == refSample.y,
      constantChannels.z && s.z == refSample.z,
      constantChannels.w && s.w == refSample.w
    );
    acc += s;
  }
  vec4 r = mix(acc / float(uTaps), refSample, constantChannels);
  if (r.a > 1e-6) r.rgb /= r.a;
  outColor = r;
}`;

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
uniform int uSmooth;
uniform int uTaps;
uniform int uLast;
uniform vec2 uTexel;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec4 acc = vec4(0.0);
  float n = 0.0;
  vec2 rel = vUv - uCenter;
  rel.x *= uAspect;
  if (uSmooth != 0) {
    for (int i = 0; i < uTaps; i++) {
      float a = uAmount * (float(i) / float(uTaps - 1) - 0.5);
      vec2 sr = uMode == 0 ? mat2(cos(a), sin(a), -sin(a), cos(a)) * rel : rel * exp(a);
      sr.x /= uAspect;
      vec4 s = texture(uSource, uCenter + sr);
      if (uSmooth == 1) { s = sampleBilinear(uSource, uCenter + sr, uTexel); s.rgb *= s.a; }
      acc += s;
    }
    acc /= float(uTaps);
    if (uLast == 1 && acc.a > 1e-6) acc.rgb /= acc.a;
    outColor = acc;
    return;
  }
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
${halfFloatRangeGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec3 blur = texture(uBlurred, vUv).rgb;
  vec3 detail = base.rgb - blur;
  float luma = dot(linear_to_srgb(clamp(base.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));
  float midWeight = 1.0 - abs(luma * 2.0 - 1.0);
  vec3 o = base.rgb + uAmount * detail * (0.5 + 0.5 * midWeight) * 2.0;
  outColor = vec4(half_range(max(o, 0.0)), base.a);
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
uniform vec2 uGlOrigin;
uniform vec2 uDocSize;
uniform float uCenter;
uniform float uWidth;
uniform int uOrient;
out vec4 outColor;
${premultipliedMixGLSL}
void main() {
  vec2 docUv = (uDocSize.x > 0.0) ? ((uGlOrigin + gl_FragCoord.xy) / uDocSize) : vUv;
  float pos = (uOrient == 0) ? docUv.y : docUv.x;
  float t = smoothstep(uWidth, uWidth + 0.18, abs(pos - uCenter));
  // The blurred operand's alpha differs from the original's wherever the layer has a
  // transparent edge, so the transition band must interpolate premultiplied; a straight
  // mix would drag the hidden RGB of the more transparent side into the visible colour.
  outColor = mix_straight_alpha(texture(uOriginal, vUv), texture(uBlurred, vUv), t);
}`;
