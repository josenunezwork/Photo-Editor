/**
 * Linear-light RGBA16F WebGL2 shaders for depth-aware circular lens bokeh.
 *
 * Passes:
 *   1. `BG_PREP_FRAGMENT_SHADER` / `BG_CLEAN_PREP_FRAGMENT_SHADER` / `FG_CLEAN_PREP_FRAGMENT_SHADER`:
 *      linearises the photo, isolates pure background pixels with local point-light expansion,
 *      and extracts pure interior foreground pixels for bounded edge decontamination.
 *   2. `PYRAMID_DOWN_FRAGMENT_SHADER` + `PYRAMID_PUSH_FRAGMENT_SHADER`: builds full-depth
 *      premultiplied pyramids so pull-push hole fill reaches completely across wide subjects.
 *   3. `buildBokehGatherFragmentShader`: depth-aware Vogel-spiral circular disc gather across the
 *      background pyramid with depth-consistency gating so sharp floor never bleeds into distance.
 *   4. `SUBJ_PREP_FRAGMENT_SHADER` + `buildSubjectBokehFragmentShader`: when Focus shifts off the
 *      subject, blurs the decontaminated subject and its matte together through a mipmapped circular
 *      disc pass so the foreground edge softens naturally with zero sharp cutout silhouette.
 *   5. `COMPOSITE_FRAGMENT_SHADER`: full-resolution strip-capable composite with bounded linear
 *      foreground decontamination (disabled when the subject itself is defocused) and highlight
 *      shoulder rolloff back to sRGB.
 */

export const FULLSCREEN_VERTEX_SHADER = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const COLOR_MATH_GLSL = `
vec3 srgbToLinear(vec3 c) {
  bvec3 lo = lessThanEqual(c, vec3(0.04045));
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, c / 12.92, lo);
}

vec3 linearToSrgb(vec3 c) {
  vec3 clamped = max(c, vec3(0.0));
  bvec3 lo = lessThanEqual(clamped, vec3(0.0031308));
  vec3 hi = 1.055 * pow(max(clamped, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(hi, clamped * 12.92, lo), 0.0, 1.0);
}

// Local-contrast highlight expansion: boosts isolated point lights, streetlamps, neon and
// sunlit speckles up to 6.5x so they bloom into crisp luminous circular discs, while broad
// bright skies and white walls (low local contrast) stay at 1.0x with zero exposure shift.
vec3 liftPointLights(vec3 lin, float surroundPeak) {
  float lum = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(lum, max(lin.r, max(lin.g, lin.b)) * 0.88);
  float brightGate = smoothstep(0.56, 0.92, peak);
  float isolation = smoothstep(0.14, 0.52, peak - surroundPeak);
  float boost = 1.0 + 5.5 * brightGate * isolation;
  return lin * boost;
}

// Gentle filmic shoulder only above 0.94 linear (~sRGB 248); leaves skies and midtones bit-exact.
vec3 rolloffHighlights(vec3 hdr) {
  vec3 pos = max(hdr, vec3(0.0));
  float lum = dot(pos, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(lum, max(pos.r, max(pos.g, pos.b)) * 0.88);
  if (peak <= 0.94) return pos;
  float y = peak - 0.94;
  float mappedPeak = 0.94 + 0.06 * (1.0 - exp(-y / 0.06));
  return clamp(pos * (mappedPeak / max(peak, 1e-5)), vec3(0.0), vec3(1.0));
}
`;

