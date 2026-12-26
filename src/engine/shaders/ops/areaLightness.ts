/** GPU side of the area lightness Shadows-Highlights goes by: the rule and its constants are in `@/engine/ops/areaLightness`, its CPU twin in `@/engine/ops/areaLevels`. */
import { AREA_CELL_BLOCKS, AREA_LEAST_WEIGHT, AREA_LEVELS, AREA_LIGHTNESS_REACH, AREA_TEXTURE_VARIANCE } from '@/engine/ops/areaLightness';

/** The grid's levels lie side by side in tiles, this many to a row; the last tile holds the close surroundings. */
export const AREA_TILES_ACROSS = 4;
export const AREA_TILES_DOWN = AREA_LEVELS / AREA_TILES_ACROSS;

const f = (value: number): string => value.toFixed(6);
const top = f(AREA_LEVELS - 1);
/** Those of the correction that reads the result (`shadowsHighlights.ts`): they add up to 1, so a grey keeps its luminance. */
const luminanceWeights = 'vec3(.22248840332, .71690368652, .06060791016)';

const header = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;`;

const lightnessGLSL = `
float areaLightness(float y) {
  float f = y > 216.0/24389.0 ? pow(y, 1.0/3.0) : (24389.0/27.0*y+16.0)/116.0;
  return clamp((116.0*f-16.0)/100.0, 0.0, 1.0);
}`;

/**
 * Step 1, first across and then down: luminance times coverage, and coverage, averaged over each block; past the picture's
 * edge the edge repeats. The photo's rows count from the bottom, the grid's from the top.
 */
export const areaBlocksFragmentShader = `${header}
uniform sampler2D uBase;
uniform float uDown;
uniform float uBlock;
uniform float uFirst;
uniform float uStart;
void main() {
  ivec2 size = textureSize(uBase, 0), at = ivec2(gl_FragCoord.xy);
  bool down = uDown > 0.5;
  int extent = down ? size.y : size.x;
  float index = float(down ? at.y : at.x) + uFirst;
  int from = clamp(int(floor(index * uBlock + 0.5) - uStart), 0, extent - 1);
  int to = clamp(int(floor((index + 1.0) * uBlock + 0.5) - uStart), from + 1, extent);
  vec2 sum = vec2(0.0);
  for (int i = from; i < to; i++) {
    vec4 c = texelFetch(uBase, down ? ivec2(at.x, size.y - 1 - i) : ivec2(i, at.y), 0);
    sum += down ? c.rg : vec2(dot(c.rgb, ${luminanceWeights}), 1.0) * c.a;
  }
  outColor = vec4(sum / float(to - from), 0.0, 1.0);
}`;

/** Step 2: tile n holds luminance and weight of levels n and n + 1; the last tile coverage, lightness and its square. */
export const areaLevelsFragmentShader = `${header}
uniform sampler2D uBlocks;
uniform vec2 uTile;
${lightnessGLSL}
float levelWeight(float distance_) {
  float u = distance_ / ${f(AREA_LIGHTNESS_REACH)};
  float near = max(0.0, 1.0 - u * u);
  return mix(${f(AREA_LEAST_WEIGHT)}, 1.0, near * near);
}
void main() {
  ivec2 tile = ivec2(uTile), at = ivec2(gl_FragCoord.xy), place = at / tile;
  ivec2 corner = (at - place * tile) * ${AREA_CELL_BLOCKS};
  int level = place.y * ${AREA_TILES_ACROSS} + place.x;
  vec4 sum = vec4(0.0);
  for (int y = 0; y < ${AREA_CELL_BLOCKS}; y++) {
    for (int x = 0; x < ${AREA_CELL_BLOCKS}; x++) {
      vec2 block = texelFetch(uBlocks, corner + ivec2(x, y), 0).rg;
      if (block.g <= 0.0) continue;
      float l = areaLightness(block.r / block.g);
      if (level == ${AREA_LEVELS - 1}) { sum += vec4(0.0, 1.0, l, l * l) * block.g; continue; }
      float below = levelWeight(l - float(level) / ${top}), above = levelWeight(l - float(level + 1) / ${top});
      sum += vec4(block * below, block * above);
    }
  }
  outColor = sum / ${f(AREA_CELL_BLOCKS * AREA_CELL_BLOCKS)};
}`;

/** Step 3, once along each axis: the blur, within each tile; uSigmas are those of the levels and of the last tile. */
export const areaBlurFragmentShader = `${header}
uniform sampler2D uLevels;
uniform vec2 uTile;
uniform vec2 uDir;
uniform vec2 uSigmas;
void main() {
  ivec2 tile = ivec2(uTile), at = ivec2(gl_FragCoord.xy), place = at / tile, corner = place * tile, inside = at - corner;
  ivec2 dir = ivec2(uDir);
  float sigma = place.y * ${AREA_TILES_ACROSS} + place.x == ${AREA_LEVELS - 1} ? uSigmas.y : uSigmas.x;
  int reach = int(ceil(sigma * 3.25));
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -reach; i <= reach; i++) {
    float weight = i == 0 ? 1.0 : exp(-0.5 * float(i * i) / (sigma * sigma));
    sum += texelFetch(uLevels, corner + clamp(inside + dir * i, ivec2(0), tile - 1), 0) * weight;
    total += weight;
  }
  outColor = sum / total;
}`;

/** Step 4, at the picture's own size: the luminance of the area round each pixel, as a grey the plain blur's place can take. */
export const areaLuminanceFragmentShader = `${header}
uniform sampler2D uBase;
uniform sampler2D uLevels;
uniform vec2 uTile;
uniform vec2 uFirst;
uniform vec2 uStart;
uniform float uCell;
${lightnessGLSL}
vec4 levelTile(int n, ivec2 a, ivec2 b, vec2 r) {
  ivec2 corner = ivec2(n % ${AREA_TILES_ACROSS}, n / ${AREA_TILES_ACROSS}) * ivec2(uTile);
  return mix(
    mix(texelFetch(uLevels, corner + a, 0), texelFetch(uLevels, corner + ivec2(b.x, a.y), 0), r.x),
    mix(texelFetch(uLevels, corner + ivec2(a.x, b.y), 0), texelFetch(uLevels, corner + b, 0), r.x), r.y);
}
void main() {
  vec2 fromTop = vec2(gl_FragCoord.x, float(textureSize(uBase, 0).y) - gl_FragCoord.y);
  vec2 place = (fromTop + uStart) / uCell - 0.5 - uFirst, base = floor(place), r = place - base;
  ivec2 last = ivec2(uTile) - 1, a = clamp(ivec2(base), ivec2(0), last), b = clamp(ivec2(base) + 1, ivec2(0), last);
  vec4 near = levelTile(${AREA_LEVELS - 1}, a, b, r);
  near /= max(near.g, 1e-6);
  float variance = max(0.0, near.a - near.b * near.b);
  float own = areaLightness(dot(texelFetch(uBase, ivec2(gl_FragCoord.xy), 0).rgb, ${luminanceWeights}));
  float surroundings = mix(near.b, own, variance / (variance + ${f(AREA_TEXTURE_VARIANCE)})) * ${top};
  int level = clamp(int(surroundings), 0, ${AREA_LEVELS - 2});
  vec4 levels = levelTile(level, a, b, r);
  vec2 area = mix(levels.rg, levels.ba, surroundings - float(level));
  outColor = vec4(vec3(area.r / max(area.g, 1e-7)), 1.0);
}`;
