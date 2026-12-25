// Separable block-average Pixelize (GIMP_ALGORITHMS.md §4.5):
//   1. `pixelizeHorizFragmentShader` averages each block's horizontal span once per row (cols × H).
//   2. `pixelizeVertFragmentShader` averages each block's vertical span into the block grid (cols × rows).
//   3. `pixelizeResolveFragmentShader` resolves painted block margins and unpremultiplies in O(1) per pixel.
export const pixelizeHorizFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform vec2 uSrcSize;',
  'uniform int uSizeX;',
  'uniform int uMinBlockX;',
  'uniform float uOffsetX;',
  'out vec4 outColor;',
  'vec4 grab(float sampleX, float sampleY) {',
  '  vec2 clamped = clamp(vec2(sampleX, sampleY), vec2(0.5), uSrcSize - vec2(0.5));',
  '  vec4 c = texture(uSource, clamped / uSrcSize);',
  '  c.rgb *= c.a;',
  '  return c;',
  '}',
  'void main() {',
  '  ivec2 dst = ivec2(gl_FragCoord.xy);',
  '  float originX = float(uMinBlockX + dst.x) * float(uSizeX) + uOffsetX;',
  '  float sampleY = float(dst.y) + 0.5;',
  '  vec4 refSample = grab(originX + 0.5, sampleY);',
  '  bvec4 constantChannels = bvec4(true);',
  '  vec4 acc = vec4(0.0);',
  '  for (int x = 0; x < uSizeX; x++) {',
  '    vec4 s = grab(originX + float(x) + 0.5, sampleY);',
  '    constantChannels = bvec4(',
  '      constantChannels.x && s.x == refSample.x,',
  '      constantChannels.y && s.y == refSample.y,',
  '      constantChannels.z && s.z == refSample.z,',
  '      constantChannels.w && s.w == refSample.w',
  '    );',
  '    acc += s;',
  '  }',
  '  outColor = mix(acc / float(uSizeX), refSample, constantChannels);',
  '}',
].join('\n');

export const pixelizeVertFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uHoriz;',
  'uniform vec2 uHorizSize;',
  'uniform int uSizeY;',
  'uniform int uMinBlockY;',
  'uniform float uOffsetY;',
  'out vec4 outColor;',
  'vec4 grab(float colCenter, float sampleY) {',
  '  float clampedY = clamp(sampleY, 0.5, uHorizSize.y - 0.5);',
  '  return texture(uHoriz, vec2(colCenter / uHorizSize.x, clampedY / uHorizSize.y));',
  '}',
  'void main() {',
  '  ivec2 dst = ivec2(gl_FragCoord.xy);',
  '  float colCenter = float(dst.x) + 0.5;',
  '  float originY = float(uMinBlockY + dst.y) * float(uSizeY) + uOffsetY;',
  '  vec4 refSample = grab(colCenter, originY + 0.5);',
  '  bvec4 constantChannels = bvec4(true);',
  '  vec4 acc = vec4(0.0);',
  '  for (int y = 0; y < uSizeY; y++) {',
  '    vec4 s = grab(colCenter, originY + float(y) + 0.5);',
  '    constantChannels = bvec4(',
  '      constantChannels.x && s.x == refSample.x,',
  '      constantChannels.y && s.y == refSample.y,',
  '      constantChannels.z && s.z == refSample.z,',
  '      constantChannels.w && s.w == refSample.w',
  '    );',
  '    acc += s;',
  '  }',
  '  outColor = mix(acc / float(uSizeY), refSample, constantChannels);',
  '}',
].join('\n');

export const pixelizeResolveFragmentShader = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uSource;',
  'uniform sampler2D uBlocks;',
  'uniform vec2 uResolution;',
  'uniform vec2 uBlockGridSize;',
  'uniform int uSizeX;',
  'uniform int uSizeY;',
  'uniform int uMinBlockX;',
  'uniform int uMinBlockY;',
  'uniform vec2 uOffset;',
  'uniform vec2 uRatio;',
  'out vec4 outColor;',
  'void main() {',
  '  vec2 px = vUv * uResolution;',
  '  vec2 blockSize = vec2(float(uSizeX), float(uSizeY));',
  '  vec2 blockIdx = floor((px - uOffset) / blockSize);',
  '  vec2 origin = blockIdx * blockSize + uOffset;',
  '  vec2 local = px - origin;',
  '  vec2 paintedSize = max(vec2(0.01), uRatio) * blockSize;',
  '  vec2 margin = (blockSize - paintedSize) * 0.5;',
  '  if (local.x < margin.x || local.y < margin.y || local.x >= margin.x + paintedSize.x || local.y >= margin.y + paintedSize.y) {',
  '    outColor = texture(uSource, vUv);',
  '    return;',
  '  }',
  '  vec2 gridCoord = blockIdx - vec2(float(uMinBlockX), float(uMinBlockY)) + 0.5;',
  '  vec4 result = texture(uBlocks, gridCoord / uBlockGridSize);',
  '  if (result.a > 0.000001) result.rgb /= result.a;',
  '  outColor = result;',
  '}',
].join('\n');

