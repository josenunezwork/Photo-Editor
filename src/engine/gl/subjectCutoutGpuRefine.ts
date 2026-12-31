import { colorManagementGLSL } from '@/engine/shaders/common';
import { withCreativePartnerCaptureGlStateV1 } from './creativePartnerCaptureLease';
import { discardStaleGlErrors, glBatchClean } from './glErrorPolicy';
import { readPixelsThroughBuffer } from './readPixelsThroughBuffer';
import type { Texture } from './texture';
import { waitGpuFenceAsync } from './waitGpuFence';
import { rememberedParameter } from './rememberedGlState';

const quadVertexShader = `#version 300 es
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

function coarseCellFragmentShader(): string {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uSeed;
uniform ivec2 uSize;
uniform ivec2 uGrid;
uniform ivec2 uSeedSize;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  int cxPx = min(uSize.x - 1, int(floor((float(cell.x) + 0.5) * float(uSize.x) / float(uGrid.x))));
  int cyPx = min(uSize.y - 1, int(floor((float(cell.y) + 0.5) * float(uSize.y) / float(uGrid.y))));
  ivec2 seedCoord = (uSeedSize.x == uGrid.x && uSeedSize.y == uGrid.y) ? cell : ivec2(cxPx, cyPx);
  float alpha = texelFetch(uSeed, seedCoord, 0).r;

  if (uSize.x >= uGrid.x * 12 && uSize.y >= uGrid.y * 12) {
    int subStepX = max(1, uSize.x / (uGrid.x * 5));
    int subStepY = max(1, uSize.y / (uGrid.y * 5));
    ivec3 sumRgb = ivec3(0);
    for (int syOff = -1; syOff <= 1; syOff++) {
      int sy = clamp(cyPx + syOff * subStepY, 0, uSize.y - 1);
      for (int sxOff = -1; sxOff <= 1; sxOff++) {
        int sx = clamp(cxPx + sxOff * subStepX, 0, uSize.x - 1);
        vec4 s = texelFetch(uSource, ivec2(sx, uSize.y - 1 - sy), 0);
        vec3 sSrgb = clamp(linear_to_srgb(clamp(s.rgb, 0.0, 1.0)), 0.0, 1.0);
        sumRgb += ivec3(floor(sSrgb * 255.0 + 0.5));
      }
    }
    ivec3 avgByte = (sumRgb + ivec3(4)) / 9;
    outColor = vec4(vec3(avgByte) / 255.0, alpha);
  } else {
    vec4 src = texelFetch(uSource, ivec2(cxPx, uSize.y - 1 - cyPx), 0);
    vec3 srgb = clamp(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), 0.0, 1.0);
    outColor = vec4(srgb, alpha);
  }
}`;
}

