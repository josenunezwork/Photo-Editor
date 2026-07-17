export function pixelizeFragmentShader(blockX: number, blockY: number): string {
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp sampler2D;',
    '#define BLOCK_X ' + blockX.toString(),
    '#define BLOCK_Y ' + blockY.toString(),
    'in vec2 vUv;',
    'uniform sampler2D uSource;',
    'uniform vec2 uResolution;',
    'uniform vec2 uOffset;',
    'uniform vec2 uRatio;',
    'out vec4 outColor;',
    'void main() {',
    '  vec2 px = vUv * uResolution;',
    '  vec2 blockSize = vec2(float(BLOCK_X), float(BLOCK_Y));',
    '  vec2 origin = floor((px - uOffset) / blockSize) * blockSize + uOffset;',
    '  vec2 local = px - origin;',
    '  vec2 paintedSize = max(vec2(0.01), uRatio) * blockSize;',
    '  vec2 margin = (blockSize - paintedSize) * 0.5;',
    '  if (local.x < margin.x || local.y < margin.y || local.x >= margin.x + paintedSize.x || local.y >= margin.y + paintedSize.y) {',
    '    outColor = texture(uSource, vUv);',
    '    return;',
    '  }',
    '  vec4 acc = vec4(0.0);',
    '  float count = 0.0;',
    '  for (int y = 0; y < BLOCK_Y; y++) {',
    '    for (int x = 0; x < BLOCK_X; x++) {',
    '      vec2 samplePx = clamp(origin + vec2(float(x) + 0.5, float(y) + 0.5), vec2(0.5), uResolution - vec2(0.5));',
    '      vec4 sampleColor = texture(uSource, samplePx / uResolution);',
    '      sampleColor.rgb *= sampleColor.a;',
    '      acc += sampleColor;',
    '      count += 1.0;',
    '    }',
    '  }',
    '  vec4 result = acc / max(count, 1.0);',
    '  if (result.a > 0.000001) result.rgb /= result.a;',
    '  outColor = result;',
    '}',
  ].join('\n');
}

export function oilPaintFragmentShader(radius: number): string {
  const r = Math.max(1, Math.round(radius));
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
  float s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
  for (int dy = 0; dy <= ${r}; dy++) {
    for (int dx = 0; dx <= ${r}; dx++) {
      vec3 c0 = texture(uSource, vUv + vec2(float(-dx), float(-dy)) * uTexel).rgb;
      vec3 c1 = texture(uSource, vUv + vec2(float(dx), float(-dy)) * uTexel).rgb;
      vec3 c2 = texture(uSource, vUv + vec2(float(-dx), float(dy)) * uTexel).rgb;
      vec3 c3 = texture(uSource, vUv + vec2(float(dx), float(dy)) * uTexel).rgb;
      m0 += c0; s0 += lum(c0) * lum(c0);
      m1 += c1; s1 += lum(c1) * lum(c1);
      m2 += c2; s2 += lum(c2) * lum(c2);
      m3 += c3; s3 += lum(c3) * lum(c3);
    }
  }
  float n = float((${r} + 1) * (${r} + 1));
  vec3 best = m0 / n;
  float bestVar = s0 / n - lum(best) * lum(best);
  vec3 mean = m1 / n; float v = s1 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  mean = m2 / n; v = s2 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  mean = m3 / n; v = s3 / n - lum(mean) * lum(mean);
  if (v < bestVar) { bestVar = v; best = mean; }
  outColor = vec4(best, src.a);
}`;
}
