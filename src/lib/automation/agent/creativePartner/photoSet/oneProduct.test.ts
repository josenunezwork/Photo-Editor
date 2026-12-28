import { describe, expect, it } from 'vitest';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { ConsistencyPhoto } from './consistencyFindings';
import type { SetCropOperation } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { matchSet, type SetMatch } from './consistencyMatch';
import { compileSetPhotoOperations } from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { measureConsistencyPhoto } from './consistencyMeasurement';
import { productLight, tintIsLight } from './productLight';
import { glintOf } from './productOutline';

type Rgb = readonly [number, number, number];
interface Shot { readonly paper?: Rgb; readonly cast?: Rgb; readonly contrast?: number; readonly stops?: number; readonly turn?: number; readonly body?: Rgb; readonly wide?: number }
const SIDE = 320, PAPER: Rgb = [228, 228, 228];
const linearOf = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const srgbOf = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255;

/** A jug with a spout on one side, dark at its foot, on plain paper; then the light over all of it. */
function shoot({ paper = PAPER, cast = [1, 1, 1], contrast = 1, stops = 0, turn = 0, body = [176, 92, 60], wide = 0.2 }: Shot) {
  const data = new Uint8Array(SIDE * SIDE * 4), cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180), parts = [0.25, 0.75], gain = 2 ** stops;
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const sum = [0, 0, 0];
    for (const px of parts) for (const py of parts) {
      const u = (x + px) / SIDE - 0.5, v = (y + py) / SIDE - 0.5, dx = u * cos + v * sin, dy = v * cos - u * sin;
      const inside = Math.abs(dx) < wide && Math.abs(dy) < 0.3 || dx > 0 && dx < wide + 0.09 && dy > -0.26 && dy < -0.12;
      const color = inside ? body.map(value => value * (1.15 - 0.9 * (dy + 0.3) - 0.4 * Math.abs(dx))) : paper;
      color.forEach((value, c) => { sum[c]! += value / 4; });
    }
    sum.forEach((value, c) => {
      const lit = stops ? srgbOf(Math.min(1, linearOf(Math.min(255, value)) * gain)) : value;
      data[(y * SIDE + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(((lit / 255 - 0.5) * contrast + 0.5) * 255 * cast[c]!)));
    });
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

it('reads a glint from the product, never from a strip of paper along its rim', () => {
  const side = 100, product = new Uint8Array(side * side), data = new Uint8Array(side * side * 4).fill(255);
  for (let i = 0; i < product.length; i += 1) {
    const far = Math.hypot(i % side - 50, Math.floor(i / side) - 50);
    product[i] = far < 40 ? 1 : 0;
    data.set(far < 33 ? [60, 110, 70] : [208, 222, 238], i * 4);
  }
  const paper = { width: side, height: side, product, band: product } as unknown as Parameters<typeof glintOf>[0];
  expect(glintOf(paper, data)).toEqual([60, 110, 70]);
});

it('believes in tinted light where a product shows nothing only while two others show it and none a colored paper', () => {
  const product = (glint: Rgb) => ({ spots: new Uint8Array(360), outline: Uint8Array.from({ length: 120 }, (_, i) => 100 + glint[0] % 7 * (i % 9)), reach: 0.4, x: 0.5, y: 0.5 });
  const photo = (backdrop: Rgb, glint: Rgb, i: number): ConsistencyPhoto => ({ refId: `p${i}`, sourceKey: `k${i}`, measurement: { width: 1500, height: 1500, kind: 'plain', backdrop, uneven: 0, mean: 0.8, highlight: 0.94, shadow: 0.1, neutral: null, framing: { fill: 0.7, x: 0.5, y: 0.5 }, cropped: false, sharpness: 0.6, smooth: true, product: product(glint), glint, lights: glint, text: false } });
  const kinds = (...glints: Rgb[]) => {
    const papers: Rgb[] = [[240, 240, 240], [240, 240, 240], [252, 240, 222], [228, 240, 252], [251, 240, 224]];
    const plan = (matchSet(papers.map((paper, i) => photo(paper, glints[i]!, i)), { kind: 'set' }, new Set(['light', 'background']), 'x', 'x') as SetMatch).intent.photoOperations!;
    return plan.p4!.operations[0]!.kind;
  };
  const red: Rgb = [180, 60, 40], warm: Rgb = [242, 230, 213], cool: Rgb = [217, 228, 239], white: Rgb = [230, 230, 229];
  expect(kinds(red, red, warm, cool, red)).toBe('temperature');
  expect(kinds(red, red, warm, red, red)).toBe('crop');
  expect(kinds(red, red, warm, white, red)).toBe('crop');
});

it('makes white paper in warm light white again, not gray: red alone was as bright as it can be', () => {
  const rgba = new Uint8Array(64 * 64 * 4).map((_, i) => [255, 241, 215, 255][i % 4]!), operations = [{ kind: 'temperature', temperaturePermille: -287, tintPermille: 179 }, { kind: 'exposure', exposureMilliEv: 256 }];
  const intent = { photoOperations: { p1: { sourceKey: 'k', operations } } } as unknown as Parameters<typeof compileSetPhotoOperations>[0]['intent'];
  const kept = compileSetPhotoOperations({ intent, projectRefId: 'p1', measuredCurrent: true, size: { width: 64, height: 64 }, statistics: analysePhotoStatistics(rgba) });
  const light = kept.find(one => one.kind === 'exposure');
  expect(light?.kind === 'exposure' && light.exposureMilliEv).toBeGreaterThan(200);
});

