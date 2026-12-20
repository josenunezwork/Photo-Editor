import { describe, expect, it } from 'vitest';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { BOX_ANSWER_FEATHER_PX, boxAnswerArea, boxAnswerRimStep, boxAnswerChangedArea, boxAnswerRimStepOf, boxAnswerWriteArea, registerPaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { generativeSourcePlugin } from './generativeSource';

// A lettering box answer (`PaidRemovalZone.box`) is written only where it changed the photo: the letter and its soft
// shadow are, a product edge the answer redrew two pixels off is not, and the rest of the box stays the photo's bytes.

const W = 48, H = 40, EDGE_X = 34, LETTER = { x0: 8, y0: 10, x1: 20, y1: 22 }, SHADOW = 4;

const inLetterOrShadow = (x: number, y: number) => [0, SHADOW].some(d => x >= LETTER.x0 + d && x < LETTER.x1 + d
  && y >= LETTER.y0 + d && y < LETTER.y1 + d);

function grey(data: Uint8Array, i: number, v: number) { data.set([v, v, v, 255], i * 4); }

/** A light panel with a dark product edge at `EDGE_X`, a red letter, and the letter's soft shadow below and right. */
function photo(): RgbCrop {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    grey(data, i, x >= EDGE_X ? 90 : 210);
    if (inLetterOrShadow(x, y) && x < EDGE_X) grey(data, i, 180);
    if (x >= LETTER.x0 && x < LETTER.x1 && y >= LETTER.y0 && y < LETTER.y1) data.set([222, 62, 52, 255], i * 4);
  }
  return { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
}

/** The clean answer: no letter, no shadow, the panel's grain a few levels off, and the product edge redrawn 2 px right. */
function answer(): RgbCrop {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grey(data, y * W + x, x >= EDGE_X + 2 ? 90 : 210 + ((x + y) % 3) * 2);
  return { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
}

describe('a lettering box answer is written where it changed the photo', () => {
  it('takes the letter and its shadow, grown by the feather, and leaves a two-pixel redraw of a product edge out', () => {
    const area = boxAnswerWriteArea(photo(), answer(), new Uint8Array(W * H).fill(255));
    const at = (x: number, y: number) => area[y * W + x]!;
    // The letter and its shadow are written whole.
    for (let y = 0; y < H; y++) for (let x = 0; x < EDGE_X; x++) if (inLetterOrShadow(x, y)) expect(at(x, y)).toBe(255);
    // Grown past them (their rim pixel matches its photo neighbour, so it counts from the next one in), and no further
    // than the feather.
    expect(at(LETTER.x0 - 1, LETTER.y0)).toBe(255);
    expect(at(LETTER.x0 - BOX_ANSWER_FEATHER_PX - 1, LETTER.y0)).toBe(0);
    // The product edge the answer moved two pixels stays the photo's, along its whole length away from the shadow.
    for (let y = 0; y < LETTER.y0; y++) for (let x = EDGE_X - 1; x <= EDGE_X + 2; x++) expect(at(x, y)).toBe(0);
    // Grain a few levels off is not a change.
    expect(at(2, 36)).toBe(0);
  });

  it('never leaves the zone', () => {
    const zone = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) zone.fill(255, y * W, y * W + 14);
    const area = boxAnswerWriteArea(photo(), answer(), zone);
    expect(area.every((value, i) => !value || zone[i])).toBe(true);
    expect(area.some(Boolean)).toBe(true);
  });

  it('the generative source returns the photo outside that area and records it for the comparison', async () => {
    const crop = photo(), reply = answer(), alpha = new Uint8Array(W * H).fill(255);
    const source: Source = { generative: { kind: 'remove', prompt: 'the surface', refs: [] } };
    const core = new Uint8Array(W * H);
    for (let y = LETTER.y0; y < LETTER.y1; y++) core.fill(255, y * W + LETTER.x0, y * W + LETTER.x1);
    registerPaidRemovalZone(source, { roi: crop.roi, frameSize: { width: W, height: H }, core, zone: alpha,
      protect: new Uint8Array(W * H), bounds: crop.roi, haloPx: 0, box: true });
    const out = await generativeSourcePlugin.execute(source, crop, alpha, new Uint8Array(W * H), { runGenerative: async () => reply });
    const area = boxAnswerArea(source)!;
    expect(area).toEqual(boxAnswerWriteArea(crop, reply, alpha));
    for (let i = 0; i < W * H; i++) {
      // Outside the area the photo's bytes; inside it the answer, faded toward the photo only at the area's edge.
      if (!area[i]) expect([...out.data.subarray(i * 4, i * 4 + 3)]).toEqual([...crop.data.subarray(i * 4, i * 4 + 3)]);
      else for (let c = 0; c < 3; c++) {
        expect(out.data[i * 4 + c]).toBeGreaterThanOrEqual(Math.min(crop.data[i * 4 + c]!, reply.data[i * 4 + c]!));
        expect(out.data[i * 4 + c]).toBeLessThanOrEqual(Math.max(crop.data[i * 4 + c]!, reply.data[i * 4 + c]!));
      }
    }
    // The redrawn edge did not land: the photo's edge column is still dark and its neighbour still light.
    expect(out.data[(2 * W + EDGE_X) * 4]).toBe(90);
    expect(out.data[(2 * W + EDGE_X - 1) * 4]).toBe(210);
  });

  it('writes only inside the lettering area when the zone has one, and records everything the answer changed (review 4, M1)', async () => {
    const crop = photo(), alpha = new Uint8Array(W * H).fill(255);
    // The answer also paints a block of the panel well away from the letter.
    const reply = answer();
    for (let y = 30; y < 36; y++) for (let x = 4; x < 12; x++) grey(reply.data, y * W + x, 120);
    const source: Source = { generative: { kind: 'remove', prompt: 'the surface', refs: [] } };
    const core = new Uint8Array(W * H), letterArea = new Uint8Array(W * H);
    for (let y = LETTER.y0; y < LETTER.y1; y++) core.fill(255, y * W + LETTER.x0, y * W + LETTER.x1);
    for (let y = LETTER.y0 - 3; y < LETTER.y1 + SHADOW + 3; y++) letterArea.fill(255, y * W + LETTER.x0 - 3, y * W + LETTER.x1 + SHADOW + 3);
    registerPaidRemovalZone(source, { roi: crop.roi, frameSize: { width: W, height: H }, core, zone: alpha,
      protect: new Uint8Array(W * H), bounds: crop.roi, haloPx: 0, box: true, letterArea });
    const out = await generativeSourcePlugin.execute(source, crop, alpha, new Uint8Array(W * H), { runGenerative: async () => reply });
    const changed = boxAnswerWriteArea(crop, reply, alpha);
    expect(boxAnswerChangedArea(source)).toEqual(changed);
    const area = boxAnswerArea(source)!;
    expect(area.every((value, i) => !value || letterArea[i])).toBe(true);
    // The painted block changed but is not written: the photo's panel stays.
    expect(changed[33 * W + 8]).toBe(255);
    expect(out.data[(33 * W + 8) * 4]).toBe(210);
    // The letter is written.
    expect(out.data[(15 * W + 12) * 4]).toBe(reply.data[(15 * W + 12) * 4]);
  });

  it('fades a tinted answer to the photo inside the lettering area\'s edge, and records the step it leaves there (review 5, M3)', async () => {
    const crop = photo(), alpha = new Uint8Array(W * H).fill(255);
    // A clean answer whose panel is 20 levels lighter everywhere left of the product edge: a tone shift, no other fault.
    const reply = answer();
    for (let y = 0; y < H; y++) for (let x = 0; x < EDGE_X - 2; x++) for (let c = 0; c < 3; c++) reply.data[(y * W + x) * 4 + c] += 20;
    const source: Source = { generative: { kind: 'remove', prompt: 'the surface', refs: [] } };
    const core = new Uint8Array(W * H), letterArea = new Uint8Array(W * H);
    for (let y = LETTER.y0; y < LETTER.y1; y++) core.fill(255, y * W + LETTER.x0, y * W + LETTER.x1);
    for (let y = LETTER.y0 - 3; y < LETTER.y1 + SHADOW + 3; y++) letterArea.fill(255, y * W + LETTER.x0 - 3, y * W + LETTER.x1 + SHADOW + 3);
    registerPaidRemovalZone(source, { roi: crop.roi, frameSize: { width: W, height: H }, core, zone: alpha,
      protect: new Uint8Array(W * H), bounds: crop.roi, haloPx: 0, box: true, letterArea });
    const out = await generativeSourcePlugin.execute(source, crop, alpha, new Uint8Array(W * H), { runGenerative: async () => reply });
    const area = boxAnswerArea(source)!;
    const level = (x: number, y: number) => out.data[(y * W + x) * 4]!;
    for (let i = 0; i < W * H; i++) {
      // No answer pixel outside the area.
      if (!area[i]) expect([...out.data.subarray(i * 4, i * 4 + 3)]).toEqual([...crop.data.subarray(i * 4, i * 4 + 3)]);
    }
    // Across the area's top edge, on a column clear of the letter, the write climbs to the answer in even steps: no step
    // at the edge larger than the tint over the feather.
    const x = LETTER.x0 + 6, top = LETTER.y0 - 3;
    expect(area[top * W + x]).toBe(255);
    expect(area[(top - 1) * W + x]).toBe(0);
    for (let y = top - 1; y < LETTER.y0; y++) {
      expect(Math.abs(level(x, y + 1) - level(x, y))).toBeLessThanOrEqual(Math.ceil(20 / (BOX_ANSWER_FEATHER_PX + 1)) + 4);
    }
    expect(level(x, top)).toBeLessThan(reply.data[(top * W + x) * 4]! - 10);
    // The letter itself is the answer's, whole, up to its edge.
    for (let y = LETTER.y0; y < LETTER.y1; y++) expect(level(x, y)).toBe(reply.data[(y * W + x) * 4]);
    // The tone step the answer leaves just outside the area is recorded; the untinted answer's is small.
    expect(boxAnswerRimStepOf(source)).toBeGreaterThanOrEqual(18);
    const plain: Source = { generative: { kind: 'remove', prompt: 'the surface', refs: [] } };
    registerPaidRemovalZone(plain, { roi: crop.roi, frameSize: { width: W, height: H }, core, zone: alpha,
      protect: new Uint8Array(W * H), bounds: crop.roi, haloPx: 0, box: true, letterArea });
    await generativeSourcePlugin.execute(plain, crop, alpha, new Uint8Array(W * H), { runGenerative: async () => answer() });
    expect(boxAnswerRimStepOf(plain)).toBeLessThanOrEqual(6);
  });

  it('reads the rim step on the surface only: a product edge the area ends along, redrawn a pixel or two off, is not a step (live 2026-12-19)', () => {
    // A light panel with a 2 px dark product edge (left half) running just under the area's bottom edge, the area above.
    const size = { width: W, height: H };
    const panel = (edgeRow: number, lift = 0) => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        grey(data, y * W + x, (x < 24 && (y === edgeRow || y === edgeRow + 1) ? 60 : 210) + (y > edgeRow + 1 ? 0 : lift));
      }
      return { ...size, data };
    };
    const area = new Uint8Array(W * H);
    area.fill(255, 0, 22 * W);
    // The answer redrew the edge 1 px lower: along the rim it is dark where the photo is light and the reverse.
    expect(boxAnswerRimStep(panel(22), panel(23), area)).toBeLessThanOrEqual(2);
    // A tint of the surface past the area still reads, beside the same redrawn edge.
    expect(boxAnswerRimStep(panel(22), panel(23, 30), area)).toBeGreaterThanOrEqual(28);
  });

  it('reads a tint past the area on a textured surface, and through texture the answer adds at its rim (review 6)', () => {
    const size = { width: W, height: H };
    const image = (level: (x: number, y: number) => number) => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grey(data, y * W + x, Math.min(255, level(x, y)));
      return { ...size, data };
    };
    const area = new Uint8Array(W * H);
    area.fill(255, 0, 20 * W);
    // A surface with a 30-level texture (grain, perforation), and the answer the same texture tinted 60 levels lighter.
    const checker = (x: number, y: number) => (x + y) % 2 ? 180 : 150;
    expect(boxAnswerRimStep(image(checker), image((x, y) => checker(x, y) + 60), area)).toBeGreaterThan(40);
    // The same texture redrawn a pixel off, untinted, is no step.
    expect(boxAnswerRimStep(image(checker), image((x, y) => checker(x + 1, y)), area)).toBe(0);
    // A flat surface, and an answer that tints it 60 levels and adds a 30-level texture at its rim.
    expect(boxAnswerRimStep(image(() => 150), image((x, y) => checker(x, y) + 60), area)).toBeGreaterThan(40);
  });
});
