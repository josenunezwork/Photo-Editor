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
  '  vec2 selectionUv = vec2(docPx.x / uDocumentSize.x, 1.0 - docPx.y / uDocumentSize.y);',
  '  return texture(uSelection, selectionUv).r;',
  '}',
  'void main() {',
  '  vec4 original = texture(uOriginal, vUv);',
  '  vec4 adjusted = texture(uAdjusted, vUv);',
  '  outColor = mix_straight_alpha(original, adjusted, clamp(selectionCoverage(), 0.0, 1.0));',
  '}',
].join('\n');

// Pyramid downsample: box-average the source region covered by each destination texel.
// uHalfTexel is a half-texel offset (in source UV) on whichever axes are being halved, and 0 on
// axes kept at full resolution, so the same shader serves uniform and single-axis reductions.
// CLAMP_TO_EDGE (pooled-texture default) reproduces GEGL's default `clamp` abyss at borders.
export const downsampleFragmentShader = [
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
export const upsampleFragmentShader = [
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
