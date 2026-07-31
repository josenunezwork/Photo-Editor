import { describe, expect, it, vi } from 'vitest';

import { Framebuffer } from './framebuffer';
import type { Texture } from './texture';

function framebufferHarness(status: number) {
  const constants = {
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
  } as const;
  const handle = { label: 'framebuffer' } as unknown as WebGLFramebuffer;
  const gl = {
    ...constants,
    bindFramebuffer: vi.fn(),
    checkFramebufferStatus: vi.fn(() => status),
    createFramebuffer: vi.fn(() => handle),
    deleteFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    getParameter: vi.fn(() => null),
    viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;
  const texture = { handle: { label: 'texture' } as unknown as WebGLTexture, height: 2, width: 3 } as Texture;
  return { gl, handle, texture };
}

describe('Framebuffer construction', () => {
  it('deletes an allocated framebuffer exactly once when attachment is incomplete', () => {
    const { gl, handle, texture } = framebufferHarness(0x8cd6);

    expect(() => new Framebuffer(gl, texture)).toThrow('Framebuffer incomplete: 0x8cd6');
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(handle);
    expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, null);
  });

  it('restores the caller framebuffer binding after a successful attachment', () => {
    const { gl, texture } = framebufferHarness(0x8cd5);
    const previous = { label: 'previous' } as unknown as WebGLFramebuffer;
    (gl.getParameter as ReturnType<typeof vi.fn>).mockReturnValue(previous);

    new Framebuffer(gl, texture);

    expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, previous);
  });

  it('retains normal ownership on a complete attachment and deletes only at destroy', () => {
    const { gl, handle, texture } = framebufferHarness(0x8cd5);
    const framebuffer = new Framebuffer(gl, texture);

    expect(gl.deleteFramebuffer).not.toHaveBeenCalled();
    framebuffer.destroy();
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(handle);
  });

  it('is idempotent when cleanup runs twice', () => {
    const { gl, handle, texture } = framebufferHarness(0x8cd5);
    const framebuffer = new Framebuffer(gl, texture);
    framebuffer.destroy();
    framebuffer.destroy();
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(handle);
  });
});
