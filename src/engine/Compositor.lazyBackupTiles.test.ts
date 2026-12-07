import { describe, expect, it, vi } from 'vitest';

import { blitLazyBackupTileRuns, createLazyBackupEntry, forEachLazyBackupTile } from './Compositor.lazyBackupTiles';
import type { Texture } from './gl/texture';

function touched(entry: ReturnType<typeof createLazyBackupEntry>, x: number, y: number, width: number, height: number): number[] {
  const tiles: number[] = [];
  forEachLazyBackupTile(entry, x, y, width, height, index => tiles.push(index));
  return tiles;
}

describe('lazy backup tile grid', () => {
  it('sizes the grid to cover a partial last tile and starts with nothing copied or dirty', () => {
    const entry = createLazyBackupEntry('photo', 'layer', 600, 257);
    expect([entry.tilesX, entry.tilesY]).toEqual([3, 2]);
    expect([...entry.copiedTiles, ...entry.dirtyTiles]).toEqual(new Array(12).fill(0));
    expect(createLazyBackupEntry('tiny', 'mask', 1, 1).copiedTiles).toHaveLength(1);
  });

  it('visits exactly the tiles a rect touches, treating the far edge as exclusive', () => {
    const entry = createLazyBackupEntry('photo', 'layer', 600, 512);
    expect(touched(entry, 10, 10, 64, 64)).toEqual([0]);
    expect(touched(entry, 0, 0, 256, 256)).toEqual([0]);
    expect(touched(entry, 255.5, 255.5, 1, 1)).toEqual([0, 1, 3, 4]);
    expect(touched(entry, 500, 300, 5000, 5000)).toEqual([4, 5]);
  });

  it('clips to the drawable and visits nothing for an empty or outside rect', () => {
    const entry = createLazyBackupEntry('photo', 'layer', 600, 512);
    expect(touched(entry, -50, -50, 60, 60)).toEqual([0]);
    expect(touched(entry, 600, 0, 10, 10)).toEqual([]);
    expect(touched(entry, 10, 10, 0, 5)).toEqual([]);
    expect(touched(entry, -20, -20, 10, 10)).toEqual([]);
  });
});

describe('lazy backup tile blit', () => {
  function fakeGl(createFramebuffer = () => ({}) as WebGLFramebuffer) {
    return {
      READ_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER: 2, COLOR_ATTACHMENT0: 3, TEXTURE_2D: 4, COLOR_BUFFER_BIT: 5, NEAREST: 6,
      createFramebuffer: vi.fn(createFramebuffer),
      deleteFramebuffer: vi.fn(),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      blitFramebuffer: vi.fn(),
    };
  }
  const texture = { handle: {} } as unknown as Texture;

  it('copies each horizontal run of matching tiles in one bottom-up blit clipped to the drawable', () => {
    const gl = fakeGl();
    // 600x300 → 3x2 tiles; row 0 is the top 256 rows, row 1 the bottom 44.
    blitLazyBackupTileRuns(gl as unknown as WebGL2RenderingContext, texture, texture, 600, 300, 3, 2, Uint8Array.from([1, 1, 0, 0, 1, 1]), 1);
    expect(gl.blitFramebuffer.mock.calls.map(call => call.slice(0, 4))).toEqual([
      [0, 44, 512, 300],
      [256, 0, 600, 44],
    ]);
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);
  });

  it('releases both framebuffers when a blit throws, and the one it got when allocation fails', () => {
    const gl = fakeGl();
    gl.blitFramebuffer.mockImplementation(() => { throw new Error('lost'); });
    expect(() => blitLazyBackupTileRuns(gl as unknown as WebGL2RenderingContext, texture, texture, 256, 256, 1, 1, Uint8Array.of(1), 1)).toThrow('lost');
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);

    let calls = 0;
    const partial = fakeGl(() => (calls++ === 0 ? ({}) as WebGLFramebuffer : null as unknown as WebGLFramebuffer));
    expect(() => blitLazyBackupTileRuns(partial as unknown as WebGL2RenderingContext, texture, texture, 256, 256, 1, 1, Uint8Array.of(1), 1)).toThrow('Unable to allocate');
    expect(partial.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(partial.blitFramebuffer).not.toHaveBeenCalled();
  });
});
