import { presentFragmentShader } from '@/engine/Compositor.shaders';
import { crispPan, photoPixelsMeetWithinScreenPixels } from '@/engine/crispPan';
import { fullscreenVertexShader, type CheckerGreys } from '@/engine/shaders/common';
import { DisplayPyramid } from './displayPyramid';
import { Program } from './program';
import { FullscreenQuad } from './quad';
import { Texture } from './texture';

/** Where a picture lies in the photo, in photo pixels. */
export interface ScreenPicturePlacement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A picture to lay over the canvas. Every source has one form, so every source is uploaded the same way: straight-alpha
 * sRGB RGBA8 bytes with the top row first, exactly as the app keeps pixels. No decoded image or bitmap is accepted: the
 * browser applies its own orientation and colour rules to those, which differ by source type.
 */
export interface ScreenPictureSource {
  readonly width: number;
  readonly height: number;
  /** The bytes, or a way to make them: called once, for the upload, so no copy is held beside the texture. */
  readonly rgba: Uint8Array | (() => Uint8Array | null);
}

export interface ScreenPictureLayer {
  readonly source: ScreenPictureSource;
  readonly placement: ScreenPicturePlacement;
  /**
   * True: clear where the picture is clear, so the canvas beneath shows (an overlay of changed pixels). False: drawn as
   * the canvas would draw the photo once kept, transparency over the canvas's own checker.
   */
  readonly keepAlpha: boolean;
  /** Draws only inside this rectangle of device pixels, measured from the top left of the canvas. */
  readonly clip?: Readonly<{ x: number; y: number; width: number; height: number }> | null;
}

export interface ScreenView {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export interface ScreenSize {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

/** Why a draw did not happen; the caller keeps its own picture and says so. */
export type ScreenDrawFailure = 'context-lost' | 'too-large' | 'bad-source';

/**
 * Draws pictures over the canvas with the canvas's own present shader, so a picture lands on the same device pixels with
 * the same filter as the photo will once it is kept: the area average zoomed out (linear light, premultiplied), the
 * texel itself at 100% and above. Pictures are kept as sRGB8 textures (4 bytes a pixel, decoded to linear light by the
 * sampler), so no photo-sized float copy or composite target is needed.
 */
export class ScreenPresenter {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: Program;
  private readonly quad: FullscreenQuad;
  private readonly textures = new Map<ScreenPictureSource, Texture>();
  private readonly pyramids = new Map<Texture, DisplayPyramid>();
  private disposed = false;

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.program = new Program(gl, fullscreenVertexShader, presentFragmentShader, 'screen-present');
    this.quad = new FullscreenQuad(gl);
  }

  /** True where a page can have WebGL2 at all. */
  static supported(): boolean {
    return typeof WebGL2RenderingContext !== 'undefined';
  }

