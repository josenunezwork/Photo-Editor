import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('tiles compared on the graphics card', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each(['rgba8', 'rgba16f-half'] as const)('says yes to the same bits only, in %s', async storage => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async kind => {
        const { Texture } = await (0, eval)('import("/src/engine/gl/texture.ts")') as typeof import('./texture');
        const { restoreRawTextureTiles } = await (0, eval)('import("/src/engine/gl/rawTextureTileSnapshot.ts")') as typeof import('./rawTextureTileSnapshot');
        const { tilesMatchOnCard } = await (0, eval)('import("/src/engine/gl/tilesMatchOnCard.ts")') as typeof import('./tilesMatchOnCard');
        const gl = document.createElement('canvas').getContext('webgl2', { alpha: true, antialias: false, depth: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 with float targets is unavailable');
        const half = kind === 'rgba16f-half', width = 901, height = 700;
        const texture = new Texture(gl, { width, height, internalFormat: half ? gl.RGBA16F : gl.RGBA8, format: gl.RGBA, type: half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, filter: gl.NEAREST });
        // Odd sizes, a gap between the tiles, and an edge that no field ends on.
        const tiles = [{ x: 3, y: 5, width: 513, height: 517 }, { x: 600, y: 9, width: 301, height: 691 }].map(rect => ({
          ...rect, role: 'resource-color' as const, storage: kind, glY: height - rect.y - rect.height,
          data: half ? Uint16Array.from({ length: rect.width * rect.height * 4 }, (_, at) => (at * 7919) % 0x7c00)
            : Uint8Array.from({ length: rect.width * rect.height * 4 }, (_, at) => (at * 83) % 256),
        }));
        restoreRawTextureTiles(gl, texture, 'resource-color', tiles);
        gl.enable(gl.BLEND);
        const ask = (change?: (data: Uint16Array | Uint8Array) => void, tile = 1) => tilesMatchOnCard(gl, texture, tiles.map((item, at) => {
          if (at !== tile || !change) return item;
          const data = item.data.slice();
          change(data);
          return { ...item, data };
        }));
        const zero = tiles[1]!.data.indexOf(0, 4000);
        const answers = {
          same: ask(),
          lastBit: ask(data => { data[data.length - 1]! ^= 1; }),
          firstBit: ask(data => { data[0]! ^= 1; }, 0),
          zeroSign: half ? ask(data => { data[zero] = 0x8000; }) : false,
          sameAgain: ask(),
          few: tilesMatchOnCard(gl, texture, [{ ...tiles[0]!, width: 1, height: 1, glY: height - 6, data: tiles[0]!.data.slice(0, 4) }]),
          blendKept: gl.isEnabled(gl.BLEND), error: gl.getError(),
        };
        gl.getExtension('WEBGL_lose_context')!.loseContext();
        return { ...answers, lost: ask() };
      }, storage);
      expect(result).toEqual({ same: true, lastBit: false, firstBit: false, zeroSign: false, sameAgain: true, few: false, blendKept: true, error: 0, lost: false });
    } finally { await page.close(); }
  }, 30_000);
});
