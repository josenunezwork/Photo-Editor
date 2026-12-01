import { premultipliedMixGLSL } from '@/engine/shaders/common';

export const copyFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'out vec4 outColor;',
  'void main() { outColor = texture(uSource, vUv); }',
].join('\n');

export const selectionClipFragmentShader = [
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
  // Optional perspective quad (docs/adr/0012-layer-quad-transform.md): the forward
  // map from this effect source's own texture grid into document pixels.
  'uniform mat3 uLayerHomography;',
  'uniform int uUseHomography;',
  'out vec4 outColor;',
  premultipliedMixGLSL,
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
  '    if (uUseHomography == 1) {',
  '      vec3 h = uLayerHomography * vec3(localPx, 1.0);',
  '      if (h.z <= 1e-6) {',
  '        return 0.0;',
  '      }',
  '      docPx = h.xy / h.z;',
  '    } else {',
  '      vec2 displayedPx = localPx * uLayerSize / uSourceSize;',
  '      vec2 center = uLayerOffset + uLayerSize * 0.5;',
  '      docPx = center + rotatePoint(displayedPx - uLayerSize * 0.5, uLayerRotation);',
  '    }',
  '  }',
  '  if (docPx.x < 0.0 || docPx.y < 0.0 || docPx.x >= uDocumentSize.x || docPx.y >= uDocumentSize.y) {',
  '    return 0.0;',
  '  }',
  // ResourceManager uploads selection rows in document order, with the top row at v = 0.
  '  vec2 selectionUv = docPx / uDocumentSize;',
  '  return texture(uSelection, selectionUv).r;',
  '}',
  'void main() {',
  '  vec4 original = texture(uOriginal, vUv);',
  '  vec4 adjusted = texture(uAdjusted, vUv);',
  '  outColor = mix_straight_alpha(original, adjusted, clamp(selectionCoverage(), 0.0, 1.0));',
  '}',
].join('\n');

// Pyramid downsample: 1-texel border-padded [1, 3, 3, 1] / 8 binomial filter along each reduced
// axis (`uReduceX/Y == 1`), identity read along unreduced axes (`uReduceX/Y == 0`). Clamping source
// texel indices to `[0, uSrcSize - 1]` keeps coarse[0] == src[0] and coarse[last] == src[last] so
// CLAMP_TO_EDGE reproduces GEGL's default `clamp` abyss across multi-level blurs without border
// drift, and `constantChannels` preserves flat alpha and uniform colour bit-for-bit.
export const downsampleFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uSrcSize;',
  'uniform int uReduceX;',
  'uniform int uReduceY;',
  'uniform int uPremultiply;',
  'out vec4 outColor;',
  'const float WEIGHTS[4] = float[4](0.125, 0.375, 0.375, 0.125);',
  'vec4 grab(float px, float py) {',
  '  vec2 clamped = clamp(vec2(px, py), vec2(0.0), uSrcSize - 1.0);',
  '  vec4 c = texture(uSource, (clamped + 0.5) / uSrcSize);',
  '  if (uPremultiply == 1) c.rgb *= c.a;',
  '  return c;',
  '}',
  'void main() {',
  '  ivec2 dst = ivec2(gl_FragCoord.xy);',
  '  int tapsX = (uReduceX == 1) ? 4 : 1;',
  '  int tapsY = (uReduceY == 1) ? 4 : 1;',
  '  float baseX = (uReduceX == 1) ? float(2 * (dst.x - 1) - 1) : float(dst.x);',
  '  float baseY = (uReduceY == 1) ? float(2 * (dst.y - 1) - 1) : float(dst.y);',
  '  vec4 refSample = grab(baseX, baseY);',
  '  bvec4 constantChannels = bvec4(true);',
  '  vec4 acc = vec4(0.0);',
  '  for (int iy = 0; iy < tapsY; iy++) {',
  '    float wy = (uReduceY == 1) ? WEIGHTS[iy] : 1.0;',
  '    float py = baseY + float(iy);',
  '    for (int ix = 0; ix < tapsX; ix++) {',
  '      float wx = (uReduceX == 1) ? WEIGHTS[ix] : 1.0;',
  '      vec4 sampleColor = grab(baseX + float(ix), py);',
  '      constantChannels = bvec4(',
  '        constantChannels.x && sampleColor.x == refSample.x,',
  '        constantChannels.y && sampleColor.y == refSample.y,',
  '        constantChannels.z && sampleColor.z == refSample.z,',
  '        constantChannels.w && sampleColor.w == refSample.w',
  '      );',
  '      acc += sampleColor * (wx * wy);',
  '    }',
  '  }',
  '  outColor = mix(acc, refSample, constantChannels);',
  '}',
].join('\n');

