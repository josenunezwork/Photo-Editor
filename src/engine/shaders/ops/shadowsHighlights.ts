import { halfFloatRangeGLSL } from '@/engine/shaders/common';

/** GEGL Lab correction and alpha-weighted luminance mask; see GIMP_ALGORITHMS.md §2 Shadows–Highlights. */
export const shadowsHighlightsFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uBlurred;
uniform float uShadows;
uniform float uHighlights;
out vec4 outColor;
${halfFloatRangeGLSL}
const mat3 rgbToXyz = mat3(
  .43603515625, .22248840332, .013916015625,
  .38511657715, .71690368652, .097061157227,
  .14305114746, .06060791016, .713928222656);
const vec3 white = vec3(.964202880, 1.0, .824905400);
const float epsilonLab = 216.0 / 24389.0;
const float kappaLab = 24389.0 / 27.0;
float labF(float t) {
  return t > epsilonLab ? pow(t, 1.0/3.0) : (kappaLab*t+16.0)/116.0;
}
float labInverse(float t) {
  float cube = t*t*t;
  return cube > epsilonLab ? cube : (116.0*t-16.0)/kappaLab;
}
vec3 toLab(vec3 rgb) {
  vec3 xyz = rgbToXyz*rgb / white;
  vec3 f = vec3(labF(xyz.x), labF(xyz.y), labF(xyz.z));
  return vec3((116.0*f.y-16.0)/100.0, 500.0*(f.x-f.y)/128.0, 200.0*(f.y-f.z)/128.0);
}
vec3 fromLab(vec3 lab) {
  float fy = (lab.x*100.0+16.0)/116.0;
  vec3 xyz = vec3(labInverse(fy+lab.y*128.0/500.0),
    lab.x*100.0 > 8.0 ? fy*fy*fy : lab.x*100.0/kappaLab,
    labInverse(fy-lab.z*128.0/200.0))*white;
  return inverse(rgbToXyz)*xyz;
}
float signedOne(float x) { return x < 0.0 ? -1.0 : 1.0; }
vec3 correctRegion(vec3 lab, float mask, float strength, float weight, bool highlights) {
  float remaining = 4.0*strength*strength;
  float direction = signedOne(highlights ? -strength : strength);
  float cc = highlights ? .5 : direction*.5+.5;
  for (int i=0; i<4; i++) {
    if (remaining <= 0.0) break;
    float t = min(remaining, 1.0)*weight;
    remaining -= 1.0;
    float l = lab.x;
    float r = signedOne(l)/max(abs(l), .01);
    float u = signedOne(1.0-l)/max(abs(1.0-l), .01);
    float v = (mask-.5)*direction*signedOne(1.0-l)+.5;
    float blended = l > .5 ? 1.0-(1.0-2.0*(l-.5))*(1.0-v) : 2.0*l*v;
    lab.x = l*(1.0-t)+blended*t;
    float chroma = highlights ? lab.x*r*(1.0-cc)+(1.0-lab.x)*u*cc
      : lab.x*r*cc+(1.0-lab.x)*u*(1.0-cc);
    lab.yz *= 1.0-t+chroma*t;
  }
  return lab;
}
/**
 * GEGL's correction holds for 0..1: with an area above white its mask is below 0, every repeat turns the lightness over,
 * and white ends black. Here the area is divided by its own light instead, so it lands on white with its detail; the
 * further above it was, the less of the correction follows, which would only blow up its grain.
 */
vec3 correctAboveWhite(vec3 rgb, float y, float mask) {
  if (uHighlights > 0.0) return fromLab(correctRegion(toLab(rgb), 0.0, uHighlights, 1.0, true));
  float ease = exp(mask/.05), down = min(1.0, 4.0*uHighlights*uHighlights);
  rgb = fromLab(correctRegion(toLab(rgb/pow(y, down)), 0.0, uHighlights*sqrt(ease), 1.0, true));
  // A color as light as white has a channel above white, which would clip to another hue.
  float light = dot(rgb, vec3(.22248840332,.71690368652,.06060791016)), most = max(rgb.r, max(rgb.g, rgb.b));
  return rgb*mix(1.0, max(1.0, light)/max(1.0, most), down*(1.0-ease));
}
void main() {
  vec4 base = texture(uBase, vUv);
  if ((uShadows == 0.0 && uHighlights == 0.0) || base.a == 0.0) { outColor = base; return; }
  float y = dot(texture(uBlurred, vUv).rgb, vec3(.22248840332,.71690368652,.06060791016));
  float mask = 1.0-(116.0*labF(y)-16.0)/100.0;
  // A branch of its own: the lines below keep their arithmetic, and with it the bytes of photos with nothing above white.
  if (mask < 0.0 && uHighlights != 0.0) { outColor = vec4(half_range(correctAboveWhite(base.rgb, y, mask)), base.a); return; }
  bool doHighlights = uHighlights != 0.0 && mask < .5;
  bool doShadows = uShadows != 0.0 && mask > .5;
  if (!doHighlights && !doShadows) { outColor = base; return; }
  vec3 lab = toLab(base.rgb);
  if (doHighlights) lab = correctRegion(lab, mask, uHighlights, min(1.0,1.0-mask/.5), true);
  if (doShadows) lab = correctRegion(lab, mask, uShadows, min(1.0,(mask-.5)/.5), false);
  outColor = vec4(half_range(fromLab(lab)), base.a);
}`;
