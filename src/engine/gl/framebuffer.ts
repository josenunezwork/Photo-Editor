import { assertValidTextureDimensions, Texture, type TextureOptions } from './texture';

export class Framebuffer {
  private readonly gl: WebGL2RenderingContext;
  private readonly handle: WebGLFramebuffer;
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
    this.attach();
  }

  static create(gl: WebGL2RenderingContext, options: TextureOptions): Framebuffer {
    assertValidTextureDimensions(options.width, options.height, 'framebuffer');
    return new Framebuffer(gl, new Texture(gl, options), true);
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
    this.gl.deleteFramebuffer(this.handle);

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

    const status = this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER);

    if (status !== this.gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
    }
  }
}
