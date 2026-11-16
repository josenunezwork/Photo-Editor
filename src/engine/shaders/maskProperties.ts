export const maskPropertiesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSize;
uniform mat3 uSourceToMask;
uniform float uDensity;
uniform int uInverted;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uSize;
  vec3 mapped = uSourceToMask * vec3(px, 1.0);
  vec2 maskPx = mapped.xy / mapped.z;
  bool inside = mapped.z > 0.0 && all(greaterThanEqual(maskPx, vec2(0.0))) && all(lessThan(maskPx, uSize));
  float coverage = inside ? texture(uSource, vec2(maskPx.x / uSize.x, 1.0 - maskPx.y / uSize.y)).r : 0.0;
  if (uInverted == 1) coverage = 1.0 - coverage;
  coverage = mix(1.0, coverage, uDensity);
  outColor = vec4(vec3(coverage), 1.0);
}
`;