// Law-of-Total-Variance separable Kuwahara Oil Paint (`radius` in 1..16):
//   1. `oilPaintHorizFragmentShader` computes horizontal `[0..r]` RGB mean and centered luminance
//      std-dev in FP32 registers (avoiding RGBA16F `E[L^2] - E[L]^2` cancellation).
//   2. `oilPaintVertFragmentShader` combines vertical `[0..r]` row stats into exact `(r+1)x(r+1)`
//      quadrant mean + total std-dev via `Var = E_y[Var_x] + Var_y(E_x)`.
//   3. `oilPaintResolveFragmentShader` selects the lowest-variance quadrant in 4 taps, with an
//      exact direct fallback on the `r`-pixel left/top border strip.
// Up to radius 8 every pixel is read; above it (`uSkip` 1) those at even places in the document (`uOrigin`), so a side
// takes at most eight taps, and two neighbors read the same ones: strokes end in a clean line, not in a comb.
// Cut-outs: where a span's alpha is not uniform, alpha-0 taps are skipped and the rest weigh by
// alpha, so hidden RGB never wins as a "flat" quadrant; alpha-0 pixels pass through untouched.
// Uniform-alpha spans (every opaque photo) keep the original arithmetic bit for bit.
export const oilPaintHorizFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform int uRadius;
uniform int uSkip;
uniform vec2 uOrigin;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 taps[9];
  vec3 samples[9];
  vec3 sumRgb = vec3(0.0);
  int stride = uSkip + 1, first = int(gl_FragCoord.x + uOrigin.x) & uSkip;
  int count = uSkip == 1 ? uRadius / 2 : uRadius + 1;
  bool uniformAlpha = true;
  for (int dx = 0; dx < count; dx++) {
    taps[dx] = texture(uSource, vUv + vec2(float(first + dx * stride) * uTexel.x, 0.0));
    if (taps[dx].a != taps[0].a) uniformAlpha = false;
  }
  if (!uniformAlpha || taps[0].a <= 0.000001) {
    // Mixed coverage: alpha-0 taps carry hidden RGB and are skipped; the rest weigh by alpha.
    float sumA = 0.0;
    for (int dx = 0; dx < count; dx++) {
      float w = taps[dx].a > 0.000001 ? taps[dx].a : 0.0;
      sumRgb += taps[dx].rgb * w;
      sumA += w;
    }
    if (sumA <= 0.000001) {
      outColor = vec4(0.0, 0.0, 0.0, -1.0);
      return;
    }
    vec3 wMean = sumRgb / sumA;
    float wMeanLum = lum(wMean);
    float wVar = 0.0;
    for (int dx = 0; dx < count; dx++) {
      float w = taps[dx].a > 0.000001 ? taps[dx].a : 0.0;
      float dl = lum(taps[dx].rgb) - wMeanLum;
      wVar += w * dl * dl;
    }
    outColor = vec4(wMean, sqrt(wVar / sumA));
    return;
  }
  for (int dx = 0; dx < count; dx++) {
    vec3 c = taps[dx].rgb;
    samples[dx] = c;
    sumRgb += c;
  }
  float invN = 1.0 / float(count);
  vec3 meanRgb = sumRgb * invN;
  float meanLum = lum(meanRgb);
  float varX = 0.0;
  for (int dx = 0; dx < count; dx++) {
    float dl = lum(samples[dx]) - meanLum;
    varX += dl * dl;
  }
  outColor = vec4(meanRgb, sqrt(varX * invN));
}`;

export const oilPaintVertFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uHoriz;
uniform vec2 uTexel;
uniform int uRadius;
uniform int uSkip;
uniform vec2 uOrigin;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// The horizontal pass writes std -1 for an all-transparent span. A real std is a sqrt, never
// negative, even for signed or HDR linear values. RGBA8 storage clamps -1 to 0, so on that fallback
// an empty span reads as a flat black row (the pre-fix behaviour for those spans only).
bool emptyRow(vec4 row) { return row.a < 0.0; }
void main() {
  vec4 rows[9];
  vec3 sumRgb = vec3(0.0);
  float sumVarX = 0.0;
  int stride = uSkip + 1, first = int(gl_FragCoord.y + uOrigin.y) & uSkip;
  int count = uSkip == 1 ? uRadius / 2 : uRadius + 1;
  int valid = 0;
  for (int dy = 0; dy < count; dy++) {
    rows[dy] = texture(uHoriz, vUv + vec2(0.0, float(first + dy * stride) * uTexel.y));
    if (!emptyRow(rows[dy])) valid++;
  }
  if (valid < count) {
    // Some rows saw only alpha-0 pixels: combine the visible rows alone.
    if (valid == 0) {
      outColor = vec4(0.0, 0.0, 0.0, 10000.0);
      return;
    }
    for (int dy = 0; dy < count; dy++) {
      if (emptyRow(rows[dy])) continue;
      sumRgb += rows[dy].rgb;
      sumVarX += rows[dy].a * rows[dy].a;
    }
    float invValid = 1.0 / float(valid);
    vec3 vMean = sumRgb * invValid;
    float vMeanLum = lum(vMean);
    float vBetween = 0.0;
    for (int dy = 0; dy < count; dy++) {
      if (emptyRow(rows[dy])) continue;
      float dl = lum(rows[dy].rgb) - vMeanLum;
      vBetween += dl * dl;
    }
    outColor = vec4(vMean, sqrt((sumVarX + vBetween) * invValid));
    return;
  }
  for (int dy = 0; dy < count; dy++) {
    vec4 rSample = rows[dy];
    sumRgb += rSample.rgb;
    sumVarX += rSample.a * rSample.a;
  }
  float invN = 1.0 / float(count);
  vec3 meanRgb = sumRgb * invN;
  float meanLum = lum(meanRgb);
  float varBetweenY = 0.0;
  for (int dy = 0; dy < count; dy++) {
    float dl = lum(rows[dy].rgb) - meanLum;
    varBetweenY += dl * dl;
  }
  outColor = vec4(meanRgb, sqrt((sumVarX + varBetweenY) * invN));
}`;