/** Pass 1a: Background isolation in linear light + local point-light lift. Output is premultiplied (hdr * bgW, bgW). */
export const BG_PREP_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPhoto;
uniform sampler2D uMatte;
uniform vec2 uTexel;
uniform int uHasMatte;
out vec4 outColor;
${COLOR_MATH_GLSL}
float dilatedMatte(vec2 uv) {
  vec2 d = uTexel * 1.6;
  float m = texture(uMatte, uv).r;
  m = max(m, texture(uMatte, clamp(uv + vec2( d.x,  0.0), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2(-d.x,  0.0), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2( 0.0,  d.y), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2( 0.0, -d.y), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2( d.x,  d.y), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2(-d.x, -d.y), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2( d.x, -d.y), 0.0, 1.0)).r);
  m = max(m, texture(uMatte, clamp(uv + vec2(-d.x,  d.y), 0.0, 1.0)).r);
  return m;
}
float sampleSurroundPeak(vec2 uv) {
  vec2 ring = max(uTexel * 16.0, vec2(0.022));
  float max1 = 0.0;
  float max2 = 0.0;
  int valid = 0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.78539816;
    vec2 suv = clamp(uv + vec2(cos(a), sin(a)) * ring, vec2(0.0), vec2(1.0));
    if (uHasMatte == 1 && texture(uMatte, suv).r > 0.12) continue;
    vec3 slin = srgbToLinear(texture(uPhoto, suv).rgb);
    float slum = dot(slin, vec3(0.2126, 0.7152, 0.0722));
    float sp = max(slum, max(slin.r, max(slin.g, slin.b)) * 0.88);
    if (sp >= max1) {
      max2 = max1;
      max1 = sp;
    } else if (sp > max2) {
      max2 = sp;
    }
    valid += 1;
  }
  return valid >= 2 ? max2 : (valid == 1 ? max1 : 1.0);
}
void main() {
  vec4 p = texture(uPhoto, vUv);
  vec3 lin = srgbToLinear(p.rgb);
  float m = uHasMatte == 1 ? dilatedMatte(vUv) : 0.0;
  float bgW = 1.0 - smoothstep(0.01, 0.16, m);
  vec3 hdr = bgW > 0.001 ? liftPointLights(lin, sampleSurroundPeak(vUv)) : vec3(0.0);
  outColor = vec4(hdr * bgW, bgW);
}
`;

/** Pass 1b: Unlifted clean linear background (for bounded edge decontamination). */
export const BG_CLEAN_PREP_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPhoto;
uniform sampler2D uMatte;
uniform vec2 uTexel;
uniform int uHasMatte;
out vec4 outColor;
${COLOR_MATH_GLSL}
void main() {
  vec3 lin = srgbToLinear(texture(uPhoto, vUv).rgb);
  float m = 0.0;
  if (uHasMatte == 1) {
    vec2 d = uTexel * 1.4;
    m = texture(uMatte, vUv).r;
    m = max(m, texture(uMatte, clamp(vUv + vec2( d.x, 0.0), 0.0, 1.0)).r);
    m = max(m, texture(uMatte, clamp(vUv + vec2(-d.x, 0.0), 0.0, 1.0)).r);
    m = max(m, texture(uMatte, clamp(vUv + vec2(0.0,  d.y), 0.0, 1.0)).r);
    m = max(m, texture(uMatte, clamp(vUv + vec2(0.0, -d.y), 0.0, 1.0)).r);
  }
  float bgW = 1.0 - smoothstep(0.01, 0.14, m);
  outColor = vec4(lin * bgW, bgW);
}
`;

/** Pass 1c: Pure interior foreground colors for bounded decontamination and clean subject defocus. */
export const FG_CLEAN_PREP_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPhoto;
uniform sampler2D uMatte;
uniform vec2 uTexel;
uniform int uHasMatte;
out vec4 outColor;
${COLOR_MATH_GLSL}
void main() {
  if (uHasMatte == 0) {
    outColor = vec4(0.0);
    return;
  }
  vec3 lin = srgbToLinear(texture(uPhoto, vUv).rgb);
  vec2 d = uTexel * 1.1;
  float m = texture(uMatte, vUv).r;
  m = min(m, texture(uMatte, clamp(vUv + vec2( d.x, 0.0), 0.0, 1.0)).r);
  m = min(m, texture(uMatte, clamp(vUv + vec2(-d.x, 0.0), 0.0, 1.0)).r);
  m = min(m, texture(uMatte, clamp(vUv + vec2(0.0,  d.y), 0.0, 1.0)).r);
  m = min(m, texture(uMatte, clamp(vUv + vec2(0.0, -d.y), 0.0, 1.0)).r);
  float fgW = smoothstep(0.78, 0.96, m);
  outColor = vec4(lin * fgW, fgW);
}
`;

/** Pass 2a: Energy-conserving 2x2 box downsample for premultiplied bokeh mipmaps (levels 0..3). */
export const PYRAMID_DOWN_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSrcTexel;
out vec4 outColor;
void main() {
  vec2 d = uSrcTexel * 0.5;
  vec4 s0 = texture(uSource, clamp(vUv + vec2(-d.x, -d.y), 0.0, 1.0));
  vec4 s1 = texture(uSource, clamp(vUv + vec2( d.x, -d.y), 0.0, 1.0));
  vec4 s2 = texture(uSource, clamp(vUv + vec2(-d.x,  d.y), 0.0, 1.0));
  vec4 s3 = texture(uSource, clamp(vUv + vec2( d.x,  d.y), 0.0, 1.0));
  outColor = (s0 + s1 + s2 + s3) * 0.25;
}
`;

