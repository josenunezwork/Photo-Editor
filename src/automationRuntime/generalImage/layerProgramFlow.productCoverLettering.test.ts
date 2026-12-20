import { describe, expect, it } from 'vitest';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { COLOURS, H, W, makeScene, PRODUCT } from '@/lib/automation/generalImage/overlayCaption.fixture';
import { extractOverlayStrokes } from '@/lib/automation/generalImage/overlayStrokeMatte';
import { letteringDropShadow, letteringStrokes, measureLetteringLeft, PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK } from './layerProgramFlow';

// The product-cover edit's lettering reads, on the synthetic caption scene (overlayCaption.fixture.ts): which strokes are
// the request's lettering, how much of it an answer still shows, and where the letters' drop shadow lies.

const roiOf = (box: { x0: number; y0: number; x1: number; y1: number }, pad: number): PixelRect => ({
  x: Math.max(0, box.x0 - pad), y: Math.max(0, box.y0 - pad),
  width: Math.min(W, box.x1 + pad) - Math.max(0, box.x0 - pad), height: Math.min(H, box.y1 + pad) - Math.max(0, box.y0 - pad),
});

/** `mask` (full frame) on the `roi` grid. */
function onRoi(mask: Uint8Array, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = mask[(y + roi.y) * W + x + roi.x]!;
  return out;
}

const raster = (data: Uint8Array): Raster => ({ width: W, height: H, data });

/** A block inside the caption's padded box, right of its last letters and more than 20 px from any of them. */
const MARK = { x0: 336, y0: 140, x1: 358, y1: 184 };

/** A 3x3 dark product detail where the letters' shadow falls, off the letters (frame indices). */
function shadowedDetail(scene: ReturnType<typeof makeScene>): number[] {
  for (let i = 0; i < W * (H - 3); i++) {
    const cells = [0, 1, 2].flatMap(dy => [0, 1, 2].map(dx => i + dy * W + dx));
    if (cells.every(cell => !scene.ink[cell] && scene.shade[cell]! > 0.4)) return cells;
  }
  throw new Error('no shadowed spot');
}

