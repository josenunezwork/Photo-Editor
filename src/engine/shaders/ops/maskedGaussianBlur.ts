// The alpha channel carries mask-weighted source alpha through the existing Gaussian.
export const maskedBlurInputFragmentShader = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uMask;
uniform int uWeights;
out vec4 outColor;
void main() {
  vec4 color = texture(uSource, vUv);
  float coverage = step(0.999, texture(uMask, vUv).r);
  outColor = uWeights == 2 ? vec4(vec3(1.0 - color.a), coverage)
    : vec4(color.rgb, color.a * coverage);
}`;

// Inverse alpha keeps an opaque source exactly opaque through native texture quantization.
export const maskedBlurResolveFragmentShader = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uColor;
uniform sampler2D uCoverage;
out vec4 outColor;
void main() {
  vec4 color = texture(uColor, vUv);
  vec4 transparency = texture(uCoverage, vUv);
  float coverage = transparency.a;
  outColor = coverage > 0.000001 ? vec4(color.rgb, clamp(1.0 - transparency.r, 0.0, 1.0)) : texture(uSource, vUv);
}`;