// Pyramid upsample: manual Chaikin [3, 1] / 4 bilinear from the border-padded coarse level so
// pooled NEAREST textures never mutate filter state. Expanded axes (`uExpandX/Y == 1`) map fine
// fragment centers `dx + 0.5` to `0.5 * dx + 0.75 = gl_FragCoord * 0.5 + 0.5`, cancelling the
// downsample center `2 * cx - 1.5` with zero phase shift on both odd and even dimensions.
export const upsampleFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uSrcSize;',
  'uniform int uExpandX;',
  'uniform int uExpandY;',
  'uniform int uUnpremultiply;',
  'out vec4 outColor;',
  'void main() {',
  '  vec2 texel = 1.0 / uSrcSize;',
  '  vec2 st = vec2(',
  '    (uExpandX == 1) ? (gl_FragCoord.x * 0.5 + 0.5) : (gl_FragCoord.x - 0.5),',
  '    (uExpandY == 1) ? (gl_FragCoord.y * 0.5 + 0.5) : (gl_FragCoord.y - 0.5)',
  '  );',
  '  vec2 base = floor(st);',
  '  vec2 f = st - base;',
  '  vec2 p00 = clamp(base, vec2(0.0), uSrcSize - 1.0);',
  '  vec2 p11 = clamp(base + 1.0, vec2(0.0), uSrcSize - 1.0);',
  '  vec4 s00 = texture(uSource, (vec2(p00.x, p00.y) + 0.5) * texel);',
  '  vec4 s10 = texture(uSource, (vec2(p11.x, p00.y) + 0.5) * texel);',
  '  vec4 s01 = texture(uSource, (vec2(p00.x, p11.y) + 0.5) * texel);',
  '  vec4 s11 = texture(uSource, (vec2(p11.x, p11.y) + 0.5) * texel);',
  '  bvec4 constantChannels = bvec4(',
  '    s00.x == s10.x && s00.x == s01.x && s00.x == s11.x,',
  '    s00.y == s10.y && s00.y == s01.y && s00.y == s11.y,',
  '    s00.z == s10.z && s00.z == s01.z && s00.z == s11.z,',
  '    s00.w == s10.w && s00.w == s01.w && s00.w == s11.w',
  '  );',
  '  vec4 result = mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);',
  '  result = mix(result, s00, constantChannels);',
  '  if (uUnpremultiply == 1 && result.a > 0.000001) {',
  '    result.rgb = mix(result.rgb / result.a, vec3(1.0), equal(result.rgb, vec3(result.a)));',
  '  }',
  '  outColor = result;',
  '}',
].join('\n');

export const glowCompositeFragmentShader = `#version 300 es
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

export const effectFadeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uInput;
uniform sampler2D uAdjusted;
uniform float uMix;
out vec4 outColor;
${premultipliedMixGLSL}
void main() {
  vec4 a = texture(uInput, vUv);
  vec4 b = texture(uAdjusted, vUv);
  outColor = mix_straight_alpha(a, b, clamp(uMix, 0.0, 1.0));
}`;
