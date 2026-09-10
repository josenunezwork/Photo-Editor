/**
 * Fixed reviewed-region blur composite. Inputs are linear, straight-alpha
 * layer textures; blend in premultiplied linear light so fractional reviewed
 * coverage stays correct at transparency edges.
 */
export const regionalGaussianBlurMixFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vUv;
uniform sampler2D uOriginal;
uniform sampler2D uBlurred;
uniform sampler2D uMask;
uniform bool uInvertMask;
uniform vec2 uSourceSize;
uniform vec2 uDocumentSize;
uniform vec2 uLayerOffset;
uniform vec2 uLayerSize;
uniform float uLayerRotation;
out vec4 outColor;

void main() {
  // vUv is sampled at canonical source pixel centres. Map it through the
  // displayed layer scale, then rotate around the layer's document centre.
  // WebGL vUv is bottom-up while reviewed masks and source readback bytes are
  // canonical top-down. The affine selection-clip path uses this same
  // source-to-display scale and rotation; each path retains its mask row layout.
  vec2 sourcePoint = vec2(vUv.x * uSourceSize.x, (1.0 - vUv.y) * uSourceSize.y);
  vec2 displayed = sourcePoint * uLayerSize / uSourceSize;
  vec2 center = uLayerOffset + 0.5 * uLayerSize;
  vec2 relative = uLayerOffset + displayed - center;
  float c = cos(uLayerRotation);
  float s = sin(uLayerRotation);
  vec2 documentPoint = center + vec2(
    c * relative.x - s * relative.y,
    s * relative.x + c * relative.y
  );
  ivec2 maskCoord = ivec2(floor(documentPoint));
  float coverage = 0.0;
  if (maskCoord.x >= 0 && maskCoord.y >= 0
      && maskCoord.x < int(uDocumentSize.x) && maskCoord.y < int(uDocumentSize.y)) {
    // texelFetch is intentional: reviewed alpha8 coverage is nearest-neighbor
    // authority, never a resampled selection.
    // The direct alpha8 upload is intentionally raw/tightly packed: CPU row
    // zero maps to texel row zero, so top-down authority uses maskCoord as-is.
    float storedCoverage = texelFetch(uMask, maskCoord, 0).r;
    coverage = uInvertMask ? 1.0 - storedCoverage : storedCoverage;
  }

  vec4 original = texture(uOriginal, vUv);
  vec4 blurred = texture(uBlurred, vUv);
  vec4 originalPm = vec4(original.rgb * original.a, original.a);
  vec4 blurredPm = vec4(blurred.rgb * blurred.a, blurred.a);
  vec4 mixed = mix(originalPm, blurredPm, coverage);
  outColor = mixed.a > 0.000001
    ? vec4(mixed.rgb / mixed.a, mixed.a)
    : vec4(0.0);
}`;