  /** Null where WebGL2 is not available; the caller keeps its own picture. */
  static create(canvas: HTMLCanvasElement): ScreenPresenter | null {
    if (!ScreenPresenter.supported()) return null;
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false, depth: false, stencil: false });
      if (!gl || gl.isContextLost()) return null;
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.BLEND);
      return new ScreenPresenter(gl);
    } catch {
      return null;
    }
  }

  isContextLost(): boolean {
    return this.disposed || this.gl.isContextLost();
  }

  /**
   * The one upload: the present shader reads its texture bottom row first (as the canvas's own composite is laid out),
   * so the top-first rows are flipped on the way in. WebGL honours the flip for byte arrays, which is the only source
   * form this class takes.
   */
  private texture(source: ScreenPictureSource, maxSize: number): Texture | ScreenDrawFailure {
    const known = this.textures.get(source);
    if (known) return known;
    if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1) return 'bad-source';
    if (source.width > maxSize || source.height > maxSize) return 'too-large';
    const rgba = typeof source.rgba === 'function' ? source.rgba() : source.rgba;
    if (rgba?.length !== source.width * source.height * 4) return 'bad-source';
    const gl = this.gl;
    const texture = new Texture(gl, { width: source.width, height: source.height, internalFormat: gl.SRGB8_ALPHA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR });
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    try {
      texture.uploadPixels(rgba);
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }
    this.textures.set(source, texture);
    return texture;
  }

  /**
   * Far zoomed out the canvas averages from a cached pyramid instead of the photo itself, which reads slightly
   * differently; the same pyramid is used here, at the same zooms, so Keep changes nothing. Null: read the texture.
   */
  private pyramidLevel(texture: Texture, footprint: readonly [number, number]): Texture | null {
    let pyramid = this.pyramids.get(texture);
    if (!pyramid) {
      const gl = this.gl;
      // The same level format as the canvas's own (see createGL).
      const float = gl.getExtension('EXT_color_buffer_float') !== null;
      pyramid = new DisplayPyramid(gl, this.quad, float ? gl.RGBA16F : gl.RGBA8, gl.RGBA, float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE);
      this.pyramids.set(texture, pyramid);
    }
    // A picture's texture is never written again, so its levels never go stale.
    return pyramid.resolve({
      source: texture, documentId: '', revision: 0, contentGeneration: 0, storageMutationGeneration: 0,
      width: texture.width, height: texture.height,
    }, footprint[0], footprint[1]);
  }

  private release(texture: Texture): void {
    this.pyramids.get(texture)?.dispose();
    this.pyramids.delete(texture);
    texture.destroy();
  }

  /** Releases textures of pictures no longer drawn. */
  retain(sources: readonly ScreenPictureSource[]): void {
    for (const [source, texture] of [...this.textures]) {
      if (sources.includes(source)) continue;
      this.release(texture);
      this.textures.delete(source);
    }
  }

  /**
   * Draws `layers` in order over a cleared canvas the size of the editor's canvas, see-through parts over `checker`. Returns the reason when a picture
   * could not be drawn, so the caller shows its own picture instead; null when everything was drawn.
   */
  draw(layers: readonly ScreenPictureLayer[], view: ScreenView, size: ScreenSize, checker: CheckerGreys): ScreenDrawFailure | null {
    if (this.isContextLost()) return 'context-lost';
    const gl = this.gl;
    const width = Math.max(1, Math.round(size.width * size.dpr));
    const height = Math.max(1, Math.round(size.height * size.dpr));
    const canvas = gl.canvas;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const screenPixels = view.zoom * size.dpr;
    const [panX, panY] = crispPan(view, size.dpr);
    for (const layer of layers) {
      if (layer.placement.width <= 0 || layer.placement.height <= 0) return 'bad-source';
      const texture = this.texture(layer.source, maxSize);
      if (typeof texture === 'string') return texture;
      const footprintOf = (picture: Texture): [number, number] => [picture.width / (layer.placement.width * screenPixels), picture.height / (layer.placement.height * screenPixels)];
      // Building levels draws into other targets, so it comes before this layer's own state is set.
      const level = this.pyramidLevel(texture, footprintOf(texture));
      const sampled = level ?? texture;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      if (layer.clip) {
        const x = Math.max(0, Math.round(layer.clip.x)), y = Math.max(0, Math.round(layer.clip.y));
        const right = Math.min(width, Math.round(layer.clip.x + layer.clip.width)), bottom = Math.min(height, Math.round(layer.clip.y + layer.clip.height));
        if (right <= x || bottom <= y) continue;
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, height - bottom, right - x, bottom - y);
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      // The same rule as the canvas's own present: texels as they are at 100% and above, unless the picture is stretched.
      const stretched = texture.width !== layer.placement.width || texture.height !== layer.placement.height;
      sampled.setFilter(view.zoom >= 1 && !stretched && !level ? gl.NEAREST : gl.LINEAR);
      this.program.use();
      sampled.bind(0);
      this.program.setUniform('uAccumulator', { kind: 'sampler2D', value: 0 });
      this.program.setUniform('uPixelsMeet', { kind: 'int', value: !stretched && !level && photoPixelsMeetWithinScreenPixels(view.zoom, size.dpr) ? 1 : 0 });
      this.program.setUniform('uAccumulatorPremul', { kind: 'int', value: level ? 1 : 0 });
      this.program.setUniform('uInspectMask', { kind: 'sampler2D', value: 0 });
      this.program.setUniform('uCanvasSize', [size.width, size.height]);
      this.program.setUniform('uDocumentSize', [layer.placement.width, layer.placement.height]);
      this.program.setUniform('uPan', [panX + layer.placement.x * view.zoom, panY + layer.placement.y * view.zoom]);
      this.program.setUniform('uZoom', view.zoom);
      this.program.setUniform('uDevicePixelRatio', size.dpr);
      this.program.setUniform('uFootprint', footprintOf(sampled));
      this.program.setUniform('uBackdropSrgb', [0, 0, 0]);
      this.program.setUniform('uCheckerSrgb', checker);
      this.program.setUniform('uMaskView', { kind: 'int', value: 0 });
      this.program.setUniform('uChannelMode', { kind: 'int', value: 0 });
      this.program.setUniform('uChannelMask', [1, 1, 1]);
      this.program.setUniform('uKeepAlpha', { kind: 'int', value: layer.keepAlpha ? 1 : 2 });
      if (layers.length > 1) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      this.quad.drawFullscreen(this.program);
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.SCISSOR_TEST);
    return this.gl.isContextLost() ? 'context-lost' : null;
  }

  /**
   * Frees the textures and program now. The context itself is handed back only once its canvas has left the page: a
   * page holds few contexts, but React's development double mount disposes and re-creates a presenter on the same,
   * still-mounted canvas, and a context lost there could never draw again.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const texture of this.textures.values()) this.release(texture);
    this.textures.clear();
    try {
      this.program.destroy();
      this.quad.destroy();
    } catch {
      // A lost context has already released them.
    }
    const gl = this.gl;
    const canvas = gl.canvas;
    setTimeout(() => {
      if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement && canvas.isConnected) return;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }, 0);
  }
}
