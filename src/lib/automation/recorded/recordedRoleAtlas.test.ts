import { describe, expect, it } from 'vitest';

import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedRoleAtlasFromMasksV1, recordedRoleAtlasFromPixelsV1 } from './recordedRoleAtlas';

/** A synthetic product shot: light grey backdrop, a dark square product in the middle. */
function productShot(size = 96): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      const value = inside ? 40 : 242;
      data.set([value, inside ? 60 : 242, inside ? 120 : 242, 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}

const doc = (width: number, height: number) => ({
  width, height, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width, height } }],
});

describe('recordedRoleAtlasFromMasksV1', () => {
  it('serves each mask by part id and crops to an roi', () => {
    const alpha = new Uint8Array(16).fill(0);
    alpha[5] = 255;
    const atlas = recordedRoleAtlasFromMasksV1(4, 4, [{ id: 'subject', alpha, reliable: true }]);
    expect(atlas.listParts()).toEqual(['subject']);
    expect(atlas.isReliable({ part: 'subject' })).toBe(true);
    expect(atlas.getMask({ part: 'subject' }, 'working')?.[5]).toBe(255);
    expect(Array.from(atlas.getMask({ part: 'subject' }, 'working', { x: 1, y: 1, width: 1, height: 1 }) ?? [])).toEqual([255]);
    expect(atlas.getMask({ part: 'nope' }, 'working')).toBeNull();
    expect(atlas.getMask({ pick: 1 }, 'working')).toBeNull();
  });
});

describe('recordedRoleAtlasFromPixelsV1', () => {
  it('finds the product and the backdrop on a light-background photo, and the step context reads them', () => {
    const shot = productShot();
    const atlas = recordedRoleAtlasFromPixelsV1(shot);
    expect(atlas.listParts()).toEqual(expect.arrayContaining(['whole-photo', 'subject', 'backdrop']));
    const context = buildRecordedStepContextV1(doc(shot.width, shot.height), null, atlas);
    const subject = context.roles.find((role) => role.role === 'subject');
    expect(subject).toBeDefined();
    expect(subject!.bbox.x0).toBeGreaterThan(0.15);
    expect(subject!.bbox.x1).toBeLessThan(0.85);
    expect(context.backdrop).toBe('separable');
  });

  it('keeps only the whole photo when there is no light backdrop', () => {
    const shot = productShot();
    for (let i = 0; i < shot.data.length; i += 4) shot.data.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
    const atlas = recordedRoleAtlasFromPixelsV1(shot);
    expect(atlas.listParts()).toEqual(['whole-photo']);
  });
});