/**
 * Pass 2a-pull: Normalized 2x2 downsample for deep pull-push hole-fill pyramids.
 * Averages only valid (non-hole) children and keeps alpha at 1.0 so weights never decay into
 * RGBA16F half-float subnormals across 10+ levels.
 */
export const PYRAMID_PULL_DOWN_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSrcTexel;
out vec4 outColor;
void main() {
  vec2 d = uSrcTexel * 0.5;
  vec4 s0 = texture(uSource, clamp(vUv + vec2(-d.x, -d.y), 0.0, 1.0));
  vec4 s1 = texture(uSource, clamp(vUv + vec2( d.x, -d.y), 0.0, 1.0));
  vec4 s2 = texture(uSource, clamp(vUv + vec2(-d.x,  d.y), 0.0, 1.0));
  vec4 s3 = texture(uSource, clamp(vUv + vec2( d.x,  d.y), 0.0, 1.0));
  float w = max(s0.a, 0.0) + max(s1.a, 0.0) + max(s2.a, 0.0) + max(s3.a, 0.0);
  if (w > 0.004) {
    vec3 col = clamp((max(s0.rgb, vec3(0.0)) + max(s1.rgb, vec3(0.0)) + max(s2.rgb, vec3(0.0)) + max(s3.rgb, vec3(0.0))) / w, vec3(0.0), vec3(12.0));
    outColor = vec4(col, 1.0);
  } else {
    outColor = vec4(0.0);
  }
}
`;

/** Pass 2b: Pull-push hole fill extrapolates clean background or foreground color across holes. */
export const PYRAMID_PUSH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uFine;
uniform sampler2D uCoarse;
out vec4 outColor;
void main() {
  vec4 fine = texture(uFine, vUv);
  vec4 coarse = texture(uCoarse, vUv);
  float fa = clamp(fine.a, 0.0, 1.0);
  vec3 fineRgb = max(fine.rgb, vec3(0.0));
  if (fa >= 0.995) {
    outColor = vec4(clamp(fineRgb / fa, vec3(0.0), vec3(12.0)), 1.0);
    return;
  }
  if (coarse.a > 0.01) {
    vec3 coarseCol = clamp(max(coarse.rgb, vec3(0.0)) / coarse.a, vec3(0.0), vec3(12.0));
    outColor = vec4(clamp(fineRgb + (1.0 - fa) * coarseCol, vec3(0.0), vec3(12.0)), 1.0);
  } else if (fa > 0.01) {
    outColor = vec4(clamp(fineRgb / fa, vec3(0.0), vec3(12.0)), 1.0);
  } else {
    outColor = vec4(0.0);
  }
}
`;

/**
 * Pass 3: Depth-aware circular disc bokeh gather using a Vogel spiral over the background pyramid.
 * Samples are weighted by premultiplied background validity and depth reach so neither the subject
 * nor the sharp floor near the feet ever bleeds into the blurred background.
 */
