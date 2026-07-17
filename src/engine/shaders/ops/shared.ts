export const bilinearGLSL = `
vec4 sampleBilinear(sampler2D tex, vec2 uv, vec2 texel) {
  vec2 coord = uv / texel - 0.5;
  vec2 f = fract(coord);
  vec2 base = (floor(coord) + 0.5) * texel;
  vec4 a = mix(texture(tex, base), texture(tex, base + vec2(texel.x, 0.0)), f.x);
  vec4 b = mix(texture(tex, base + vec2(0.0, texel.y)), texture(tex, base + texel), f.x);
  return mix(a, b, f.y);
}`;
