import { describe, expect, it, vi } from 'vitest';
import type { Framebuffer } from './framebuffer';
import { createCreativePartnerCaptureRegistryV1 } from './creativePartnerCaptureLease';
function setup() {
  const canvas = new EventTarget(); let lost = false;
  const gl = { canvas, RGBA8: 1, RGBA16F: 2, isContextLost: () => lost, isTexture: () => true } as unknown as WebGL2RenderingContext;
  const registry = createCreativePartnerCaptureRegistryV1(gl), controller = new AbortController();
  const texture = { width: 10, height: 10, internalFormat: 2, handle: {}, storageMutationGeneration: 0 };
  const framebuffer = { texture, destroy: vi.fn() };
  const options = { signal: controller.signal, isCurrent: () => true, maxRetainedBytes: 3200 };
  return { registry, controller, options, texture, framebuffer, native: framebuffer as unknown as Framebuffer, lose: () => { lost = true; canvas.dispatchEvent(new Event('webglcontextlost')); } };
}
describe('private captured framebuffer ownership', () => {
  it('owns one exact allocation without copying or lending it to a cloned token', () => {
    const h = setup(), ticket = h.registry.retain(h.native, h.options)!;
    expect(ticket.retainedBytes).toBe(800); expect(h.registry.isCurrent({ ...ticket })).toBe(false);
    expect(h.registry.retain(h.native, h.options)).toBeNull(); expect(h.registry.snapshot().captures).toBe(1);
    const read = vi.fn(() => true); expect(h.registry.withTexture(ticket, read)).toBe(true); expect(read).toHaveBeenCalledWith(h.texture);
    expect(h.registry.release(ticket)).toBe(true); expect(h.registry.release(ticket)).toBe(false); expect(h.framebuffer.destroy).toHaveBeenCalledTimes(1);
  });
  it('fails admission before assuming caller ownership and caps count and retained bytes', () => {
    const h = setup(); expect(h.registry.retain(h.native, { ...h.options, maxRetainedBytes: 799 })).toBeNull(); expect(h.framebuffer.destroy).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i += 1) expect(h.registry.retain({ ...h.native, texture: { ...h.texture, handle: {} }, destroy: vi.fn() } as unknown as Framebuffer, h.options)).not.toBeNull();
    expect(h.registry.retain(h.native, h.options)).toBeNull(); expect(h.registry.canRetain(513 * 1024 * 1024, 1024 * 1024 * 1024)).toBe(false); h.registry.dispose();
  });
  it('admits two large local captures only within their explicit shared budget', () => {
    const h = setup();
    const texture = { ...h.texture, width: 8064, height: 6048 };
    const bytes = texture.width * texture.height * 8;
    const options = { ...h.options, maxRetainedBytes: bytes * 2 };
    const frame = () => ({ texture: { ...texture, handle: {} }, destroy: vi.fn() }) as unknown as Framebuffer;
    expect(h.registry.retain(frame(), options)).not.toBeNull();
    expect(h.registry.retain(frame(), options)).toBeNull();
    h.registry.revokeAll();
    expect(h.registry.retain(frame(), { ...options, localPreview: true })).not.toBeNull();
    expect(h.registry.retain(frame(), { ...options, localPreview: true })).not.toBeNull();
    expect(h.registry.retain(frame(), { ...options, localPreview: true })).toBeNull();
    h.registry.dispose();
  });
  it('rechecks capture admission after a reentrant currentness callback', () => {
    const h = setup();
    expect(h.registry.retain(h.native, { ...h.options, isCurrent: () => {
      for (let i = 0; i < 4; i += 1) h.registry.retain({ ...h.native, texture: { ...h.texture, handle: {} }, destroy: vi.fn() } as unknown as Framebuffer, h.options);
      return true;
    } })).toBeNull();
    expect(h.registry.snapshot().captures).toBe(4); expect(h.framebuffer.destroy).not.toHaveBeenCalled(); h.registry.dispose();
  });
  it.each(['abort', 'mutation', 'context', 'dispose', 'reentrant'] as const)('revokes and releases on %s', reason => {
    const h = setup(); let revoke = false;
    const ticket = h.registry.retain(h.native, { ...h.options, isCurrent: () => { if (revoke) h.controller.abort(); return true; } })!;
    if (reason === 'abort') h.controller.abort();
    if (reason === 'mutation') h.texture.storageMutationGeneration += 1;
    if (reason === 'context') h.lose();
    if (reason === 'dispose') h.registry.dispose();
    if (reason === 'reentrant') revoke = true;
    expect(h.registry.isCurrent(ticket)).toBe(false); expect(h.framebuffer.destroy).toHaveBeenCalledTimes(1); expect(h.registry.snapshot().retainedBytes).toBe(0);
  });
  it('rechecks ownership after synchronous native readback', () => {
    const h = setup(), ticket = h.registry.retain(h.native, h.options)!;
    expect(h.registry.withTexture(ticket, () => { h.registry.revokeAll(); return true; })).toBe(false);
  });
});