describe('the lettering a product-cover edit reads is the layer\'s own', () => {
  it('a product mark in the lettering\'s colour beside the lettering is not lettering left (review 3, H1)', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8);
    // A mark in the lettering's colour inside the box (a printed logo), more than two stroke widths from every letter.
    const clean = scene.clean.slice(), marked = scene.marked.slice();
    for (let y = MARK.y0; y < MARK.y1; y++) for (let x = MARK.x0; x < MARK.x1; x++) {
      // An outlined ring, five pixels thick: a stroke like the letters' own.
      if (x >= MARK.x0 + 5 && x < MARK.x1 - 5 && y >= MARK.y0 + 5 && y < MARK.y1 - 5) continue;
      clean.set([...COLOURS.red!, 255], (y * W + x) * 4);
      marked.set([...COLOURS.red!, 255], (y * W + x) * 4);
    }
    const photo = raster(marked), strokes = extractOverlayStrokes(photo, roi);
    if (strokes.status !== 'found') throw new Error('no strokes');
    // The box's strokes take the mark in: it is the ink's colour.
    expect(strokes.core[(MARK.y0 + 10) * W + MARK.x0 + 1]).toBeTruthy();
    // A clean removal of the lettering that keeps the product's own mark.
    const left = measureLetteringLeft(photo, raster(clean), roi, onRoi(scene.ink, roi), strokes)!;
    expect(left.ink).toBeGreaterThan(0);
    expect(left.kept).toBeLessThanOrEqual(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink);
  });

  it('a product mark in the lettering\'s colour between the letters, on their rows, is not lettering (review 4, H1)', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8);
    // Short red dashes on the product between the letters, at least three pixels clear of every letter.
    const clean = scene.clean.slice(), marked = scene.marked.slice(), mark = new Uint8Array(W * H);
    for (let y = 160; y < 172; y++) for (let x = 140; x < 260; x++) {
      const i = y * W + x;
      if ((x + y) % 7 > 2) continue;
      let near = false;
      for (let dy = -3; dy <= 3 && !near; dy++) for (let dx = -3; dx <= 3; dx++) if (scene.ink[(y + dy) * W + x + dx]) { near = true; break; }
      if (near) continue;
      clean.set([...COLOURS.red!, 255], i * 4);
      marked.set([...COLOURS.red!, 255], i * 4);
      mark[i] = 255;
    }
    const placed = mark.reduce((n, value) => n + (value ? 1 : 0), 0);
    expect(placed).toBeGreaterThan(200);
    const photo = raster(marked), strokes = extractOverlayStrokes(photo, roi);
    if (strokes.status !== 'found') throw new Error('no strokes');
    const lettering = onRoi(scene.ink, roi), own = letteringStrokes(strokes, photo, roi, lettering), onGrid = onRoi(mark, roi);
    // The mark is neither the lettering's core nor its soft edge, so an answer is never written over it.
    expect(onGrid.every((value, at) => !value || !own.core[at] && !own.mask[at])).toBe(true);
    // The letters themselves still are.
    const letters = lettering.reduce((n, value) => n + (value ? 1 : 0), 0);
    expect(lettering.reduce((n, value, at) => n + (value && own.core[at] ? 1 : 0), 0)).toBeGreaterThan(0.95 * letters);
    // A clean local removal that keeps the mark leaves no lettering, so no paid call is weighed for it.
    const left = measureLetteringLeft(photo, raster(clean), roi, lettering, strokes)!;
    expect(left.kept).toBeLessThanOrEqual(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink);
  });

  it('an answer that redraws the caption in another colour still shows the lettering (review 4, H2)', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8), photo = raster(scene.marked), lettering = onRoi(scene.ink, roi);
    const recoloured = (colour: readonly number[]) => {
      const answer = scene.clean.slice();
      scene.ink.forEach((value, i) => { if (value) answer.set([...colour, 255], i * 4); });
      return measureLetteringLeft(photo, raster(answer), roi, lettering)!;
    };
    for (const colour of [[60, 60, 60], [150, 150, 150], [40, 70, 200]]) {
      const left = recoloured(colour);
      expect(left.kept, `caption in ${colour.join(',')}`).toBeGreaterThan(0.5 * left.ink);
    }
    // The clean answer still reads clean.
    const clean = measureLetteringLeft(photo, raster(scene.clean), roi, lettering)!;
    expect(clean.kept).toBeLessThanOrEqual(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * clean.ink);
  });

  it('a product line of the ink\'s colour that crosses a letter is lettering only where the letter covers it (review 5, H1)', () => {
    for (const [colour, line, shift] of [[[30, 30, 32], [34, 34, 36], 0], [[30, 30, 32], [62, 62, 64], 30], [COLOURS.red!, [190, 55, 50], 0],
      [COLOURS.red!, [190, 55, 50], 20]] as const) {
      const scene = makeScene(colour, 12, 212, false);
      const roi = roiOf(scene.extent, 30);
      // A 3 px seam (a door gap) down the whole box, through the caption's first letter on the product.
      let column = -1;
      for (let x = PRODUCT.x0 + 40; x < scene.extent.x1 && column < 0; x++) {
        for (let y = scene.extent.y0; y < scene.extent.y1; y++) if (scene.ink[y * W + x]) { column = x + shift; break; }
      }
      const clean = scene.clean.slice(), marked = scene.marked.slice(), seam = new Uint8Array(W * H);
      for (let y = roi.y; y < roi.y + roi.height; y++) for (let x = column; x < column + 3; x++) {
        const i = y * W + x;
        seam[i] = 255;
        clean.set([...line, 255], i * 4);
        if (!scene.ink[i]) marked.set([...line, 255], i * 4);
      }
      const photo = raster(marked), strokes = extractOverlayStrokes(photo, roi);
      if (strokes.status !== 'found') throw new Error('no strokes');
      const lettering = onRoi(scene.ink, roi), own = letteringStrokes(strokes, photo, roi, lettering);
      // The seam off the caption's rows (above, below and between its lines) by more than half a stroke (6 px), and a
      // stroke width (12 px) or more from every letter, is neither the lettering's core nor its soft edge: the detail
      // check holds it, and the answer is not written over it.
      const captionRow = (y: number) => scene.ink.subarray(Math.max(0, y - 6) * W, Math.min(H, y + 7) * W).some(Boolean);
      let far = 0, taken = 0;
      for (let y = roi.y; y < roi.y + roi.height; y++) for (let x = column; x < column + 3; x++) {
        let near = captionRow(y);
        for (let dy = -12; dy <= 12 && !near; dy++) for (let dx = -12; dx <= 12; dx++) if (scene.ink[(y + dy) * W + x + dx]) { near = true; break; }
        if (near) continue;
        far++;
        const at = (y - roi.y) * roi.width + x - roi.x;
        if (own.core[at] || own.mask[at]) taken++;
      }
      expect(far, `seam ${line.join(',')}`).toBeGreaterThan(100);
      expect(taken, `seam ${line.join(',')}`).toBe(0);
      // The letters are still the lettering.
      const letters = lettering.reduce((n, value) => n + (value ? 1 : 0), 0);
      expect(lettering.reduce((n, value, at) => n + (value && own.core[at] ? 1 : 0), 0)).toBeGreaterThan(0.95 * letters);
      // A clean removal that keeps the seam, across the letter too, leaves no lettering.
      const left = measureLetteringLeft(photo, raster(clean), roi, lettering, strokes)!;
      expect(left.kept, `seam ${line.join(',')}`).toBeLessThanOrEqual(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink);
      // An answer that leaves the caption is still read as leaving it.
      const kept = measureLetteringLeft(photo, photo, roi, lettering, strokes)!;
      expect(kept.kept).toBeGreaterThan(0.9 * kept.ink);
    }
  });

  it('on the caption\'s own rows a same-colour line between letters is taken, as main\'s own removal takes it (review 5 residual)', () => {
    for (const [colour, line] of [[[30, 30, 32], [34, 34, 36]], [COLOURS.red!, [190, 55, 50]]] as const) {
      const scene = makeScene(colour, 12, 212, false);
      const roi = roiOf(scene.extent, 30);
      // A 3 px seam down the box in the gap between the first line's first two letters on the product.
      const row = scene.extent.y0 + 30;
      let column = -1;
      for (let x = PRODUCT.x0 + 20, seen = false; x < scene.extent.x1 && column < 0; x++) {
        const ink = scene.ink[row * W + x];
        if (ink) seen = true;
        else if (seen && [0, 1, 2, 3, 4].every(d => !scene.ink[row * W + x + d])) column = x + 1;
      }
      const marked = scene.marked.slice(), seam = new Uint8Array(W * H);
      for (let y = roi.y; y < roi.y + roi.height; y++) for (let x = column; x < column + 3; x++) {
        const i = y * W + x;
        seam[i] = 255;
        if (!scene.ink[i]) marked.set([...line, 255], i * 4);
      }
      const photo = raster(marked), strokes = extractOverlayStrokes(photo, roi);
      if (strokes.status !== 'found') throw new Error('no strokes');
      const own = letteringStrokes(strokes, photo, roi, onRoi(scene.ink, roi));
      // Pinned: between the letters, on their rows, the seam joins the lettering (it cannot be told from a letter the
      // grounding missed there). Every pixel so taken is one the overlay strokes found, which main's own local removal
      // of the strokes writes too: no worse than main.
      let taken = 0, outsideMain = 0;
      for (let y = row - 10; y <= row + 10; y++) for (let x = column; x < column + 3; x++) {
        const at = (y - roi.y) * roi.width + x - roi.x;
        if (scene.ink[y * W + x] || !own.core[at]) continue;
        taken++;
        if (!strokes.mask[y * W + x]) outsideMain++;
      }
      expect(taken, `seam ${line.join(',')}`).toBeGreaterThan(0);
      expect(outsideMain, `seam ${line.join(',')}`).toBe(0);
    }
  });

  it('an answer that redraws part of the caption in grey or another colour still shows that part (review 5, M1)', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8), photo = raster(scene.marked), lettering = onRoi(scene.ink, roi);
    for (const share of [0.15, 0.25, 0.35]) for (const colour of [[60, 60, 60], [150, 150, 150], [40, 70, 200]]) {
      // The first letters (one or more words) redrawn in `colour`, the rest removed.
      const answer = scene.clean.slice(), cut = scene.extent.x0 + share * (scene.extent.x1 - scene.extent.x0);
      scene.ink.forEach((value, i) => { if (value && i % W < cut) answer.set([...colour, 255], i * 4); });
      const left = measureLetteringLeft(photo, raster(answer), roi, lettering)!;
      expect(left.kept, `${share} in ${colour.join(',')}`).toBeGreaterThan(0.5 * share * left.ink);
      expect(left.kept).toBeGreaterThan(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink);
    }
  });

  it('letters the strokes missed where the caption crosses a dark part keep the ink\'s colour cast and are lettering', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8);
    // The caption is translucent: over a dark slot across the product its letters are 50 levels darker, cast unchanged.
    const marked = scene.marked.slice(), slot = new Uint8Array(W * H);
    for (let y = 150; y < 170; y++) for (let x = PRODUCT.x0; x < PRODUCT.x1; x++) {
      const i = y * W + x;
      slot[i] = 255;
      for (let c = 0; c < 3; c++) marked[i * 4 + c] = Math.max(0, marked[i * 4 + c]! - 50);
    }
    const photo = raster(marked), found = extractOverlayStrokes(photo, roi);
    if (found.status !== 'found') throw new Error('no strokes');
    // The strokes miss the darker letters (live: three letters over an open door), and the grounding with them.
    const core = found.core.map((value, i) => slot[i] ? 0 : value), mask = found.mask.map((value, i) => slot[i] ? 0 : value);
    const strokes = { ...found, core, mask };
    const lettering = onRoi(scene.ink.map((value, i) => value && !slot[i] ? 255 : 0), roi);
    const darkInk = onRoi(scene.ink.map((value, i) => value && slot[i] ? 255 : 0), roi);
    const darkCount = darkInk.reduce((n, value) => n + (value ? 1 : 0), 0);
    expect(darkCount).toBeGreaterThan(100);
    // The lettering's own strokes take them back by their colour cast (their level is 50 from the ink's), and not the
    // dark slot around them.
    const own = letteringStrokes(strokes, photo, roi, lettering);
    const taken = darkInk.reduce((n, value, at) => n + (value && own.core[at] ? 1 : 0), 0);
    expect(taken).toBeGreaterThan(0.9 * darkCount);
    const slotOnly = onRoi(slot.map((value, i) => value && !scene.ink[i] ? 255 : 0), roi);
    expect(slotOnly.reduce((n, value, at) => n + (value && own.core[at] ? 1 : 0), 0)).toBe(0);
  });

  it('the drop shadow is read from the photo: the letters at one offset, and a dark product detail beside them is not shadow (review 4, M2)', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8);
    // A dark product detail inside the box, away from the letters, and another just below a letter where its shadow falls.
    const photo = scene.marked.slice();
    for (let y = MARK.y0; y < MARK.y1; y++) for (let x = MARK.x0; x < MARK.x1; x++) photo.set([40, 40, 42, 255], (y * W + x) * 4);
    const below = shadowedDetail(scene);
    below.forEach(i => photo.set([40, 40, 42, 255], i * 4));
    const core = onRoi(scene.ink, roi);
    const shadow = letteringDropShadow(raster(photo), roi, core, 8, 3);
    const shaded = onRoi(Uint8Array.from(scene.shade, (value, i) => value > 0.3 && !scene.ink[i] && !below.includes(i) ? 255 : 0), roi);
    const shadedCount = shaded.reduce((n, value) => n + (value ? 1 : 0), 0);
    // Where the caption's shadow darkens the photo most, the shadow region holds it.
    expect(shaded.reduce((n, value, at) => n + (value && shadow[at] ? 1 : 0), 0)).toBeGreaterThan(0.95 * shadedCount);
    // Neither dark detail is shadow, though one lies inside the shifted letters: the photo shows it far darker.
    for (let y = MARK.y0; y < MARK.y1; y++) for (let x = MARK.x0; x < MARK.x1; x++) expect(shadow[(y - roi.y) * roi.width + x - roi.x]).toBe(0);
    for (const i of below) expect(shadow[(Math.floor(i / W) - roi.y) * roi.width + i % W - roi.x]).toBe(0);
    // Bounded: no larger than the letters' own area.
    expect(shadow.reduce((n, value) => n + (value ? 1 : 0), 0)).toBeLessThan(core.reduce((n, value) => n + (value ? 1 : 0), 0));
  });

  it('a photo whose letters cast no shadow has none, whatever an answer does', () => {
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const roi = roiOf(scene.extent, 8);
    // The letters printed flat: the clean photo with the ink only.
    const flat = scene.clean.slice();
    scene.ink.forEach((value, i) => { if (value) flat.set(scene.marked.subarray(i * 4, i * 4 + 4), i * 4); });
    expect(letteringDropShadow(raster(flat), roi, onRoi(scene.ink, roi), 8, 3).some(Boolean)).toBe(false);
  });
});
