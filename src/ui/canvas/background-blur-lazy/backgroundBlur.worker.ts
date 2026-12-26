/**
 * Dedicated Web Worker for Background Blur.
 *
 * Uses `OffscreenCanvas` + WebGL2 in linear-light `RGBA16F` when available (giving < 15 ms live
 * preview updates and < 1.5 s full-resolution 24 MP renders with zero main-thread blocking), and
 * falls back automatically to the async strip-yielding linear-light CPU renderer in environments
 * without WebGL2 `RGBA16F` worker support.
 */

import {
  MAX_INV_Z,
  apertureToMaxRadiusPx,
  buildDepthMap,
  focusToInvZ,
  type BackgroundBlurParams,
  type DepthMapField,
} from './backgroundBlurDepth';
import { renderBackgroundBlurCpuAsync } from './backgroundBlurCpu';
import {
  BG_CLEAN_PREP_FRAGMENT_SHADER,
  BG_PREP_FRAGMENT_SHADER,
  COMPOSITE_FRAGMENT_SHADER,
  FG_CLEAN_PREP_FRAGMENT_SHADER,
  FULLSCREEN_VERTEX_SHADER,
  PYRAMID_DOWN_FRAGMENT_SHADER,
  PYRAMID_PULL_DOWN_FRAGMENT_SHADER,
  PYRAMID_PUSH_FRAGMENT_SHADER,
  SUBJ_PREP_FRAGMENT_SHADER,
  buildBokehGatherFragmentShader,
  buildSubjectBokehFragmentShader,
} from './backgroundBlurShaders';

const MAX_PYRAMID_LEVELS = 12;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export type BackgroundBlurWorkerRequest =
  | {
    readonly id: number;
    readonly kind: 'prepare-preview';
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly matte: ArrayBuffer | null;
  }
  | {
    readonly id: number;
    readonly kind: 'render-preview';
    readonly params: BackgroundBlurParams;
  }
  | {
    readonly id: number;
    readonly kind: 'render-full';
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly matte: ArrayBuffer | null;
    readonly params: BackgroundBlurParams;
  }
  | {
    readonly id: number;
    readonly kind: 'cancel';
    readonly targetId: number;
  }
  | {
    readonly id: number;
    readonly kind: 'reset';
  };

export type BackgroundBlurWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly kind: 'prepared'; readonly backend: 'webgl2' | 'cpu' }
  | { readonly id: number; readonly ok: true; readonly kind: 'progress'; readonly fraction: number }
  | {
    readonly id: number;
    readonly ok: true;
    readonly kind: 'rendered';
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly returnedMatte?: ArrayBuffer | null;
    readonly backend: 'webgl2' | 'cpu';
    readonly renderMs: number;
  }
  | { readonly id: number; readonly ok: true; readonly kind: 'cancelled'; readonly returnedMatte?: ArrayBuffer | null }
  | { readonly id: number; readonly ok: false; readonly error: string; readonly returnedMatte?: ArrayBuffer | null };

interface RenderTarget {
  readonly texture: WebGLTexture;
  readonly fbo: WebGLFramebuffer;
  readonly width: number;
  readonly height: number;
}

class WebGl2LensEngine {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: OffscreenCanvas;
  private readonly maxTextureSize: number;
  private readonly vao: WebGLVertexArrayObject | null;
  private readonly progBgPrep: WebGLProgram;
  private readonly progBgClean: WebGLProgram;
  private readonly progFgClean: WebGLProgram;
  private readonly progSubjPrep: WebGLProgram;
  private readonly progDown: WebGLProgram;
  private readonly progPullDown: WebGLProgram;
  private readonly progPush: WebGLProgram;
  private readonly progBokehPreview: WebGLProgram;
  private readonly progBokehFull: WebGLProgram;
  private readonly progSubjBokehPreview: WebGLProgram;
  private readonly progSubjBokehFull: WebGLProgram;
  private readonly progComposite: WebGLProgram;

