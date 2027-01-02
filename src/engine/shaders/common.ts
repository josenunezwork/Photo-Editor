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

/**
 * Bounds a result that can leave the range of the half floats it is stored in. Past 65504 one graphics chip stores the
 * largest half float and another infinity, and the next step's `infinity * 0` or `infinity - infinity` is NaN, which
 * draws light greys black. Every operation that multiplies unclamped linear light ends with it.
 * No `isnan` here: with it, Apple's compiler changes the arithmetic of the whole program, and Add Noise, which shares
 * Exposure's program, drew other speckles for a saved seed.
 */
export const halfFloatRangeGLSL = `
float half_range(float c) { return clamp(c, -65504.0, 65504.0); }
vec3 half_range(vec3 c) { return vec3(half_range(c.r), half_range(c.g), half_range(c.b)); }
`;

/** The sRGB greys of the transparency squares, 0..1: the darker one, then the lighter. */
export type CheckerGreys = readonly [darker: number, lighter: number];
/** Until the page says which appearance it has. */
export const CHECKER_ON_DARK: CheckerGreys = [46 / 255, 58 / 255];

export const utilityGLSL = `
vec3 checker(vec2 fragPx, float size, vec2 greys) {
  vec2 cell = floor(fragPx / size);
  return vec3(mix(greys.x, greys.y, mod(cell.x + cell.y, 2.0)));
}
`;

/**
 * Photoshop-style Blend If, shared by the layer composite and the adjustment-layer mix so both
 * surfaces honour the same coverage math (`GIMP_ALGORITHMS.md` § Blend If).
 *
 * Requires `colorManagementGLSL` to be injected first — the comparison happens in sRGB-ENCODED
 * space because Photoshop's stops are gamma-encoded 0-255 while this app composites in linear light.
 *
 * `EPSILON` is deliberately not reused from `blendModeGLSL`: this string is also injected into
 * shaders that do not carry the blend-mode library, so it owns its own guard constant.
 */
export const blendIfGLSL = `
const float BLEND_IF_EPSILON = 1e-6;

// Channel 0 is LUMA — Rec.709 weights on ENCODED input (GIMP_ALGORITHMS.md §0), the same quantity
// the histogram's Luminance readout plots, so a Gray stop tests the value the user can see there.
// Deliberately not lumY(), which carries GIMP's Luma darken/lighten weights.
float blend_if_value(vec3 linearRgb, int channel) {
  vec3 s = linear_to_srgb(clamp(linearRgb, 0.0, 1.0));

  if (channel == 1) return s.r;
  if (channel == 2) return s.g;
  if (channel == 3) return s.b;

  return dot(s, vec3(0.2126, 0.7152, 0.0722));
}

// One band's coverage factor. stops = (a, b, c, d), ascending, already divided by 255.
// a == b (or c == d) is an un-split Photoshop stop: a hard cut, not a ramp. The width guards are
// what keep a hard cut from dividing by zero.
float blend_if_range(vec4 stops, float v) {
  if (v < stops.x || v > stops.w) {
    return 0.0;
  }

  if (v < stops.y) {
    float width = stops.y - stops.x;
    return width > BLEND_IF_EPSILON ? (v - stops.x) / width : 0.0;
  }

  if (v > stops.z) {
    float width = stops.w - stops.z;
    return width > BLEND_IF_EPSILON ? (stops.w - v) / width : 0.0;
  }

  return 1.0;
}

// Both bands multiplied. Where the backdrop alpha is 0 its colour is undefined and reads as black,
// which is inert under the open default.
float blend_if_factor(int enabled, int channel, vec4 thisStops, vec4 underStops, vec3 layerRgb, vec3 baseRgb) {
  if (enabled != 1) {
    return 1.0;
  }

  return blend_if_range(thisStops, blend_if_value(layerRgb, channel))
    * blend_if_range(underStops, blend_if_value(baseRgb, channel));
}
`;

/**
 * The uniform block every Blend If-aware shader declares. Kept as one string so the composite and
 * adjustment-mix programs can never drift apart in name or type.
 */
export const blendIfUniformsGLSL = `
uniform int uHasBlendIf;
uniform int uBlendIfChannel;
uniform vec4 uBlendIfThis;
uniform vec4 uBlendIfUnder;
`;

/** Mix linear, straight-alpha effect results without exposing hidden RGB. */
export const premultipliedMixGLSL = `
vec4 mix_straight_alpha(vec4 original, vec4 adjusted, float amount) {
  // Preserve unselected/full-strength pixels exactly, including hidden RGB
  // and nonzero native alpha below the fractional-mix division threshold.
  if (amount <= 0.0) return original;
  if (amount >= 1.0) return adjusted;
  vec4 originalPm = vec4(original.rgb * original.a, original.a);
  vec4 adjustedPm = vec4(adjusted.rgb * adjusted.a, adjusted.a);
  vec4 mixed = mix(originalPm, adjustedPm, amount);
  return mixed.a > 0.000001
    ? vec4(mixed.rgb / mixed.a, mixed.a)
    : vec4(0.0);
}
`;
