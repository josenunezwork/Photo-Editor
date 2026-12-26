import { discardStaleGlErrors } from './glErrorPolicy';
import { noteDeletedHandle } from './keptGlState';
import { assertValidTextureDimensions, Texture, type TextureOptions } from './texture';
import { incompleteTargetError } from './textureRefusedError';

/**
 * Storage the graphics card has said it can draw on, by the texture's `allocationGeneration`. A target here is one texture
 * and nothing else, so the answer hangs on that storage alone and stays true for as long as the texture keeps it.
 */
const drawableStorage = new WeakMap<Texture, number>();

export class Framebuffer {
  private readonly gl: WebGL2RenderingContext;
  private readonly handle: WebGLFramebuffer;
  private destroyed = false;
  private readonly ownsTexture: boolean;
  readonly texture: Texture;

  constructor(gl: WebGL2RenderingContext, texture: Texture, ownsTexture = false) {
    const handle = gl.createFramebuffer();

    if (!handle) {
      throw new Error('Unable to create WebGL framebuffer.');
    }

    this.gl = gl;
    this.handle = handle;
    this.texture = texture;
    this.ownsTexture = ownsTexture;
    const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    try {
      this.attach();
    } catch (error) {
      // `attach()` can reject after the GL handle exists (for example an
      // incomplete attachment). Construction never returns in that case, so
      // no caller can invoke destroy(); release this one owned handle here.
      gl.deleteFramebuffer(handle);
      throw error;
    } finally {
      // Construction is an allocation primitive, not a bind operation. In
      // particular, an incomplete attachment must not strand callers on the
      // failed framebuffer.
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    }
  }

  static create(gl: WebGL2RenderingContext, options: TextureOptions): Framebuffer {
    assertValidTextureDimensions(options.width, options.height, 'framebuffer');
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    const activeTextureBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
    const texture0Binding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(activeTexture);
    let texture: Texture | null = null;
    try {
      texture = new Texture(gl, options);
      return new Framebuffer(gl, texture, true);
    } catch (error) {
      // The Framebuffer constructor releases its own GL framebuffer handle on
      // attach failure, but no instance exists to destroy this factory-owned
      // texture yet.
      texture?.destroy();
      throw error;
    } finally {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture0Binding);
      gl.activeTexture(activeTexture);
      gl.bindTexture(gl.TEXTURE_2D, activeTextureBinding);
    }
  }

  bind(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.handle);
    this.gl.viewport(0, 0, this.texture.width, this.texture.height);
  }

  setSize(width: number, height: number): void {
    this.texture.resize(width, height);
    this.attach();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.gl.deleteFramebuffer(this.handle);
    noteDeletedHandle(this.handle);

    if (this.ownsTexture) {
      this.texture.destroy();
    }
  }

  private attach(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.handle);
    this.gl.framebufferTexture2D(
      this.gl.FRAMEBUFFER,
      this.gl.COLOR_ATTACHMENT0,
      this.gl.TEXTURE_2D,
      this.texture.handle,
      0,
    );

    // The question holds the page until the card has taken in everything sent to it, so it is put once for each storage.
    // After a lost context it is put again: the refusal is what stops a change that could not be drawn.
    const storage = this.texture.allocationGeneration;
    if (drawableStorage.has(this.texture) && drawableStorage.get(this.texture) === storage && !this.gl.isContextLost()) return;

    const status = this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER);

    if (status !== this.gl.FRAMEBUFFER_COMPLETE) {
      // Its texture has no memory: the graphics card refused it. The throw says so; the error itself, left waiting,
      // would be blamed on whoever asks next.
      discardStaleGlErrors(this.gl);
      throw incompleteTargetError(this.gl, `Framebuffer incomplete: 0x${status.toString(16)}`);
    }
    drawableStorage.set(this.texture, storage);
  }
}