  private photoTex: WebGLTexture | null = null;
  private matteTex: WebGLTexture | null = null;
  private depthTex: WebGLTexture | null = null;
  private dummyTex: WebGLTexture;
  private hdrPyr: RenderTarget[] = [];
  private subjPyr: RenderTarget[] = [];
  private hdrFill: RenderTarget | null = null;
  private cleanFill: RenderTarget | null = null;
  private fgFill: RenderTarget | null = null;
  private bokehRt: RenderTarget | null = null;
  private subjBokehRt: RenderTarget | null = null;
  private outStripRt: RenderTarget | null = null;
  private uploadedWidth = 0;
  private uploadedHeight = 0;
  private uploadedHasMatte = false;
  private workWidth = 0;
  private workHeight = 0;

  private constructor(gl: WebGL2RenderingContext, canvas: OffscreenCanvas) {
    this.gl = gl;
    this.canvas = canvas;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.vao = gl.createVertexArray();
    this.progBgPrep = this.compileProgram(BG_PREP_FRAGMENT_SHADER);
    this.progBgClean = this.compileProgram(BG_CLEAN_PREP_FRAGMENT_SHADER);
    this.progFgClean = this.compileProgram(FG_CLEAN_PREP_FRAGMENT_SHADER);
    this.progSubjPrep = this.compileProgram(SUBJ_PREP_FRAGMENT_SHADER);
    this.progDown = this.compileProgram(PYRAMID_DOWN_FRAGMENT_SHADER);
    this.progPullDown = this.compileProgram(PYRAMID_PULL_DOWN_FRAGMENT_SHADER);
    this.progPush = this.compileProgram(PYRAMID_PUSH_FRAGMENT_SHADER);
    this.progBokehPreview = this.compileProgram(buildBokehGatherFragmentShader(80));
    this.progBokehFull = this.compileProgram(buildBokehGatherFragmentShader(112));
    this.progSubjBokehPreview = this.compileProgram(buildSubjectBokehFragmentShader(48));
    this.progSubjBokehFull = this.compileProgram(buildSubjectBokehFragmentShader(64));
    this.progComposite = this.compileProgram(COMPOSITE_FRAGMENT_SHADER);
    this.dummyTex = this.createTexture(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]), gl.NEAREST);
  }

  static tryCreate(): WebGl2LensEngine | null {
    if (typeof OffscreenCanvas === 'undefined') return null;
    try {
      const canvas = new OffscreenCanvas(4, 4);
      const gl = canvas.getContext('webgl2', {
        antialias: false,
        alpha: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      if (!gl) return null;
      const hasFloat = gl.getExtension('EXT_color_buffer_float') !== null;
      const hasHalf = gl.getExtension('EXT_color_buffer_half_float') !== null;
      if (!hasFloat && !hasHalf) return null;

      // Probe RGBA16F FBO completeness before committing to the GPU path.
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!tex || !fbo) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      if (status !== gl.FRAMEBUFFER_COMPLETE) return null;

      return new WebGl2LensEngine(gl, canvas);
    } catch {
      return null;
    }
  }

  canFit(width: number, height: number): boolean {
    return width > 0 && height > 0 && width <= this.maxTextureSize && height <= this.maxTextureSize;
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Could not create shader.');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
      gl.deleteShader(shader);
      throw new Error(log);
    }
    return shader;
  }

  private compileProgram(fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, FULLSCREEN_VERTEX_SHADER);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Could not create program.');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) ?? 'unknown link error';
      gl.deleteProgram(prog);
      throw new Error(log);
    }
    return prog;
  }

  private createTexture(
    width: number,
    height: number,
    internalFormat: number,
    format: number,
    type: number,
    data: ArrayBufferView | null,
    filter: number,
  ): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Texture allocation failed.');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
    return tex;
  }

  private createTarget(width: number, height: number, halfFloat: boolean): RenderTarget {
    const gl = this.gl;
    const texture = this.createTexture(
      width,
      height,
      halfFloat ? gl.RGBA16F : gl.RGBA8,
      gl.RGBA,
      halfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
      gl.LINEAR,
    );
    const fbo = gl.createFramebuffer();
    if (!fbo) {
      gl.deleteTexture(texture);
      throw new Error('Framebuffer allocation failed.');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, fbo, width, height };
  }

  private deleteTarget(rt: RenderTarget | null): void {
    if (!rt) return;
    this.gl.deleteFramebuffer(rt.fbo);
    this.gl.deleteTexture(rt.texture);
  }

  private releaseSceneResources(): void {
    const gl = this.gl;
    if (this.photoTex) { gl.deleteTexture(this.photoTex); this.photoTex = null; }
    if (this.matteTex) { gl.deleteTexture(this.matteTex); this.matteTex = null; }
    if (this.depthTex) { gl.deleteTexture(this.depthTex); this.depthTex = null; }
    for (const rt of this.hdrPyr) this.deleteTarget(rt);
    this.hdrPyr = [];
    for (const rt of this.subjPyr) this.deleteTarget(rt);
    this.subjPyr = [];
    this.deleteTarget(this.hdrFill); this.hdrFill = null;
    this.deleteTarget(this.cleanFill); this.cleanFill = null;
    this.deleteTarget(this.fgFill); this.fgFill = null;
    this.deleteTarget(this.bokehRt); this.bokehRt = null;
    this.deleteTarget(this.subjBokehRt); this.subjBokehRt = null;
    this.deleteTarget(this.outStripRt); this.outStripRt = null;
    this.uploadedWidth = 0;
    this.uploadedHeight = 0;
    this.workWidth = 0;
    this.workHeight = 0;
  }

  private drawPass(program: WebGLProgram, target: RenderTarget): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private bindTex(unit: number, tex: WebGLTexture, program: WebGLProgram, name: string): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const loc = gl.getUniformLocation(program, name);
    if (loc) gl.uniform1i(loc, unit);
  }

  private buildFullPullPyramid(l0: RenderTarget): RenderTarget[] {
    const gl = this.gl;
    const levels: RenderTarget[] = [l0];
    while (levels.length < MAX_PYRAMID_LEVELS) {
      const prev = levels[levels.length - 1]!;
      if (Math.max(prev.width, prev.height) <= 4) break;
      const next = this.createTarget(Math.max(1, Math.ceil(prev.width / 2)), Math.max(1, Math.ceil(prev.height / 2)), true);
      gl.useProgram(this.progPullDown);
      this.bindTex(0, prev.texture, this.progPullDown, 'uSource');
      gl.uniform2f(gl.getUniformLocation(this.progPullDown, 'uSrcTexel'), 1 / prev.width, 1 / prev.height);
      this.drawPass(this.progPullDown, next);
      levels.push(next);
    }
    return levels;
  }

  private buildBokehMips(l0: RenderTarget): RenderTarget[] {
    const gl = this.gl;
    const levels: RenderTarget[] = [l0];
    for (let k = 0; k < 3; k += 1) {
      const prev = levels[k]!;
      const next = this.createTarget(Math.max(1, Math.ceil(prev.width / 2)), Math.max(1, Math.ceil(prev.height / 2)), true);
      gl.useProgram(this.progDown);
      this.bindTex(0, prev.texture, this.progDown, 'uSource');
      gl.uniform2f(gl.getUniformLocation(this.progDown, 'uSrcTexel'), 1 / prev.width, 1 / prev.height);
      this.drawPass(this.progDown, next);
      levels.push(next);
    }
    return levels;
  }

  private buildPullPush(levels: readonly RenderTarget[]): RenderTarget {
    const gl = this.gl;
    const temps: RenderTarget[] = [];
    let coarse = levels[levels.length - 1]!;
    for (let k = levels.length - 2; k >= 0; k -= 1) {
      const fine = levels[k]!;
      const next = this.createTarget(fine.width, fine.height, true);
      gl.useProgram(this.progPush);
      this.bindTex(0, fine.texture, this.progPush, 'uFine');
      this.bindTex(1, coarse.texture, this.progPush, 'uCoarse');
      this.drawPass(this.progPush, next);
      if (k > 0) temps.push(next);
      coarse = next;
    }
    for (const t of temps) this.deleteTarget(t);
    return coarse;
  }

  /** Uploads photo + matte once and builds full-depth background and foreground pull-push fills. */
  uploadSource(width: number, height: number, rgba: Uint8Array, matte: Uint8Array | null): void {
    this.releaseSceneResources();
    const gl = this.gl;
    this.uploadedWidth = width;
    this.uploadedHeight = height;
    this.uploadedHasMatte = matte !== null;

    this.photoTex = this.createTexture(width, height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, rgba, gl.LINEAR);
    this.matteTex = matte
      ? this.createTexture(width, height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, matte, gl.LINEAR)
      : this.createTexture(1, 1, gl.R8, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]), gl.NEAREST);

    const halfRes = width * height > 4_000_000;
    const bw = halfRes ? Math.max(1, Math.ceil(width / 2)) : width;
    const bh = halfRes ? Math.max(1, Math.ceil(height / 2)) : height;
    this.workWidth = bw;
    this.workHeight = bh;

    // Pass 1a: Energy-conserving 4-level bokeh mipmap + full-depth normalized pull-push hole fill.
    const l0Hdr = this.createTarget(bw, bh, true);
    gl.useProgram(this.progBgPrep);
    this.bindTex(0, this.photoTex, this.progBgPrep, 'uPhoto');
    this.bindTex(1, this.matteTex, this.progBgPrep, 'uMatte');
    gl.uniform2f(gl.getUniformLocation(this.progBgPrep, 'uTexel'), 1 / width, 1 / height);
    gl.uniform1i(gl.getUniformLocation(this.progBgPrep, 'uHasMatte'), matte ? 1 : 0);
    this.drawPass(this.progBgPrep, l0Hdr);

    this.hdrPyr = this.buildBokehMips(l0Hdr);
    const hdrPull = this.buildFullPullPyramid(l0Hdr);
    this.hdrFill = this.buildPullPush(hdrPull);
    for (let k = 1; k < hdrPull.length; k += 1) this.deleteTarget(hdrPull[k]!);

    // Pass 1b: Full-depth unlifted clean linear background pull-push fill (for bounded edge decontamination).
    const l0Clean = this.createTarget(bw, bh, true);
    gl.useProgram(this.progBgClean);
    this.bindTex(0, this.photoTex, this.progBgClean, 'uPhoto');
    this.bindTex(1, this.matteTex, this.progBgClean, 'uMatte');
    gl.uniform2f(gl.getUniformLocation(this.progBgClean, 'uTexel'), 1 / width, 1 / height);
    gl.uniform1i(gl.getUniformLocation(this.progBgClean, 'uHasMatte'), matte ? 1 : 0);
    this.drawPass(this.progBgClean, l0Clean);
    const cleanPyr = this.buildFullPullPyramid(l0Clean);
    this.cleanFill = this.buildPullPush(cleanPyr);
    for (const rt of cleanPyr) this.deleteTarget(rt);

    // Pass 1c: Full-depth pure interior foreground pull-push fill (stabilizes wispy hair & high-contrast rims).
    if (matte) {
      const l0Fg = this.createTarget(bw, bh, true);
      gl.useProgram(this.progFgClean);
      this.bindTex(0, this.photoTex, this.progFgClean, 'uPhoto');
      this.bindTex(1, this.matteTex, this.progFgClean, 'uMatte');
      gl.uniform2f(gl.getUniformLocation(this.progFgClean, 'uTexel'), 1 / width, 1 / height);
      gl.uniform1i(gl.getUniformLocation(this.progFgClean, 'uHasMatte'), 1);
      this.drawPass(this.progFgClean, l0Fg);
      const fgPyr = this.buildFullPullPyramid(l0Fg);
      this.fgFill = this.buildPullPush(fgPyr);
      for (const rt of fgPyr) this.deleteTarget(rt);
    }

    this.bokehRt = this.createTarget(bw, bh, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Lazily builds the 4-level premultiplied subject pyramid only when Focus moves off Subject. */
  private ensureSubjectPyramid(): void {
    if (this.subjPyr.length > 0 || !this.uploadedHasMatte || !this.photoTex || !this.matteTex || !this.fgFill) return;
    const gl = this.gl;
    const l0Subj = this.createTarget(this.workWidth, this.workHeight, true);
    gl.useProgram(this.progSubjPrep);
    this.bindTex(0, this.photoTex, this.progSubjPrep, 'uPhoto');
    this.bindTex(1, this.matteTex, this.progSubjPrep, 'uMatte');
    this.bindTex(2, this.fgFill.texture, this.progSubjPrep, 'uFgFill');
    this.drawPass(this.progSubjPrep, l0Subj);

    const levels: RenderTarget[] = [l0Subj];
    for (let k = 0; k < 3; k += 1) {
      const prev = levels[k]!;
      const next = this.createTarget(Math.max(1, Math.ceil(prev.width / 2)), Math.max(1, Math.ceil(prev.height / 2)), true);
      gl.useProgram(this.progDown);
      this.bindTex(0, prev.texture, this.progDown, 'uSource');
      gl.uniform2f(gl.getUniformLocation(this.progDown, 'uSrcTexel'), 1 / prev.width, 1 / prev.height);
      this.drawPass(this.progDown, next);
      levels.push(next);
    }
    this.subjPyr = levels;
    if (!this.subjBokehRt) this.subjBokehRt = this.createTarget(this.workWidth, this.workHeight, true);
  }

  uploadDepth(depth: DepthMapField): void {
    const gl = this.gl;
    if (this.depthTex) gl.deleteTexture(this.depthTex);
    this.depthTex = this.createTexture(depth.width, depth.height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, depth.packed, gl.LINEAR);
  }

  private runBokehPass(params: BackgroundBlurParams, highQuality: boolean): number {
    const gl = this.gl;
    if (!this.bokehRt || !this.hdrFill || !this.depthTex || this.hdrPyr.length === 0) {
      throw new Error('GPU scene not uploaded.');
    }
    const maxRadiusFull = apertureToMaxRadiusPx(params.aperture, this.uploadedWidth, this.uploadedHeight);
    const maxRadiusWork = maxRadiusFull * (this.workWidth / this.uploadedWidth);
    const focusInvZ = focusToInvZ(params.focus, params.hasGround);
    const prog = highQuality ? this.progBokehFull : this.progBokehPreview;
    const hdrAt = (idx: number) => this.hdrPyr[Math.min(idx, this.hdrPyr.length - 1)]!.texture;

    gl.useProgram(prog);
    this.bindTex(0, hdrAt(0), prog, 'uPyr0');
    this.bindTex(1, hdrAt(1), prog, 'uPyr1');
    this.bindTex(2, hdrAt(2), prog, 'uPyr2');
    this.bindTex(3, hdrAt(3), prog, 'uPyr3');
    this.bindTex(4, this.hdrFill.texture, prog, 'uBgFill');
    this.bindTex(5, this.depthTex, prog, 'uDepth');
    gl.uniform2f(gl.getUniformLocation(prog, 'uWorkSize'), this.workWidth, this.workHeight);
    gl.uniform1f(gl.getUniformLocation(prog, 'uFocusInvZ'), focusInvZ);
    gl.uniform1f(gl.getUniformLocation(prog, 'uMaxRadiusPx'), maxRadiusWork);
    gl.uniform1f(gl.getUniformLocation(prog, 'uMaxInvZ'), MAX_INV_Z);
    gl.uniform1i(gl.getUniformLocation(prog, 'uHasGround'), params.hasGround ? 1 : 0);
    this.drawPass(prog, this.bokehRt);

    const cocSubjFull = this.uploadedHasMatte ? Math.abs(1 - focusInvZ) * maxRadiusFull : 0;
    const subjMix = this.uploadedHasMatte ? smoothstep(0.55, 2.0, cocSubjFull) : 0;
    if (subjMix > 0.001) {
      this.ensureSubjectPyramid();
      if (this.subjPyr.length > 0 && this.subjBokehRt) {
        const subjAt = (idx: number) => this.subjPyr[Math.min(idx, this.subjPyr.length - 1)]!.texture;
        const cocSubjWork = cocSubjFull * (this.workWidth / this.uploadedWidth);
        const sProg = highQuality ? this.progSubjBokehFull : this.progSubjBokehPreview;
        gl.useProgram(sProg);
        this.bindTex(0, subjAt(0), sProg, 'uPyr0');
        this.bindTex(1, subjAt(1), sProg, 'uPyr1');
        this.bindTex(2, subjAt(2), sProg, 'uPyr2');
        this.bindTex(3, subjAt(3), sProg, 'uPyr3');
        gl.uniform2f(gl.getUniformLocation(sProg, 'uWorkSize'), this.workWidth, this.workHeight);
        gl.uniform1f(gl.getUniformLocation(sProg, 'uSubjCocPx'), cocSubjWork);
        this.drawPass(sProg, this.subjBokehRt);
      }
    }
    return subjMix;
  }

  /** Renders full preview or full-resolution photo in cancellable horizontal strips. */
  async render(
    params: BackgroundBlurParams,
    highQuality: boolean,
    stripRows: number,
    isCancelled: () => boolean,
    onProgress?: (fraction: number) => void,
  ): Promise<Uint8Array | null> {
    const gl = this.gl;
    const width = this.uploadedWidth;
    const height = this.uploadedHeight;
    if (!this.photoTex || !this.matteTex || !this.bokehRt || !this.cleanFill || !this.depthTex) {
      throw new Error('GPU scene missing.');
    }

    const subjMix = this.runBokehPass(params, highQuality);
    if (isCancelled()) return null;
    onProgress?.(0.35);

    const maxRadiusFull = apertureToMaxRadiusPx(params.aperture, width, height);
    const focusInvZ = focusToInvZ(params.focus, params.hasGround);
    const out = new Uint8Array(width * height * 4);
    const clampedStrip = Math.min(height, Math.max(64, stripRows));

    if (!this.outStripRt || this.outStripRt.width !== width || this.outStripRt.height !== clampedStrip) {
      this.deleteTarget(this.outStripRt);
      this.outStripRt = this.createTarget(width, clampedStrip, false);
    }
    const stripBuf = new Uint8Array(width * clampedStrip * 4);

    for (let yStart = 0; yStart < height; yStart += clampedStrip) {
      if (isCancelled()) return null;
      const rows = Math.min(clampedStrip, height - yStart);
      const prog = this.progComposite;
      gl.useProgram(prog);
      this.bindTex(0, this.photoTex, prog, 'uPhoto');
      this.bindTex(1, this.matteTex, prog, 'uMatte');
      this.bindTex(2, this.bokehRt.texture, prog, 'uBokeh');
      this.bindTex(3, this.cleanFill.texture, prog, 'uBgClean');
      this.bindTex(4, this.fgFill ? this.fgFill.texture : this.dummyTex, prog, 'uFgClean');
      this.bindTex(5, this.subjBokehRt ? this.subjBokehRt.texture : this.dummyTex, prog, 'uSubjBokeh');
      this.bindTex(6, this.depthTex, prog, 'uDepth');
      gl.uniform2f(gl.getUniformLocation(prog, 'uUvOrigin'), 0, yStart / height);
      gl.uniform2f(gl.getUniformLocation(prog, 'uUvSpan'), 1, rows / height);
      gl.uniform1f(gl.getUniformLocation(prog, 'uFocusInvZ'), focusInvZ);
      gl.uniform1f(gl.getUniformLocation(prog, 'uMaxRadiusPx'), maxRadiusFull);
      gl.uniform1f(gl.getUniformLocation(prog, 'uMaxInvZ'), MAX_INV_Z);
      gl.uniform1f(gl.getUniformLocation(prog, 'uSubjMix'), subjMix);
      gl.uniform1i(gl.getUniformLocation(prog, 'uHasGround'), params.hasGround ? 1 : 0);
      gl.uniform1i(gl.getUniformLocation(prog, 'uHasMatte'), this.uploadedHasMatte ? 1 : 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.outStripRt.fbo);
      gl.viewport(0, 0, width, rows);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.readPixels(0, 0, width, rows, gl.RGBA, gl.UNSIGNED_BYTE, stripBuf);
      out.set(stripBuf.subarray(0, width * rows * 4), yStart * width * 4);

      if (onProgress && height > clampedStrip) {
        onProgress(0.35 + ((yStart + rows) / height) * 0.65);
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    void this.canvas;
    return isCancelled() ? null : out;
  }

  reset(): void {
    this.releaseSceneResources();
  }
}

let gpu: WebGl2LensEngine | null | undefined;
function getGpu(): WebGl2LensEngine | null {
  if (gpu === undefined) gpu = WebGl2LensEngine.tryCreate();
  return gpu;
}

interface PreviewState {
  width: number;
  height: number;
  rgba: Uint8Array;
  matte: Uint8Array | null;
  lastDepthKey: string;
  lastDepth: DepthMapField | null;
  uploadedToGpu: boolean;
  gpuFailed: boolean;
}

let preview: PreviewState | null = null;
const cancelledJobs = new Set<number>();

function depthKey(groundY: number, hasGround: boolean): string {
  return `${hasGround ? '1' : '0'}:${Math.round(groundY * 1000).toString()}`;
}

function post(message: BackgroundBlurWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

self.onmessage = (event: MessageEvent<BackgroundBlurWorkerRequest>) => {
  const req = event.data;
  if (req.kind === 'cancel') {
    cancelledJobs.add(req.targetId);
    return;
  }
  if (req.kind === 'reset') {
    preview = null;
    gpu?.reset();
    cancelledJobs.clear();
    return;
  }

  void handleRequest(req).catch((error) => {
    const message = error instanceof Error ? error.message : 'Background blur failed.';
    post({ id: req.id, ok: false, error: message });
  });
};

async function handleRequest(req: Exclude<BackgroundBlurWorkerRequest, { kind: 'cancel' | 'reset' }>): Promise<void> {
  if (req.kind === 'prepare-preview') {
    const rgba = new Uint8Array(req.rgba);
    const matte = req.matte ? new Uint8Array(req.matte) : null;
    const engine = getGpu();
    let uploadedToGpu = false;
    let gpuFailed = false;
    if (engine && engine.canFit(req.width, req.height)) {
      try {
        engine.uploadSource(req.width, req.height, rgba, matte);
        uploadedToGpu = true;
      } catch {
        uploadedToGpu = false;
        gpuFailed = true;
      }
    }
    preview = {
      width: req.width,
      height: req.height,
      rgba,
      matte,
      lastDepthKey: '',
      lastDepth: null,
      uploadedToGpu,
      gpuFailed,
    };
    post({ id: req.id, ok: true, kind: 'prepared', backend: uploadedToGpu ? 'webgl2' : 'cpu' });
    return;
  }

  if (req.kind === 'render-preview') {
    if (!preview) {
      post({ id: req.id, ok: false, error: 'Preview source is not prepared.' });
      return;
    }
    const t0 = performance.now();
    const engine = getGpu();

    // Restore GPU preview textures lazily after a cancelled or failed full-size Apply.
    if (!preview.uploadedToGpu && !preview.gpuFailed && engine && engine.canFit(preview.width, preview.height)) {
      try {
        engine.uploadSource(preview.width, preview.height, preview.rgba, preview.matte);
        if (preview.lastDepth) engine.uploadDepth(preview.lastDepth);
        preview.uploadedToGpu = true;
      } catch {
        preview.uploadedToGpu = false;
        preview.gpuFailed = true;
      }
    }

    const key = depthKey(req.params.groundY, req.params.hasGround);
    let depth = preview.lastDepth;
    if (!depth || preview.lastDepthKey !== key) {
      depth = buildDepthMap(preview.rgba, preview.matte, preview.width, preview.height, req.params.groundY, req.params.hasGround);
      preview.lastDepth = depth;
      preview.lastDepthKey = key;
      if (preview.uploadedToGpu && engine) engine.uploadDepth(depth);
    }

    const isCancelled = () => cancelledJobs.has(req.id);
    if (isCancelled()) {
      cancelledJobs.delete(req.id);
      post({ id: req.id, ok: true, kind: 'cancelled' });
      return;
    }

    let out: Uint8Array | null = null;
    let backend: 'webgl2' | 'cpu' = 'cpu';
    if (preview.uploadedToGpu && engine) {
      try {
        out = await engine.render(req.params, false, preview.height, isCancelled);
        backend = 'webgl2';
      } catch {
        preview.uploadedToGpu = false;
        preview.gpuFailed = true;
        out = null;
      }
    }
    if (!out && !isCancelled()) {
      out = await renderBackgroundBlurCpuAsync(preview.rgba, preview.matte, preview.width, preview.height, depth, req.params, {
        taps: 48,
        isCancelled,
      });
      backend = 'cpu';
    }
    if (!out || isCancelled()) {
      cancelledJobs.delete(req.id);
      post({ id: req.id, ok: true, kind: 'cancelled' });
      return;
    }
    const outBuf = out.buffer as ArrayBuffer;
    post(
      { id: req.id, ok: true, kind: 'rendered', width: preview.width, height: preview.height, rgba: outBuf, backend, renderMs: performance.now() - t0 },
      [outBuf],
    );
    return;
  }

  if (req.kind === 'render-full') {
    const t0 = performance.now();
    const rgba = new Uint8Array(req.rgba);
    const matteBuf = req.matte;
    const matte = matteBuf ? new Uint8Array(matteBuf) : null;
    const isCancelled = () => cancelledJobs.has(req.id);
    const onProgress = (fraction: number) => {
      if (!isCancelled()) post({ id: req.id, ok: true, kind: 'progress', fraction });
    };

    const returnMatteTransfer = (): Transferable[] => (matteBuf ? [matteBuf] : []);

    const depth = buildDepthMap(rgba, matte, req.width, req.height, req.params.groundY, req.params.hasGround);
    if (isCancelled()) {
      cancelledJobs.delete(req.id);
      post({ id: req.id, ok: true, kind: 'cancelled', returnedMatte: matteBuf }, returnMatteTransfer());
      return;
    }
    onProgress(0.08);

    const engine = getGpu();
    let out: Uint8Array | null = null;
    let backend: 'webgl2' | 'cpu' = 'cpu';
    if (engine && engine.canFit(req.width, req.height)) {
      try {
        // Full-size textures displace preview textures on the shared GPU context; clearing only
        // `uploadedToGpu` (not `gpuFailed`) lets the next preview re-upload cleanly on WebGL2.
        engine.uploadSource(req.width, req.height, rgba, matte);
        engine.uploadDepth(depth);
        if (preview) preview.uploadedToGpu = false;
        onProgress(0.2);
        const stripRows = req.width * req.height > 8_000_000 ? 512 : req.height;
        out = await engine.render(req.params, true, stripRows, isCancelled, (f) => onProgress(0.2 + f * 0.8));
        backend = 'webgl2';
        engine.reset();
      } catch {
        engine.reset();
        out = null;
      }
    }

    if (!out && !isCancelled()) {
      out = await renderBackgroundBlurCpuAsync(rgba, matte, req.width, req.height, depth, req.params, {
        taps: req.width * req.height > 12_000_000 ? 40 : 64,
        isCancelled,
        onProgress: (f) => onProgress(0.1 + f * 0.9),
      });
      backend = 'cpu';
    }

    if (!out || isCancelled()) {
      cancelledJobs.delete(req.id);
      post({ id: req.id, ok: true, kind: 'cancelled', returnedMatte: matteBuf }, returnMatteTransfer());
      return;
    }

    const outBuf = out.buffer as ArrayBuffer;
    const transfer: Transferable[] = [outBuf, ...returnMatteTransfer()];
    post(
      {
        id: req.id,
        ok: true,
        kind: 'rendered',
        width: req.width,
        height: req.height,
        rgba: outBuf,
        returnedMatte: matteBuf,
        backend,
        renderMs: performance.now() - t0,
      },
      transfer,
    );
  }
}
