import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { createGimpshopArchive } from './gimpshop';
import { createOpenRasterArchive } from './openRaster';

/**
 * The seam the audit named as untested: what a project writer actually puts on
 * disk for a semi-transparent layer.
 *
 * Every existing project test passes an `encodePixels` / `encodePng` seam, so
 * none of them ever ran the production encoder — which is how it went unnoticed
 * that the production encoder was a 2D canvas, and therefore premultiplied.
 * These tests deliberately pass **no seam**, decode the archive entry with an
 * independent PNG decoder (pngjs), and compare bytes.
 */

/** Alphas where premultiplied 8-bit storage measurably destroys colour, plus the ends. */
const ALPHAS = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
const COLORS = [
  [200, 100, 37],
  [255, 128, 1],
  [17, 233, 91],
];

const WIDTH = ALPHAS.length;
const HEIGHT = COLORS.length;

function semiTransparentPixels(): { data: Uint8Array; height: number; width: number } {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);

  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const color = COLORS[y] ?? [0, 0, 0];
      const offset = (y * WIDTH + x) * 4;

      data[offset] = color[0] ?? 0;
      data[offset + 1] = color[1] ?? 0;
      data[offset + 2] = color[2] ?? 0;
      data[offset + 3] = ALPHAS[x] ?? 0;
    }
  }

  return { data, height: HEIGHT, width: WIDTH };
}

function documentWithLayer() {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Soft', width: WIDTH });

  return {
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Fidelity', width: WIDTH }),
    layer,
  };
}

function decodePngEntry(archive: Uint8Array, match: (name: string) => boolean): Uint8Array {
  const entries = unzipSync(archive);
  const name = Object.keys(entries).find(match);

  expect(name, `archive has no entry matching the expected layer asset: ${Object.keys(entries).join(', ')}`).toBeDefined();

  const bytes = entries[name ?? ''];

  expect(bytes).toBeDefined();
  // A real PNG signature, so a writer that silently emitted raw pixels is caught here.
  expect([...(bytes ?? new Uint8Array()).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

  return new Uint8Array(PNG.sync.read(Buffer.from(bytes ?? new Uint8Array())).data);
}

/** What a premultiplied 8-bit canvas backing store does to these pixels. */
function premultipliedDamageCount(source: Uint8Array): number {
  let damaged = 0;

  for (let index = 0; index < source.length; index += 4) {
    const alpha = source[index + 3] ?? 0;

    for (let channel = 0; channel < 3; channel += 1) {
      const straight = source[index + channel] ?? 0;
      const back = alpha === 0 ? 0 : Math.min(255, Math.round((Math.round((straight * alpha) / 255) * 255) / alpha));

      if (back !== straight) {
        damaged += 1;
      }
    }
  }

  return damaged;
}

describe('project writers preserve straight alpha exactly', () => {
  it('is testing pixels a premultiplied encoder would in fact have damaged', () => {
    // Without this the two assertions below could pass against any encoder.
    expect(premultipliedDamageCount(semiTransparentPixels().data)).toBeGreaterThan(20);
  });

  it('.gimpshop writes the layer pixels byte for byte, through the production encoder', async () => {
    const pixels = semiTransparentPixels();
    const { document, layer } = documentWithLayer();
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => pixels,
      readMaskPixels: () => null,
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });

    expect([...decodePngEntry(archive, (name) => name === `layers/${layer.id}.png`)]).toEqual([...pixels.data]);
  });

  it('.ora writes the layer pixels byte for byte, through the production encoder', async () => {
    const pixels = semiTransparentPixels();
    const { document } = documentWithLayer();
    const result = await createOpenRasterArchive({
      document,
      readLayerPixels: () => pixels,
      readMergedPixels: () => pixels,
    });

    expect([...decodePngEntry(result.archive, (name) => name.startsWith('data/layer') && name.endsWith('.png'))]).toEqual([...pixels.data]);
  });

  it('keeps RGB under fully transparent pixels, which premultiplied storage cannot represent', async () => {
    const pixels = { data: Uint8Array.from([120, 45, 200, 0, 9, 8, 7, 0]), height: 1, width: 2 };
    const layer = createRasterLayer({ height: 1, name: 'Ghost', width: 2 });
    const archive = await createGimpshopArchive({
      document: createDocument({ activeLayerId: layer.id, height: 1, layers: [layer], name: 'Ghost', width: 2 }),
      readLayerPixels: () => pixels,
      readMaskPixels: () => null,
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });

    expect([...decodePngEntry(archive, (name) => name === `layers/${layer.id}.png`)]).toEqual([120, 45, 200, 0, 9, 8, 7, 0]);
  });
});
