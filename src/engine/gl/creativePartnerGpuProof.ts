import type { Texture } from './texture';
import { withCreativePartnerCaptureGlStateV1 } from './creativePartnerCaptureLease';
import { glBatchClean, glCallClean } from './glErrorPolicy';
import { createCreativePartnerRawSha256V1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { isLiveHandle } from './keptGlState';
import { Program } from './program';
import { rememberedParameter } from './rememberedGlState';
import { whenGpuCaughtUp } from './waitGpuFence';

const MAX_REDUCED_EDGE = 256;
const REDUCTION_STRIDE = 8;

const gpuProofVertexShader = `#version 300 es
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

const nativeReduceFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform ivec2 uSrcSize;
uniform ivec2 uStride;
uniform int uCheckHalfRange;
uniform int uAllowTranslucent;
out vec4 outColor;

bool isFiniteSample(float v, bool checkHalfRange) {
  uint bits = floatBitsToUint(v) & 0x7fffffffu;
  return checkHalfRange ? (bits <= 0x477fe000u) : (bits < 0x7f800000u);
}

void main() {
  ivec2 outCoord = ivec2(gl_FragCoord.xy);
  int x0 = outCoord.x * uStride.x;
  int y0 = outCoord.y * uStride.y;
  int x1 = min(uSrcSize.x, x0 + uStride.x);
  int y1 = min(uSrcSize.y, y0 + uStride.y);
  if (x0 >= x1 || y0 >= y1) {
    outColor = vec4(0.0, 0.0, 0.0, (uAllowTranslucent == 1) ? -1.0 : 0.0);
    return;
  }
  bool checkHalf = (uCheckHalfRange == 1);
  bool allowTranslucent = (uAllowTranslucent == 1);
  vec3 sumRgb = vec3(0.0);
  float sumAlpha = 0.0;
  int count = 0;
  for (int y = y0; y < y1; y++) {
    for (int x = x0; x < x1; x++) {
      vec4 s = texelFetch(uSource, ivec2(x, y), 0);
      bool alphaOk = allowTranslucent
        ? (isFiniteSample(s.a, checkHalf) && s.a >= 0.0 && s.a <= 1.0)
        : (floatBitsToUint(s.a) == 0x3f800000u);
      if (
        !isFiniteSample(s.r, checkHalf)
        || !isFiniteSample(s.g, checkHalf)
        || !isFiniteSample(s.b, checkHalf)
        || !alphaOk
      ) {
        outColor = vec4(0.0, 0.0, 0.0, allowTranslucent ? -1.0 : 0.0);
        return;
      }
      sumRgb += s.rgb;
      sumAlpha += s.a;
      count += 1;
    }
  }
  outColor = vec4(sumRgb / float(count), allowTranslucent ? (sumAlpha / float(count)) : 1.0);
}`;

const complementPass0FragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uBefore;
uniform sampler2D uAfter;
uniform sampler2D uCoverage;
uniform ivec2 uSrcSize;
uniform ivec2 uStride;
uniform int uAllowAlphaReduction;
out vec4 outColor;

bool isFiniteFloat(float v) {
  return (floatBitsToUint(v) & 0x7f800000u) != 0x7f800000u;
}

bool floatEqualsJs(float a, float b) {
  uint ua = floatBitsToUint(a);
  uint ub = floatBitsToUint(b);
  if (((ua | ub) & 0x7fffffffu) == 0u) return true;
  return ua == ub;
}

void main() {
  ivec2 outCoord = ivec2(gl_FragCoord.xy);
  int x0 = outCoord.x * uStride.x;
  int y0 = outCoord.y * uStride.y;
  int x1 = min(uSrcSize.x, x0 + uStride.x);
  int y1 = min(uSrcSize.y, y0 + uStride.y);
  if (x0 >= x1 || y0 >= y1) {
    outColor = vec4(0.0);
    return;
  }
  for (int y = y0; y < y1; y++) {
    int covY = uSrcSize.y - 1 - y;
    for (int x = x0; x < x1; x++) {
      vec4 left = texelFetch(uBefore, ivec2(x, y), 0);
      vec4 right = texelFetch(uAfter, ivec2(x, y), 0);
      float sel = texelFetch(uCoverage, ivec2(x, covY), 0).r;
      bool unselected = ((floatBitsToUint(sel) & 0x7fffffffu) == 0u);
      // Alpha rules inside the mask (outside it alpha is always exact), as the CPU kept proof applies them:
      // 1 = may only fall (transparent fill), 2 = may only rise to at most 1 (solid fill on a cutout),
      // 3 = may move within [0, 1] (a blur or pixelation over a translucent backdrop).
      bool alphaValid = unselected || uAllowAlphaReduction == 0
        ? floatEqualsJs(left.a, right.a)
        : uAllowAlphaReduction == 1 ? (right.a >= 0.0 && right.a <= left.a && left.a <= 1.0)
        : uAllowAlphaReduction == 2 ? (left.a >= 0.0 && right.a >= left.a && right.a <= 1.0)
        : uAllowAlphaReduction == 3 ? (left.a >= 0.0 && left.a <= 1.0 && right.a >= 0.0 && right.a <= 1.0)
        : false;
      if (
        !isFiniteFloat(left.r) || !isFiniteFloat(left.g) || !isFiniteFloat(left.b) || !isFiniteFloat(left.a)
        || !isFiniteFloat(right.r) || !isFiniteFloat(right.g) || !isFiniteFloat(right.b) || !isFiniteFloat(right.a)
        || !isFiniteFloat(sel) || sel < 0.0 || sel > 1.0
        || !alphaValid
        || (unselected && (
          !floatEqualsJs(left.r, right.r)
          || !floatEqualsJs(left.g, right.g)
          || !floatEqualsJs(left.b, right.b)
        ))
      ) {
        outColor = vec4(0.0);
        return;
      }
    }
  }
  outColor = vec4(1.0);
}`;

export interface CreativePartnerGpuReducedNativeCaptureV1 {
  readonly nativeDigest: string;
  readonly examinedBytes: number;
  readonly examinedChannels: number;
  readonly tileCount: number;
  readonly reservedWorkingBytes: number;
  /** The most visible block's average, 0 to 1. Some photo pixel is at least this visible; a few visible pixels can still average out to nothing. */
  readonly mostAlpha: number;
}

type CapturableTexture = Pick<Texture, 'handle' | 'width' | 'height' | 'format' | 'internalFormat' | 'storageMutationGeneration'>;

interface CompiledReduceProgram {
  readonly program: WebGLProgram;
  readonly uSource: WebGLUniformLocation | null;
  readonly uSrcSize: WebGLUniformLocation | null;
  readonly uStride: WebGLUniformLocation | null;
  readonly uCheckHalfRange: WebGLUniformLocation | null;
  readonly uAllowTranslucent: WebGLUniformLocation | null;
}

interface CompiledComplementProgram {
  readonly program: WebGLProgram;
  readonly uBefore: WebGLUniformLocation | null;
  readonly uAfter: WebGLUniformLocation | null;
  readonly uCoverage: WebGLUniformLocation | null;
  readonly uSrcSize: WebGLUniformLocation | null;
  readonly uStride: WebGLUniformLocation | null;
  readonly uAllowAlphaReduction: WebGLUniformLocation | null;
}

interface ScratchTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

function createScratchTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  type: number,
): ScratchTarget | null {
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
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);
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

function destroyScratchTarget(gl: WebGL2RenderingContext, target: ScratchTarget | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}

/** Has the card write a drawn answer into a buffer, which is read once the fence after it has passed. */
function submitScratchRead(gl: WebGL2RenderingContext, target: ScratchTarget, type: number): WebGLBuffer | null {
  const buffer = gl.createBuffer();
  if (!buffer) return null;
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const packFields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
  const previousPack = packFields.map(field => rememberedParameter(gl, field) as number);
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, target.width * target.height * (type === gl.FLOAT ? 16 : 4), gl.STREAM_READ);
    for (const field of packFields) gl.pixelStorei(field, field === gl.PACK_ALIGNMENT ? 1 : 0);
    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, type, 0);
    return buffer;
  } finally {
    for (let i = 0; i < packFields.length; i += 1) gl.pixelStorei(packFields[i]!, previousPack[i]!);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead && isLiveHandle(previousRead) ? previousRead : null);
  }
}

function takeScratchRead(gl: WebGL2RenderingContext, buffer: WebGLBuffer, destination: Uint8Array | Float32Array): void {
  const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, destination);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
}

async function digestDomainBytes(domain: string, payload: Uint8Array): Promise<string | null> {
  if (globalThis.crypto?.subtle) {
    return sha256Bytes(payload, { domain });
  }
  const hasher = createCreativePartnerRawSha256V1();
  const prefix = new TextEncoder().encode(`${domain}\u0000`);
  if (!hasher.update(prefix) || !hasher.update(payload)) return null;
  return hasher.finish();
}

async function waitForGpuFence(
  gl: WebGL2RenderingContext,
  sync: WebGLSync | null,
  stillValid: () => boolean,
): Promise<boolean> {
  if (!sync) return stillValid();
  try {
    const deadline = performance.now() + 10_000;
    for (;;) {
      if (!stillValid()) return false;
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        return stillValid();
      }
      if (status === gl.WAIT_FAILED || performance.now() >= deadline) {
        return false;
      }
      await new Promise<void>(resolve => setTimeout(resolve, 4));
    }
  } finally {
    if (!gl.isContextLost()) {
      gl.deleteSync(sync);
    }
  }
}

/** The complement shader's alpha rule, in the CPU kept proof's precedence: reduction, then increase, then range. */
export function creativePartnerComplementAlphaRuleV1(input: Readonly<{
  allowMaskedAlphaReduction?: boolean; allowMaskedAlphaIncrease?: boolean; allowMaskedAlphaRange?: boolean;
}>): 0 | 1 | 2 | 3 {
  return input.allowMaskedAlphaReduction === true ? 1 : input.allowMaskedAlphaIncrease === true ? 2 : input.allowMaskedAlphaRange === true ? 3 : 0;
}

export function createCreativePartnerGpuProofV1(gl: WebGL2RenderingContext) {
  let vao: WebGLVertexArrayObject | null = null;
  let reduceLink: Program | null = null;
  let complementLink: Program | null = null;
  let reduceProg: CompiledReduceProgram | null = null;
  let complementProg: CompiledComplementProgram | null = null;
  let disposed = false;

  const ensureVao = (): WebGLVertexArrayObject | null => {
    if (disposed) return null;
    vao ??= gl.createVertexArray();
    return vao;
  };

  const startReduceProgram = () => reduceLink ??= new Program(gl, gpuProofVertexShader, nativeReduceFragmentShader, 'compositor', true);
  const startComplementProgram = () => complementLink ??= new Program(gl, gpuProofVertexShader, complementPass0FragmentShader, 'compositor', true);
  const linked = (program: Program): WebGLProgram | null => {
    try { program.ensureReady(); return program.handle; } catch { return null; }
  };

  /** The programs linked and the card done with what it was given before: a proof submitted now holds the page for neither. */
  const whenReady = async (signal?: AbortSignal): Promise<void> => {
    if (disposed || gl.isContextLost()) return;
    try {
      const programs = [startReduceProgram(), startComplementProgram()];
      while (!disposed && !signal?.aborted && programs.some(program => program.poll() === 'issued')) {
        await new Promise<void>(resolve => { setTimeout(resolve, 4); });
      }
    } catch { /* a program the card refuses is reported by the proof that needs it */ }
    await whenGpuCaughtUp(gl, signal);
  };

  const ensureReduceProgram = (): CompiledReduceProgram | null => {
    if (disposed) return null;
    if (reduceProg) return reduceProg;
    const program = linked(startReduceProgram());
    if (!program) return null;
    reduceProg = {
      program,
      uSource: gl.getUniformLocation(program, 'uSource'),
      uSrcSize: gl.getUniformLocation(program, 'uSrcSize'),
      uStride: gl.getUniformLocation(program, 'uStride'),
      uCheckHalfRange: gl.getUniformLocation(program, 'uCheckHalfRange'),
      uAllowTranslucent: gl.getUniformLocation(program, 'uAllowTranslucent'),
    };
    return reduceProg;
  };

  const ensureComplementProgram = (): CompiledComplementProgram | null => {
    if (disposed) return null;
    if (complementProg) return complementProg;
    const program = linked(startComplementProgram());
    if (!program) return null;
    complementProg = {
      program,
      uBefore: gl.getUniformLocation(program, 'uBefore'),
      uAfter: gl.getUniformLocation(program, 'uAfter'),
      uCoverage: gl.getUniformLocation(program, 'uCoverage'),
      uSrcSize: gl.getUniformLocation(program, 'uSrcSize'),
      uStride: gl.getUniformLocation(program, 'uStride'),
      uAllowAlphaReduction: gl.getUniformLocation(program, 'uAllowAlphaReduction'),
    };
    return complementProg;
  };

  const submitReduceTexture = (
    texture: CapturableTexture,
    isCurrent: () => boolean,
    allowTranslucent = false,
  ): {
    readonly sourceWidth: number;
    readonly sourceHeight: number;
    readonly target: ScratchTarget;
    readonly answer: WebGLBuffer;
    readonly sync: WebGLSync | null;
    readonly storage: 'rgba8' | 'rgba16f-float32';
    readonly passCount: number;
    readonly allowTranslucent: boolean;
    readonly stillValid: () => boolean;
    dispose(): void;
  } | null => {
    // A pending error may come from the work that produced this texture: refuse, never discard. Production
    // finds it at the boundary before the fence instead of paying a GPU sync here.
    if (disposed || gl.isContextLost() || !glCallClean(gl)) return null;
    const srcWidth = texture.width;
    const srcHeight = texture.height;
    const handle = texture.handle;
    const generation = texture.storageMutationGeneration;
    const format = texture.internalFormat;
    const storage = format === gl.RGBA16F ? 'rgba16f-float32' : format === gl.RGBA8 ? 'rgba8' : null;
    if (
      !storage
      || texture.format !== gl.RGBA
      || !Number.isSafeInteger(srcWidth)
      || !Number.isSafeInteger(srcHeight)
      || srcWidth < 1
      || srcHeight < 1
      || !Number.isSafeInteger(srcWidth * srcHeight)
      || !isLiveHandle(handle)
      || !isCurrent()
    ) {
      return null;
    }

    const stillValid = () => !disposed
      && !gl.isContextLost()
      && isCurrent()
      && texture.handle === handle
      && texture.width === srcWidth
      && texture.height === srcHeight
      && texture.internalFormat === format
      && texture.storageMutationGeneration === generation;

    return withCreativePartnerCaptureGlStateV1(gl, () => {
      const quadVao = ensureVao();
      const prog = ensureReduceProgram();
      if (!quadVao || !prog || !glCallClean(gl) || !stillValid()) return null;

      let prevTarget: ScratchTarget | null = null;
      let nextTarget: ScratchTarget | null = null;
      let handedOff = false;
      try {
        const readType = storage === 'rgba8' ? gl.UNSIGNED_BYTE : gl.FLOAT;
        const targetFormats = storage === 'rgba8'
          ? [[gl.RGBA8, gl.UNSIGNED_BYTE] as const]
          : [[gl.RGBA32F, gl.FLOAT] as const, [gl.RGBA16F, gl.HALF_FLOAT] as const];

        let curTex: WebGLTexture = handle;
        let curW = srcWidth;
        let curH = srcHeight;
        let passCount = 0;

        gl.bindVertexArray(quadVao);
        gl.useProgram(prog.program);
        gl.uniform1i(prog.uSource, 0);

        while (passCount === 0 || curW > MAX_REDUCED_EDGE || curH > MAX_REDUCED_EDGE) {
          const strideX = curW > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
          const strideY = curH > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
          const dstW = Math.max(1, Math.ceil(curW / strideX));
          const dstH = Math.max(1, Math.ceil(curH / strideY));

          nextTarget = null;
          for (const [internalFmt, texType] of targetFormats) {
            nextTarget = createScratchTarget(gl, dstW, dstH, internalFmt, texType);
            if (nextTarget) break;
          }
          if (!nextTarget) return null;

          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, nextTarget.framebuffer);
          gl.viewport(0, 0, dstW, dstH);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, curTex);
          gl.uniform2i(prog.uSrcSize, curW, curH);
          gl.uniform2i(prog.uStride, strideX, strideY);
          gl.uniform1i(prog.uCheckHalfRange, passCount === 0 && storage === 'rgba16f-float32' ? 1 : 0);
          gl.uniform1i(prog.uAllowTranslucent, allowTranslucent ? 1 : 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindTexture(gl.TEXTURE_2D, null);

          destroyScratchTarget(gl, prevTarget);
          prevTarget = nextTarget;
          nextTarget = null;
          curTex = prevTarget.texture;
          curW = dstW;
          curH = dstH;
          passCount += 1;
        }

        const answer = prevTarget && submitScratchRead(gl, prevTarget, readType);
        // Boundary before the fence wait yields the context to other callers.
        if (!prevTarget || !answer || !glBatchClean(gl) || !stillValid()) {
          gl.deleteBuffer(answer);
          return null;
        }
        const sync = typeof gl.fenceSync === 'function'
          ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
          : null;
        gl.flush();
        const retainedTarget = prevTarget;
        let cleaned = false;
        handedOff = true;
        return {
          sourceWidth: srcWidth,
          sourceHeight: srcHeight,
          target: retainedTarget,
          answer,
          sync,
          storage,
          passCount,
          allowTranslucent,
          stillValid,
          dispose() {
            if (cleaned) return;
            cleaned = true;
            if (!gl.isContextLost()) {
              destroyScratchTarget(gl, retainedTarget);
              gl.deleteBuffer(answer);
            }
          },
        };
      } catch {
        return null;
      } finally {
        destroyScratchTarget(gl, nextTarget);
        if (!handedOff) {
          destroyScratchTarget(gl, prevTarget);
        }
      }
    });
  };

  const finishReduceSubmission = async (
    pending: NonNullable<ReturnType<typeof submitReduceTexture>>,
  ): Promise<{
    readonly sourceWidth: number;
    readonly sourceHeight: number;
    readonly width: number;
    readonly height: number;
    readonly storage: 'rgba8' | 'rgba16f-float32';
    readonly passCount: number;
    readonly pixels: Uint8Array | Float32Array;
  } | null> => {
    try {
      const ready = await waitForGpuFence(gl, pending.sync, pending.stillValid);
      if (!ready || !glCallClean(gl) || !pending.stillValid()) return null;
      const pixels = pending.storage === 'rgba8'
        ? new Uint8Array(pending.target.width * pending.target.height * 4)
        : new Float32Array(pending.target.width * pending.target.height * 4);
      takeScratchRead(gl, pending.answer, pixels);
      if (!glBatchClean(gl) || !pending.stillValid()) {
        pixels.fill(0);
        return null;
      }
      if (pixels instanceof Float32Array) {
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3]!;
          const alphaOk = pending.allowTranslucent
            ? (Number.isFinite(alpha) && alpha >= 0 && alpha <= 1)
            : (alpha === 1);
          if (
            !Number.isFinite(pixels[i]!)
            || !Number.isFinite(pixels[i + 1]!)
            || !Number.isFinite(pixels[i + 2]!)
            || !alphaOk
          ) {
            pixels.fill(0);
            return null;
          }
        }
      } else if (!pending.allowTranslucent) {
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] !== 255) {
            pixels.fill(0);
            return null;
          }
        }
      }
      return Object.freeze({
        sourceWidth: pending.sourceWidth,
        sourceHeight: pending.sourceHeight,
        width: pending.target.width,
        height: pending.target.height,
        storage: pending.storage,
        passCount: pending.passCount,
        pixels,
      });
    } catch {
      return null;
    } finally {
      pending.dispose();
    }
  };

  return Object.freeze({
    whenReady,

    submitReduceCapture(
      texture: CapturableTexture,
      input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean; allowTranslucent?: boolean }>,
    ) {
      const check = () => !input.signal.aborted && input.isCurrent();
      return submitReduceTexture(texture, check, input.allowTranslucent === true);
    },

    async finishReducedCapture(
      pending: NonNullable<ReturnType<typeof submitReduceTexture>>,
      input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean }>,
    ): Promise<CreativePartnerGpuReducedNativeCaptureV1 | null> {
      const reduced = await finishReduceSubmission(pending);
      if (!reduced) return null;
      const check = () => !input.signal.aborted && input.isCurrent();
      if (!check()) return null;
      const rawBytes = new Uint8Array(reduced.pixels.buffer, reduced.pixels.byteOffset, reduced.pixels.byteLength);
      const domain = `cp-gpu-native-source-v1:${reduced.sourceWidth},${reduced.sourceHeight}:${reduced.storage}:${reduced.width},${reduced.height}`;
      const nativeDigest = await digestDomainBytes(domain, rawBytes);
      if (!nativeDigest || !check()) return null;
      let mostAlpha = 0;
      for (let i = 3; i < reduced.pixels.length; i += 4) mostAlpha = Math.max(mostAlpha, reduced.pixels[i]!);
      const bytesPerSourcePixel = reduced.storage === 'rgba8' ? 4 : 16;
      return Object.freeze({
        nativeDigest,
        examinedBytes: reduced.sourceWidth * reduced.sourceHeight * bytesPerSourcePixel,
        examinedChannels: reduced.sourceWidth * reduced.sourceHeight * 4,
        tileCount: reduced.passCount,
        reservedWorkingBytes: rawBytes.byteLength * 2 + 256,
        mostAlpha: reduced.storage === 'rgba8' ? mostAlpha / 255 : mostAlpha,
      });
    },

    async isTextureOpaque(texture: CapturableTexture, isCurrent: () => boolean): Promise<boolean> {
      await whenReady();
      const pending = submitReduceTexture(texture, isCurrent);
      if (!pending) return false;
      return (await finishReduceSubmission(pending)) !== null;
    },

    submitComplement(
      before: CapturableTexture,
      after: CapturableTexture,
      coverageValues: Uint8Array | Float32Array,
      input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean; allowMaskedAlphaReduction?: boolean;
        allowMaskedAlphaIncrease?: boolean; allowMaskedAlphaRange?: boolean }>,
    ) {
      // Same rule as submitReduceTexture: a pending error refuses, at the latest at the pre-fence boundary.
      if (disposed || gl.isContextLost() || !glCallClean(gl)) return null;
      const width = before.width;
      const height = before.height;
      if (
        after.width !== width
        || after.height !== height
        || before.internalFormat !== after.internalFormat
        || before.format !== gl.RGBA
        || after.format !== gl.RGBA
        || (before.internalFormat !== gl.RGBA8 && before.internalFormat !== gl.RGBA16F)
        || !Number.isSafeInteger(width)
        || !Number.isSafeInteger(height)
        || width < 1
        || height < 1
        || !Number.isSafeInteger(width * height)
        || coverageValues.length !== width * height
        || !(coverageValues instanceof Uint8Array || coverageValues instanceof Float32Array)
        || !isLiveHandle(before.handle)
        || !isLiveHandle(after.handle)
        || input.signal.aborted
        || !input.isCurrent()
      ) {
        return null;
      }

      const beforeHandle = before.handle;
      const afterHandle = after.handle;
      const beforeGen = before.storageMutationGeneration;
      const afterGen = after.storageMutationGeneration;
      const format = before.internalFormat;
      const stillValid = () => !disposed
        && !gl.isContextLost()
        && !input.signal.aborted
        && input.isCurrent()
        && before.handle === beforeHandle
        && after.handle === afterHandle
        && before.width === width
        && before.height === height
        && after.width === width
        && after.height === height
        && before.internalFormat === format
        && after.internalFormat === format
        && before.storageMutationGeneration === beforeGen
        && after.storageMutationGeneration === afterGen;

      return withCreativePartnerCaptureGlStateV1(gl, () => {
        const quadVao = ensureVao();
        const pass0Prog = ensureComplementProgram();
        const reduce = ensureReduceProgram();
        if (!quadVao || !pass0Prog || !reduce || !glCallClean(gl) || !stillValid()) return null;

        let coverageTex: WebGLTexture | null = null;
        let prevTarget: ScratchTarget | null = null;
        let nextTarget: ScratchTarget | null = null;
        let handedOff = false;
        try {
          coverageTex = gl.createTexture();
          if (!coverageTex) return null;
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, coverageTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          if (coverageValues instanceof Uint8Array) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, coverageValues);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, width, height, 0, gl.RED, gl.FLOAT, coverageValues);
          }
          if (!glCallClean(gl)) return null;

          const strideX0 = width > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
          const strideY0 = height > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
          let curW = Math.max(1, Math.ceil(width / strideX0));
          let curH = Math.max(1, Math.ceil(height / strideY0));

          prevTarget = createScratchTarget(gl, curW, curH, gl.RGBA8, gl.UNSIGNED_BYTE);
          if (!prevTarget) return null;

          gl.bindVertexArray(quadVao);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevTarget.framebuffer);
          gl.viewport(0, 0, curW, curH);
          gl.useProgram(pass0Prog.program);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, beforeHandle);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, afterHandle);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, coverageTex);
          gl.uniform1i(pass0Prog.uBefore, 0);
          gl.uniform1i(pass0Prog.uAfter, 1);
          gl.uniform1i(pass0Prog.uCoverage, 2);
          gl.uniform2i(pass0Prog.uSrcSize, width, height);
          gl.uniform2i(pass0Prog.uStride, strideX0, strideY0);
          gl.uniform1i(pass0Prog.uAllowAlphaReduction, creativePartnerComplementAlphaRuleV1(input));
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, null);

          while (curW > MAX_REDUCED_EDGE || curH > MAX_REDUCED_EDGE) {
            const strideX = curW > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
            const strideY = curH > MAX_REDUCED_EDGE ? REDUCTION_STRIDE : 1;
            const dstW = Math.max(1, Math.ceil(curW / strideX));
            const dstH = Math.max(1, Math.ceil(curH / strideY));
            nextTarget = createScratchTarget(gl, dstW, dstH, gl.RGBA8, gl.UNSIGNED_BYTE);
            if (!nextTarget) return null;

            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, nextTarget.framebuffer);
            gl.viewport(0, 0, dstW, dstH);
            gl.useProgram(reduce.program);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, prevTarget.texture);
            gl.uniform1i(reduce.uSource, 0);
            gl.uniform2i(reduce.uSrcSize, curW, curH);
            gl.uniform2i(reduce.uStride, strideX, strideY);
            gl.uniform1i(reduce.uCheckHalfRange, 0);
            gl.uniform1i(reduce.uAllowTranslucent, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.bindTexture(gl.TEXTURE_2D, null);

            destroyScratchTarget(gl, prevTarget);
            prevTarget = nextTarget;
            nextTarget = null;
            curW = dstW;
            curH = dstH;
          }

          const answer = submitScratchRead(gl, prevTarget, gl.UNSIGNED_BYTE);
          if (!answer || !glBatchClean(gl) || !stillValid()) {
            gl.deleteBuffer(answer);
            return null;
          }
          const sync = typeof gl.fenceSync === 'function'
            ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
            : null;
          gl.flush();
          const retainedTarget = prevTarget;
          let cleaned = false;
          handedOff = true;
          return {
            target: retainedTarget,
            answer,
            sync,
            stillValid,
            dispose() {
              if (cleaned) return;
              cleaned = true;
              if (!gl.isContextLost()) {
                destroyScratchTarget(gl, retainedTarget);
                gl.deleteBuffer(answer);
              }
            },
          };
        } catch {
          return null;
        } finally {
          destroyScratchTarget(gl, nextTarget);
          if (!handedOff) {
            destroyScratchTarget(gl, prevTarget);
          }
          if (coverageTex) gl.deleteTexture(coverageTex);
        }
      });
    },

    async finishComplement(
      pending: Readonly<{
        target: ScratchTarget;
        answer: WebGLBuffer;
        sync: WebGLSync | null;
        stillValid: () => boolean;
        dispose(): void;
      }>,
    ): Promise<boolean> {
      try {
        const ready = await waitForGpuFence(gl, pending.sync, pending.stillValid);
        if (!ready || !glCallClean(gl) || !pending.stillValid()) return false;
        const pixels = new Uint8Array(pending.target.width * pending.target.height * 4);
        takeScratchRead(gl, pending.answer, pixels);
        if (!glBatchClean(gl) || !pending.stillValid()) return false;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] !== 255 || pixels[i + 3] !== 255) return false;
        }
        return true;
      } catch {
        return false;
      } finally {
        pending.dispose();
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      reduceLink?.destroy();
      complementLink?.destroy();
      reduceProg = null;
      complementProg = null;
      if (vao) {
        gl.deleteVertexArray(vao);
        vao = null;
      }
    },
  });
}

export type CreativePartnerGpuProofV1 = ReturnType<typeof createCreativePartnerGpuProofV1>;
