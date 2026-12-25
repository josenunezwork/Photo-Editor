/** The passes of Smooth Skin; what they are for is in `@/engine/ops/smoothSkin`. */
import { SMOOTH_SKIN_DARK_LIMIT, SMOOTH_SKIN_EPS, SMOOTH_SKIN_LIGHT_LIMIT, SMOOTH_SKIN_RED_SHARE, SMOOTH_SKIN_TONE_LEAN } from '@/engine/ops/smoothSkin';
import { areaCoverageGLSL } from './areaCoverage';

const f = (value: number): string => value.toFixed(6);

const header = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
float sk_cbrt(float x) { return sign(x) * pow(abs(x), 1.0 / 3.0); }
vec3 sk_lms(vec3 c) {
  return vec3(
    sk_cbrt(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929))),
    sk_cbrt(dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566))),
    sk_cbrt(dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005))));
}
/** Oklab lightness and its green to red axis, where blotches and redness lie. */
vec2 sk_lightRed(vec3 lms) {
  return vec2(dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)), dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)));
}
`;

/** Lightness, its square and redness; alpha stays, so the blur that follows averages opaque pixels only. */
export const smoothSkinPackFragmentShader = `${header}
uniform sampler2D uBase;
void main() {
  vec4 base = texture(uBase, vUv);
  vec2 v = sk_lightRed(sk_lms(base.rgb));
  outColor = vec4(v.x, v.x * v.x, v.y, base.a);
}`;

/** Per window: how much of the lightness is a feature to keep (a), the rest of the line (b), and the mean redness. */
export const smoothSkinCoefficientsFragmentShader = `${header}
uniform sampler2D uBase;
uniform sampler2D uMoments;
void main() {
  vec3 m = texture(uMoments, vUv).rgb;
  float variance = max(m.g - m.r * m.r, 0.0);
  float a = variance / (variance + ${f(SMOOTH_SKIN_EPS)});
  outColor = vec4(a, m.r - a * m.r, m.b, texture(uBase, vUv).a);
}`;

/** Redness over lightness, weighted by the skin and leaning to the less red; the weight is the alpha the blur averages by. */
export const smoothSkinTonePackFragmentShader = `${header}
uniform sampler2D uBase;
${areaCoverageGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec2 v = sk_lightRed(sk_lms(base.rgb));
  float tone = clamp(v.y / max(v.x, 0.05), 0.0, 0.5);
  outColor = vec4(tone, 0.0, 0.0, base.a * areaCoverage() * exp(-${f(SMOOTH_SKIN_TONE_LEAN)} * tone));
}`;

/** The coefficients with the skin's own tone beside them, so that one stored picture serves a drag of Smoothing. */
export const smoothSkinToneJoinFragmentShader = `${header}
uniform sampler2D uCoefficients;
uniform sampler2D uTone;
void main() { outColor = vec4(texture(uCoefficients, vUv).rgb, texture(uTone, vUv).r); }`;

/** Moves the pixel by what its slightly blurred self lies away from the base, so its own fine detail comes along whole. */
export const smoothSkinFragmentShader = `${header}
uniform sampler2D uBase;
uniform sampler2D uFine;
uniform sampler2D uCoefficients;
uniform float uAmount;
/** 1 where the coefficients carry the skin's own tone. */
uniform float uHasTone;
void main() {
  vec4 base = texture(uBase, vUv);
  vec2 fine = sk_lightRed(sk_lms(texture(uFine, vUv).rgb));
  vec4 c = texture(uCoefficients, vUv);
  float light = c.r * fine.x + c.g - fine.x;
  float limit = light > 0.0 ? ${f(SMOOTH_SKIN_DARK_LIMIT)} : ${f(SMOOTH_SKIN_LIGHT_LIMIT)};
  float past = light / limit;
  light *= uAmount / (1.0 + past * past * past * past);
  float red = (1.0 - c.r) * (c.b - fine.y) * uAmount;
  // The lesser of the pixel's own excess and its surroundings': a freckle keeps its contrast, and skin beside a lip is not
  // drained for the lip's sake.
  float over = min(fine.y + red - c.a * (fine.x + light), c.b - c.a * (c.r * fine.x + c.g));
  red -= uHasTone * uAmount * ${f(SMOOTH_SKIN_RED_SHARE)} * max(over, 0.0);
  vec3 lms = sk_lms(base.rgb);
  vec3 moved = vec3(light + 0.3963377774 * red, light - 0.1055613458 * red, light - 0.0894841775 * red);
  // As a change to the pixel: a zero move gives it back bit for bit.
  vec3 dc = moved * (3.0 * lms * lms + 3.0 * lms * moved + moved * moved);
  vec3 o = base.rgb + vec3(
    dot(dc, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(dc, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(dc, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
  outColor = vec4(clamp(o, min(base.rgb, vec3(0.0)), max(base.rgb, vec3(1.0))), base.a);
}`;
