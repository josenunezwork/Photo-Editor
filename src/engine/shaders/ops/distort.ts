import { bilinearGLSL } from './shared';

export const twirlFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAngle;
uniform float uRadius;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r = length(d);
  float maxR = uRadius * 0.5;
  float frac = 1.0 - clamp(r / maxR, 0.0, 1.0);
  float a = radians(uAngle) * frac * frac;
  float s = sin(a);
  float c = cos(a);
  vec2 rd = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  rd.x /= aspect;
  vec2 uv = 0.5 + rd;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

// How much is seen of a sample past the frame: nothing, or (uMirror) the picture mirrored there, as far as the frame's
// own pixel is seen. So a photo stays whole, and text or a cut-out that ends before its frame gets no second copy.
const frameGLSL = `uniform int uMirror;
float seenPastFrame(inout vec2 uv) {
  if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0) return 1.0;
  if (uMirror == 0) return 0.0;
  float seen = texture(uSource, clamp(uv, 0.5 * uTexel, 1.0 - 0.5 * uTexel)).a;
  uv = 1.0 - abs(1.0 - abs(uv));
  return seen;
}`;

export const rippleFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmplitude;
uniform float uWavelength;
uniform int uOrient;
out vec4 outColor;
${bilinearGLSL}
${frameGLSL}
void main() {
  vec2 px = vUv * uResolution;
  vec2 off = vec2(0.0);
  if (uOrient == 0 || uOrient == 2) off.x = sin(px.y / uWavelength * TAU) * uAmplitude;
  if (uOrient == 1 || uOrient == 2) off.y = sin(px.x / uWavelength * TAU) * uAmplitude;
  vec2 uv = vUv + off / uResolution;
  float seen = seenPastFrame(uv);
  if (seen <= 0.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
  outColor.a *= seen;
}`;

// Waves: concentric rings emanating from a center point (GIMP Distorts > Waves). Distance
// from the center is measured in pixels, so rings stay circular regardless of aspect. Each
// pixel is displaced radially (along the center->pixel direction) by a sine of that distance,
// like ripple, and shares its rule for what lies past the frame.
export const wavesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float TAU = 6.283185307179586;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmplitude;
uniform float uWavelength;
uniform float uPhase;
uniform vec2 uCenter;
out vec4 outColor;
${bilinearGLSL}
${frameGLSL}
void main() {
  vec2 px = vUv * uResolution;
  vec2 centerPx = uCenter * uResolution;
  vec2 d = px - centerPx;
  float dist = length(d);
  vec2 dir = dist > 1e-4 ? d / dist : vec2(0.0);
  float disp = sin(dist / uWavelength * TAU + uPhase * TAU) * uAmplitude;
  vec2 uv = vUv + (dir * disp) / uResolution;
  float seen = seenPastFrame(uv);
  if (seen <= 0.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
  outColor.a *= seen;
}`;

export const pinchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmount;
uniform float uRadius;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r = length(d);
  float maxR = uRadius * 0.5;
  if (r < maxR && r > 1e-5) {
    float pct = r / maxR;
    d *= pow(pct, uAmount);
  }
  d.x /= aspect;
  vec2 uv = 0.5 + d;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const lensDistortionFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uMain;
uniform float uEdge;
uniform float uZoom;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 d = vUv - 0.5;
  d.x *= aspect;
  float r2 = dot(d, d);
  float factor = 1.0 + uMain * r2 + uEdge * r2 * r2;
  d *= factor;
  d /= max(0.01, 1.0 + uZoom);
  d.x /= aspect;
  vec2 uv = 0.5 + d;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

// Lens Correction — the CORRECTIVE counterpart to lensDistortionFragmentShader above.
// Faithful port of GEGL `lens-distortion` (GIMP_ALGORITHMS.md §7.1): the remap runs in
// PIXEL coordinates against GEGL's `norm = 4 / (w² + h²)`, the optical centre is
// movable, `brighten` corrects/applies radial fall-off, and the GIMPshop CA extension
// (§7.2) evaluates the same polynomial once per channel with a per-channel r² term.
// The creative op above is untouched and shares nothing with this one but the file.
// Red/Blue Fringe: as in Chromatic Aberration, a shifted channel moves only as far as its own
// tap's coverage, so a tap off the frame or on a cut-out's transparent field keeps green's value
// instead of painting a cyan/yellow rim with 0 or hidden RGB.
export const lensCorrectionFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uMain;
uniform float uEdge;
uniform float uZoom;
uniform float uXShift;
uniform float uYShift;
uniform float uBrighten;
uniform float uCaRed;
uniform float uCaBlue;
uniform int uIdentity;
out vec4 outColor;
${bilinearGLSL}
// GIMP_ALGORITHMS.md §7.1: backward remap, destination pixel -> source pixel.
// multSq is the only per-channel term (§7.2); everything else is shared.
vec4 lensCorrectionSample(vec2 dest, vec2 centre, float norm, float multSq, float multQd, float rescale, float brightenFactor) {
  vec2 off = dest - centre;
  float r2 = dot(off, off) * norm;
  float mag = r2 * multSq + r2 * r2 * multQd;
  vec2 src = centre + (rescale * (1.0 + mag)) * off;
  vec2 uv = src / uResolution;
  // Distort-family edge policy: outside the source is transparent black, never clamped.
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return vec4(0.0); }
  vec4 texel = sampleBilinear(uSource, uv, uTexel);
  if (brightenFactor != 0.0) {
    // GIMP defines the multiplier in sRGB-encoded space; this pass is linear-light,
    // so the equivalent factor is the perceptual one raised to the sRGB TRC exponent.
    float b = max(0.0, 1.0 + mag * brightenFactor);
    texel.rgb *= pow(b, 2.4);
  }
  return texel;
}
void main() {
  // All-zero params must be a byte-stable identity, not a resample of the same grid.
  if (uIdentity == 1) { outColor = texture(uSource, vUv); return; }
  vec2 dest = vUv * uResolution;
  float norm = 4.0 / (uResolution.x * uResolution.x + uResolution.y * uResolution.y);
  vec2 centre = vec2(uResolution.x * (100.0 + uXShift) / 200.0, uResolution.y * (100.0 + uYShift) / 200.0);
  float multQd = uEdge / 200.0;
  float rescale = pow(2.0, -uZoom / 100.0);
  float brightenFactor = -uBrighten / 10.0;
  vec4 green = lensCorrectionSample(dest, centre, norm, uMain / 200.0, multQd, rescale, brightenFactor);
  if (uCaRed == 0.0 && uCaBlue == 0.0) { outColor = green; return; }
  vec4 red = lensCorrectionSample(dest, centre, norm, (uMain + uCaRed) / 200.0, multQd, rescale, brightenFactor);
  vec4 blue = lensCorrectionSample(dest, centre, norm, (uMain + uCaBlue) / 200.0, multQd, rescale, brightenFactor);
  // Alpha follows the unshifted green evaluation (§7.2) so CA cannot move the matte.
  if (green.a <= 0.000001) { outColor = green; return; }
  float r = red.a >= 1.0 ? red.r : mix(green.r, red.r, red.a);
  float b = blue.a >= 1.0 ? blue.b : mix(green.b, blue.b, blue.a);
  outColor = vec4(r, green.g, b, green.a);
}`;

// Rectangular -> Polar leaves r unclamped: outside the inscribed circle r > 1 falls to the
// transparent edge policy instead of smearing the top row across the sides and corners.
export const polarFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float PI = 3.141592653589793;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform int uMode;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 uv;
  if (uMode == 0) {
    vec2 c = vUv - 0.5;
    c.x *= aspect;
    float r = length(c) * 2.0;
    float a = atan(c.y, c.x) / (2.0 * PI) + 0.5;
    uv = vec2(a, r);
  } else {
    float a = (vUv.x - 0.5) * 2.0 * PI;
    float r = vUv.y * 0.5;
    vec2 c = vec2(cos(a), sin(a)) * r;
    c.x /= aspect;
    uv = c + 0.5;
  }
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

export const chromaticAberrationFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uAmount;
uniform int uMode;
uniform float uAngle;
out vec4 outColor;
${bilinearGLSL}
void main() {
  vec2 dir = (uMode == 1) ? vec2(cos(radians(uAngle)), sin(radians(uAngle))) : (vUv - 0.5) * 2.0;
  vec2 off = dir * (uAmount / uResolution);
  vec4 base = sampleBilinear(uSource, vUv, uTexel);
  vec4 rTap = sampleBilinear(uSource, vUv + off, uTexel);
  vec4 bTap = sampleBilinear(uSource, vUv - off, uTexel);
  // Cut-outs: alpha-0 pixels keep their hidden RGB, and a shifted tap only moves a channel as far
  // as its own coverage, so hidden RGB under alpha 0 never shows. Opaque taps take the tap as is.
  if (base.a <= 0.000001) { outColor = base; return; }
  float r = rTap.a >= 1.0 ? rTap.r : mix(base.r, rTap.r, rTap.a);
  float b = bTap.a >= 1.0 ? bTap.b : mix(base.b, bTap.b, bTap.a);
  outColor = vec4(r, base.g, b, base.a);
}`;

export const kaleidoscopeFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
const float PI = 3.141592653589793;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uSegments;
uniform float uAngle;
out vec4 outColor;
${bilinearGLSL}
void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 c = vUv - 0.5;
  c.x *= aspect;
  float r = length(c);
  float a = atan(c.y, c.x) + radians(uAngle);
  float seg = (2.0 * PI) / max(3.0, uSegments);
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 uv = vec2(cos(a), sin(a)) * r;
  uv.x /= aspect;
  uv = clamp(uv + 0.5, 0.0, 1.0);
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;
