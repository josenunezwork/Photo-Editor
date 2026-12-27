import { describe, expect, it } from 'vitest';

import { HAND_NATURALS } from '@/lib/hand/contract';
import type { HandPhoto } from '@/lib/hand/snapPath';

import { inspectOldPaperTone, MATERIAL_CATALOG } from './materialSwatches';
import { renderThingPreviews } from './previewTiles';
import { combineCovers, coverIoU, segmentClickedThing, type PersonClassMaps } from './segmentClickedThing';

const W = 160, H = 120;

function makePhoto(fn: (x: number, y: number) => readonly [number, number, number]): HandPhoto {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = fn(x, y);
    data.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

describe('color an old photo helpers', () => {
  it('offers six distinct colors for every material and detects yellowed old paper tone', () => {
    expect(MATERIAL_CATALOG.map((entry) => entry.id).sort()).toEqual([...HAND_NATURALS].sort());
    for (const entry of MATERIAL_CATALOG) {
      expect(entry.swatches).toHaveLength(6);
      expect(new Set(entry.swatches.map((s) => s.hex)).size).toBe(6);
    }
    const sepia = makePhoto((x, y) => {
      const base = 60 + Math.round(((x + y) / (W + H)) * 150);
      return [Math.min(255, Math.round(base * 1.12)), Math.min(255, Math.round(base * 1.0)), Math.round(base * 0.72)];
    });
    const inspected = inspectOldPaperTone(sepia);
    expect(inspected.hasPaperTone).toBe(true);
    // Neutralized output has equal R/G/B everywhere.
    const p = (60 * W + 80) * 4;
    expect(inspected.neutral.data[p]).toBe(inspected.neutral.data[p + 1]);
    expect(inspected.neutral.data[p]).toBe(inspected.neutral.data[p + 2]);

    const cleanGray = makePhoto((x) => { const v = 50 + x; return [v, v, v]; });
    expect(inspectOldPaperTone(cleanGray).hasPaperTone).toBe(false);

    // A dog on a beach in the evening: every color is a brown, and still they are the photo's own.
    const evening = makePhoto((x, y) => {
      const light = 0.7 + 0.3 * (y / H), [r, g, b] = x < 50 ? [214, 180, 142] : x < 110 ? [226, 158, 82] : [186, 170, 152];
      return [Math.round(r! * light), Math.round(g! * light), Math.round(b! * light)];
    });
    expect([inspected.hasColor, inspectOldPaperTone(cleanGray).hasColor, inspectOldPaperTone(evening).hasColor]).toEqual([false, false, true]);
  });

  it('segments a touched thing, guesses skin from person priors, combines masks, and renders six preview pictures', () => {
    const photo = makePhoto((x, y) => {
      const inFace = Math.hypot(x - 80, y - 55) < 28;
      const v = inFace ? 182 : 52;
      return [v, v, v];
    });
    const empty = new Uint8Array(W * H);
    const faceSkin = Uint8Array.from({ length: W * H }, (_, i) => (Math.hypot((i % W) - 80, Math.floor(i / W) - 55) < 28 ? 240 : 0));
    const person: PersonClassMaps = { width: W, height: H, hair: empty, bodySkin: empty, faceSkin, clothes: empty, accessories: empty };

    const seg = segmentClickedThing(photo, { x: 80, y: 55 }, { person });
    expect(seg).not.toBeNull();
    expect(seg!.guess).toBe('skin');
    expect(coverIoU(seg!.cover, seg!.cover)).toBe(1);

    // Combine add/subtract works cleanly without dropping the primary face region.
    const extra = { rect: { x: 10, y: 10, w: 20, h: 20 }, data: new Float32Array(400).fill(1) };
    const added = combineCovers(seg!.cover, extra, 'add')!;
    expect(added.rect.x).toBe(10);
    const subbed = combineCovers(added, extra, 'subtract')!;
    expect(coverIoU(subbed, seg!.cover)).toBeGreaterThan(0.9);

    const tiles = renderThingPreviews(photo, seg!.cover, 'skin', 96, 72);
    expect(tiles).toHaveLength(6);
    expect(tiles[0]!.data.length).toBe(tiles[0]!.width * tiles[0]!.height * 4);
    // Porcelain and Deep espresso preview tiles differ visually on the face.
    let diff = 0;
    for (let i = 0; i < tiles[0]!.data.length; i += 4) {
      diff += Math.abs(tiles[0]!.data[i]! - tiles[5]!.data[i]!) + Math.abs(tiles[0]!.data[i + 2]! - tiles[5]!.data[i + 2]!);
    }
    expect(diff).toBeGreaterThan(500);
  });
});
