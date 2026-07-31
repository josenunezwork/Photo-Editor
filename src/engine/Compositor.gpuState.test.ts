import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import type { Texture } from './gl/texture';

const c = {
  ACTIVE_TEXTURE: 0x84e0, COLOR_ATTACHMENT0: 0x8ce0, CURRENT_PROGRAM: 0x8b8d,
  FLOAT: 0x1406, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, RGBA: 0x1908, RGBA16F: 0x881a,
  RGBA8: 0x8058, SCISSOR_BOX: 0x0c10, SCISSOR_TEST: 0x0c11, TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, UNSIGNED_BYTE: 0x1401,
  VIEWPORT: 0x0ba2,
} as const;

function compositorGl() {
  let scissorEnabled = true;
  let scissor: [number, number, number, number] = [1, 0, 1, 1];
  let activeTexture = c.TEXTURE0 + 2;
  let framebuffer: WebGLFramebuffer | null = { label: 'caller-fbo' } as unknown as WebGLFramebuffer;
  let attached: WebGLTexture | null = null;
  const gl = {
    ...c,
    activeTexture: vi.fn((unit: number) => { activeTexture = unit; }),
    bindFramebuffer: vi.fn((_target: number, next: WebGLFramebuffer | null) => { framebuffer = next; }),
    bindTexture: vi.fn(), checkFramebufferStatus: vi.fn(() => c.FRAMEBUFFER_COMPLETE),
    createFramebuffer: vi.fn(() => ({ label: 'fbo' }) as unknown as WebGLFramebuffer),
    deleteFramebuffer: vi.fn(), disable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = false; }),
    enable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = true; }),
    framebufferTexture2D: vi.fn((_a: number, _b: number, _d: number, texture: WebGLTexture | null) => { attached = texture; }),
    getError: vi.fn(() => c.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === c.ACTIVE_TEXTURE) return activeTexture;
      if (parameter === c.FRAMEBUFFER_BINDING) return framebuffer;
      if (parameter === c.CURRENT_PROGRAM) return null;
      if (parameter === c.TEXTURE_BINDING_2D) return null;
      if (parameter === c.VIEWPORT) return new Int32Array([4, 5, 64, 48]);
      if (parameter === c.SCISSOR_BOX) return new Int32Array(scissor);
      return null;
    }),
    isContextLost: vi.fn(() => false), isEnabled: vi.fn((cap: number) => cap === c.SCISSOR_TEST && scissorEnabled),
    readPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, _format: number, _type: number, data: Float32Array) => {
      data.set(attached === source.handle ? [0.10001, 0, 0, 1] : [0.10002, 0, 0, 1]);
    }),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => { scissor = [x, y, w, h]; }),
    useProgram: vi.fn(), viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;
  const source = texture('source');
  return { gl, source, state: () => ({ scissorEnabled, scissor }) };
}

function texture(label: string): Texture {
  return {
    bind: vi.fn(), format: c.RGBA, handle: { label } as unknown as WebGLTexture,
    height: 1, internalFormat: c.RGBA16F, type: 0x140b, width: 1,
  } as unknown as Texture;
}

describe('Compositor GPU checked-copy guards', () => {
  it('disables inherited scissor for a full-frame copy and restores it after the draw', () => {
    const { gl, source, state } = compositorGl();
    const compositor = Object.create(Compositor.prototype) as { gl: WebGL2RenderingContext; copyProgram: { setUniform: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> }; quad: { drawFullscreen: ReturnType<typeof vi.fn> }; copyTexture: (a: Texture, b: Texture) => void };
    compositor.gl = gl;
    compositor.copyProgram = { setUniform: vi.fn(), use: vi.fn() };
    compositor.quad = { drawFullscreen: vi.fn(() => expect(state().scissorEnabled).toBe(false)) };

    compositor.copyTexture(source, texture('destination'));

    expect(state()).toEqual({ scissorEnabled: true, scissor: [1, 0, 1, 1] });
  });

  it('rejects different native float carriers even when an sRGB8 thumbnail could quantize them together', () => {
    const { gl, source } = compositorGl();
    const compositor = Object.create(Compositor.prototype) as { gl: WebGL2RenderingContext; textureStorageMatches: (a: Texture, b: Texture) => boolean };
    compositor.gl = gl;

    expect(compositor.textureStorageMatches(source, texture('destination'))).toBe(false);
  });
});
