import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FullscreenQuad } from './gl/quad';
import type { Texture } from './gl/texture';

const calls = vi.hoisted(() => ({ loadVerifier: vi.fn(), verify: vi.fn(async () => true), dispose: vi.fn(), loadReadback: vi.fn(), read: vi.fn(async () => null) }));
vi.mock('./gl/program', () => ({ Program: class { destroy() {} } }));
vi.mock('./TextureUploadVerifier', () => {
  calls.loadVerifier();
  return { TextureUploadVerifier: class { verify = calls.verify; dispose = calls.dispose; } };
});
vi.mock('./asyncTextureReadback', () => {
  calls.loadReadback();
  return { readTextureSrgbAsync: calls.read, readTextureRegionSrgbAsync: calls.read, captureThumbnailAsync: calls.read };
});

afterEach(() => { vi.resetModules(); vi.clearAllMocks(); });

async function readback() {
  const { CompositorReadback } = await import('./CompositorReadback');
  return new CompositorReadback({} as WebGL2RenderingContext, {} as FullscreenQuad);
}

const texture = {} as Texture;

describe('readback first-use boundaries', () => {
  it('keeps asynchronous readback and upload verification unloaded until requested', async () => {
    const instance = await readback();
    expect(calls.loadVerifier).not.toHaveBeenCalled();
    expect(calls.loadReadback).not.toHaveBeenCalled();
    await expect(instance.verifyTextureMatchesUploadRgba8Async(texture, texture, 2, 3)).resolves.toBe(true);
    expect(calls.verify).toHaveBeenCalledWith(texture, texture, 2, 3, false, undefined);
    await instance.verifyMaskMatchesUploadAlpha8Async(texture, texture, 2, 3);
    expect(calls.loadVerifier).toHaveBeenCalledOnce();
    await instance.readTextureSrgbAsync(texture, 2, 3, false);
    expect(calls.loadReadback).toHaveBeenCalledOnce();
    instance.dispose();
    expect(calls.dispose).toHaveBeenCalledOnce();
  });

  it('does not create GPU work when disposal happens during the first import', async () => {
    const instance = await readback();
    const verify = instance.verifyTextureMatchesUploadRgba8Async(texture, texture, 2, 3);
    const read = instance.readTextureSrgbAsync(texture, 2, 3, false);
    instance.dispose();
    await expect(verify).resolves.toBe(false);
    await expect(read).resolves.toBeNull();
    expect(calls.verify).not.toHaveBeenCalled();
    expect(calls.read).not.toHaveBeenCalled();
  });

  it('resolves recyclable mask textures only when ready to submit the full-resolution read', async () => {
    const instance = await readback();
    const texture = { width: 37, height: 23 } as Texture;
    const source = vi.fn(() => texture);
    const controller = new AbortController();
    const abandoned = instance.readResolvedTextureSrgbAsync(source, true, controller.signal);
    expect(source).not.toHaveBeenCalled();
    controller.abort();
    await expect(abandoned).resolves.toBeNull();
    expect(source).not.toHaveBeenCalled();
    expect(calls.read).not.toHaveBeenCalled();
    await instance.readResolvedTextureSrgbAsync(source, true);
    expect(source).toHaveBeenCalledOnce();
    expect(calls.read).toHaveBeenCalledExactlyOnceWith(expect.any(Object), texture, 37, 23, true, undefined);
  });
});
