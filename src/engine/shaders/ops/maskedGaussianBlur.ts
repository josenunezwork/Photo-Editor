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
  outColor = uWeights == 1 ? vec4(vec3(coverage), 1.0) : vec4(color.rgb, color.a * coverage);
}`;

// Divide by blurred mask coverage to restore source alpha without admitting excluded colours.
export const maskedBlurResolveFragmentShader = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uColor;
uniform sampler2D uCoverage;
out vec4 outColor;
void main() {
  vec4 color = texture(uColor, vUv);
  float coverage = texture(uCoverage, vUv).r;
  outColor = coverage > 0.000001 ? vec4(color.rgb, clamp(color.a / coverage, 0.0, 1.0)) : texture(uSource, vUv);
}`;