function refinePassFragmentShader(): string {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uCoarse;
uniform sampler2D uHard;
uniform int uHold;
uniform ivec2 uSize;
uniform ivec2 uGrid;
// r: refined alpha. With uHold, also g: evidence weight, b: held coverage (see refineSubjectCutout hardCoverage).
out vec4 outAlpha;
${colorManagementGLSL}
// Foreground fraction (x) and trust (y) of a cell in the colour model: from the seed, or from the held side.
float heldSide(ivec2 cell) {
  return texelFetch(uHard, min(uSize - 1, ((cell * 2 + 1) * uSize) / (uGrid * 2)), 0).r;
}
vec2 cellLabel(ivec2 cell, float seedAlpha, float side) {
  float seedLabel = seedAlpha / 255.0;
  if (side <= 0.0) return vec2(seedLabel, 1.0);
  return mix(vec2(seedLabel, 1.0), vec2(heldSide(cell), max(0.05, abs(seedAlpha * 2.0 - 255.0) / 255.0)), side);
}
void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  float hard = uHold == 1 ? texelFetch(uHard, coord, 0).r : 0.0;
  float gx = clamp((float(coord.x) + 0.5) * float(uGrid.x) / float(uSize.x) - 0.5, 0.0, float(uGrid.x - 1));
  float gy = clamp((float(coord.y) + 0.5) * float(uGrid.y) / float(uSize.y) - 0.5, 0.0, float(uGrid.y - 1));
  int x0 = int(floor(gx));
  int x1 = min(uGrid.x - 1, x0 + 1);
  int y0 = int(floor(gy));
  int y1 = min(uGrid.y - 1, y0 + 1);
  float fx = gx - float(x0);
  float fy = gy - float(y0);

  int yyMin = max(0, y0 - 2);
  int yyMax = min(uGrid.y - 1, y0 + 2);
  int xxMin = max(0, x0 - 2);
  int xxMax = min(uGrid.x - 1, x0 + 2);

  bool stencilAllZero = true;
  bool stencilAllOpaque = true;
  for (int dy = 0; dy < 5; dy++) {
    int yy = yyMin + dy;
    if (yy > yyMax) break;
    for (int dx = 0; dx < 5; dx++) {
      int xx = xxMin + dx;
      if (xx > xxMax) break;
      float cv = floor(texelFetch(uCoarse, ivec2(xx, yy), 0).a * 255.0 + 0.5);
      if (cv != 0.0) stencilAllZero = false;
      if (cv != 255.0) stencilAllOpaque = false;
    }
  }
  if (stencilAllZero) {
    outAlpha = vec4(0.0, 0.0, hard, 0.0);
    return;
  }
  if (stencilAllOpaque) {
    outAlpha = vec4(1.0, 0.0, hard, 0.0);
    return;
  }

  // heldSideWeight: held coverage labels the cells once they are wider than 2 px.
  float sideWeight = uHold == 1 ? clamp((float(uSize.x) / float(uGrid.x) - 2.0), 0.0, 1.0) : 0.0;
  bool heldStencil = false;
  bool allInside = sideWeight > 0.0;
  if (sideWeight > 0.0) {
    for (int dy = 0; dy < 5; dy++) {
      int yy = yyMin + dy;
      if (yy > yyMax) break;
      for (int dx = 0; dx < 5; dx++) {
        int xx = xxMin + dx;
        if (xx > xxMax) break;
        float cellSide = heldSide(ivec2(xx, yy));
        if (cellSide > 0.0) heldStencil = true;
        if (cellSide < 1.0) allInside = false;
      }
    }
    if (allInside && sideWeight == 1.0) {
      outAlpha = vec4(hard, 0.0, hard, 0.0);
      return;
    }
  }
  float labelSide = heldStencil ? sideWeight : 0.0;

  float c00 = floor(texelFetch(uCoarse, ivec2(x0, y0), 0).a * 255.0 + 0.5);
  float c01 = floor(texelFetch(uCoarse, ivec2(x1, y0), 0).a * 255.0 + 0.5);
  float c10 = floor(texelFetch(uCoarse, ivec2(x0, y1), 0).a * 255.0 + 0.5);
  float c11 = floor(texelFetch(uCoarse, ivec2(x1, y1), 0).a * 255.0 + 0.5);
  float smoothAlpha = mix(mix(c00, c01, fx), mix(c10, c11, fx), fy);

  vec3 srcLin = clamp(texelFetch(uSource, ivec2(coord.x, uSize.y - 1 - coord.y), 0).rgb, 0.0, 1.0);
  vec3 srcSrgb255 = floor(clamp(linear_to_srgb(srcLin), 0.0, 1.0) * 255.0 + 0.5);
  vec3 pixLin = srgb_to_linear(srcSrgb255 / 255.0);

  float bSpaceW = 0.0;
  vec3 bSpaceLin = vec3(0.0);
  for (int dy = 0; dy < 5; dy++) {
    int yy = yyMin + dy;
    if (yy > yyMax) break;
    float dy2 = (float(yy) - gy) * (float(yy) - gy);
    for (int dx = 0; dx < 5; dx++) {
      int xx = xxMin + dx;
      if (xx > xxMax) break;
      vec4 cell = texelFetch(uCoarse, ivec2(xx, yy), 0);
      float sampleAlpha = floor(cell.a * 255.0 + 0.5);
      vec2 label = cellLabel(ivec2(xx, yy), sampleAlpha, labelSide);
      float bgFrac = (1.0 - label.x) * label.y;
      if (bgFrac <= 0.0) continue;
      float spatial = (float(xx) - gx) * (float(xx) - gx) + dy2;
      float spBin = min(32.0, floor(spatial * 2.0 + 0.5));
      float sw = exp(-spBin / 3.0) * bgFrac;
      vec3 cellSrgb255 = floor(cell.rgb * 255.0 + 0.5);
      bSpaceW += sw;
      bSpaceLin += sw * srgb_to_linear(cellSrgb255 / 255.0);
    }
  }
  bool hasBgRef = bSpaceW > 0.00001;
  vec3 refBg = hasBgRef ? (bSpaceLin / bSpaceW) : vec3(0.0);

  float spatialTotal = 0.0;
  float weighted = 0.0;
  float total = 0.0;
  float fw = 0.0;
  float bw = 0.0;
  vec3 fLin = vec3(0.0);
  vec3 bLin = vec3(0.0);
  float fTrueW = 0.0;
  vec3 fTrueLin = vec3(0.0);
  int maxDistance2 = 0;

  for (int dy = 0; dy < 5; dy++) {
    int yy = yyMin + dy;
    if (yy > yyMax) break;
    float dy2 = (float(yy) - gy) * (float(yy) - gy);
    for (int dx = 0; dx < 5; dx++) {
      int xx = xxMin + dx;
      if (xx > xxMax) break;
      vec4 cell = texelFetch(uCoarse, ivec2(xx, yy), 0);
      vec3 cellSrgb255 = floor(cell.rgb * 255.0 + 0.5);
      float sampleAlpha = floor(cell.a * 255.0 + 0.5);
      vec3 diffSrgb = srcSrgb255 - cellSrgb255;
      int distance2 = int(dot(diffSrgb, diffSrgb));
      maxDistance2 = max(maxDistance2, distance2);
      int distBin = min(6099, distance2 >> 5);
      float spatial = (float(xx) - gx) * (float(xx) - gx) + dy2;
      float spBin = min(32.0, floor(spatial * 2.0 + 0.5));
      float spWeight = exp(-spBin / 3.0);
      float weight = exp(-float(distBin) * 32.0 / 3200.0) * spWeight;
      spatialTotal += spWeight;
      total += weight;
      weighted += weight * sampleAlpha;
      vec3 cellLin = srgb_to_linear(cellSrgb255 / 255.0);
      vec2 label = cellLabel(ivec2(xx, yy), sampleAlpha, labelSide);
      float fraction = label.x;
      float fg = weight * fraction * label.y;
      float bg = weight * (1.0 - fraction) * label.y;
      fw += fg;
      bw += bg;
      fLin += fg * cellLin;
      bLin += bg * cellLin;
      if (fraction > 0.0 && hasBgRef) {
        float distinct = clamp(length(cellLin - refBg) / 0.08, 0.02, 1.0);
        float tw = spWeight * fraction * distinct * label.y;
        fTrueW += tw;
        fTrueLin += tw * cellLin;
      }
    }
  }

  float val = (smoothAlpha == 0.0 || smoothAlpha == 255.0)
    ? smoothAlpha
    : (total > 0.00001 ? weighted / total : smoothAlpha);
  float lineWeight = 0.0;
  bool useTrueEndpoints = hasBgRef && fTrueW > 0.00001;
  if ((fw > 0.0 && bw > 0.0) || useTrueEndpoints) {
    vec3 bMean = (bw > bSpaceW * 0.1 && bw > 0.0) ? (bLin / bw) : refBg;
    vec3 fMean = (fw > 0.0) ? (fLin / fw) : (fTrueLin / fTrueW);
    if (useTrueEndpoints) {
      vec3 rawLine = fMean - bMean;
      float rawContrast = dot(rawLine, rawLine);
      vec3 trueMean = fTrueLin / fTrueW;
      vec3 trueLine = trueMean - refBg;
      float trueContrast = dot(trueLine, trueLine);
      if (rawContrast <= (20.0 / 255.0) * (20.0 / 255.0) && trueContrast > (20.0 / 255.0) * (20.0 / 255.0)) {
        fMean = trueMean;
        if (uHold == 1 && (sideWeight > 0.0 || dot(trueMean - bMean, trueLine) < 0.0)) bMean = refBg;
      }
    }
    vec3 line = fMean - bMean;
    float contrast = dot(line, line);
    lineWeight = clamp(sqrt(contrast) / (20.0 / 255.0) - 1.0, 0.0, 1.0);
    if (heldStencil) lineWeight = allInside ? 0.0 : lineWeight * min(1.0, bSpaceW / 0.03);
    if (contrast > (20.0 / 255.0) * (20.0 / 255.0)) {
      float proj = clamp(dot(pixLin - bMean, line) / contrast, 0.0, 1.0);
      float dBg = length(pixLin - bMean);
      float dFg = length(fMean - pixLin);
      float affinity = clamp(((dBg - dFg) / max(0.04, dBg + dFg)) * 0.5 + 0.5, 0.0, 1.0);
      float lineAlpha = 255.0 * proj;
      if (smoothAlpha <= 0.5) {
        float recover = clamp((affinity - 0.74) / 0.18, 0.0, 1.0)
          * clamp((dBg - 0.085) / 0.08, 0.0, 1.0);
        float spatialSupport = clamp((weighted / max(0.00001, total)) / 92.0, 0.0, 1.0);
        val = lineAlpha * recover * spatialSupport;
      } else if (smoothAlpha >= 254.5) {
        float pocket = clamp((0.32 - affinity) / 0.22, 0.0, 1.0)
          * clamp((sqrt(contrast) - 0.09) / 0.09, 0.0, 1.0);
        val = 255.0 * (1.0 - pocket) + lineAlpha * pocket;
      } else {
        float sNorm = smoothAlpha / 255.0;
        if (sNorm < 0.28 && dBg < 0.032 && affinity < 0.30) {
          val = 0.0;
        } else if (sNorm < 0.28) {
          float fleckGuard = max(sNorm * 0.55, clamp((dBg - 0.024) / 0.045, 0.0, 1.0));
          val = lineAlpha * fleckGuard;
        } else {
          val = lineAlpha;
        }
      }
    }
  }
  if (uHold == 1) {
    float evenColour = clamp((total / spatialTotal - 0.88) / 0.1, 0.0, 1.0);
    val += (hard * 255.0 - val) * (1.0 - lineWeight) * max(sideWeight, evenColour);
  }
  int weight = clamp(((maxDistance2 - 36) * 255 + 182) / 364, 0, 255);
  outAlpha = vec4(floor(clamp(val, 0.0, 255.0) + 0.5) / 255.0, float(weight) / 255.0, hard, 0.0);
}`;
}

const featherHorizontalFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uInput;
uniform ivec2 uSize;
uniform int uRadius;
out float outAlpha;
void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  int r = uRadius;
  int denom = (r + 1) * (r + 1);
  int sum = 0;
  for (int dx = -32; dx <= 32; dx++) {
    if (dx < -r) continue;
    if (dx > r) break;
    int sx = clamp(coord.x + dx, 0, uSize.x - 1);
    int a = int(floor(texelFetch(uInput, ivec2(sx, coord.y), 0).r * 255.0 + 0.5));
    sum += a * (r + 1 - abs(dx));
  }
  int rounded = (sum * 2 + denom) / (2 * denom);
  outAlpha = float(rounded) / 255.0;
}`;

const featherVerticalPackFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uInput;
uniform sampler2D uHeld;
uniform int uHold;
uniform ivec2 uSize;
uniform int uRadius;
out vec4 outColor;
int heldBlend(int feathered, int x, int y) {
  vec4 held = texelFetch(uHeld, ivec2(x, y), 0);
  int weight = int(floor(held.g * 255.0 + 0.5));
  int hard = int(floor(held.b * 255.0 + 0.5));
  return (weight * feathered + (255 - weight) * hard + 127) / 255;
}
void main() {
  ivec2 outCoord = ivec2(gl_FragCoord.xy);
  int baseX = outCoord.x * 4;
  int x0 = min(baseX, uSize.x - 1);
  int x1 = min(baseX + 1, uSize.x - 1);
  int x2 = min(baseX + 2, uSize.x - 1);
  int x3 = min(baseX + 3, uSize.x - 1);
  int r = uRadius;
  int denom = (r + 1) * (r + 1);
  ivec4 sums = ivec4(0);
  for (int dy = -32; dy <= 32; dy++) {
    if (dy < -r) continue;
    if (dy > r) break;
    int sy = clamp(outCoord.y + dy, 0, uSize.y - 1);
    int w = r + 1 - abs(dy);
    int a0 = int(floor(texelFetch(uInput, ivec2(x0, sy), 0).r * 255.0 + 0.5));
    int a1 = int(floor(texelFetch(uInput, ivec2(x1, sy), 0).r * 255.0 + 0.5));
    int a2 = int(floor(texelFetch(uInput, ivec2(x2, sy), 0).r * 255.0 + 0.5));
    int a3 = int(floor(texelFetch(uInput, ivec2(x3, sy), 0).r * 255.0 + 0.5));
    sums += ivec4(a0, a1, a2, a3) * w;
  }
  ivec4 rounded = (sums * 2 + ivec4(denom)) / (2 * denom);
  if (uHold == 1) {
    rounded = ivec4(heldBlend(rounded.x, x0, outCoord.y), heldBlend(rounded.y, x1, outCoord.y),
      heldBlend(rounded.z, x2, outCoord.y), heldBlend(rounded.w, x3, outCoord.y));
  }
  outColor = vec4(rounded) / 255.0;
}`;

interface ScratchFbo {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

const COMPLETION_STATUS_KHR = 0x91b1;

interface PendingProgramCompile {
  readonly vs: WebGLShader;
  readonly fs: WebGLShader;
  readonly program: WebGLProgram;
}

function startProgramCompile(gl: WebGL2RenderingContext, fragmentSrc: string): PendingProgramCompile | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.shaderSource(vs, quadVertexShader);
  gl.compileShader(vs);
  gl.shaderSource(fs, fragmentSrc);
  gl.compileShader(fs);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  return { vs, fs, program };
}

function finalizePendingProgram(gl: WebGL2RenderingContext, pending: PendingProgramCompile): WebGLProgram | null {
  try {
    if (!gl.getShaderParameter(pending.vs, gl.COMPILE_STATUS)) {
      gl.deleteProgram(pending.program);
      return null;
    }
    if (!gl.getShaderParameter(pending.fs, gl.COMPILE_STATUS)) {
      gl.deleteProgram(pending.program);
      return null;
    }
    if (!gl.getProgramParameter(pending.program, gl.LINK_STATUS)) {
      gl.deleteProgram(pending.program);
      return null;
    }
    return pending.program;
  } finally {
    gl.deleteShader(pending.vs);
    gl.deleteShader(pending.fs);
  }
}

function disposePendingProgram(gl: WebGL2RenderingContext, pending: PendingProgramCompile | null): void {
  if (!pending) return;
  gl.deleteShader(pending.vs);
  gl.deleteShader(pending.fs);
  gl.deleteProgram(pending.program);
}

function compileProgram(gl: WebGL2RenderingContext, fragmentSrc: string): WebGLProgram | null {
  const pending = startProgramCompile(gl, fragmentSrc);
  return pending ? finalizePendingProgram(gl, pending) : null;
}

function createTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
): ScratchFbo | null {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) {
    if (texture) gl.deleteTexture(texture);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    return null;
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    return null;
  }
  return { framebuffer, texture, width, height };
}

function destroyTarget(gl: WebGL2RenderingContext, target: ScratchFbo | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}

/** The coarse colour grid; `hardCoverage` is the CPU twin's (`refineSubjectCutout`): full-size coverage kept where the photo is flat. */
export type SubjectCutoutGpuGrid = Readonly<{ width: number; height: number; hardCoverage?: Uint8Array }>;

/**
 * Evaluates edge-aware subject cutout refinement and separable triangular feathering on the GPU
 * directly from the resident linear-light source texture, reading back a single packed 1-byte-per-pixel
 * alpha buffer (`ceil(W / 4) × H` RGBA8) instead of a full-resolution RGBA8 image copy.
 */
export function createSubjectCutoutGpuRefiner(gl: WebGL2RenderingContext) {
  let vao: WebGLVertexArrayObject | null = null;
  let coarseProg: WebGLProgram | null = null;
  let refineProg: WebGLProgram | null = null;
  let featherHProg: WebGLProgram | null = null;
  let featherVProg: WebGLProgram | null = null;
  let pendingCoarse: PendingProgramCompile | null = null;
  let pendingRefine: PendingProgramCompile | null = null;
  let pendingFeatherH: PendingProgramCompile | null = null;
  let pendingFeatherV: PendingProgramCompile | null = null;
  let warmTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const ensurePrograms = (): boolean => {
    vao ??= gl.createVertexArray();
    if (!coarseProg && pendingCoarse) { coarseProg = finalizePendingProgram(gl, pendingCoarse); pendingCoarse = null; }
    if (!refineProg && pendingRefine) { refineProg = finalizePendingProgram(gl, pendingRefine); pendingRefine = null; }
    if (!featherHProg && pendingFeatherH) { featherHProg = finalizePendingProgram(gl, pendingFeatherH); pendingFeatherH = null; }
    if (!featherVProg && pendingFeatherV) { featherVProg = finalizePendingProgram(gl, pendingFeatherV); pendingFeatherV = null; }
    coarseProg ??= compileProgram(gl, coarseCellFragmentShader());
    refineProg ??= compileProgram(gl, refinePassFragmentShader());
    featherHProg ??= compileProgram(gl, featherHorizontalFragmentShader);
    featherVProg ??= compileProgram(gl, featherVerticalPackFragmentShader);
    return Boolean(vao && coarseProg && refineProg && featherHProg && featherVProg);
  };

  const renderPackedTarget = (
    sourceTexture: Texture,
    seed: Uint8Array,
    grid: SubjectCutoutGpuGrid,
    radius: number,
  ): { packedTarget: ScratchFbo; packedWidth: number } | null => {
    if (!vao || !coarseProg || !refineProg || !featherHProg || !featherVProg) return null;
    const width = sourceTexture.width;
    const height = sourceTexture.height;
    let seedTex: WebGLTexture | null = null;
    let hardTex: WebGLTexture | null = null;
    const hold = grid.hardCoverage !== undefined;
    let coarseTarget: ScratchFbo | null = null;
    let refinedTarget: ScratchFbo | null = null;
    let horizTarget: ScratchFbo | null = null;
    let packedTarget: ScratchFbo | null = null;
    try {
      const seedW = seed.length === grid.width * grid.height ? grid.width : width;
      const seedH = seed.length === grid.width * grid.height ? grid.height : height;
      seedTex = gl.createTexture();
      if (!seedTex) return null;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, seedTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const prevUnpackAlign = gl.getParameter(gl.UNPACK_ALIGNMENT) as number | null;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, seedW, seedH, 0, gl.RED, gl.UNSIGNED_BYTE, seed);
      } finally {
        if (typeof prevUnpackAlign === 'number') gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevUnpackAlign);
      }

      if (grid.hardCoverage) {
        hardTex = gl.createTexture();
        if (!hardTex) return null;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, hardTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const prevUnpackAlign = gl.getParameter(gl.UNPACK_ALIGNMENT) as number | null;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, grid.hardCoverage);
        } finally {
          if (typeof prevUnpackAlign === 'number') gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevUnpackAlign);
        }
      }

      coarseTarget = createTarget(gl, grid.width, grid.height, gl.RGBA8, gl.RGBA);
      // Held coverage needs the evidence weight and the held value beside the refined alpha until the last pass.
      refinedTarget = hold ? createTarget(gl, width, height, gl.RGBA8, gl.RGBA) : createTarget(gl, width, height, gl.R8, gl.RED);
      horizTarget = createTarget(gl, width, height, gl.R8, gl.RED);
      const packedWidth = Math.ceil(width / 4);
      packedTarget = createTarget(gl, packedWidth, height, gl.RGBA8, gl.RGBA);
      if (!coarseTarget || !refinedTarget || !horizTarget || !packedTarget) {
        destroyTarget(gl, packedTarget);
        packedTarget = null;
        return null;
      }

      gl.bindVertexArray(vao);

      // Pass 0: sample cell-center sRGB colours and seed alphas into gw × gh RGBA8.
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, coarseTarget.framebuffer);
      gl.viewport(0, 0, grid.width, grid.height);
      gl.useProgram(coarseProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.handle);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, seedTex);
      gl.uniform1i(gl.getUniformLocation(coarseProg, 'uSource'), 0);
      gl.uniform1i(gl.getUniformLocation(coarseProg, 'uSeed'), 1);
      gl.uniform2i(gl.getUniformLocation(coarseProg, 'uSize'), width, height);
      gl.uniform2i(gl.getUniformLocation(coarseProg, 'uGrid'), grid.width, grid.height);
      gl.uniform2i(gl.getUniformLocation(coarseProg, 'uSeedSize'), seedW, seedH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 1: edge-aware colour-line + spatial refinement at full W × H into R8.
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, refinedTarget.framebuffer);
      gl.viewport(0, 0, width, height);
      gl.useProgram(refineProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.handle);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, coarseTarget.texture);
      gl.uniform1i(gl.getUniformLocation(refineProg, 'uSource'), 0);
      gl.uniform1i(gl.getUniformLocation(refineProg, 'uCoarse'), 1);
      gl.uniform1i(gl.getUniformLocation(refineProg, 'uHold'), hold ? 1 : 0);
      if (hold) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, hardTex);
        gl.uniform1i(gl.getUniformLocation(refineProg, 'uHard'), 2);
      }
      gl.uniform2i(gl.getUniformLocation(refineProg, 'uSize'), width, height);
      gl.uniform2i(gl.getUniformLocation(refineProg, 'uGrid'), grid.width, grid.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      destroyTarget(gl, coarseTarget);
      coarseTarget = null;
      gl.deleteTexture(seedTex);
      seedTex = null;
      if (hardTex) gl.deleteTexture(hardTex);
      hardTex = null;

      // Pass 2: horizontal triangular feather into R8.
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, horizTarget.framebuffer);
      gl.viewport(0, 0, width, height);
      gl.useProgram(featherHProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, refinedTarget.texture);
      gl.uniform1i(gl.getUniformLocation(featherHProg, 'uInput'), 0);
      gl.uniform2i(gl.getUniformLocation(featherHProg, 'uSize'), width, height);
      gl.uniform1i(gl.getUniformLocation(featherHProg, 'uRadius'), radius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!hold) {
        destroyTarget(gl, refinedTarget);
        refinedTarget = null;
      }

      // Pass 3: vertical triangular feather + 4-pixel byte pack into ceil(W / 4) × H RGBA8.
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, packedTarget.framebuffer);
      gl.viewport(0, 0, packedWidth, height);
      gl.useProgram(featherVProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, horizTarget.texture);
      gl.uniform1i(gl.getUniformLocation(featherVProg, 'uInput'), 0);
      gl.uniform1i(gl.getUniformLocation(featherVProg, 'uHold'), hold ? 1 : 0);
      if (hold && refinedTarget) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, refinedTarget.texture);
        gl.uniform1i(gl.getUniformLocation(featherVProg, 'uHeld'), 1);
      }
      gl.uniform2i(gl.getUniformLocation(featherVProg, 'uSize'), width, height);
      gl.uniform1i(gl.getUniformLocation(featherVProg, 'uRadius'), radius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      destroyTarget(gl, horizTarget);
      horizTarget = null;

      const outTarget = packedTarget;
      packedTarget = null;
      return { packedTarget: outTarget, packedWidth };
    } catch {
      destroyTarget(gl, packedTarget);
      return null;
    } finally {
      destroyTarget(gl, horizTarget);
      destroyTarget(gl, refinedTarget);
      destroyTarget(gl, coarseTarget);
      if (seedTex) gl.deleteTexture(seedTex);
      if (hardTex) gl.deleteTexture(hardTex);
    }
  };

  const validateInputs = (
    sourceTexture: Texture,
    seed: Uint8Array,
    grid: SubjectCutoutGpuGrid,
  ): { width: number; height: number; radius: number } | 'copy-seed' | null => {
    const width = sourceTexture.width;
    const height = sourceTexture.height;
    if (
      disposed
      || gl.isContextLost()
      || !Number.isSafeInteger(width)
      || !Number.isSafeInteger(height)
      || width < 1
      || height < 1
      || !Number.isSafeInteger(grid.width)
      || !Number.isSafeInteger(grid.height)
      || grid.width < 1
      || grid.height < 1
      || grid.width > width
      || grid.height > height
      || (seed.length !== grid.width * grid.height && seed.length !== width * height)
      || (grid.hardCoverage !== undefined && grid.hardCoverage.length !== width * height)
    ) {
      return null;
    }
    if (grid.width === width && grid.height === height) {
      return 'copy-seed';
    }
    const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
    if (radius > 32) return null;
    return { width, height, radius };
  };

  const scheduleWarmFinalize = () => {
    if (warmTimer !== null || disposed) return;
    const parallelExt = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null;
    const step = () => {
      warmTimer = null;
      if (disposed || gl.isContextLost()) return;
      const ready = (pending: PendingProgramCompile): boolean =>
        !parallelExt || Boolean(gl.getProgramParameter(pending.program, COMPLETION_STATUS_KHR));
      withCreativePartnerCaptureGlStateV1(gl, () => {
        if (pendingCoarse && ready(pendingCoarse)) {
          coarseProg = finalizePendingProgram(gl, pendingCoarse);
          pendingCoarse = null;
        } else if (pendingRefine && ready(pendingRefine)) {
          refineProg = finalizePendingProgram(gl, pendingRefine);
          pendingRefine = null;
        } else if (pendingFeatherH && ready(pendingFeatherH)) {
          featherHProg = finalizePendingProgram(gl, pendingFeatherH);
          pendingFeatherH = null;
        } else if (pendingFeatherV && ready(pendingFeatherV)) {
          featherVProg = finalizePendingProgram(gl, pendingFeatherV);
          pendingFeatherV = null;
        }
      });
      if (!disposed && (pendingCoarse || pendingRefine || pendingFeatherH || pendingFeatherV)) {
        warmTimer = setTimeout(step, 12);
      }
    };
    warmTimer = setTimeout(step, 12);
  };

  return {
    warm(): void {
      if (disposed || gl.isContextLost()) return;
      if (vao && coarseProg && refineProg && featherHProg && featherVProg) return;
      withCreativePartnerCaptureGlStateV1(gl, () => {
        vao ??= gl.createVertexArray();
        if (!coarseProg && !pendingCoarse) pendingCoarse = startProgramCompile(gl, coarseCellFragmentShader());
        if (!refineProg && !pendingRefine) pendingRefine = startProgramCompile(gl, refinePassFragmentShader());
        if (!featherHProg && !pendingFeatherH) pendingFeatherH = startProgramCompile(gl, featherHorizontalFragmentShader);
        if (!featherVProg && !pendingFeatherV) pendingFeatherV = startProgramCompile(gl, featherVerticalPackFragmentShader);
        gl.flush?.();
      });
      if (pendingCoarse || pendingRefine || pendingFeatherH || pendingFeatherV) {
        scheduleWarmFinalize();
      }
    },
    refine(
      sourceTexture: Texture,
      seed: Uint8Array,
      grid: SubjectCutoutGpuGrid,
    ): Uint8Array | null {
      const checked = validateInputs(sourceTexture, seed, grid);
      if (!checked) return null;
      if (checked === 'copy-seed') return seed.slice();
      const { width, height, radius } = checked;

      return withCreativePartnerCaptureGlStateV1(gl, () => {
        discardStaleGlErrors(gl);
        if (!ensurePrograms()) return null;

        let packedTarget: ScratchFbo | null = null;
        const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const packFields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
        const previousPack = packFields.map(field => rememberedParameter(gl, field) as number);

        try {
          const rendered = renderPackedTarget(sourceTexture, seed, grid, radius);
          if (!rendered) return null;
          packedTarget = rendered.packedTarget;
          const { packedWidth } = rendered;

          const rawStride = packedWidth * 4;
          const raw = new Uint8Array(rawStride * height);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, packedTarget.framebuffer);
          gl.readBuffer(gl.COLOR_ATTACHMENT0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          for (const field of packFields) gl.pixelStorei(field, field === gl.PACK_ALIGNMENT ? 1 : 0);
          readPixelsThroughBuffer(gl, 0, 0, packedWidth, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
          if (!glBatchClean(gl)) return null;

          if (rawStride === width) return raw;
          const out = new Uint8Array(width * height);
          for (let y = 0; y < height; y += 1) {
            const srcOffset = y * rawStride;
            out.set(raw.subarray(srcOffset, srcOffset + width), y * width);
          }
          return out;
        } catch {
          return null;
        } finally {
          for (let i = 0; i < packFields.length; i += 1) gl.pixelStorei(packFields[i]!, previousPack[i]!);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
          destroyTarget(gl, packedTarget);
        }
      });
    },
    async refineAsync(
      sourceTexture: Texture,
      seed: Uint8Array,
      grid: SubjectCutoutGpuGrid,
      signal?: AbortSignal,
    ): Promise<Uint8Array | null> {
      if (signal?.aborted) return null;
      if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
        return this.refine(sourceTexture, seed, grid);
      }
      const checked = validateInputs(sourceTexture, seed, grid);
      if (!checked) return null;
      if (checked === 'copy-seed') return seed.slice();
      const { width, height, radius } = checked;

      let pbo: WebGLBuffer | null = null;
      let sync: WebGLSync | null = null;
      let packedWidth = 0;
      let rawStride = 0;
      try {
        const submitted = withCreativePartnerCaptureGlStateV1(gl, () => {
          discardStaleGlErrors(gl);
          if (!ensurePrograms()) return false;

          let packedTarget: ScratchFbo | null = null;
          const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
          const packFields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
          const previousPack = packFields.map(field => rememberedParameter(gl, field) as number);

          try {
            const rendered = renderPackedTarget(sourceTexture, seed, grid, radius);
            if (!rendered) return false;
            packedTarget = rendered.packedTarget;
            packedWidth = rendered.packedWidth;
            rawStride = packedWidth * 4;

            pbo = gl.createBuffer();
            if (!pbo) return false;
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, packedTarget.framebuffer);
            gl.readBuffer(gl.COLOR_ATTACHMENT0);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
            gl.bufferData(gl.PIXEL_PACK_BUFFER, rawStride * height, gl.STREAM_READ);
            for (const field of packFields) gl.pixelStorei(field, field === gl.PACK_ALIGNMENT ? 1 : 0);
            gl.readPixels(0, 0, packedWidth, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
            sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            if (!sync) return false;
            gl.flush();
            // Boundary before the fence wait yields the context to other callers.
            return glBatchClean(gl);
          } finally {
            for (let i = 0; i < packFields.length; i += 1) gl.pixelStorei(packFields[i]!, previousPack[i]!);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
            destroyTarget(gl, packedTarget);
          }
        });
        if (!submitted || !pbo || !sync) return null;

        const signaled = await waitGpuFenceAsync(gl, sync, signal);
        if (!signaled || disposed || signal?.aborted || gl.isContextLost()) return null;

        const raw = new Uint8Array(rawStride * height);
        const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        try {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, raw);
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
        }
        if (gl.isContextLost() || !glBatchClean(gl)) return null;
        if (rawStride === width) return raw;

        const out = new Uint8Array(width * height);
        let sliceStart = performance.now();
        for (let y = 0; y < height; y += 1) {
          const srcOffset = y * rawStride;
          out.set(raw.subarray(srcOffset, srcOffset + width), y * width);
          if ((y & 511) === 511 && y + 1 < height && performance.now() - sliceStart >= 8) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            if (disposed || signal?.aborted) return null;
            sliceStart = performance.now();
          }
        }
        return out;
      } catch {
        return null;
      } finally {
        if (sync) {
          try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
        }
        if (pbo) {
          try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
        }
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (warmTimer !== null) {
        clearTimeout(warmTimer);
        warmTimer = null;
      }
      if (!gl.isContextLost()) {
        disposePendingProgram(gl, pendingCoarse);
        disposePendingProgram(gl, pendingRefine);
        disposePendingProgram(gl, pendingFeatherH);
        disposePendingProgram(gl, pendingFeatherV);
        if (vao) gl.deleteVertexArray(vao);
        if (coarseProg) gl.deleteProgram(coarseProg);
        if (refineProg) gl.deleteProgram(refineProg);
        if (featherHProg) gl.deleteProgram(featherHProg);
        if (featherVProg) gl.deleteProgram(featherVProg);
      }
      pendingCoarse = null;
      pendingRefine = null;
      pendingFeatherH = null;
      pendingFeatherV = null;
      vao = null;
      coarseProg = null;
      refineProg = null;
      featherHProg = null;
      featherVProg = null;
    },
  };
}

export type SubjectCutoutGpuRefiner = ReturnType<typeof createSubjectCutoutGpuRefiner>;
