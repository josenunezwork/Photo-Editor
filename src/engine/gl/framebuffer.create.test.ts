import { describe, expect, it, vi } from 'vitest';

const textureMocks = vi.hoisted(() => {
  const instances: Array<{ destroy: ReturnType<typeof vi.fn>; handle: WebGLTexture; height: number; width: number }> = [];
  class Texture {
    readonly destroy = vi.fn();
    readonly handle = { label: 'texture' } as unknown as WebGLTexture;
    height: number;
    width: number;

    constructor(_gl: WebGL2RenderingContext, options: { height: number; width: number }) {
      this.height = options.height;
      this.width = options.width;
      instances.push(this);
    }

    resize(width: number, height: number): void {
      this.width = width;
      this.height = height;
    }
  }
  return { Texture, instances };
});

vi.mock('./texture', () => ({
  Texture: textureMocks.Texture,
  assertValidTextureDimensions: vi.fn(),
}));

import { Framebuffer } from './framebuffer';

function framebufferHarness(status: number) {
  const handle = { label: 'framebuffer' } as unknown as WebGLFramebuffer;
  const gl = {
    COLOR_ATTACHMENT0: 0x8ce0,
    ACTIVE_TEXTURE: 0x84e0,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    bindFramebuffer: vi.fn(),
    checkFramebufferStatus: vi.fn(() => status),
    createFramebuffer: vi.fn(() => handle),
    deleteFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    getParameter: vi.fn(() => null),
    viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;
  return { gl, handle };
}

describe('Framebuffer.create ownership', () => {
  it('destroys the factory-owned texture exactly once when constructor attachment fails', () => {
    textureMocks.instances.length = 0;
    const { gl, handle } = framebufferHarness(0x8cd6);

    expect(() => Framebuffer.create(gl, { height: 2, internalFormat: 0x8058, width: 3 })).toThrow('Framebuffer incomplete: 0x8cd6');
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(handle);
    expect(textureMocks.instances).toHaveLength(1);
    expect(textureMocks.instances[0]?.destroy).toHaveBeenCalledTimes(1);
  });

  it('transfers texture ownership to the successful framebuffer and destroys it only at destroy', () => {
    textureMocks.instances.length = 0;
    const { gl, handle } = framebufferHarness(0x8cd5);
    const framebuffer = Framebuffer.create(gl, { height: 2, internalFormat: 0x8058, width: 3 });
    const texture = textureMocks.instances[0];

    expect(texture?.destroy).not.toHaveBeenCalled();
    framebuffer.destroy();
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(handle);
    expect(texture?.destroy).toHaveBeenCalledTimes(1);
  });
});