it('leaves the hard shadow of a gray product out of its size and place, even where the shadow runs out of the frame', () => {
  const data = new Uint8Array(SIDE * SIDE * 4).fill(255);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const inside = x >= 112 && x < 208 && y >= 80 && y < 240, run = Math.max(0, x - 160) / 160;
    // Along the ground from the foot, softer the farther it lies from its middle line.
    const shade = 0.72 * Math.max(0, Math.min(1, (x - 100) / 60)) * (1 - 0.25 * run) * Math.exp(-(((y - 222) / 20) ** 2)), light = inside ? 118 + 50 * Math.sin((x - 112) / 96 * Math.PI) : 255 * ((228 / 255) ** 2.2 * (1 - shade)) ** (1 / 2.2);
    data.fill(Math.round(light), (y * SIDE + x) * 4, (y * SIDE + x) * 4 + 3);
  }
  const photo = { width: SIDE, height: SIDE, data }, { cropped, framing } = measureConsistencyPhoto(photo, photo, 1500, 1500);
  expect(cropped).toBe(false);
  expect(Math.abs(framing!.x - 0.5)).toBeLessThan(0.015);
  expect(Math.abs(framing!.fill - 0.5)).toBeLessThan(0.03);
});

it('tells green or pink light from colored paper on a pale cream glaze, and leaves muted or colored products unsure', () => {
  // Warm cream glaze under green light (-0.3 stops) or pink light: the green/pink shift leaves the glaze.
  expect(tintIsLight([211, 215, 197], [209, 218, 210], [234, 235, 235])).toBe(true);
  expect(tintIsLight([245, 220, 224], [242, 224, 238], [235, 235, 235])).toBe(true);
  // Same warm cream glaze on green paper: removing the green would push the glaze pink.
  expect(tintIsLight([237, 233, 222], [224, 234, 226], [238, 238, 236])).toBe(false);
  // Medium-dark blush leather and warm taupe on pink paper must stay unsure so real product color is not stripped.
  expect(tintIsLight([152, 134, 126], [238, 222, 232], [238, 238, 236])).toBeNull();
  expect(tintIsLight([141, 126, 121], [238, 222, 232], [238, 238, 236])).toBeNull();
  // Blue paper without a matching green/pink shift and strongly colored glazes stay unsure.
  expect(tintIsLight([228, 224, 214], [219, 229, 241], [235, 235, 235])).toBeNull();
  expect(tintIsLight([124, 177, 214], [230, 235, 215], [237, 230, 220])).toBeNull();
});

it('keeps contrast steady on another matching gray paper, and never darkens a backdrop it cannot redraw', () => {
  const shiftPaper = (paper: Rgb, stops: number) => paper.map(c => Math.round(srgbOf(Math.min(1, linearOf(c) * 2 ** stops)))) as unknown as Rgb;
  for (const [basePaper, stops] of [[[242, 242, 240] as Rgb, -0.35], [[230, 230, 230] as Rgb, 0.25]] as const) {
    const usual = shoot({ paper: basePaper, stops }), gray = shoot({ paper: shiftPaper(basePaper, stops) });
    const photos: ConsistencyPhoto[] = [usual, usual, usual, gray].map((measurement, i) => ({ refId: `p${i}`, sourceKey: `k${i}`, measurement }));

    const full = matchSet(photos, { kind: 'set' }, new Set(['light', 'background', 'size']), 'x', 'x') as SetMatch;
    const ops = full.intent.photoOperations!.p3!.operations;
    expect(ops[0]).toMatchObject({ kind: 'crop', redraw: { turnMillidegrees: 0 } });
    expect(ops.some(({ kind }) => kind === 'brightness-contrast')).toBe(false);
    const light = ops.find(op => op.kind === 'exposure');
    expect(light?.kind === 'exposure' && Math.abs(light.exposureMilliEv - stops * 1000)).toBeLessThan(35);

    const lightOnly = matchSet(photos, { kind: 'set' }, new Set(['light']), 'x', 'x');
    expect('none' in lightOnly && lightOnly.none).toBe('alike');
    expect(lightOnly.leftOut).toEqual([{ refId: 'p3', kind: 'background' }]);

    const rough = matchSet(photos.map((p, i) => i === 3 ? { ...p, measurement: { ...p.measurement, smooth: false } } : p), { kind: 'set' }, new Set(['light', 'background', 'size']), 'x', 'x');
    expect('none' in rough && rough.none).toBe('alike');
    expect(rough.leftOut).toEqual([{ refId: 'p3', kind: 'background' }]);
  }

  // Brightening on near-white matching paper with highlight rolloff still picks pure light + paper redraw instead of brightness-contrast.
  const coralWanted: Rgb[] = [[206, 69, 71], [221, 80, 80], [224, 85, 85], [230, 95, 93], [235, 107, 104], [228, 162, 162]];
  const coralOwn: Rgb[] = [[191, 63, 65], [206, 74, 74], [209, 79, 78], [215, 87, 85], [221, 99, 95], [216, 154, 153]];
  const coralRead = productLight({ tones: coralOwn, paper: [248, 248, 248] }, { tones: coralWanted, paper: [248, 248, 248] }, [], false);
  expect(coralRead?.paper).toBe(true);
  expect(coralRead?.operations.some(({ kind }) => kind === 'brightness-contrast')).toBe(false);

  // Minor shading drift on matching paper stays untouched instead of triggering a backdrop redraw.
  const tones: Rgb[] = [[168, 170, 172], [184, 186, 188], [198, 200, 202], [212, 214, 216], [224, 226, 228], [236, 238, 240]];
  const paper: Rgb = [235, 235, 235];
  const drifted = tones.map(rgb => rgb.map(c => Math.min(255, srgbOf(linearOf(c) * 2 ** 0.08))) as unknown as Rgb);
  expect(productLight({ tones: drifted, paper }, { tones, paper }, [], false)).toMatchObject({ operations: [], paper: false, beyond: false });
});
