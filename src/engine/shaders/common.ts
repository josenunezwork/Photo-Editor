export const fullscreenVertexShader = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aUv;

out vec2 vUv;

void main() {
  vUv = aUv;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const colorManagementGLSL = `
float srgb_to_linear(float c) {
  return (c > 0.04045) ? pow((c + 0.055) / 1.055, 2.4)
                       : c / 12.92;
}

float linear_to_srgb(float c) {
  return (c > 0.003130804954) ? 1.055 * pow(c, 1.0 / 2.4) - 0.055
                              : 12.92 * c;
}

vec3 srgb_to_linear(vec3 c) {
  return vec3(srgb_to_linear(c.r), srgb_to_linear(c.g), srgb_to_linear(c.b));
}

vec3 linear_to_srgb(vec3 c) {
  return vec3(linear_to_srgb(c.r), linear_to_srgb(c.g), linear_to_srgb(c.b));
}
`;

export const utilityGLSL = `
vec3 checker(vec2 fragPx, float size) {
  vec2 cell = floor(fragPx / size);
  float mixValue = mod(cell.x + cell.y, 2.0);
  vec3 darkCell = vec3(46.0 / 255.0);
  vec3 lightCell = vec3(58.0 / 255.0);
  return mix(darkCell, lightCell, mixValue);
}
`;