export const oilPaintResolveFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uQuadStats;
uniform vec2 uTexel;
uniform int uRadius;
uniform int uSkip;
uniform vec2 uOrigin;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 src = texture(uSource, vUv);
  // Fully transparent pixels keep their hidden RGB untouched.
  if (src.a <= 0.000001) {
    outColor = src;
    return;
  }
  int r = uRadius;
  ivec2 px = ivec2(gl_FragCoord.xy);
  if (px.x < r || px.y < r) {
    vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
    float s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
    vec4 wm[4] = vec4[4](vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0));
    vec4 ws = vec4(0.0);
    bool uniformAlpha = true;
    ivec2 first = ivec2(gl_FragCoord.xy + uOrigin) & uSkip;
    int stride = uSkip + 1, count = uSkip == 1 ? r / 2 : r + 1;
    for (int row = 0; row < count; row++) {
      for (int column = 0; column < count; column++) {
        int dx = first.x + column * stride, dy = first.y + row * stride;
        vec4 t[4];
        t[0] = texture(uSource, vUv + vec2(float(-dx), float(-dy)) * uTexel);
        t[1] = texture(uSource, vUv + vec2(float(dx), float(-dy)) * uTexel);
        t[2] = texture(uSource, vUv + vec2(float(-dx), float(dy)) * uTexel);
        t[3] = texture(uSource, vUv + vec2(float(dx), float(dy)) * uTexel);
        for (int k = 0; k < 4; k++) {
          if (t[k].a != src.a) uniformAlpha = false;
          float w = t[k].a > 0.000001 ? t[k].a : 0.0;
          wm[k] += vec4(t[k].rgb * w, w);
          ws[k] += w * lum(t[k].rgb) * lum(t[k].rgb);
        }
        vec3 c0 = t[0].rgb;
        vec3 c1 = t[1].rgb;
        vec3 c2 = t[2].rgb;
        vec3 c3 = t[3].rgb;
        m0 += c0; s0 += lum(c0) * lum(c0);
        m1 += c1; s1 += lum(c1) * lum(c1);
        m2 += c2; s2 += lum(c2) * lum(c2);
        m3 += c3; s3 += lum(c3) * lum(c3);
      }
    }
    if (!uniformAlpha) {
      // Mixed coverage: alpha-weighted quadrant stats; alpha-0 taps contribute nothing.
      vec3 wBest = src.rgb;
      float wBestVar = 10000.0;
      for (int k = 0; k < 4; k++) {
        if (wm[k].a <= 0.000001) continue;
        vec3 wMean = wm[k].rgb / wm[k].a;
        float wVar = max(0.0, ws[k] / wm[k].a - lum(wMean) * lum(wMean));
        if (wVar < wBestVar) { wBestVar = wVar; wBest = wMean; }
      }
      outColor = vec4(wBest, src.a);
      return;
    }
    float n = float(count * count);
    vec3 best = m0 / n;
    float bestVar = max(0.0, s0 / n - lum(best) * lum(best));
    vec3 mean = m1 / n; float v = max(0.0, s1 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    mean = m2 / n; v = max(0.0, s2 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    mean = m3 / n; v = max(0.0, s3 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    outColor = vec4(best, src.a);
    return;
  }
  vec2 shift = float(r) * uTexel;
  vec4 q0 = texture(uQuadStats, vUv - shift);
  vec4 q1 = texture(uQuadStats, vUv + vec2(0.0, -shift.y));
  vec4 q2 = texture(uQuadStats, vUv + vec2(-shift.x, 0.0));
  vec4 q3 = texture(uQuadStats, vUv);
  vec3 best = q0.rgb;
  float bestStd = q0.a;
  if (q1.a < bestStd) { bestStd = q1.a; best = q1.rgb; }
  if (q2.a < bestStd) { bestStd = q2.a; best = q2.rgb; }
  if (q3.a < bestStd) { bestStd = q3.a; best = q3.rgb; }
  outColor = vec4(best, src.a);
}`;
