/** The passes of Smooth Skin; what they are for is in `@/engine/ops/smoothSkin`. */
import {
  BLOOD_BLOTCH, BLOOD_BLUSH, BLOOD_FAIR, BLOOD_FLOOR, BLOOD_GIVES_BACK, BLOOD_LEAN, BLOOD_PIGMENT, BLOOD_SKY, BLOOD_SKY_FROM, BLOOD_STAYS, BLOOD_TANNED,
  MAX_BLOOD_BLOTCHES, SMOOTH_SKIN_DARK_LIMIT, SMOOTH_SKIN_EPS, SMOOTH_SKIN_LEAST_YELLOW, SMOOTH_SKIN_LIGHT_LIMIT, SMOOTH_SKIN_PIGMENT, SMOOTH_SKIN_RED_SHARE, SMOOTH_SKIN_TONE_LEAN,
} from '@/engine/ops/smoothSkin';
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
vec3 sk_oklab(vec3 lms) {
  return vec3(
    dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
    dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
    dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
/** Red beyond yellow. */
float sk_red(vec3 lab) { return lab.y - max(lab.z, ${f(SMOOTH_SKIN_LEAST_YELLOW)} * lab.x); }
/** The lightness with pigment taken out of it. */
float sk_clear(vec3 lab) { return dot(lab, vec3(1.0, ${f(SMOOTH_SKIN_PIGMENT[0])}, ${f(SMOOTH_SKIN_PIGMENT[1])})); }
`;

const blood = `
/** How much light blood has swallowed: the same for any pigment and any shade. */
float sk_blood(vec3 c) {
  vec3 l = log(max(c, vec3(0.0)) + ${f(BLOOD_FLOOR)});
  return clamp(l.r - l.g - ${f(BLOOD_PIGMENT)} * (l.g - l.b), -1.0, 1.5);
}
`;

/** Lightness without pigment, its square, and redness; alpha stays, so the blur that follows averages opaque pixels only. */
export const smoothSkinPackFragmentShader = `${header}
uniform sampler2D uBase;
void main() {
  vec4 base = texture(uBase, vUv);
  vec3 lab = sk_oklab(sk_lms(base.rgb));
  float clear = sk_clear(lab);
  outColor = vec4(clear, clear * clear, sk_red(lab), base.a);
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

/** Redness and yellow over lightness, weighted by the skin and leaning to the less red; the weight is the alpha the blur averages by. No less than none, so shine does not set them. */
export const smoothSkinTonePackFragmentShader = `${header}
uniform sampler2D uBase;
${areaCoverageGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  vec3 lab = sk_oklab(sk_lms(base.rgb));
  vec2 tone = clamp(vec2(sk_red(lab), lab.z) / max(lab.x, 0.05), 0.0, 0.5);
  outColor = vec4(tone, 0.0, base.a * areaCoverage() * exp(-${f(SMOOTH_SKIN_TONE_LEAN)} * tone.x));
}`;

/** The newer rule: the skin's own blood index, weighted by the skin and leaning to the less red. Kept within the range a half float holds well. */
export const smoothSkinBloodPackFragmentShader = `${header}${blood}
uniform sampler2D uBase;
${areaCoverageGLSL}
void main() {
  vec4 base = texture(uBase, vUv);
  float index = sk_blood(base.rgb);
  // How deep the skin's pigment is: it takes blue more than green, and light as a whole. That tells fair skin from dark skin under a blue sky.
  vec2 l = log(max(base.gb, vec2(0.0)) + ${f(BLOOD_FLOOR)});
  outColor = vec4(index, 0.85 * l.x - l.y, 0.0, base.a * areaCoverage() * exp(-${f(BLOOD_LEAN)} * (index + 1.0)));
}`;

/** The coefficients with the index of the spot's surroundings and that of the skin, in place of redness and tone. */
export const smoothSkinBloodJoinFragmentShader = `${header}${blood}
uniform sampler2D uCoefficients;
uniform sampler2D uTone;
uniform sampler2D uSoft;
void main() {
  vec2 own = texture(uTone, vUv).rg;
  float blush = ${f(BLOOD_BLUSH)} * (1.0 - smoothstep(${f(BLOOD_FAIR)}, ${f(BLOOD_TANNED)}, own.y));
  vec3 near = texture(uSoft, vUv).rgb;
  // Under a blue sky skin shows less of its pigment and is less red by nature, so a blotch there is one from less redness on.
  vec2 l = log(max(near.gb, vec2(0.0)) + ${f(BLOOD_FLOOR)});
  float sky = ${f(BLOOD_SKY)} * min(0.85 * l.x - l.y - own.y + ${f(BLOOD_SKY_FROM)}, 0.0);
  outColor = vec4(texture(uCoefficients, vUv).rg, sk_blood(near), own.x + blush + sky);
}`;

/** The coefficients with the skin's own tone beside them, so that one stored picture serves a drag of Smoothing. */
export const smoothSkinToneJoinFragmentShader = `${header}
uniform sampler2D uCoefficients;
uniform sampler2D uTone;
/** The picture blurred as far as the coefficients are. */
uniform sampler2D uSoft;
void main() {
  vec2 own = texture(uTone, vUv).rg;
  vec3 near = sk_oklab(sk_lms(texture(uSoft, vUv).rgb));
  // Skin less yellow than its own yellow has blue light on it. What it lacks is not redness, so the tone rises by that.
  float lack = own.y - max(near.z / max(near.x, 0.05), ${f(SMOOTH_SKIN_LEAST_YELLOW)});
  outColor = vec4(texture(uCoefficients, vUv).rgb, own.x + max(lack, 0.0));
}`;

/** Moves the pixel by what its slightly blurred self lies away from the base, so its own fine detail comes along whole. */
const smoothing = (hasBlood: boolean): string => `${header}${hasBlood ? blood : ''}
uniform sampler2D uBase;
uniform sampler2D uFine;
uniform sampler2D uCoefficients;
uniform float uAmount;
/** 1 where the coefficients carry the skin's own tone. */
uniform float uHasTone;
${hasBlood ? `uniform vec2 uAreaSize;
uniform mat3 uAreaMap;
uniform int uBlotchCount;
uniform vec4 uBlotchRects[${MAX_BLOOD_BLOTCHES}];
uniform float uBlotchBase[${MAX_BLOOD_BLOTCHES}];
` : ''}void main() {
  vec4 base = texture(uBase, vUv);
  vec3 fine = sk_oklab(sk_lms(texture(uFine, vUv).rgb));
  float clear = sk_clear(fine);
  float redness = sk_red(fine);
  vec4 c = texture(uCoefficients, vUv);
  // The pixel's pigment comes along with its lightness, in proportion.
  float light = (c.r * clear + c.g - clear) * clamp(fine.x / max(clear, 0.001), 0.0, 1.0);
  float even = fine.x + light;
  float limit = light > 0.0 ? ${f(SMOOTH_SKIN_DARK_LIMIT)} : ${f(SMOOTH_SKIN_LIGHT_LIMIT)};
  float past = light / limit;
  light *= uAmount / (1.0 + past * past * past * past);
${hasBlood ? '  float red = 0.0;\n' : `  // Only what is redder moves: a freckle is less red than the flush round it and stays brown.
  float red = (1.0 - c.r) * min(c.b - redness, 0.0) * uAmount;
  // The lesser of the pixel's own excess and its surroundings': skin beside a lip is not drained for the lip's sake.
  float over = min(redness + red - c.a * (fine.x + light), c.b - c.a * even);
  red -= uHasTone * uAmount * ${f(SMOOTH_SKIN_RED_SHARE)} * max(over, 0.0);
`}  vec3 lms = sk_lms(base.rgb);
  // Taking shade away scales a colour, taking shine away takes white out of it. So neither turns skin gray.
  vec3 moved = lms * (max(light, 0.0) / max(sk_oklab(lms).x, 0.02)) + min(light, 0.0) + red * vec3(0.3963377774, -0.1055613458, -0.0894841775);
  // As a change to the pixel: a zero move gives it back bit for bit.
  vec3 dc = moved * (3.0 * lms * lms + 3.0 * lms * moved + moved * moved);
  vec3 o = base.rgb + vec3(
    dot(dc, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(dc, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(dc, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
${hasBlood ? `  // The lesser of the pixel's own excess and, somewhat more freely, its surroundings': the skin beside a lip stays.
  float fineBlood = sk_blood(texture(uFine, vUv).rgb);
  float excess = max(min(fineBlood - c.a, 0.12 + 1.4 * max(c.b - c.a, 0.0)), 0.0);
  excess *= uHasTone * (1.0 - c.r) * smoothstep(${f(BLOOD_STAYS)}, ${f(BLOOD_BLOTCH)}, excess) * (1.0 - pow(1.0 - uAmount, 1.8));
  if (uBlotchCount > 0) {
    vec3 h = uAreaMap * vec3(vUv.x, 1.0 - vUv.y, 1.0);
    if (h.z > 1e-6) {
      vec2 px = h.xy / h.z;
      if (px.x >= 0.0 && px.y >= 0.0 && px.x <= uAreaSize.x && px.y <= uAreaSize.y) {
        vec2 topUv = px / max(uAreaSize, vec2(1.0));
        float bEx = 0.0;
        for (int k = 0; k < ${MAX_BLOOD_BLOTCHES}; k++) {
          if (k >= uBlotchCount) break;
          vec4 br = uBlotchRects[k];
          float d = length((topUv - br.xy) / br.zw);
          float env = 1.0 - smoothstep(0.75, 1.70, d);
          bEx = max(bEx, max(fineBlood - uBlotchBase[k], 0.0) * env);
        }
        bEx *= (1.0 - smoothstep(0.45, 0.85, c.r)) * smoothstep(0.02, 0.10, bEx) * (1.0 - pow(1.0 - uAmount, 2.6));
        excess = max(excess, bEx);
      }
    }
  }
  o.gb *= exp(excess * vec2(${f(BLOOD_GIVES_BACK[0])}, ${f(BLOOD_GIVES_BACK[1])}));
` : ''}  outColor = vec4(clamp(o, min(base.rgb, vec3(0.0)), max(base.rgb, vec3(1.0))), base.a);
}`;

export const smoothSkinFragmentShader = smoothing(false);
/** The newer rule for redness; everything else is as above. */
export const smoothSkinBloodFragmentShader = smoothing(true);
