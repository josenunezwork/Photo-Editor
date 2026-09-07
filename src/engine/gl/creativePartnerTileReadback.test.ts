import { describe, expect, it, vi } from 'vitest';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { readCreativePartnerNativeTileV1 } from './creativePartnerTileReadback';
/** Texture 257 x 259 -> a 2 x 2 tile grid whose right column is 1 px wide and bottom row 3 px tall.
 * Index 3 is the corner tile: 3 pixels, not the 65536 a full 256-edge tile holds. */
const TILES = [
  { index: 0, x: 0, y: 0, width: 256, height: 256, glY: 3 },
  { index: 1, x: 256, y: 0, width: 1, height: 256, glY: 3 },
  { index: 2, x: 0, y: 256, width: 256, height: 3, glY: 0 },
  { index: 3, x: 256, y: 256, width: 1, height: 3, glY: 0 },
] as const;
function harness(float = false, tileIndex: 0 | 1 | 2 | 3 = 3) {
  const constants = { RGBA16F: 1, RGBA8: 2, RGBA: 3, READ_FRAMEBUFFER: 4, READ_FRAMEBUFFER_BINDING: 5,
    PIXEL_PACK_BUFFER: 6, PIXEL_PACK_BUFFER_BINDING: 7, PACK_ALIGNMENT: 8, PACK_ROW_LENGTH: 9, PACK_SKIP_PIXELS: 10,
    PACK_SKIP_ROWS: 11, COLOR_ATTACHMENT0: 12, TEXTURE_2D: 13, FRAMEBUFFER_COMPLETE: 14, UNSIGNED_BYTE: 15, FLOAT: 16, NO_ERROR: 0 };
  const originalFramebuffer = { label: 'read' }, originalPackBuffer = { label: 'pack' };
  const state = new Map<number, unknown>([[5, originalFramebuffer], [7, originalPackBuffer], [8, 8], [9, 700], [10, 7], [11, 11]]);
  let error = 0;
  const gl = { ...constants,
    isContextLost: vi.fn(() => false), isTexture: vi.fn(() => true), getError: vi.fn(() => error),
    getParameter: vi.fn((field: number) => state.get(field)),
    createFramebuffer: vi.fn(() => ({ label: 'tile' })), deleteFramebuffer: vi.fn(),
    bindFramebuffer: vi.fn((_target: number, value: unknown) => state.set(5, value)),
    bindBuffer: vi.fn((_target: number, value: unknown) => state.set(7, value)),
    pixelStorei: vi.fn((field: number, value: number) => state.set(field, value)),
    framebufferTexture2D: vi.fn(), checkFramebufferStatus: vi.fn(() => constants.FRAMEBUFFER_COMPLETE), readBuffer: vi.fn(),
    readPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixels: Uint8Array | Float32Array) => {
      expect([state.get(7), state.get(8), state.get(9), state.get(10), state.get(11)]).toEqual([null, 1, 0, 0, 0]); pixels.fill(1);
    }),
  };
  const texture = { handle: {} as WebGLTexture, width: 257, height: 259, internalFormat: float ? 1 : 2, format: 3, storageMutationGeneration: 1 };
  const tile = TILES[tileIndex], elements = tile.width * tile.height * 4;
  const target = float ? new Float32Array(elements) : new Uint8Array(elements);
  const pool = createCreativePartnerProofBufferPoolV1(Math.max(100, target.byteLength))!, lease = pool.reserve(target.byteLength)!, controller = new AbortController();
  const input = { gl: gl as unknown as WebGL2RenderingContext, texture, target, pool, lease, signal: controller.signal, isCurrent: () => true,
    tile: { ...tile } };
  return { gl, input, state, controller, setError: () => { error = 99; }, originalFramebuffer, originalPackBuffer };
}
describe('bounded native tile readback', () => {
  it.each([false, true])('preserves native storage and all pack/read framebuffer state (float=%s)', float => {
    const { input, gl, state, originalFramebuffer, originalPackBuffer } = harness(float);
    // R106: the corner tile writes 3 pixels and says 3 — never the 65536 a full-edge tile would hold.
    expect(readCreativePartnerNativeTileV1(input)).toBe(3);
    expect(gl.readPixels).toHaveBeenCalledWith(256, 0, 1, 3, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, input.target);
    expect([...state.values()]).toEqual([originalFramebuffer, originalPackBuffer, 8, 700, 7, 11]);
    expect(gl.bindFramebuffer.mock.calls.every(([target]) => target === gl.READ_FRAMEBUFFER)).toBe(true);
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1); expect(input.pool.snapshot().reservedBytes).toBe(input.target.byteLength);
  });
  const WRITTEN: ReadonlyArray<{ tile: 0 | 1 | 2 | 3; width: number; height: number; written: number }> = [
    { tile: 0, width: 256, height: 256, written: 65536 }, { tile: 1, width: 1, height: 256, written: 256 },
    { tile: 2, width: 256, height: 3, written: 768 }, { tile: 3, width: 1, height: 3, written: 3 }];
  it.each(WRITTEN)('reports the pixels tile $tile actually wrote, recomputed from the texture grid', ({ tile, width, height, written }) => {
    const { input, gl } = harness(false, tile);
    // The report is the extent of the rectangle issued to readPixels — never a constant tile area, and
    // never the caller's own `input.tile` arithmetic: a partial edge tile is reported partial.
    expect(readCreativePartnerNativeTileV1(input)).toBe(written);
    expect(gl.readPixels).toHaveBeenCalledWith(input.tile.x, input.tile.glY, width, height, gl.RGBA, gl.UNSIGNED_BYTE, input.target);
  });
  it('rejects malformed geometry, wrong native storage, fake leases and aborted work before reading', () => {
    const cases = [
      (h: ReturnType<typeof harness>) => ({ ...h.input, tile: { ...h.input.tile, glY: 1 } }),
      (h: ReturnType<typeof harness>) => ({ ...h.input, target: new Float32Array(3) }),
      (h: ReturnType<typeof harness>) => ({ ...h.input, lease: { ...h.input.lease } }),
      (h: ReturnType<typeof harness>) => { h.controller.abort(); return h.input; },
    ];
    for (const change of cases) { const h = harness(); expect(readCreativePartnerNativeTileV1(change(h))).toBe(false); expect(h.gl.readPixels).not.toHaveBeenCalled(); }
  });
  it.each(['source', 'context', 'gl-error', 'cancel'] as const)('erases bytes and restores state on %s loss during readback', cause => {
    const h = harness(); h.gl.readPixels.mockImplementation(() => {
      h.input.target.fill(77);
      if (cause === 'source') h.input.texture.storageMutationGeneration += 1;
      if (cause === 'context') h.gl.isContextLost.mockReturnValue(true);
      if (cause === 'gl-error') h.setError();
      if (cause === 'cancel') h.controller.abort();
    });
    expect(readCreativePartnerNativeTileV1(h.input)).toBe(false); expect(h.input.target.every(value => value === 0)).toBe(true);
    expect(h.state.get(h.gl.READ_FRAMEBUFFER_BINDING)).toBe(h.originalFramebuffer); expect(h.gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
  });
  it('rechecks cancellation triggered inside the post-read currentness callback', () => {
    const h = harness(); let calls = 0;
    expect(readCreativePartnerNativeTileV1({ ...h.input, isCurrent: () => { if (++calls === 2) h.controller.abort(); return true; } })).toBe(false);
    expect(h.input.target.every(value => value === 0)).toBe(true);
  });
  it('restores state and deletes the framebuffer after a thrown read or incomplete framebuffer', () => {
    for (const incomplete of [false, true]) {
      const h = harness(); if (incomplete) h.gl.checkFramebufferStatus.mockReturnValue(-1); else h.gl.readPixels.mockImplementation(() => { throw new Error('driver'); });
      expect(readCreativePartnerNativeTileV1(h.input)).toBe(false); expect(h.gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
      expect(h.state.get(h.gl.PACK_ROW_LENGTH)).toBe(700);
    }
  });
});
