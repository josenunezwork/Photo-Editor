/**
 * The bilinear resampler every Distort-family op and Noise > Spread shares.
 *
 * Resampling combines four source texels whose alpha routinely differs — that is exactly what
 * happens along a transparent-edged layer. Interpolating straight-alpha RGBA lets a fully
 * transparent texel's hidden RGB contribute visible colour, so the edge bleeds. GIMP composites
 * and resamples in premultiplied linear (`RaGaBaA`, GIMP_ALGORITHMS.md § Global conventions:
 * "Premultiplication"), so the taps are weighted by their own coverage, interpolated, and
 * un-premultiplied exactly once with the repo's `> 0.000001` guard
 * (`mix_straight_alpha` in `shaders/common.ts`, `regionalGaussianBlur.ts`).
 *
 * Two exact cases are returned unmodified rather than routed through premultiply/divide, matching
 * the endpoint convention recorded in `.codex/gr1-grade-to-a.md`:
 *  - **Uniform tap coverage.** When all four alphas are equal, alpha factors out of the weights and
 *    the premultiplied and straight forms are algebraically the same value. Taking the straight
 *    path there keeps fully opaque input — the overwhelming majority of real documents — bit-for-bit
 *    identical to the pre-premultiplication behaviour, and preserves hidden RGB inside a uniformly
 *    transparent region instead of flattening it to zero.
 *  - **Exact texel centres.** `f == 0` means the result is the first tap alone (Spread at amount 0,
 *    or any op whose remap lands on the source grid). Returning it verbatim keeps that identity
 *    bit-exact and preserves hidden RGB and sub-epsilon native alpha such as `2^-22`, which the
 *    un-premultiply guard would otherwise erase.
 */
export const bilinearGLSL = `
vec4 sampleBilinear(sampler2D tex, vec2 uv, vec2 texel) {
  vec2 coord = uv / texel - 0.5;
  vec2 f = fract(coord);
  vec2 base = (floor(coord) + 0.5) * texel;
  vec4 t00 = texture(tex, base);
  vec4 t10 = texture(tex, base + vec2(texel.x, 0.0));
  vec4 t01 = texture(tex, base + vec2(0.0, texel.y));
  vec4 t11 = texture(tex, base + texel);
  // Exact source texel: the remap is an identity here, so pass the tap through untouched.
  if (f.x == 0.0 && f.y == 0.0) return t00;
  // Uniform coverage: alpha cancels out of the weighting, so the straight form IS the
  // premultiplied form. Opaque input therefore stays byte-identical.
  if (t00.a == t10.a && t10.a == t01.a && t01.a == t11.a) {
    vec4 sa = mix(t00, t10, f.x);
    vec4 sb = mix(t01, t11, f.x);
    return mix(sa, sb, f.y);
  }
  vec4 a = mix(vec4(t00.rgb * t00.a, t00.a), vec4(t10.rgb * t10.a, t10.a), f.x);
  vec4 b = mix(vec4(t01.rgb * t01.a, t01.a), vec4(t11.rgb * t11.a, t11.a), f.x);
  vec4 mixed = mix(a, b, f.y);
  return mixed.a > 0.000001
    ? vec4(mixed.rgb / mixed.a, mixed.a)
    : vec4(0.0);
}`;
