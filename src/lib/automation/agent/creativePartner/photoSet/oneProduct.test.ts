import { describe, expect, it } from 'vitest';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { ConsistencyPhoto } from './consistencyFindings';
import type { SetCropOperation } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { matchSet, type SetMatch } from './consistencyMatch';
import { measureConsistencyPhoto } from './consistencyMeasurement';

type Rgb = readonly [number, number, number];
interface Shot { readonly paper?: Rgb; readonly cast?: Rgb; readonly contrast?: number; readonly turn?: number; readonly body?: Rgb; readonly wide?: number }
const SIDE = 320, PAPER: Rgb = [228, 228, 228];

/** A jug with a spout on one side, dark at its foot, on plain paper; then the light over all of it. */
function shoot({ paper = PAPER, cast = [1, 1, 1], contrast = 1, turn = 0, body = [176, 92, 60], wide = 0.2 }: Shot) {
  const data = new Uint8Array(SIDE * SIDE * 4), cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180), parts = [0.25, 0.75];
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const sum = [0, 0, 0];
    for (const px of parts) for (const py of parts) {
      const u = (x + px) / SIDE - 0.5, v = (y + py) / SIDE - 0.5, dx = u * cos + v * sin, dy = v * cos - u * sin;
      const inside = Math.abs(dx) < wide && Math.abs(dy) < 0.3 || dx > 0 && dx < wide + 0.09 && dy > -0.26 && dy < -0.12;
      const color = inside ? body.map(value => value * (1.15 - 0.9 * (dy + 0.3) - 0.4 * Math.abs(dx))) : paper;
      color.forEach((value, c) => { sum[c]! += value / 4; });
    }
    sum.forEach((value, c) => { data[(y * SIDE + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(((value / 255 - 0.5) * contrast + 0.5) * 255 * cast[c]!))); });
    data[(y * SIDE + x) * 4 + 3] = 255;
  }
  const photo = { width: SIDE, height: SIDE, data };
  return measureConsistencyPhoto(photo, photo, 1500, 1500);
}
const changes = (...shots: Shot[]) => {
  const photos = shots.map((shot, i): ConsistencyPhoto => ({ refId: `p${i}`, sourceKey: `k${i}`, measurement: shoot(shot) }));
  return (matchSet(photos, { kind: 'set' }, new Set(['light', 'background', 'size']), 'x', 'x') as SetMatch).intent.photoOperations!;
};
const CREAM: Rgb = [240, 226, 204];

describe('photos of one product', () => {
  const found = changes({}, {}, {}, {}, { paper: CREAM }, { cast: [1, 0.96, 0.86] }, { contrast: 0.8 }, { turn: 3 });

  it('leaves a photo that is right alone', () => { expect(Object.keys(found).sort()).toEqual(['p4', 'p5', 'p6', 'p7']); });
  it('changes the paper and not the product where only the paper is another', () => {
    expect(found.p4!.operations).toMatchObject([{ kind: 'crop', redraw: { paper: [228, 228, 228], turnMillidegrees: 0 } }]);
  });
  it('changes the light where the product shows the same tint', () => {
    expect(found.p5!.operations[0]).toMatchObject({ kind: 'temperature' });
    expect(found.p5!.operations.some(({ kind }) => kind === 'crop')).toBe(false);
  });
  it('plans nothing the editor refuses to keep, and leaves a photo past its limits alone', () => {
    const { p7: faint, ...rest } = changes({}, {}, {}, {}, { contrast: 0.78 }, { contrast: 0.9 }, { contrast: 1.15 }, { contrast: 0.5 });
    expect(faint).toBeUndefined();
    expect(Object.keys(rest)).toEqual(['p4', 'p5', 'p6']);
    for (const { operations } of Object.values(rest)) for (const operation of operations) expect(mapCreativeAssignmentTreatmentV1(operation, 'x')).not.toBeNull();
  });
  it('brings contrast back, and turns a leaning product upright', () => {
    expect(found.p6!.operations.find(({ kind }) => kind === 'brightness-contrast')).toBeDefined();
    const [frame] = found.p7!.operations;
    expect(Math.abs((frame as SetCropOperation).redraw!.turnMillidegrees + 3000)).toBeLessThan(400);
  });
});

it('turns no product toward another and keeps the contrast of different ones', () => {
  const found = changes({ body: [60, 90, 150] }, { body: [176, 92, 60], wide: 0.28 }, { body: [90, 140, 80], wide: 0.12, turn: 3 }, { body: [40, 40, 44], wide: 0.16, contrast: 0.9 }, { body: [200, 170, 60], wide: 0.24 });
  for (const { operations } of Object.values(found)) for (const operation of operations) {
    expect(['brightness-contrast', 'vibrance']).not.toContain(operation.kind);
    if (operation.kind === 'crop') expect((operation as SetCropOperation).redraw?.turnMillidegrees ?? 0).toBe(0);
  }
});