export function buildBokehGatherFragmentShader(taps: number): string {
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPyr0;
uniform sampler2D uPyr1;
uniform sampler2D uPyr2;
uniform sampler2D uPyr3;
uniform sampler2D uBgFill;
uniform sampler2D uDepth;
uniform vec2 uWorkSize;
uniform float uFocusInvZ;
uniform float uMaxRadiusPx;
uniform float uMaxInvZ;
uniform int uHasGround;
out vec4 outColor;

vec4 samplePyr(vec2 uv, float lod) {
  if (lod <= 0.01) return texture(uPyr0, uv);
  if (lod < 1.0) return mix(texture(uPyr0, uv), texture(uPyr1, uv), lod);
  if (lod < 2.0) return mix(texture(uPyr1, uv), texture(uPyr2, uv), lod - 1.0);
  if (lod < 3.0) return mix(texture(uPyr2, uv), texture(uPyr3, uv), lod - 2.0);
  return texture(uPyr3, uv);
}

void main() {
  float invZ = uHasGround == 1 ? texture(uDepth, vUv).r * uMaxInvZ : 0.0;
  float coc = abs(invZ - uFocusInvZ) * uMaxRadiusPx;

  if (coc < 0.55) {
    vec4 base = texture(uPyr0, vUv);
    if (base.a > 0.01) {
      outColor = vec4(base.rgb / base.a, 1.0);
    } else {
      vec4 fill = texture(uBgFill, vUv);
      outColor = vec4(fill.a > 1e-5 ? fill.rgb / fill.a : vec3(0.0), 1.0);
    }
    return;
  }

  const int N = ${String(taps)};
  const float GOLDEN_ANGLE = 2.39996323;
  float tapSpacing = coc * (1.42 / sqrt(float(N)));
  float lod = clamp(log2(max(1.0, tapSpacing)), 0.0, 3.0);
  vec2 invSize = 1.0 / uWorkSize;

  vec3 accRgb = vec3(0.0);
  float accW = 0.0;

  for (int i = 0; i < N; i++) {
    float r = sqrt((float(i) + 0.5) / float(N));
    float theta = float(i) * GOLDEN_ANGLE;
    float distPx = r * coc;
    vec2 tapUv = clamp(vUv + vec2(cos(theta), sin(theta)) * (distPx * invSize), vec2(0.0005), vec2(0.9995));

    float reach = 1.0;
    if (uHasGround == 1) {
      float tapInvZ = texture(uDepth, tapUv).r * uMaxInvZ;
      float tapCoc = abs(tapInvZ - uFocusInvZ) * uMaxRadiusPx;
      if (tapCoc < coc) {
        reach = 1.0 - smoothstep(max(0.0, tapCoc - 0.75), tapCoc + 1.5, distPx);
      }
    }

    vec4 s = samplePyr(tapUv, lod);
    accRgb += s.rgb * reach;
    accW += s.a * reach;
  }

  if (accW > 1e-4) {
    outColor = vec4(accRgb / accW, 1.0);
  } else {
    vec4 fill = texture(uBgFill, vUv);
    outColor = vec4(fill.a > 1e-5 ? fill.rgb / fill.a : vec3(0.0), 1.0);
  }
}
`;
}

/**
 * Pass 3b: Premultiplied clean subject layer `(fgClean * matte, matte)` for optical subject
 * defocus when Focus moves away from Subject. Uses `uFgFill` near semi-transparent rims so old
 * background color does not bloom into the defocused subject halo.
 */
export const SUBJ_PREP_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPhoto;
uniform sampler2D uMatte;
uniform sampler2D uFgFill;
out vec4 outColor;
${COLOR_MATH_GLSL}
void main() {
  float m = texture(uMatte, vUv).r;
  if (m <= 0.002) {
    outColor = vec4(0.0);
    return;
  }
  vec3 origLin = srgbToLinear(texture(uPhoto, vUv).rgb);
  vec4 fgSample = texture(uFgFill, vUv);
  vec3 coreFg = fgSample.a > 1e-4 ? fgSample.rgb / fgSample.a : origLin;
  // Semi-transparent rim pixels take clean interior foreground color before optical defocus.
  vec3 cleanFg = mix(coreFg, origLin, smoothstep(0.45, 0.92, m));
  outColor = vec4(cleanFg * m, m);
}
`;

/**
 * Pass 3c: Mipmapped Vogel-spiral circular disc gather of premultiplied `(subjRgb * matte, matte)`.
 * Blurs the subject and its matte together so a defocused foreground feathers softly over a sharp
 * background without ghosting or a hard cutout silhouette.
 */
export function buildSubjectBokehFragmentShader(taps: number): string {
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPyr0;
uniform sampler2D uPyr1;
uniform sampler2D uPyr2;
uniform sampler2D uPyr3;
uniform vec2 uWorkSize;
uniform float uSubjCocPx;
out vec4 outColor;

vec4 samplePyr(vec2 uv, float lod) {
  if (lod <= 0.01) return texture(uPyr0, uv);
  if (lod < 1.0) return mix(texture(uPyr0, uv), texture(uPyr1, uv), lod);
  if (lod < 2.0) return mix(texture(uPyr1, uv), texture(uPyr2, uv), lod - 1.0);
  if (lod < 3.0) return mix(texture(uPyr2, uv), texture(uPyr3, uv), lod - 2.0);
  return texture(uPyr3, uv);
}

void main() {
  const int N = ${String(taps)};
  const float GOLDEN_ANGLE = 2.39996323;
  float tapSpacing = uSubjCocPx * (1.42 / sqrt(float(N)));
  float lod = clamp(log2(max(1.0, tapSpacing)), 0.0, 3.0);
  vec2 invSize = 1.0 / uWorkSize;

  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float r = sqrt((float(i) + 0.5) / float(N));
    float theta = float(i) * GOLDEN_ANGLE;
    vec2 tapUv = clamp(vUv + vec2(cos(theta), sin(theta)) * (r * uSubjCocPx * invSize), vec2(0.0005), vec2(0.9995));
    acc += samplePyr(tapUv, lod);
  }
  outColor = acc / float(N);
}
`;
}

/**
 * Pass 4: Full-resolution strip-capable composite with bounded linear foreground decontamination
 * (active only when Subject is in focus) and premultiplied defocused-subject compositing when
 * Focus shifts off Subject.
 */
export const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uPhoto;
uniform sampler2D uMatte;
uniform sampler2D uBokeh;
uniform sampler2D uBgClean;
uniform sampler2D uFgClean;
uniform sampler2D uSubjBokeh;
uniform sampler2D uDepth;
uniform vec2 uUvOrigin;
uniform vec2 uUvSpan;
uniform float uFocusInvZ;
uniform float uMaxRadiusPx;
uniform float uMaxInvZ;
uniform float uSubjMix;
uniform int uHasGround;
uniform int uHasMatte;
out vec4 outColor;
${COLOR_MATH_GLSL}

void main() {
  vec2 uv = uUvOrigin + vUv * uUvSpan;
  vec4 orig = texture(uPhoto, uv);
  vec3 origLin = srgbToLinear(orig.rgb);
  float m = uHasMatte == 1 ? texture(uMatte, uv).r : 0.0;

  float invZ = uHasGround == 1 ? texture(uDepth, uv).r * uMaxInvZ : 0.0;
  float cocBg = abs(invZ - uFocusInvZ) * uMaxRadiusPx;
  float blurMix = smoothstep(0.45, 2.25, cocBg);

  vec3 bokehLin = rolloffHighlights(texture(uBokeh, uv).rgb);
  vec3 bgLin = mix(origLin, bokehLin, blurMix);

  if (uHasMatte == 0) {
    outColor = vec4(linearToSrgb(bgLin), orig.a);
    return;
  }

  // Sharp-subject path (with bounded linear foreground decontamination along soft rims).
  vec3 sharpOut = bgLin;
  if (uSubjMix < 0.999 && m > 0.004) {
    if (m >= 0.992) {
      sharpOut = origLin;
    } else if (blurMix <= 0.001) {
      sharpOut = origLin;
    } else {
      vec4 cleanSample = texture(uBgClean, uv);
      vec3 cleanBgLin = cleanSample.a > 0.05 ? clamp(cleanSample.rgb / cleanSample.a, vec3(0.0), vec3(1.0)) : bgLin;
      vec4 fgSample = texture(uFgClean, uv);
      vec3 coreFgLin = fgSample.a > 0.05 ? clamp(fgSample.rgb / fgSample.a, vec3(0.0), vec3(1.0)) : origLin;

      // Where blurring barely changed the local background (e.g. uniform sky behind wispy hair),
      // origLin already carries exact sub-pixel foreground/background coverage; only engage
      // foreground unmixing where the blurred background actually differs from cleanBgLin.
      float bgDelta = length(bgLin - cleanBgLin);
      float changeWeight = smoothstep(0.015, 0.14, bgDelta);
      float denom = max(m, 0.14);
      vec3 rawFg = (origLin - (1.0 - m) * cleanBgLin) / denom;
      vec3 fgClamped = clamp(rawFg, vec3(0.0), vec3(1.0));
      vec3 over = max(vec3(0.0), max(vec3(0.0) - rawFg, rawFg - vec3(1.0)));
      float maxOver = max(over.r, max(over.g, over.b));
      float alphaTrust = smoothstep(0.08, 0.38, m);
      float gamutTrust = 1.0 / (1.0 + maxOver * 6.0);
      float origLum = dot(origLin, vec3(0.2126, 0.7152, 0.0722));
      float coreLum = dot(coreFgLin, vec3(0.2126, 0.7152, 0.0722));
      float clampedLum = dot(fgClamped, vec3(0.2126, 0.7152, 0.0722));
      float darkDrop = max(0.0, min(origLum, coreLum) - clampedLum);
      float darkTrust = 1.0 / (1.0 + darkDrop * 8.0);
      vec3 decontamFg = mix(coreFgLin, fgClamped, alphaTrust * gamutTrust * darkTrust);
      vec3 recombined = mix(bgLin, decontamFg, m);
      sharpOut = mix(origLin, recombined, blurMix * changeWeight * (1.0 - smoothstep(0.88, 0.992, m)));
    }
  }

  // Defocused-subject path: composite mipmapped premultiplied subject + matte over background,
  // automatically disabling sharp-edge decontamination when Focus shifts away from Subject.
  if (uSubjMix > 0.001) {
    vec4 sb = texture(uSubjBokeh, uv);
    float sa = clamp(sb.a, 0.0, 1.0);
    vec3 defocusedOut = clamp(sb.rgb + bgLin * (1.0 - sa), vec3(0.0), vec3(1.0));
    outColor = vec4(linearToSrgb(mix(sharpOut, defocusedOut, uSubjMix)), orig.a);
    return;
  }

  outColor = vec4(linearToSrgb(sharpOut), orig.a);
}
`;
