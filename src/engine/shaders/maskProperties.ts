export const maskPropertiesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSize;
uniform mat3 uSourceToMask;
uniform float uDensity;
uniform int uInverted;
uniform int uPlaced;
uniform vec2 uShift;
uniform int uSamples;
out vec4 outColor;
float coverageAt(vec2 px) {
  vec3 mapped = uSourceToMask * vec3(px, 1.0);
  vec2 maskPx = mapped.xy / mapped.z;
  // A placed mask reaches past the canvas it was drawn on, so what lay outside keeps the value at that edge.
  if (uPlaced == 1) maskPx = clamp(maskPx + uShift, vec2(0.5), uSize - 0.5) - uShift;
  bool inside = mapped.z > 0.0 && all(greaterThanEqual(maskPx, vec2(0.0))) && all(lessThan(maskPx, uSize));
  return inside ? texture(uSource, vec2(maskPx.x / uSize.x, 1.0 - maskPx.y / uSize.y)).r : 0.0;
}
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uSize;
  float coverage = 0.0;
  for (int y = 0; y < uSamples; y += 1) {
    for (int x = 0; x < uSamples; x += 1) {
      coverage += coverageAt(px + (vec2(x, y) + 0.5) / float(uSamples) - 0.5);
    }
  }
  coverage /= float(uSamples * uSamples);
  if (uInverted == 1) coverage = 1.0 - coverage;
  coverage = mix(1.0, coverage, uDensity);
  outColor = vec4(vec3(coverage), 1.0);
}
`;
