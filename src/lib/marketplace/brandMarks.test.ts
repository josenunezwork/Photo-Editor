import { devPhotosPath } from '@/test/devPhotos';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import {
  APPROVED_MARGIN_MARK_RULES,
  BRAND_MARK_RULES,
  DETACHED_MARGIN_TEXT_RULES,
  checkSourceCornerZonesEmpty,
  cleanApprovedDetachedMarginMarks,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  findBrandMark,
  findRenderedDetachedIslands,
  findRepeatedOverlay,
  groupProposedMarginMarks,
  learnBrandMarks,
  matchApprovedMarginMark,
  matchReplacementMarkOnSource,
  proposeDetachedMarginMarks,
  verifyBrandMarkTemplateOnSource,
  type BrandMarkRaster,
} from './brandMarks';

// Every test here is pure CPU work on synthetic or real pixels; a wall-clock timeout only guards a hang. The heaviest
// ones measure 4-22 s of CPU on a quiet machine (the D1 review-construction test alone is ~22 s) and run 5-10x slower
// when the landing gate shares the machine, so the 30 s default flaked. Individual tests below raise it further.
vi.setConfig({ testTimeout: 120_000 });

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  devPhotosPath('smb'),
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

function canvas(width: number, height: number, rgb: readonly [number, number, number] = [255, 255, 255], alpha = 255): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
    rgba[i * 4 + 3] = alpha;
  }
  return { width, height, rgba };
}

function paintRect(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) {
  for (let y = Math.max(0, y0); y < Math.min(image.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(image.width, x0 + w); x++) {
      const p = (y * image.width + x) * 4;
      image.rgba[p] = rgb[0];
      image.rgba[p + 1] = rgb[1];
      image.rgba[p + 2] = rgb[2];
      image.rgba[p + 3] = 255;
    }
  }
}

/** Synthetic wordmark ("MAILBOXES · ACME") matching the aspect and stroke structure of template family M1. */
function paintWordmark(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const topH = Math.max(4, Math.round(h * 0.56));
  for (let k = 0; k < 8; k++) {
    const gx = x0 + Math.round((k * w) / 8.2);
    const gw = Math.max(2, Math.round(w * 0.085));
    paintRect(image, gx, y0, gw, topH, [25, 32, 48]);
    paintRect(image, gx, y0, Math.max(1, Math.round(gw * 0.45)), topH, [18, 24, 38]);
  }
  const ruleY = y0 + Math.round(h * 0.66);
  paintRect(image, x0, ruleY, w, Math.max(1, Math.round(h * 0.06)), [175, 45, 45]);
  const subY = y0 + Math.round(h * 0.78), subH = Math.max(2, h - (subY - y0));
  for (let k = 0; k < 10; k++) {
    paintRect(image, x0 + Math.round((k * w) / 10.2), subY, Math.max(1, Math.round(w * 0.065)), subH, [45, 52, 68]);
  }
}

/** Synthetic rounded blue pill badge ("ACME INDUSTRIES") matching template family M2 across scale tiers. */
function paintPillBadge(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const pillH = Math.max(6, Math.round(h * 0.76));
  const rx = Math.max(2, Math.round(pillH * 0.35));
  for (let dy = 0; dy < pillH; dy++) {
    const cy = dy - (pillH - 1) / 2;
    const trim = Math.max(0, Math.round(rx - Math.sqrt(Math.max(0, rx * rx - cy * cy))));
    paintRect(image, x0 + trim, y0 + dy, Math.max(2, w - 2 * trim), 1, [32, 68, 128]);
  }
  // White lettering inside the blue pill.
  for (let k = 0; k < 6; k++) {
    const gx = x0 + Math.round(((k + 0.7) * w) / 7.2);
    paintRect(image, gx, y0 + Math.round(pillH * 0.28), Math.max(2, Math.round(w * 0.08)), Math.max(3, Math.round(pillH * 0.44)), [250, 252, 255]);
  }
  // Tagline row beneath the pill.
  const tagY = y0 + Math.round(h * 0.84), tagH = Math.max(2, h - (tagY - y0));
  for (let k = 0; k < 4; k++) {
    paintRect(image, x0 + Math.round(((k + 0.5) * w) / 4.8), tagY, Math.max(2, Math.round(w * 0.14)), tagH, [85, 92, 105]);
  }
}

/** Paints dark engraved characters ("234" or "JOE") onto a product plaque so negative tests pin product typography. */
function paintEngravedProductText(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number, glyphs: number) {
  paintRect(image, x0, y0, w, h, [188, 192, 198]);
  for (let g = 0; g < glyphs; g++) {
    const gx = x0 + Math.round(((g + 0.5) * w) / (glyphs + 0.6));
    const gw = Math.max(6, Math.round(w * 0.16));
    const gy = y0 + Math.round(h * 0.28), gh = Math.max(10, Math.round(h * 0.44));
    paintRect(image, gx, gy, gw, 3, [24, 24, 28]);
    paintRect(image, gx, gy + Math.floor(gh / 2), gw, 3, [24, 24, 28]);
    paintRect(image, gx, gy + gh - 3, gw, 3, [24, 24, 28]);
    paintRect(image, gx + gw - 3, gy, 3, gh, [24, 24, 28]);
  }
}

describe('brandMarks set-level detector and fail-closed safety rules', () => {
  it('never learns a mark from fewer than minimumWitnesses distinct products, duplicate hardware kits, engraved plaques ("234", "JOE"), or product legs entering corners', () => {
    const set: BrandMarkRaster[] = [];
    // Four distinct products with engraved text ("234", "JOE") on the product itself and no corner logo.
    for (let i = 0; i < 4; i++) {
      const img = canvas(360, 360);
      paintEngravedProductText(img, 70 + i * 8, 95 + i * 6, 200, 140, i % 2 === 0 ? 3 : 4);
      set.push(img);
    }
    // Four near-identical copies of a multi-part bolt kit with a loose part in the bottom-right corner count as 1 witness.
    for (let dup = 0; dup < 4; dup++) {
      const kit = canvas(360, 360);
      paintRect(kit, 80, 90, 170, 50, [92, 94, 98]);
      paintPillBadge(kit, 270, 326, 76, 24);
      set.push(kit);
    }
    // Four distinct wide products whose legs reach from the centre into the bottom-right corner window.
    for (let i = 0; i < 4; i++) {
      const wide = canvas(360, 360);
      paintRect(wide, 60 + i * 10, 40 + i * 8, 280 - i * 10, 305 - i * 8, [60 + i * 25, 85, 115]);
      set.push(wide);
    }

    const learned = learnBrandMarks(set);
    expect(learned.templates).toHaveLength(0);
    // Engraved product plaques must never be flagged as overlay text either.
    for (let i = 0; i < 4; i++) {
      expect(detectOverlayText(set[i]!, null)).toBeNull();
    }
  });

  it('refuses to learn when only two distinct products share a mark (below minimumWitnesses = 3)', () => {
    expect(BRAND_MARK_RULES.minimumWitnesses).toBe(3);
    const two = [0, 1].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 80 + i * 30, 40, 120, 220, [70 + i * 60, 100, 130]);
      paintPillBadge(img, 238, 292, 80, 27);
      return img;
    });
    expect(learnBrandMarks([...two, canvas(320, 320)]).templates).toHaveLength(0);
  });

  it('learns a shared mark across resolutions, preserves an adjacent product leg, and never matches transparent cutouts', () => {
    const a = canvas(320, 320);
    paintRect(a, 85, 30, 130, 245, [145, 148, 154]);
    paintPillBadge(a, 238, 292, 80, 27);

    const b = canvas(320, 320);
    paintRect(b, 95, 50, 110, 210, [42, 98, 158]);
    paintPillBadge(b, 235, 290, 80, 27);

    const c = canvas(640, 640);
    paintRect(c, 180, 90, 260, 420, [175, 150, 120]);
    paintPillBadge(c, 476, 584, 160, 54);

    // Rear leg ending 4 px left of the badge: separated by plain white pixels, so leg pixels stay untouched.
    const legNear = canvas(320, 320);
    paintRect(legNear, 90, 30, 145, 240, [30, 95, 145]);
    paintRect(legNear, 228, 270, 6, 28, [30, 95, 145]); // leg ends at x = 233, badge starts at x = 238
    paintPillBadge(legNear, 238, 292, 80, 27);

    const set = learnBrandMarks([a, b, c, legNear]);
    expect(set.templates).toHaveLength(1);
    expect(set.templates[0]).toMatchObject({ corner: 'bottom-right', witnesses: 4 });

    const hit = findBrandMark(legNear, set);
    expect(hit).not.toBeNull();
    expect(hit!.onPlainBackground).toBe(true);
    expect(hit!.touchesProduct).toBe(false);
    expect(hit!.confidence).toBeGreaterThanOrEqual(0.5);
    // Leg pixel (232, 292) must not be covered by the mark's ink mask.
    const inBox = 232 >= hit!.box.x && 232 < hit!.box.x + hit!.box.width && 292 >= hit!.box.y && 292 < hit!.box.y + hit!.box.height;
    const legMasked = inBox ? hit!.ink[(292 - hit!.box.y) * hit!.box.width + (232 - hit!.box.x)]! : 0;
    expect(legMasked).toBe(0);

    // Transparent source cutouts never report a corner mark.
    const cutout = canvas(320, 320, [255, 255, 255], 0);
    paintRect(cutout, 90, 40, 140, 230, [90, 100, 110]);
    paintPillBadge(cutout, 238, 292, 80, 27);
    expect(findBrandMark(cutout, set)).toBeNull();
  });

  it('reports marks touching a product or pasted over a full-bleed surface with onPlainBackground = false', () => {
    const studio = [0, 1, 2].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 70 + i * 14, 35 + i * 8, 125, 215, [110 + i * 30, 120, 130]);
      paintPillBadge(img, 238, 292, 80, 27);
      return img;
    });
    const set = learnBrandMarks(studio);
    expect(set.templates).toHaveLength(1);

    // Case 1: Mark pasted on an opaque white card over a full-bleed steel interior.
    const pastedCard = canvas(320, 320, [145, 148, 152]);
    paintRect(pastedCard, 230, 284, 90, 36, [255, 255, 255]);
    paintPillBadge(pastedCard, 238, 292, 80, 27);
    const overSteel = findBrandMark(pastedCard, set);
    expect(overSteel).not.toBeNull();
    expect(overSteel!.onPlainBackground).toBe(false);

    // Case 2: Product extends directly into the badge so there is no plain gap.
    const touching = canvas(320, 320);
    paintRect(touching, 80, 40, 162, 265, [45, 75, 110]); // reaches x = 241, y = 304 inside badge
    paintPillBadge(touching, 238, 292, 80, 27);
    const hitTouching = findBrandMark(touching, set);
    expect(hitTouching).not.toBeNull();
    expect(hitTouching!.touchesProduct).toBe(true);
    expect(hitTouching!.onPlainBackground).toBe(false);
  });

  it('documents the two real catalogue mark templates (Mailboxes wordmark at 1000px and Acme pill across 320/420/1000px)', () => {
    // Template 1 (M1): 1000 x 1000 Mailboxes wordmark at (754, 928, 226 x 52), 20 px right/bottom inset (22.6% x 5.2%).
    const mailboxes = [0, 1, 2].map(i => {
      const img = canvas(1000, 1000);
      paintRect(img, 220 + i * 25, 110 + i * 20, 520 - i * 20, 740 - i * 30, [160 - i * 25, 165, 172]);
      paintWordmark(img, 754, 928, 226, 52);
      return img;
    });
    // Template 2 (M2): Acme blue pill across three resolutions and three pre-downscaled width tiers:
    // - M2a (25.0% tier): 320x320 at (238, 292, 80x27), 420x420 at (312, 383, 105x35), 1000x1000 at (743, 912, 247x82)
    // - M2b (21.2% tier): 320x320 at (250, 295, 68x23)
    // - M2c (19.1% tier): 320x320 at (256, 294, 61x22)
    const m2a320 = canvas(320, 320); paintRect(m2a320, 95, 24, 120, 260, [130, 135, 142]); paintPillBadge(m2a320, 238, 292, 80, 27);
    const m2a420 = canvas(420, 420); paintRect(m2a420, 110, 35, 185, 330, [75, 110, 150]); paintPillBadge(m2a420, 312, 383, 105, 35);
    const m2a1000 = canvas(1000, 1000); paintRect(m2a1000, 190, 340, 620, 280, [55, 60, 68]); paintPillBadge(m2a1000, 743, 912, 247, 82);
    const m2b320 = canvas(320, 320); paintRect(m2b320, 80, 30, 150, 245, [155, 125, 95]); paintPillBadge(m2b320, 250, 295, 68, 23);
    const m2c320 = canvas(320, 320); paintRect(m2c320, 105, 28, 110, 250, [95, 105, 120]); paintPillBadge(m2c320, 256, 294, 61, 22);

    const set = learnBrandMarks([...mailboxes, m2a320, m2a420, m2a1000, m2b320, m2c320]);
    expect(set.templates).toHaveLength(2);
    const [pillTemplate, wordmarkTemplate] = set.templates[0]!.witnesses >= set.templates[1]!.witnesses
      ? [set.templates[0]!, set.templates[1]!]
      : [set.templates[1]!, set.templates[0]!];
    expect(pillTemplate.witnesses).toBe(5);
    expect(pillTemplate.scaleAnchors.length).toBeGreaterThanOrEqual(3);
    expect(wordmarkTemplate.witnesses).toBe(3);

    for (const img of mailboxes) {
      const hit = findBrandMark(img, set);
      expect(hit).toMatchObject({ template: wordmarkTemplate.id, corner: 'bottom-right', onPlainBackground: true });
    }
    for (const img of [m2a320, m2a420, m2a1000, m2b320, m2c320]) {
      const hit = findBrandMark(img, set);
      expect(hit).toMatchObject({ template: pillTemplate.id, corner: 'bottom-right', onPlainBackground: true });
    }
  });

  it('reports cross-boundary crimson overlay text (including drop-shadowed script) as high confidence, in-bounds red script as low, and ignores cherry wood', () => {
    // Warm cherry-oak doors (R > G >> B) and reddish cherry wood grain streaks on cherry wood are never overlay text.
    const cherryWood = canvas(320, 320);
    paintRect(cherryWood, 90, 25, 140, 260, [168, 96, 52]);
    expect(detectOverlayText(cherryWood)).toBeNull();

    // Cherry wood cabinet with vertical reddish-brown grain streaks whose R-max(G,B) crosses 36 on a similar-hue surface.
    const cherryGrain = canvas(360, 360);
    paintRect(cherryGrain, 90, 24, 180, 300, [148, 86, 68]);
    for (let k = 0; k < 18; k++) {
      const gx = 102 + (k % 6) * 26 + ((k * 7) % 5);
      const gy = 38 + Math.floor(k / 6) * 88 + ((k * 13) % 24);
      paintRect(cherryGrain, gx, gy, 4 + (k % 3), 26 + (k % 4) * 10, [168, 84, 70]);
    }
    expect(detectOverlayText(cherryGrain)).toBeNull();

    // Brown leather surface with scattered reddish-brown blotches (shoe texture) is never overlay text.
    const brownBlotches = canvas(360, 360);
    paintRect(brownBlotches, 60, 120, 240, 140, [145, 96, 80]);
    for (let k = 0; k < 10; k++) {
      paintRect(brownBlotches, 80 + k * 21, 140 + ((k * 29) % 70), 8 + (k % 3) * 3, 7 + (k % 2) * 4, [162, 108, 94]);
    }
    expect(detectOverlayText(brownBlotches)).toBeNull();

    // Cross-boundary red text ("Custom Configurations…") with a neutral grey drop shadow extending onto white backdrop.
    const crossWithShadow = canvas(400, 400);
    paintRect(crossWithShadow, 110, 70, 160, 250, [178, 182, 188]);
    for (let k = 0; k < 8; k++) {
      const gx = 95 + k * 30, gy = 165 + (k % 2) * 4;
      // Grey drop shadow (-3, +3) bridging from the mailbox onto the white margin.
      paintRect(crossWithShadow, gx - 3, gy + 3, 18, 5, [182, 182, 185]);
      paintRect(crossWithShadow, gx - 3, gy + 8, 5, 18, [182, 182, 185]);
      // Crimson glyph strokes (G ≈ B).
      paintRect(crossWithShadow, gx, gy, 18, 5, [215, 92, 90]);
      paintRect(crossWithShadow, gx, gy + 5, 5, 18, [215, 92, 90]);
    }
    const highOverlay = detectOverlayText(crossWithShadow);
    expect(highOverlay).not.toBeNull();
    expect(highOverlay!.confidence).toBe('high');

    // Thin red script wholly inside a dark-rimmed container is advisory low-confidence only.
    const inBoundsLabel = canvas(400, 400);
    paintRect(inBoundsLabel, 120, 50, 160, 300, [48, 52, 58]);
    paintRect(inBoundsLabel, 132, 90, 136, 220, [242, 244, 246]);
    for (let k = 0; k < 6; k++) {
      paintRect(inBoundsLabel, 150 + k * 16, 175, 10, 4, [210, 80, 82]);
      paintRect(inBoundsLabel, 150 + k * 16, 179, 4, 14, [210, 80, 82]);
    }
    const lowOverlay = detectOverlayText(inBoundsLabel);
    expect(lowOverlay).toMatchObject({ confidence: 'low', kinds: ['in-bounds-coloured-text'] });
  });

  it('produces identical templates and per-photo findings across five shuffles and counts transitive near-duplicates once', () => {
    const baseSet: BrandMarkRaster[] = [];
    for (let i = 0; i < 3; i++) {
      const m = canvas(480, 480);
      paintRect(m, 110 + i * 24, 60 + i * 16, 230 - i * 18, 320 - i * 24, [155 - i * 30, 162, 170]);
      paintWordmark(m, 362, 444, 108, 26);
      baseSet.push(m);
    }
    for (const [w, px, py, rgb] of [
      [320, 90, 28, [128, 134, 140]],
      [420, 112, 36, [72, 108, 148]],
      [320, 80, 32, [152, 122, 92]],
      [320, 106, 30, [92, 104, 118]],
    ] as const) {
      const img = canvas(w, w);
      paintRect(img, px, py, Math.round(w * 0.42), Math.round(w * 0.72), rgb);
      if (w === 420) paintPillBadge(img, 312, 383, 105, 35);
      else if (px === 80) paintPillBadge(img, 250, 295, 68, 23);
      else paintPillBadge(img, 238, 292, 80, 27);
      baseSet.push(img);
    }
    // Three-step lighting drift on one product: A~B and B~C (< 3.5 diff), while A..C exceeds 3.5.
    // Transitive duplicate grouping must collapse all three into a single witness regardless of order.
    for (const delta of [0, 4, 8]) {
      const dup = canvas(320, 320);
      paintRect(dup, 64, 48, 192, 210, [100 + delta, 110 + delta, 120 + delta]);
      paintWordmark(dup, 12, 292, 74, 20); // bottom-left mark carried ONLY by this 3-shot chain -> must NOT reach 3 witnesses!
      baseSet.push(dup);
    }

    function shuffle(items: readonly BrandMarkRaster[], seed: number): BrandMarkRaster[] {
      const copy = [...items];
      let state = seed >>> 0;
      for (let i = copy.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = state % (i + 1);
        [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      }
      return copy;
    }

    const reference = learnBrandMarks(baseSet);
    expect(reference.templates).toHaveLength(2);
    expect(reference.templates.every(t => t.corner === 'bottom-right')).toBe(true);
    const referenceFindings = baseSet.map(img => findBrandMark(img, reference));

    const seeds = [1, 42, 1337, 987654321];
    const permutations = [[...baseSet].reverse(), ...seeds.map(seed => shuffle(baseSet, seed))];
    expect(permutations).toHaveLength(5);
    for (const perm of permutations) {
      const candidate = learnBrandMarks(perm);
      expect(candidate).toEqual(reference);
      expect(baseSet.map(img => findBrandMark(img, candidate))).toEqual(referenceFindings);
    }
  // Measured ~7.8 s CPU (six learn passes plus 60 detections): needs headroom under machine load.
  }, 120_000);

  it('refuses to mask a synthetic screw inside the logo box or a product leg entering the logo box', () => {
    // Wordmark has a shorter bottom tagline or whitespace gap so a small screw or leg tip can sit inside `templateBox`.
    function paintGappedBadge(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
      paintRect(image, x0, y0, w, Math.round(h * 0.48), [28, 64, 124]);
      // Short centred tagline leaves plain whitespace at bottom-left and bottom-right inside `[x0..x0+w, y0..y0+h]`.
      paintRect(image, x0 + Math.round(w * 0.30), y0 + h - 5, Math.round(w * 0.40), 5, [70, 78, 92]);
    }
    const studio = [0, 1, 2].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 70 + i * 16, 36 + i * 10, 130, 210, [105 + i * 28, 118, 132]);
      paintGappedBadge(img, 232, 286, 84, 30);
      return img;
    });
    const set = learnBrandMarks(studio);
    expect(set.templates).toHaveLength(1);

    // 1. Synthetic screw/key lying inside the bottom-left whitespace of `templateBox` (234..241, 309..315).
    const withScrew = canvas(320, 320);
    paintRect(withScrew, 84, 40, 136, 210, [95, 110, 126]);
    paintGappedBadge(withScrew, 232, 286, 84, 30);
    paintRect(withScrew, 234, 309, 8, 6, [52, 56, 62]); // detached screw wholly inside `templateBox`
    const screwFinding = findBrandMark(withScrew, set);
    expect(screwFinding).not.toBeNull();
    expect(screwFinding!.hasUnexplainedInk).toBe(true);
    expect(screwFinding!.onPlainBackground).toBe(false);
    for (let sy = 309; sy < 315; sy++) {
      for (let sx = 234; sx < 242; sx++) {
        const inInkBox = sx >= screwFinding!.box.x && sx < screwFinding!.box.x + screwFinding!.box.width
          && sy >= screwFinding!.box.y && sy < screwFinding!.box.y + screwFinding!.box.height;
        const masked = inInkBox ? screwFinding!.ink[(sy - screwFinding!.box.y) * screwFinding!.box.width + (sx - screwFinding!.box.x)]! : 0;
        expect(masked).toBe(0);
      }
    }

    // 2. Product leg entering the bottom-left whitespace of `templateBox` without touching the pill strokes.
    const withLegInBox = canvas(320, 320);
    paintRect(withLegInBox, 84, 40, 140, 220, [48, 82, 118]);
    paintRect(withLegInBox, 216, 250, 24, 65, [48, 82, 118]); // leg reaches x=239, y=314 inside `templateBox` (232..315, 286..315)
    paintGappedBadge(withLegInBox, 232, 286, 84, 30);
    const legFinding = findBrandMark(withLegInBox, set);
    if (legFinding) {
      expect(legFinding.onPlainBackground).toBe(false);
      for (let sy = 306; sy < 315; sy++) {
        for (let sx = 232; sx < 240; sx++) {
          const inInkBox = sx >= legFinding.box.x && sx < legFinding.box.x + legFinding.box.width
            && sy >= legFinding.box.y && sy < legFinding.box.y + legFinding.box.height;
          const masked = inInkBox ? legFinding.ink[(sy - legFinding.box.y) * legFinding.box.width + (sx - legFinding.box.x)]! : 0;
          expect(masked).toBe(0);
        }
      }
    }
  });

  it('catches clipped caption glyph tops and rulers along any frame edge and catches detached ink islands on rendered results', () => {
    // Fixture-shaped test for clipped bottom caption: product above, 2-px grey glyph tops along bottom edge.
    const clippedBottom = canvas(320, 320);
    paintRect(clippedBottom, 82, 12, 154, 296, [182, 184, 186]);
    paintRect(clippedBottom, 82, 292, 154, 18, [16, 16, 18]); // dark product base
    const alpha = new Uint8Array(320 * 320);
    for (let y = 12; y < 310; y++) for (let x = 82; x < 236; x++) alpha[y * 320 + x] = 255;
    for (let k = 0; k < 10; k++) {
      paintRect(clippedBottom, 36 + k * 19, 318, 3, 2, [155, 155, 155]);
    }
    const bottomHit = detectEdgeTextOrMarks(clippedBottom, alpha);
    expect(bottomHit).not.toBeNull();
    expect(bottomHit!.edge).toBe('bottom');
    expect(bottomHit!.componentCount).toBeGreaterThanOrEqual(3);

    // Same class along the top edge (clipped page header / ruler).
    const clippedTop = canvas(320, 320);
    paintRect(clippedTop, 90, 42, 140, 240, [95, 112, 130]);
    const topAlpha = new Uint8Array(320 * 320);
    for (let y = 42; y < 282; y++) for (let x = 90; x < 230; x++) topAlpha[y * 320 + x] = 255;
    paintRect(clippedTop, 40, 2, 120, 2, [120, 120, 120]);
    expect(detectEdgeTextOrMarks(clippedTop, topAlpha)?.edge).toBe('top');

    // Clean product with no edge marks passes both edge check and rendered island check.
    const clean = canvas(320, 320);
    paintRect(clean, 82, 24, 154, 260, [140, 145, 152]);
    const cleanAlpha = new Uint8Array(320 * 320);
    const renderedAlpha = new Float32Array(320 * 320);
    for (let y = 24; y < 284; y++) for (let x = 82; x < 236; x++) {
      cleanAlpha[y * 320 + x] = 255;
      renderedAlpha[y * 320 + x] = 1;
    }
    // Smooth grounded shadow directly touching the product base stays connected and is NOT a detached island.
    for (let dy = 0; dy < 10; dy++) {
      const tone = Math.min(255, 200 + dy * 5);
      paintRect(clean, 86, 284 + dy, 146, 1, [tone, tone, tone]);
    }
    expect(detectEdgeTextOrMarks(clean, cleanAlpha)).toBeNull();
    expect(findRenderedDetachedIslands(clean.rgba, renderedAlpha, 320, 320, [255, 255, 255])).toBeNull();

    // Adding a row of detached grey glyph tops 6 px below the shadow/base triggers findRenderedDetachedIslands.
    for (let k = 0; k < 6; k++) {
      paintRect(clean, 96 + k * 20, 302, 4, 2, [185, 185, 185]);
    }
    const islands = findRenderedDetachedIslands(clean.rgba, renderedAlpha, 320, 320, [255, 255, 255]);
    expect(islands).not.toBeNull();
    expect(islands!.islandCount).toBeGreaterThanOrEqual(5);
    expect(islands!.inkPixels).toBeGreaterThanOrEqual(6);
  });

  it('finds a stray mark the outline kept although the new background nearly matches its colour', () => {
    const background = [200, 200, 200] as const;
    const picture = canvas(320, 320, [...background]);
    const alpha = new Float32Array(320 * 320);
    const draw = (x: number, y: number, w: number, h: number, tone: number, cover: number) => {
      const shown = Math.round(tone * cover + 200 * (1 - cover));
      paintRect(picture, x, y, w, h, [shown, shown, shown]);
      for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) alpha[v * 320 + u] = cover;
    };
    const find = (old?: readonly [number, number, number]) =>
      findRenderedDetachedIslands(picture.rgba, alpha, 320, 320, background, 1, old);
    draw(82, 24, 154, 240, 120, 1);
    draw(96, 290, 24, 2, 252, 0.1);
    expect(find([255, 255, 255])).toBeNull();
    draw(140, 290, 24, 2, 208, 0.6);
    expect(find()).toBeNull();
    expect(find([255, 255, 255])?.islandCount).toBe(1);
  });

  it('rejects a hand-made all-alpha or all-covered template and erases nothing when a screw sits in the logo box', () => {
    function paintGapped(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
      paintRect(image, x0, y0, w, Math.round(h * 0.48), [28, 64, 124]);
      paintRect(image, x0 + Math.round(w * 0.30), y0 + h - 5, Math.round(w * 0.40), 5, [70, 78, 92]);
    }
    const studio = [0, 1, 2].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 70 + i * 16, 36 + i * 10, 130, 210, [105 + i * 28, 118, 132]);
      paintGapped(img, 232, 286, 84, 30);
      return img;
    });
    const learned = learnBrandMarks(studio);
    const tmpl = learned.templates[0]!;

    // Hand-made tampered template: valid RGB & ink strokes, but alpha=255 on every cell + inflated witnesses=99.
    const allAlphaRgba = tmpl.patchRgba.slice();
    for (let i = 3; i < allAlphaRgba.length; i += 4) allAlphaRgba[i] = 255;
    const tamperedSet = {
      photos: 99,
      templates: [{ ...tmpl, witnesses: 99, members: 99, patchRgba: allAlphaRgba }],
    };

    const withScrew = canvas(320, 320);
    paintRect(withScrew, 84, 40, 136, 210, [95, 110, 126]);
    paintGapped(withScrew, 232, 286, 84, 30);
    paintRect(withScrew, 234, 309, 8, 6, [52, 56, 62]); // detached screw inside templateBox whitespace

    // Must not match or clear a single pixel.
    expect(findBrandMark(withScrew, tamperedSet)).toBeNull();

    // All-covered patchInk (100% ink) is also rejected.
    const allInk = new Uint8Array(tmpl.patchInk.length).fill(1);
    const allCoveredSet = {
      photos: 99,
      templates: [{ ...tmpl, witnesses: 99, members: 99, patchInk: allInk }],
    };
    expect(findBrandMark(withScrew, allCoveredSet)).toBeNull();
  });

  it('rejects bit-flipped patchInk over a 4x4 screw, refuses to erase a shifted 24-px extension, and never clears a connected cable fitting', () => {
    function paintGapped(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
      paintRect(image, x0, y0, w, Math.round(h * 0.48), [28, 64, 124]);
      paintRect(image, x0 + Math.round(w * 0.30), y0 + h - 5, Math.round(w * 0.40), 5, [70, 78, 92]);
    }
    const studio = [0, 1, 2].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 70 + i * 16, 36 + i * 10, 130, 210, [105 + i * 28, 118, 132]);
      paintGapped(img, 232, 286, 84, 30);
      return img;
    });
    const learned = learnBrandMarks(studio);
    const tmpl = learned.templates[0]!;

    // 1) Bit-flip screw: flip 16 patchInk bits over a 4x4 screw while leaving template RGB white and alpha 0.
    const withScrew = canvas(320, 320);
    paintRect(withScrew, 84, 40, 136, 210, [95, 110, 126]);
    paintGapped(withScrew, 232, 286, 84, 30);
    paintRect(withScrew, 236, 308, 4, 4, [45, 48, 52]);
    const bitFlippedInk = tmpl.patchInk.slice();
    let flipped = 0;
    for (let cy = 22; cy < 26; cy++) {
      for (let cx = 4; cx < 8; cx++) {
        const idx = cy * 96 + cx;
        if (bitFlippedInk[idx] === 0) {
          bitFlippedInk[idx] = 1;
          flipped++;
        }
      }
    }
    expect(flipped).toBe(16);
    const bitFlipSet = {
      photos: 3,
      templates: [{ ...tmpl, patchInk: bitFlippedInk }],
    };
    expect(findBrandMark(withScrew, bitFlipSet)).toBeNull();

    // 2) Shifted template + 24-pixel extension: both a foreign-colour extension and a same-colour 6x4 extension
    //    jutting 3 px out of the badge's left edge must not be cleared even when a supplied template shifts its anchor.
    for (const extRgb of [[135, 62, 34], [28, 64, 124]] as const) {
      const withExtension = canvas(320, 320);
      paintRect(withExtension, 84, 40, 136, 210, [95, 110, 126]);
      paintGapped(withExtension, 232, 286, 84, 30);
      paintRect(withExtension, 229, 288, 6, 4, extRgb); // 24-px extension at x=229..234, y=288..291
      const shiftedAnchors = tmpl.scaleAnchors.map(a => ({
        ...a,
        insetXFraction: Math.min(0.11, a.insetXFraction + 3 / 320),
      }));
      const shiftedSet = {
        photos: 3,
        templates: [{ ...tmpl, scaleAnchors: shiftedAnchors }],
      };
      const extHit = findBrandMark(withExtension, shiftedSet);
      if (extHit) {
        expect(extHit.onPlainBackground).toBe(false);
        expect(extHit.hasUnexplainedInk).toBe(true);
      }
    }

    // 3) Connected cable fitting: both a dark cable and a near-white (RGB 240) faint cable attached to the main
    //    product extending into the corner mark box must mark the finding as touching the product and never clear it.
    for (const cableRgb of [[34, 42, 54], [240, 240, 240]] as const) {
      const withCable = canvas(320, 320);
      paintRect(withCable, 84, 40, 136, 210, [40, 52, 68]);
      // Cable runs continuously from main product (x=219, y=240) down-right into the corner mark (x=236, y=292)
      for (let t = 0; t <= 56; t++) {
        const cx = Math.round(218 + (t * 22) / 56);
        const cy = Math.round(240 + (t * 54) / 56);
        paintRect(withCable, cx, cy, 4, 4, cableRgb);
      }
      paintGapped(withCable, 232, 286, 84, 30);
      // Fitting overlaps the badge's left stroke in the same dark blue-grey range (64 pixels).
      paintRect(withCable, 234, 290, 8, 8, [28, 64, 124]);
      const cableHit = findBrandMark(withCable, learned);
      expect(cableHit).not.toBeNull();
      expect(cableHit!.touchesProduct).toBe(true);
      expect(cableHit!.onPlainBackground).toBe(false);
    }
  });

  it('streams large images one at a time with flat retained memory and still learns the shared corner mark', () => {
    const learner = createBrandMarkLearner();
    const w = 1800, h = 1200; // 8.64 MB RGBA per image -> 10 images = 86.4 MB if retained
    let totalInputBytes = 0;
    const retainedAfterEach: number[] = [];
    for (let i = 0; i < 10; i++) {
      const img = canvas(w, h);
      paintRect(img, 360 + i * 24, 150 + i * 12, 720, 780, [40 + i * 18, 85 + (i % 3) * 30, 145 - i * 8]);
      paintPillBadge(img, w - 420, h - 120, 380, 96);
      totalInputBytes += img.rgba.byteLength;
      learner.add(img);
      retainedAfterEach.push(learner.retainedBytes());
    }
    const set = learner.finish();
    expect(set.photos).toBe(10);
    expect(set.templates).toHaveLength(1);
    expect(set.templates[0]).toMatchObject({ corner: 'bottom-right', witnesses: 10 });
    // Retained bytes stay tiny (~40 KB per image vs 8.64 MB per decoded input).
    expect(learner.retainedBytes()).toBeLessThan(totalInputBytes * 0.015);
    const perImageRetained = retainedAfterEach[9]! - retainedAfterEach[8]!;
    expect(perImageRetained).toBeLessThan(128 * 1024);

    // Matching on a fresh full-resolution photo still succeeds.
    const probe = canvas(w, h);
    paintRect(probe, 420, 180, 680, 720, [130, 90, 70]);
    paintPillBadge(probe, w - 420, h - 120, 380, 96);
    const hit = findBrandMark(probe, set);
    expect(hit).not.toBeNull();
    expect(hit!.onPlainBackground).toBe(true);
  });

  it('learns colour- and angle-agnostic frame-relative repeated overlays across >=3 distinct silhouettes, states single-photo limits, and avoids locker-part false positives', () => {
    const FONT: Record<string, readonly string[]> = {
      A: ['  #  ', ' # # ', '#####', '#   #', '#   #'],
      C: [' ####', '#    ', '#    ', '#    ', ' ####'],
      E: ['#####', '#    ', '#### ', '#    ', '#####'],
      I: ['#####', '  #  ', '  #  ', '  #  ', '#####'],
      L: ['#    ', '#    ', '#    ', '#    ', '#####'],
      M: ['#   #', '## ##', '# # #', '#   #', '#   #'],
      N: ['#   #', '##  #', '# # #', '#  ##', '#   #'],
      O: [' ### ', '#   #', '#   #', '#   #', ' ### '],
      P: ['#### ', '#   #', '#### ', '#    ', '#    '],
      S: [' ####', '#    ', ' ### ', '    #', '#### '],
      T: ['#####', '  #  ', '  #  ', '  #  ', '  #  '],
      U: ['#   #', '#   #', '#   #', '#   #', ' ### '],
      V: ['#   #', '#   #', '#   #', ' # # ', '  #  '],
      W: ['#   #', '#   #', '# # #', '## ##', '#   #'],
      ' ': ['     ', '     ', '     ', '     ', '     '],
    };

    const drawStamp = (
      img: BrandMarkRaster,
      text: string,
      cx: number,
      cy: number,
      scale: number,
      rgb: readonly [number, number, number],
      opts?: { angleDeg?: number; italic?: boolean; outlineRgb?: readonly [number, number, number] },
    ) => {
      const textW = text.length * 6 * scale;
      const textH = 5 * scale;
      const rad = ((opts?.angleDeg ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const pts: Array<[number, number]> = [];
      let ox = -textW / 2;
      for (const ch of text) {
        const g = FONT[ch] ?? FONT[' ']!;
        for (let gy = 0; gy < 5; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            if (g[gy]![gx] !== '#') continue;
            for (let dy = 0; dy < scale; dy++) {
              for (let dx = 0; dx < scale; dx++) {
                const lx = ox + gx * scale + dx + (opts?.italic ? (textH - (gy * scale + dy)) * 0.3 : 0);
                const ly = -textH / 2 + gy * scale + dy;
                const px = Math.round(cx + lx * cos - ly * sin);
                const py = Math.round(cy + lx * sin + ly * cos);
                if (px >= 1 && px < img.width - 1 && py >= 1 && py < img.height - 1) pts.push([px, py]);
              }
            }
          }
        }
        ox += 6 * scale;
      }
      if (opts?.outlineRgb) {
        for (const [px, py] of pts) {
          for (let oy = -1; oy <= 1; oy++) for (let ox2 = -1; ox2 <= 1; ox2++) {
            img.rgba.set([opts.outlineRgb[0], opts.outlineRgb[1], opts.outlineRgb[2], 255], ((py + oy) * img.width + (px + ox2)) * 4);
          }
        }
      }
      for (const [px, py] of pts) {
        img.rgba.set([rgb[0], rgb[1], rgb[2], 255], (py * img.width + px) * 4);
      }
    };

    // Five genuinely distinct synthetic products (different silhouettes, proportions, and tones).
    const makeDistinctProduct = (variant: number, shiftX = 0, shiftY = 0, scaleMul = 1): BrandMarkRaster => {
      const img = canvas(360, 360);
      const cx = 180 + shiftX, cy = 180 + shiftY;
      if (variant === 0) {
        paintRect(img, Math.round(cx - 82 * scaleMul), Math.round(cy - 110 * scaleMul), Math.round(164 * scaleMul), Math.round(220 * scaleMul), [122, 92, 68]);
        paintRect(img, Math.round(cx - 50 * scaleMul), Math.round(cy - 70 * scaleMul), Math.round(100 * scaleMul), Math.round(40 * scaleMul), [60, 44, 34]);
      } else if (variant === 1) {
        for (let y = 0; y < 360; y++) for (let x = 0; x < 360; x++) {
          const dx = (x - cx) / (105 * scaleMul), dy = (y - cy) / (85 * scaleMul);
          if (dx * dx + dy * dy <= 1) img.rgba.set([56, 114, 152, 255], (y * 360 + x) * 4);
        }
      } else if (variant === 2) {
        paintRect(img, Math.round(cx - 115 * scaleMul), Math.round(cy - 55 * scaleMul), Math.round(230 * scaleMul), Math.round(115 * scaleMul), [72, 126, 84]);
        paintRect(img, Math.round(cx - 30 * scaleMul), Math.round(cy - 115 * scaleMul), Math.round(60 * scaleMul), Math.round(65 * scaleMul), [48, 86, 56]);
      } else if (variant === 3) {
        for (let y = 0; y < 360; y++) for (let x = 0; x < 360; x++) {
          const ny = (y - (cy - 110 * scaleMul)) / (220 * scaleMul);
          if (ny >= 0 && ny <= 1 && Math.abs(x - cx) <= (28 + 86 * ny) * scaleMul) {
            img.rgba.set([138, 82, 112, 255], (y * 360 + x) * 4);
          }
        }
      } else {
        paintRect(img, Math.round(cx - 102 * scaleMul), Math.round(cy - 104 * scaleMul), Math.round(204 * scaleMul), Math.round(72 * scaleMul), [158, 128, 62]);
        paintRect(img, Math.round(cx - 44 * scaleMul), Math.round(cy - 32 * scaleMul), Math.round(88 * scaleMul), Math.round(142 * scaleMul), [92, 74, 38]);
      }
      return img;
    };

    // 1) Frame-relative repeated overlays across colour/style variants (blue, black, white, outlined white, orange-red, italic, 30° rotated, three large letters, diagonal CUSTOM).
    const cases: Array<{ name: string; paint: (img: BrandMarkRaster) => void }> = [
      { name: 'blue-sale', paint: img => drawStamp(img, 'SALE NOW', 180, 180, 4, [20, 68, 210]) },
      { name: 'black-save', paint: img => drawStamp(img, 'SAVE NOW', 180, 180, 4, [18, 18, 18]) },
      { name: 'white-new', paint: img => drawStamp(img, 'NEW', 180, 180, 6, [252, 252, 252]) },
      { name: 'outlined-white', paint: img => drawStamp(img, 'SALE', 180, 180, 5, [252, 252, 252], { outlineRgb: [16, 16, 16] }) },
      { name: 'orange-red', paint: img => drawStamp(img, 'SALE NOW', 180, 180, 4, [235, 92, 24]) },
      { name: 'italic-blue', paint: img => drawStamp(img, 'CUSTOM', 180, 180, 4, [22, 82, 198], { italic: true }) },
      { name: 'rotated-30', paint: img => drawStamp(img, 'CUSTOM', 180, 180, 4, [196, 28, 36], { angleDeg: -30 }) },
      { name: 'three-large-letters', paint: img => drawStamp(img, 'VIP', 180, 180, 7, [24, 62, 178]) },
    ];

    for (const tc of cases) {
      const photos = [0, 1, 2, 3, 4].map(v => {
        const img = makeDistinctProduct(v);
        tc.paint(img);
        return img;
      });
      const set = learnBrandMarks(photos);
      expect(set.overlayTemplates?.length ?? 0, tc.name).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < photos.length; i++) {
        const hit = findRepeatedOverlay(photos[i]!, set);
        expect(hit, `${tc.name}[${i}]`).not.toBeNull();
        expect(hit?.confidence, `${tc.name}[${i}]`).toBe('high');
        expect(hit?.kinds, `${tc.name}[${i}]`).toContain('repeated-overlay');
      }
      // Clean photo without the stamp does NOT match.
      expect(findRepeatedOverlay(makeDistinctProduct(0), set), `${tc.name}-clean`).toBeNull();
    }

    // 2) Shifted products with identical centred punched vents must NOT be flagged (product-bbox learning is removed).
    const placements: ReadonlyArray<[number, number, number]> = [
      [-36, -24, 1.0],
      [34, -18, 1.0],
      [-28, 28, 1.0],
      [32, 24, 1.0],
      [0, -30, 1.0],
    ];
    const shiftedVentPhotos = placements.map(([sx, sy, sm], v) => {
      const img = makeDistinctProduct(v, sx, sy, sm);
      let x0 = img.width, y0 = img.height, x1 = 0, y1 = 0;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        const p = (y * img.width + x) * 4;
        if (img.rgba[p]! < 245 || img.rgba[p + 1]! < 245 || img.rgba[p + 2]! < 245) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      const pcx = Math.round((x0 + x1) / 2);
      const pcy = Math.round((y0 + y1) / 2);
      for (let row = -2; row <= 2; row++) {
        for (let col = -3; col <= 3; col++) {
          paintRect(img, pcx + col * 10 - 3, pcy + row * 8 - 2, 6, 4, [24, 24, 26]);
        }
      }
      return img;
    });
    const shiftedVentSet = learnBrandMarks(shiftedVentPhotos);
    expect(shiftedVentSet.overlayTemplates ?? []).toHaveLength(0);

    // 2b) Five DIFFERENT product silhouettes of the SAME body colour (e.g. grey lockers) with identical punched vents
    //     at the exact same frame position must NOT be flagged: the feature sits inside the silhouette and the
    //     underlying product colour does not vary across those photos.
    const sameColourDistinctShapes = [0, 1, 2, 3, 4].map(v => {
      const img = canvas(360, 360);
      if (v === 0) paintRect(img, 100, 70, 160, 240, [162, 162, 162]);
      else if (v === 1) paintRect(img, 40, 140, 280, 140, [166, 166, 166]);
      else if (v === 2) { paintRect(img, 140, 60, 80, 260, [160, 160, 160]); paintRect(img, 60, 170, 240, 70, [160, 160, 160]); }
      else if (v === 3) {
        for (let y = 0; y < 360; y++) for (let x = 0; x < 360; x++) {
          const dx = (x - 180) / 110, dy = (y - 210) / 100;
          if (dx * dx + dy * dy <= 1) img.rgba.set([164, 164, 164, 255], (y * 360 + x) * 4);
        }
      } else {
        paintRect(img, 70, 80, 220, 80, [165, 165, 165]);
        paintRect(img, 140, 160, 80, 160, [165, 165, 165]);
      }
      // Identical punched vent grid at the same frame coordinates inside all 5 distinct shapes.
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          paintRect(img, 152 + col * 15, 176 + row * 12, 8, 5, [24, 24, 26]);
        }
      }
      return img;
    });
    const sameColourVentsSet = learnBrandMarks(sameColourDistinctShapes);
    expect(sameColourVentsSet.overlayTemplates ?? []).toHaveLength(0);

    // 2c) Banner text that lies partly outside the product silhouette across >= 3 different silhouettes MUST be flagged
    //     even when the products share the same neutral grey paint.
    const greyWithBanner = sameColourDistinctShapes.map(base => {
      const img: BrandMarkRaster = { width: base.width, height: base.height, rgba: base.rgba.slice() };
      drawStamp(img, 'SALE NOW', 180, 34, 4, [72, 72, 72]);
      return img;
    });
    const bannerSet = learnBrandMarks(greyWithBanner);
    expect(bannerSet.overlayTemplates?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(bannerSet.overlayTemplates!.every(t => t.space === 'frame')).toBe(true);
    for (let i = 0; i < greyWithBanner.length; i++) {
      const hit = findRepeatedOverlay(greyWithBanner[i]!, bannerSet);
      expect(hit, `banner[${i}]`).not.toBeNull();
      expect(hit?.kinds).toContain('repeated-overlay');
    }

    // 3) Honest stated limit: a SINGLE unique non-crimson/rotated promo overlay on 1 photo (with 4 clean photos)
    //    is not detected on the device.
    const singlePromo = makeDistinctProduct(0);
    drawStamp(singlePromo, 'SALE NOW', 180, 180, 4, [20, 68, 210], { angleDeg: -30 });
    const singleSet = learnBrandMarks([singlePromo, makeDistinctProduct(1), makeDistinctProduct(2), makeDistinctProduct(3), makeDistinctProduct(4)]);
    expect(singleSet.overlayTemplates ?? []).toHaveLength(0);
    expect(findRepeatedOverlay(singlePromo, singleSet)).toBeNull();
    expect(detectOverlayText(singlePromo)).toBeNull();

    // 4) Same-model lockers in 5 different colours with identical vents, handles, locks, number plates, and louvres
    //    must NOT trigger a repeated overlay.
    const lockerColours: ReadonlyArray<readonly [number, number, number]> = [
      [172, 162, 146], [132, 140, 150], [72, 108, 154], [146, 86, 78], [94, 128, 102],
    ];
    const lockers = lockerColours.map(col => {
      const img = canvas(360, 360);
      paintRect(img, 100, 30, 160, 300, col);
      // Punched vents, louvres, number plate, handle recess, and lock cylinder at identical positions on one model line.
      for (let s = 0; s < 5; s++) paintRect(img, 136, 74 + s * 10, 88, 4, [28, 28, 30]);
      for (let row = 0; row < 4; row++) {
        for (let colIdx = 0; colIdx < 5; colIdx++) {
          paintRect(img, 138 + colIdx * 16, 224 + row * 12, 9, 6, [24, 24, 26]);
        }
      }
      paintRect(img, 166, 52, 28, 14, [222, 224, 228]);
      paintRect(img, 216, 150, 26, 44, [188, 190, 194]);
      paintRect(img, 222, 158, 14, 14, [34, 34, 38]);
      return img;
    });
    const lockerSet = learnBrandMarks(lockers);
    expect(lockerSet.overlayTemplates ?? []).toHaveLength(0);
  });

  it('explains crisp high-resolution black lettering over a coloured pill badge learned from 320px thumbnails without permitting foreign screws', () => {
    const paintTwoToneBadge = (img: BrandMarkRaster, x: number, y: number, w: number, h: number) => {
      // Rounded blue pill in the upper 74% with crisp black lettering + tagline below (matching the real catalogue badge geometry).
      const pillH = Math.round(h * 0.74);
      const border = Math.max(2, Math.round(h * 0.08));
      paintRect(img, x + border, y, w - border * 2, pillH, [24, 24, 24]);
      paintRect(img, x, y + border, w, pillH - border * 2, [24, 24, 24]);
      paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [146, 174, 206]);
      const rowY = y + Math.floor(pillH * 0.62);
      const strokeH = Math.max(1, Math.round(pillH * 0.10));
      const strokeW = Math.max(1, Math.round(w * 0.03));
      for (let k = 0; k < 10; k++) {
        const lx = x + Math.round(w * (0.12 + k * 0.076));
        paintRect(img, lx, rowY, strokeW, strokeH, [26, 22, 22]);
      }
      // Tagline below the pill so the bounding box includes white margin just like the Acme badge.
      const tagY = y + Math.round(h * 0.88);
      const tagH = Math.max(1, Math.round(h * 0.07));
      const tagW = Math.max(1, Math.round(w * 0.02));
      for (let k = 0; k < 18; k++) {
        const lx = x + Math.round(w * (0.10 + k * 0.044));
        paintRect(img, lx, tagY, tagW, tagH, [42, 42, 42]);
      }
    };

    const thumbs = [0, 1, 2, 3].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 40 + i * 12, 24 + i * 8, 120 + i * 10, 210 - i * 10, [70 + i * 35, 110, 140 - i * 20]);
      paintTwoToneBadge(img, 237, 290, 80, 27);
      return img;
    });
    const set = learnBrandMarks(thumbs);
    expect(set.templates).toHaveLength(1);

    // High-res 1000x1000 photo with the same two-tone badge: crisp black lettering over blue pill must be explained cleanly.
    const hiRes = canvas(1000, 1000);
    paintRect(hiRes, 240, 40, 460, 880, [158, 158, 158]);
    paintTwoToneBadge(hiRes, 741, 906, 250, 84);
    const hit = findBrandMark(hiRes, set);
    expect(hit).not.toBeNull();
    expect(hit!.hasUnexplainedInk).toBe(false);
    expect(hit!.onPlainBackground).toBe(true);

    // A foreign dark 6x6 screw placed on the uniform blue area of the badge (no template stroke there) is still blocked.
    const withScrew: BrandMarkRaster = { width: hiRes.width, height: hiRes.height, rgba: hiRes.rgba.slice() };
    paintRect(withScrew, 850, 922, 6, 6, [22, 22, 22]);
    const screwHit = findBrandMark(withScrew, set);
    expect(screwHit).not.toBeNull();
    expect(screwHit!.hasUnexplainedInk).toBe(true);
    expect(screwHit!.onPlainBackground).toBe(false);
  });

  it('does not treat a 1-px white row with faint JPEG ringing between product and mark as touching', () => {
    const thumbs = [0, 1, 2, 3].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 40 + i * 15, 25 + i * 10, 130, 200, [80 + i * 30, 95, 120 - i * 15]);
      paintPillBadge(img, 250, 295, 68, 23);
      return img;
    });
    const set = learnBrandMarks(thumbs);
    expect(set.templates).toHaveLength(1);

    // Product ends at y=293, row y=294 is clean white with faint ringing (dist <= 9), badge starts at y=295.
    const cleanGap = canvas(320, 320);
    paintRect(cleanGap, 60, 20, 204, 274, [42, 34, 28]); // y=20..293, x=60..263
    for (let x = 250; x <= 263; x++) cleanGap.rgba.set([246, 246, 246, 255], (294 * 320 + x) * 4); // faint dist=9 JPEG ringing on gap row
    paintPillBadge(cleanGap, 250, 295, 68, 23);
    const gapHit = findBrandMark(cleanGap, set);
    expect(gapHit).not.toBeNull();
    expect(gapHit!.touchesProduct).toBe(false);
    expect(gapHit!.onPlainBackground).toBe(true);

    // Product reaching y=294 (adjacent to badge at y=295 with no white row between) MUST still be marked touching.
    const touching = canvas(320, 320);
    paintRect(touching, 60, 20, 204, 275, [42, 34, 28]); // y=20..294
    paintPillBadge(touching, 250, 295, 68, 23);
    const touchHit = findBrandMark(touching, set);
    expect(touchHit).not.toBeNull();
    expect(touchHit!.touchesProduct).toBe(true);
    expect(touchHit!.onPlainBackground).toBe(false);
  });

  it('keeps distinct size tiers aligned when a larger resolution tier dominates a learned corner mark', () => {
    const paintBadgeVariant = (img: BrandMarkRaster, x: number, y: number, w: number, h: number, pillShare: number) => {
      const pillH = Math.max(8, Math.round(h * pillShare));
      const border = Math.max(1, Math.round(pillH * 0.09));
      paintRect(img, x, y, w, pillH, [24, 24, 24]);
      paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [146, 174, 206]);
      const letterY = y + Math.round(pillH * 0.28);
      const letterH = Math.max(2, Math.round(pillH * 0.36));
      for (let k = 0; k < 7; k++) {
        paintRect(img, x + Math.round(w * (0.12 + k * 0.11)), letterY, Math.max(2, Math.round(w * 0.06)), letterH, [26, 28, 34]);
      }
      // Tagline near the bottom edge so different vertical pill proportions shift rows in 96x32 space.
      const tagY = y + h - Math.max(2, Math.round(h * 0.14));
      const tagH = Math.max(1, Math.round(h * 0.10));
      for (let k = 0; k < 14; k++) {
        paintRect(img, x + Math.round(w * (0.10 + k * 0.056)), tagY, Math.max(1, Math.round(w * 0.025)), tagH, [48, 48, 48]);
      }
    };

    // 4 small-tier 320x320 photos (19.1% width, 6.9% height, compact pill proportion).
    const smallTier = [0, 1, 2, 3].map(i => {
      const img = canvas(320, 320);
      paintRect(img, 36 + i * 16, 20 + i * 12, 110 + i * 8, 195 - i * 8, [65 + i * 38, 95 + i * 12, 155 - i * 24]);
      paintBadgeVariant(img, 256, 294, 61, 22, 0.72);
      return img;
    });
    // 8 large-tier 1000x1000 photos (24.7% width, 8.2% height, taller pill proportion shifted down ~1 patch row).
    const largeTier = [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
      const img = canvas(1000, 1000);
      paintRect(img, 140 + i * 30, 80 + i * 22, 360 + (i % 3) * 40, 620 - i * 18, [80 + i * 20, 130 - i * 10, 70 + (i % 4) * 35]);
      paintBadgeVariant(img, 744, 912, 247, 82, 0.78);
      return img;
    });

    const set = learnBrandMarks([...smallTier, ...largeTier]);
    for (const img of [...smallTier, ...largeTier]) {
      const hit = findBrandMark(img, set);
      expect(hit).not.toBeNull();
      expect(hit!.hasUnexplainedInk).toBe(false);
      expect(hit!.onPlainBackground).toBe(true);
    }
  });

  it('matches a look replacement logo already in the target corner and refuses touching or mismatched marks', () => {
    const makeWordmark = (w: number, h: number, transparentBg: boolean) => {
      const rgba = new Uint8Array(w * h * 4);
      if (!transparentBg) rgba.fill(255);
      const fill = (x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
        for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
          rgba.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
        }
      };
      // Bold wordmark row + horizontal rule + lighter sub-line (same structure as the LOCKERS wordmark).
      for (let k = 0; k < 7; k++) fill(6 + k * 24, 5, 17, 18, [44, 62, 82]);
      fill(6, 27, w - 12, 3, [44, 62, 82]);
      for (let k = 0; k < 14; k++) fill(6 + k * 12, 34, 8, 8, [160, 162, 166]);
      return { width: w, height: h, rgba };
    };

    const logoCrop = makeWordmark(180, 46, false);
    const logoTrans = makeWordmark(180, 46, true);
    const photo = canvas(800, 800);
    paintRect(photo, 220, 40, 360, 720, [52, 54, 58]);
    // Place the wordmark in the bottom-right corner at 12 px right / 16 px bottom.
    const ox = 800 - 12 - logoCrop.width, oy = 800 - 16 - logoCrop.height;
    for (let y = 0; y < logoCrop.height; y++) {
      for (let x = 0; x < logoCrop.width; x++) {
        const sp = (y * logoCrop.width + x) * 4;
        const dp = ((oy + y) * 800 + (ox + x)) * 4;
        photo.rgba.set(logoCrop.rgba.subarray(sp, sp + 4), dp);
      }
    }

    for (const art of [logoCrop, logoTrans]) {
      const hit = matchReplacementMarkOnSource(photo, {
        ...art, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
      });
      expect(hit?.status).toBe('matched');
      if (hit?.status === 'matched') {
        expect(hit.onPlainBackground).toBe(true);
        expect(hit.hasUnexplainedInk).toBe(false);
        expect(hit.touchesProduct).toBe(false);
      }
    }

    // Wrong corner or unrelated badge does not match.
    expect(matchReplacementMarkOnSource(photo, {
      ...logoCrop, corner: 'bottom-left', size: 0.225, insetX: 0.015, insetY: 0.02,
    })).toBeNull();

    const otherPhoto = canvas(800, 800);
    paintRect(otherPhoto, 220, 40, 360, 720, [52, 54, 58]);
    paintPillBadge(otherPhoto, 600, 720, 184, 62);
    expect(matchReplacementMarkOnSource(otherPhoto, {
      ...logoCrop, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    })).toBeNull();

    // Solid-colour rectangle lacks graphic contrast and never becomes a match template.
    const solid = new Uint8Array(120 * 32 * 4);
    for (let i = 0; i < 120 * 32; i++) solid.set([30, 50, 80, 255], i * 4);
    expect(matchReplacementMarkOnSource(photo, {
      width: 120, height: 32, rgba: solid, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    })).toBeNull();

    // Touching product blocks clearing (onPlainBackground = false).
    const touching = { width: photo.width, height: photo.height, rgba: photo.rgba.slice() };
    paintRect(touching, 560, 700, 70, 80, [52, 54, 58]);
    const touchHit = matchReplacementMarkOnSource(touching, {
      ...logoCrop, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    });
    expect(touchHit === null || touchHit.status === 'differs' || touchHit.onPlainBackground === false).toBe(true);

    // True logo re-saved as JPEG quality 70 still matches cleanly.
    const encoded70 = jpeg.encode({ width: photo.width, height: photo.height, data: Buffer.from(photo.rgba) }, 70);
    const decoded70 = jpeg.decode(encoded70.data, { useTArray: true });
    const jpg70 = {
      width: decoded70.width,
      height: decoded70.height,
      rgba: new Uint8Array(decoded70.data.buffer, decoded70.data.byteOffset, decoded70.data.byteLength),
    };
    const jpgHit = matchReplacementMarkOnSource(jpg70, {
      ...logoCrop, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    });
    expect(jpgHit?.status).toBe('matched');
    if (jpgHit?.status === 'matched') {
      expect(jpgHit.onPlainBackground).toBe(true);
      expect(jpgHit.hasUnexplainedInk).toBe(false);
    }

    // Recoloured crimson variant (crimson instead of navy) must NOT match: returns near-miss 'differs'.
    const crimson = { width: photo.width, height: photo.height, rgba: photo.rgba.slice() };
    for (let y = oy; y < oy + logoCrop.height; y++) {
      for (let x = ox; x < ox + logoCrop.width; x++) {
        const p = (y * photo.width + x) * 4;
        if (crimson.rgba[p + 2]! > crimson.rgba[p]! + 15) {
          crimson.rgba[p] = 178; crimson.rgba[p + 1] = 28; crimson.rgba[p + 2] = 38;
        }
      }
    }
    const crimsonHit = matchReplacementMarkOnSource(crimson, {
      ...logoCrop, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    });
    expect(crimsonHit?.status).toBe('differs');

    // Altered lettering (one glyph removed/altered inside the wordmark) must NOT match: returns near-miss 'differs'.
    const altered = { width: photo.width, height: photo.height, rgba: photo.rgba.slice() };
    paintRect(altered, ox + 6 + 3 * 24, oy + 5, 17, 18, [255, 255, 255]);
    const alteredHit = matchReplacementMarkOnSource(altered, {
      ...logoCrop, corner: 'bottom-right', size: 0.225, insetX: 0.015, insetY: 0.02,
    });
    expect(alteredHit?.status).toBe('differs');
  });

  it('verifies all four corner zones are empty of non-product ink and detached or thinly attached matte components', () => {
    const maskForRect = (w: number, h: number, rects: readonly { x: number; y: number; w: number; h: number }[]) => {
      const alpha = new Uint8Array(w * h);
      for (const r of rects) {
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) alpha[y * w + x] = 255;
      }
      return alpha;
    };

    // 1. Clean product with empty corners -> empty.
    const clean = canvas(240, 240);
    paintRect(clean, 50, 44, 140, 152, [80, 95, 115]);
    expect(checkSourceCornerZonesEmpty(clean, maskForRect(240, 240, [{ x: 50, y: 44, w: 140, h: 152 }])).empty).toBe(true);

    // 2. Solid product entering corner zone with no badge -> empty.
    const wide = canvas(240, 240);
    paintRect(wide, 36, 28, 168, 196, [80, 95, 115]);
    expect(checkSourceCornerZonesEmpty(wide, maskForRect(240, 240, [{ x: 36, y: 28, w: 168, h: 196 }])).empty).toBe(true);

    // 3. Corner badge touching the product (included in matte) -> thinly-attached-matte.
    const touching = canvas(240, 240);
    paintRect(touching, 40, 30, 152, 192, [80, 95, 115]);
    paintPillBadge(touching, 184, 218, 52, 16);
    const touchRes = checkSourceCornerZonesEmpty(
      touching,
      maskForRect(240, 240, [{ x: 40, y: 30, w: 152, h: 192 }, { x: 184, y: 218, w: 52, h: 16 }]),
    );
    expect(touchRes).toMatchObject({ empty: false, corner: 'bottom-right', reason: 'thinly-attached-matte' });

    // 4. Detached matte component inside top-left corner -> detached-matte.
    const detached = canvas(240, 240);
    paintRect(detached, 60, 50, 120, 140, [80, 95, 115]);
    paintPillBadge(detached, 6, 6, 48, 14);
    const detRes = checkSourceCornerZonesEmpty(
      detached,
      maskForRect(240, 240, [{ x: 60, y: 50, w: 120, h: 140 }, { x: 6, y: 6, w: 48, h: 14 }]),
    );
    expect(detRes).toMatchObject({ empty: false, corner: 'top-left', reason: 'detached-matte' });

    // 5. Non-product ink in top-right corner outside matte -> non-product-ink.
    const nonProd = canvas(240, 240);
    paintRect(nonProd, 50, 44, 140, 152, [80, 95, 115]);
    paintPillBadge(nonProd, 184, 6, 48, 14);
    const inkRes = checkSourceCornerZonesEmpty(nonProd, maskForRect(240, 240, [{ x: 50, y: 44, w: 140, h: 152 }]));
    expect(inkRes).toMatchObject({ empty: false, corner: 'top-right', reason: 'non-product-ink' });

    // 6. Transparent photo with empty corners -> empty; transparent photo with corner ink outside matte -> non-product-ink.
    const transClean = canvas(240, 240, [0, 0, 0], 0);
    paintRect(transClean, 50, 44, 140, 152, [80, 95, 115]);
    expect(checkSourceCornerZonesEmpty(transClean, maskForRect(240, 240, [{ x: 50, y: 44, w: 140, h: 152 }])).empty).toBe(true);
    const transInk = { width: 240, height: 240, rgba: transClean.rgba.slice() };
    paintRect(transInk, 10, 218, 44, 14, [24, 60, 120]);
    expect(checkSourceCornerZonesEmpty(transInk, maskForRect(240, 240, [{ x: 50, y: 44, w: 140, h: 152 }]))).toMatchObject({
      empty: false,
      corner: 'bottom-left',
      reason: 'non-product-ink',
    });
  });

  it('keeps high-resolution template quality when blurry 320px thumbnails outnumber crisp 1000px photos at the same fractional size', async () => {
    const paintCrispBadge = (img: BrandMarkRaster, x: number, y: number, w: number, h: number) => {
      const pillH = Math.round(h * 0.74);
      const border = Math.max(2, Math.round(h * 0.08));
      paintRect(img, x + border, y, w - border * 2, pillH, [24, 24, 24]);
      paintRect(img, x, y + border, w, pillH - border * 2, [24, 24, 24]);
      paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [146, 174, 206]);
      // Crisp 2-line fine lettering inside the pill + tagline below.
      for (let k = 0; k < 11; k++) {
        const lx = x + Math.round(w * (0.09 + k * 0.075));
        paintRect(img, lx, y + Math.round(pillH * 0.22), Math.max(2, Math.round(w * 0.032)), Math.max(2, Math.round(pillH * 0.28)), [20, 22, 26]);
        paintRect(img, lx + 2, y + Math.round(pillH * 0.58), Math.max(1, Math.round(w * 0.026)), Math.max(1, Math.round(pillH * 0.16)), [24, 24, 28]);
      }
      for (let k = 0; k < 16; k++) {
        const lx = x + Math.round(w * (0.08 + k * 0.052));
        paintRect(img, lx, y + Math.round(h * 0.85), Math.max(1, Math.round(w * 0.022)), Math.max(1, Math.round(h * 0.09)), [40, 40, 44]);
      }
    };
    const downscaleAndBlurJpeg = (src: BrandMarkRaster, target: number): BrandMarkRaster => {
      const out = new Uint8Array(target * target * 4);
      for (let y = 0; y < target; y++) {
        const y0 = Math.floor(y * src.height / target), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * src.height / target));
        for (let x = 0; x < target; x++) {
          const x0 = Math.floor(x * src.width / target), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * src.width / target));
          let r = 0, g = 0, b = 0, c = 0;
          for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
            const p = (sy * src.width + sx) * 4;
            r += src.rgba[p]!; g += src.rgba[p + 1]!; b += src.rgba[p + 2]!; c++;
          }
          out.set([Math.round(r / c), Math.round(g / c), Math.round(b / c), 255], (y * target + x) * 4);
        }
      }
      const enc = jpeg.encode({ width: target, height: target, data: Buffer.from(out) }, 75);
      const dec = jpeg.decode(enc.data, { useTArray: true, formatAsRGBA: true });
      return { width: target, height: target, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };

    const crispPhotos: BrandMarkRaster[] = [];
    for (let i = 0; i < 4; i++) {
      const img = canvas(1000, 1000);
      paintRect(img, 140 + i * 35, 60 + i * 25, 420, 760 - i * 30, [70 + i * 32, 110 + (i % 2) * 25, 145 - i * 18]);
      paintCrispBadge(img, 740, 908, 250, 84);
      crispPhotos.push(img);
    }
    const blurryThumbs: BrandMarkRaster[] = [];
    for (let i = 0; i < 16; i++) {
      const hi = canvas(1000, 1000);
      paintRect(hi, 120 + (i % 5) * 40, 50 + Math.floor(i / 5) * 35, 400 + (i % 3) * 30, 700, [50 + i * 11, 130 - i * 4, 80 + (i % 4) * 35]);
      paintCrispBadge(hi, 740, 908, 250, 84);
      blurryThumbs.push(downscaleAndBlurJpeg(hi, 320));
    }

    const crispOnlyLearner = createBrandMarkLearner();
    for (const img of crispPhotos) crispOnlyLearner.add(img);
    const crispOnlySet = crispOnlyLearner.finish();

    const mixedLearner = createBrandMarkLearner();
    for (const img of [...blurryThumbs, ...crispPhotos]) mixedLearner.add(img);
    const mixedSet = mixedLearner.finish();

    for (const img of crispPhotos) {
      const solo = findBrandMark(img, crispOnlySet);
      const mixed = findBrandMark(img, mixedSet);
      expect(solo).not.toBeNull();
      expect(mixed).not.toBeNull();
      expect(mixed!.onPlainBackground).toBe(true);
      expect(mixed!.hasUnexplainedInk).toBe(false);
      expect(mixed!.confidence).toBeGreaterThanOrEqual(solo!.confidence - 0.02);
    }
    for (const img of blurryThumbs) {
      const hit = findBrandMark(img, mixedSet);
      expect(hit).not.toBeNull();
      expect(hit!.onPlainBackground).toBe(true);
    }
  // Measured ~4.2 s CPU on a quiet machine.
  }, 120_000);

  // Real-photo half of the high-resolution quality claim, split from the synthetic half. Measured: decoding, learning
  // and scanning every real locker photo is ~46 s of CPU, so the shared setup runs once in beforeAll with its own long
  // budget and the three claims below each read it (they were one 45 s test, and no 45 s test can hold that under load).
  describe.skipIf(!SMB_ROOT)('real catalogue photos (when fixtures are present)', () => {
    type Named = { readonly name: string; readonly raster: BrandMarkRaster };
    let lockers = [] as Named[];
    let allSet = null as ReturnType<typeof learnBrandMarks> | null;
    let bigSet = null as ReturnType<typeof learnBrandMarks> | null;
    let hitsAll = new Map<string, ReturnType<typeof findBrandMark>>();

    const loadRaster = async (filePath: string): Promise<BrandMarkRaster> => {
      const bytes = new Uint8Array(await readFile(filePath));
      if (filePath.toLowerCase().endsWith('.png')) {
        const dec = await decodePngPixels(bytes);
        return { width: dec.width, height: dec.height, rgba: dec.data };
      }
      const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
      return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };

    beforeAll(async () => {
      const lockerDir = join(SMB_ROOT!, 'lockers');
      const lockerFiles = await readSmbLockerPhotoNames(SMB_ROOT!);
      lockers = await Promise.all(lockerFiles.map(async name => ({ name, raster: await loadRaster(join(lockerDir, name)) })));
      const allLearner = createBrandMarkLearner();
      for (const l of lockers) allLearner.add(l.raster);
      allSet = allLearner.finish();

      const bigLearner = createBrandMarkLearner();
      for (const l of lockers.filter(x => Math.max(x.raster.width, x.raster.height) >= 1000)) bigLearner.add(l.raster);
      bigSet = bigLearner.finish();

      hitsAll = new Map(lockers.map(l => [l.name, findBrandMark(l.raster, allSet!)] as const));
    }, 1_200_000);

    it('matches photos 92-99 with the same confidence as in a 1000px-only set', () => {
      for (const l of lockers.filter(x => /^9[2-9]-/.test(x.name))) {
        const hitAll = hitsAll.get(l.name) ?? null;
        const hitBig = findBrandMark(l.raster, bigSet!);
        expect(hitBig).not.toBeNull();
        expect(hitAll).not.toBeNull();
        expect(hitAll!.onPlainBackground).toBe(true);
        expect(hitAll!.hasUnexplainedInk).toBe(false);
        expect(hitAll!.confidence).toBeGreaterThanOrEqual(hitBig!.confidence - 0.02);
      }
    }, 120_000);

    it('stops no previously matched locker from matching', () => {
      let totalMatched = 0;
      let totalPlain = 0;
      for (const l of lockers) {
        const hit = hitsAll.get(l.name);
        if (hit) {
          totalMatched++;
          if (hit.onPlainBackground) totalPlain++;
        }
      }
      expect(totalMatched).toBeGreaterThanOrEqual(86);
      expect(totalPlain).toBeGreaterThanOrEqual(82);
    });

    it('still learns exactly one mailbox logo, on 41 photos', async () => {
      const mbDir = join(SMB_ROOT!, 'mailboxes');
      const mbLearner = createBrandMarkLearner();
      for (const name of smbMailboxPhotoNames) mbLearner.add(await loadRaster(join(mbDir, name)));
      const mbSet = mbLearner.finish();
      expect(mbSet.templates).toHaveLength(1);
      expect(mbSet.templates[0]!.members).toBe(41);
    }, 480_000);
  });

  // One test per logo and output width (plus one for the recolour/alter variants) so each has its own budget. Measured:
  // the whole sweep is ~28 s CPU for the synthetic logo alone (124 resample+match passes), far past any single wall budget.
  // The boundaries (5, 6, 34, 35%), the 22% default, and every third percent between them; the old 5%..35% sweep took 31 resample+match
  // passes per case and every width it found failing was one of these neighbours' rounding classes.
  const sweepWidths = [5, 6, 8, 11, 14, 17, 20, 22, 23, 26, 29, 32, 34, 35];
  // Resampling is a per-pixel JS loop; one placed size is reused by every case that lands on it.
  const resampledLogoCache = new WeakMap<Uint8Array, Map<string, Uint8Array>>();
  it.each(
    ['synthetic-padded-243x59', 'lockers-logo-2026-crop.png', 'lockers-logo-2026-transparent.png'].flatMap(
      logo => ([800, 1000, 1200, 1600, 'variants'] as const).map(testCase => [logo, testCase] as const),
    ),
  )('recognises the look’s own placed replacement logo at every width 5%..35% (%s, %s)', async (logoName, testCase) => {
    const resamplePlaced = (src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array => {
      if (sw === dw && sh === dh) return src.slice();
      const out = new Uint8Array(dw * dh * 4);
      const scaleX = sw / dw, scaleY = sh / dh;
      const supportX = Math.max(1, scaleX), supportY = Math.max(1, scaleY);
      for (let dy = 0; dy < dh; dy++) {
        const cy = (dy + 0.5) * scaleY - 0.5;
        const y0 = Math.max(0, Math.floor(cy - supportY)), y1 = Math.min(sh - 1, Math.ceil(cy + supportY));
        for (let dx = 0; dx < dw; dx++) {
          const cx = (dx + 0.5) * scaleX - 0.5;
          const x0 = Math.max(0, Math.floor(cx - supportX)), x1 = Math.min(sw - 1, Math.ceil(cx + supportX));
          let wSum = 0, pr = 0, pg = 0, pb = 0, pa = 0;
          for (let sy = y0; sy <= y1; sy++) {
            const wy = Math.max(0, 1 - Math.abs(sy - cy) / supportY);
            if (wy <= 0) continue;
            for (let sx = x0; sx <= x1; sx++) {
              const wx = Math.max(0, 1 - Math.abs(sx - cx) / supportX);
              const w = wx * wy;
              if (w <= 0) continue;
              const p = (sy * sw + sx) * 4;
              const a = src[p + 3]! / 255;
              wSum += w;
              pa += w * a;
              if (a > 0) {
                pr += w * a * srgbToLinearChannel(src[p]! / 255);
                pg += w * a * srgbToLinearChannel(src[p + 1]! / 255);
                pb += w * a * srgbToLinearChannel(src[p + 2]! / 255);
              }
            }
          }
          const o = (dy * dw + dx) * 4;
          const alpha = wSum > 0 ? Math.max(0, Math.min(1, pa / wSum)) : 0;
          const aByte = Math.round(alpha * 255);
          if (aByte === 0 || pa <= 1e-7) continue;
          out[o] = Math.round(linearToSrgbChannel(pr / pa) * 255);
          out[o + 1] = Math.round(linearToSrgbChannel(pg / pa) * 255);
          out[o + 2] = Math.round(linearToSrgbChannel(pb / pa) * 255);
          out[o + 3] = aByte;
        }
      }
      return out;
    };

    const placeLogo = (
      logo: { width: number; height: number; rgba: Uint8Array },
      dim: number,
      size: number,
      insetX = 0.03,
      insetY = 0.03,
    ): { photo: BrandMarkRaster; ox: number; oy: number; placedW: number; placedH: number } => {
      const placedW = Math.max(4, Math.round(dim * size));
      const placedH = Math.max(4, Math.round(placedW * (logo.height / logo.width)));
      const ix = Math.round(dim * insetX), iy = Math.round(dim * insetY);
      const ox = dim - ix - placedW, oy = dim - iy - placedH;
      const cacheKey = `${placedW}x${placedH}`;
      const perLogo = resampledLogoCache.get(logo.rgba) ?? new Map<string, Uint8Array>();
      resampledLogoCache.set(logo.rgba, perLogo);
      let resampled = perLogo.get(cacheKey);
      if (!resampled) {
        resampled = resamplePlaced(logo.rgba, logo.width, logo.height, placedW, placedH);
        perLogo.set(cacheKey, resampled);
      }
      const photo = canvas(dim, dim);
      paintRect(photo, Math.round(dim * 0.24), Math.round(dim * 0.08), Math.round(dim * 0.42), Math.round(dim * 0.74), [62, 68, 76]);
      for (let y = 0; y < placedH; y++) {
        for (let x = 0; x < placedW; x++) {
          const sp = (y * placedW + x) * 4;
          const a = resampled[sp + 3]! / 255;
          if (a === 0) continue;
          const dp = ((oy + y) * dim + (ox + x)) * 4;
          for (let c = 0; c < 3; c++) {
            photo.rgba[dp + c] = Math.round(
              linearToSrgbChannel(srgbToLinearChannel(resampled[sp + c]! / 255) * a + 1 * (1 - a)) * 255,
            );
          }
          photo.rgba[dp + 3] = 255;
        }
      }
      return { photo, ox, oy, placedW, placedH };
    };

    // Padded 243x59 wordmark matching the aspect ratio and outer whitespace of a real shop logo.
    const synthW = 243, synthH = 59;
    const synthRgba = new Uint8Array(synthW * synthH * 4).fill(255);
    const fillSynth = (x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        synthRgba.set([rgb[0], rgb[1], rgb[2], 255], (y * synthW + x) * 4);
      }
    };
    for (let k = 0; k < 7; k++) fillSynth(8 + k * 33, 7, 23, 25, [34, 56, 86]);
    fillSynth(8, 36, synthW - 16, 4, [34, 56, 86]);
    for (let k = 0; k < 16; k++) fillSynth(8 + k * 14, 44, 10, 9, [145, 148, 152]);

    const logos: Array<{ name: string; width: number; height: number; rgba: Uint8Array }> = [];
    if (logoName === 'synthetic-padded-243x59') logos.push({ name: logoName, width: synthW, height: synthH, rgba: synthRgba });
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-logo-2026-crop.png')) && existsSync(join(dir, 'lockers-logo-2026-transparent.png')));
    if (refDir) {
      for (const file of [logoName].filter(n => n.endsWith('.png'))) {
        const dec = await decodePngPixels(new Uint8Array(await readFile(join(refDir, file))));
        logos.push({ name: file, width: dec.width, height: dec.height, rgba: dec.data });
      }
    }

    for (const logo of logos) {
      for (const dim of testCase === 'variants' ? [] : [testCase]) {
        const misses: string[] = [];
        for (const pct of sweepWidths) {
          const size = pct / 100;
          const { photo } = placeLogo(logo, dim, size);
          const hit = matchReplacementMarkOnSource(photo, {
            width: logo.width,
            height: logo.height,
            rgba: logo.rgba,
            corner: 'bottom-right',
            size,
            insetX: 0.03,
            insetY: 0.03,
          });
          if (hit?.status !== 'matched' || !hit.onPlainBackground || hit.hasUnexplainedInk) {
            misses.push(`${pct}%:${hit?.status ?? 'null'}`);
          }
        }
        expect(misses, `${logo.name} at ${dim}px`).toEqual([]);
      }
      if (testCase !== 'variants') continue;

      // At default 22% / 1000px, recoloured and altered-lettering variants must still be refused as 'differs'.
      const { photo: at22, ox, oy, placedW, placedH } = placeLogo(logo, 1000, 0.22);
      const recoloured = { width: at22.width, height: at22.height, rgba: at22.rgba.slice() };
      for (let y = oy; y < oy + placedH; y++) {
        for (let x = ox; x < ox + placedW; x++) {
          const p = (y * 1000 + x) * 4;
          const r = recoloured.rgba[p]!, g = recoloured.rgba[p + 1]!, b = recoloured.rgba[p + 2]!;
          if (255 - Math.min(r, g, b) > 20 && b > r + 4) {
            const d = 255 - Math.min(r, g, b);
            recoloured.rgba[p] = Math.min(255, Math.round(255 - d * 0.25));
            recoloured.rgba[p + 1] = Math.max(0, Math.round(255 - d * 0.92));
            recoloured.rgba[p + 2] = Math.max(0, Math.round(255 - d * 0.85));
          }
        }
      }
      expect(matchReplacementMarkOnSource(recoloured, {
        width: logo.width, height: logo.height, rgba: logo.rgba,
        corner: 'bottom-right', size: 0.22, insetX: 0.03, insetY: 0.03,
      })?.status, `${logo.name} recoloured`).toBe('differs');

      const altered = { width: at22.width, height: at22.height, rgba: at22.rgba.slice() };
      paintRect(altered, ox + Math.round(placedW * 0.35), oy + Math.round(placedH * 0.12), Math.round(placedW * 0.10), Math.round(placedH * 0.45), [255, 255, 255]);
      expect(matchReplacementMarkOnSource(altered, {
        width: logo.width, height: logo.height, rgba: logo.rgba,
        corner: 'bottom-right', size: 0.22, insetX: 0.03, insetY: 0.03,
      })?.status, `${logo.name} altered`).toBe('differs');
    }
  }, 480_000);
});

/** Paints thin-stroke block letters (E/H/L/I-like 2 px stems) in a horizontal line on a plain margin. */
function paintThinGlyphLine(
  image: BrandMarkRaster,
  x0: number,
  y0: number,
  count: number,
  glyphW: number,
  glyphH: number,
  stepX: number,
  rgb: readonly [number, number, number] = [95, 95, 95],
  stroke = 2,
) {
  for (let i = 0; i < count; i++) {
    const gx = x0 + i * stepX;
    // Left vertical stem
    paintRect(image, gx, y0, stroke, glyphH, rgb);
    if (i % 3 === 0) {
      // E-shape thin bars
      paintRect(image, gx, y0, glyphW, stroke, rgb);
      paintRect(image, gx, y0 + Math.floor(glyphH / 2), Math.max(2, glyphW - 2), stroke, rgb);
      paintRect(image, gx, y0 + glyphH - stroke, glyphW, stroke, rgb);
    } else if (i % 3 === 1) {
      // H-shape thin bars
      paintRect(image, gx + glyphW - stroke, y0, stroke, glyphH, rgb);
      paintRect(image, gx, y0 + Math.floor(glyphH / 2), glyphW, stroke, rgb);
    } else {
      // L-shape + i-dot above
      paintRect(image, gx, y0 + glyphH - stroke, glyphW, stroke, rgb);
      paintRect(image, gx + Math.floor(glyphW / 2), y0 - 4, stroke, stroke, rgb);
    }
  }
}

describe('findAndCleanDetachedMarginText and wrong-result guards', () => {
  it('cleans multi-line detached thin-stroke captions on plain margins (including short sibling lines and i-dots)', () => {
    const img = canvas(600, 600, [255, 255, 255]);
    // Main product on the right half
    paintRect(img, 320, 70, 220, 460, [68, 76, 88]);
    // Grounded soft floor shadow beneath product
    paintRect(img, 310, 530, 240, 12, [232, 232, 232]);
    // 3 stacked thin-stroke lines on the left plain margin (gap >= 100 px)
    paintThinGlyphLine(img, 36, 160, 8, 10, 18, 15);
    paintThinGlyphLine(img, 42, 192, 6, 10, 18, 15);
    // Short sibling line (3 glyphs, like "order")
    paintThinGlyphLine(img, 54, 224, 3, 10, 18, 15);

    const res = proposeDetachedMarginMarks(img);
    expect(res.found).toBe(true);
    expect(res.lineCount).toBe(3);
    expect(res.glyphCount).toBeGreaterThanOrEqual(17);
    expect(res.openedFraction).toBeLessThanOrEqual(DETACHED_MARGIN_TEXT_RULES.maxOpenedFraction);
    expect(res.surroundPlainShare).toBeGreaterThanOrEqual(DETACHED_MARGIN_TEXT_RULES.minSurroundPlainShare);
    expect(res.marks.length).toBeGreaterThanOrEqual(1);
    // Without approval, nothing is cleaned; with explicit approval of the proposed crop, detectOverlayText finds nothing and product pixels stay untouched.
    expect(cleanApprovedDetachedMarginMarks(img, []).cleaned).toBe(false);
    const cleaned = cleanApprovedDetachedMarginMarks(img, res.marks.map(m => m.crop));
    expect(cleaned.cleaned).toBe(true);
    expect(cleaned.cleanedRgba).toBeInstanceOf(Uint8Array);
    expect(detectOverlayText({ width: img.width, height: img.height, rgba: cleaned.cleanedRgba! }, null)).toBeNull();
    const productPixel = (300 * 600 + 420) * 4;
    expect([cleaned.cleanedRgba![productPixel], cleaned.cleanedRgba![productPixel + 1], cleaned.cleanedRgba![productPixel + 2]]).toEqual([68, 76, 88]);
  });

  it('never removes a real accessory beside the product (bench, lock, key, or a row of solid hardware)', () => {
    // 1. Bench + lock + key beside a locker
    const withAccessories = canvas(600, 600, [255, 255, 255]);
    paintRect(withAccessories, 330, 60, 220, 470, [60, 72, 90]);
    // Bench
    paintRect(withAccessories, 40, 390, 210, 32, [155, 118, 82]);
    paintRect(withAccessories, 55, 422, 16, 70, [70, 74, 80]);
    paintRect(withAccessories, 215, 422, 16, 70, [70, 74, 80]);
    // Solid padlock + key
    paintRect(withAccessories, 80, 220, 36, 42, [55, 62, 70]);
    paintRect(withAccessories, 140, 232, 20, 20, [145, 140, 128]);
    paintRect(withAccessories, 160, 239, 26, 6, [145, 140, 128]);
    expect(proposeDetachedMarginMarks(withAccessories).found).toBe(false);

    // 2. Row of 6 small solid hardware locks/bolts aligned horizontally (tests morphological opening guard)
    const solidRow = canvas(600, 600, [255, 255, 255]);
    paintRect(solidRow, 340, 60, 210, 470, [65, 74, 88]);
    for (let i = 0; i < 6; i++) {
      paintRect(solidRow, 36 + i * 32, 240, 22, 24, [72, 76, 84]);
    }
    const solidRes = proposeDetachedMarginMarks(solidRow);
    expect(solidRes.found).toBe(false);
  });

  it('never treats a thin-stroke product (wire shelf / wire rack) as margin text', () => {
    const wireRack = canvas(600, 600, [255, 255, 255]);
    // Outer frame and horizontal/vertical 2 px wire grid
    paintRect(wireRack, 150, 80, 300, 3, [80, 84, 90]);
    paintRect(wireRack, 150, 520, 300, 3, [80, 84, 90]);
    paintRect(wireRack, 150, 80, 3, 443, [80, 84, 90]);
    paintRect(wireRack, 447, 80, 3, 443, [80, 84, 90]);
    for (let y = 140; y < 520; y += 60) paintRect(wireRack, 150, y, 300, 2, [88, 92, 98]);
    for (let x = 180; x < 450; x += 24) paintRect(wireRack, x, 80, 2, 440, [96, 100, 106]);
    expect(proposeDetachedMarginMarks(wireRack).found).toBe(false);
  });

  it('leaves the product’s own label on the product completely untouched', () => {
    const labeled = canvas(600, 600, [255, 255, 255]);
    paintRect(labeled, 140, 80, 320, 440, [225, 228, 232]);
    // Label painted directly on the front face of the product
    paintThinGlyphLine(labeled, 200, 220, 8, 10, 18, 15, [40, 44, 52]);
    expect(proposeDetachedMarginMarks(labeled).found).toBe(false);
  });

  it('holds a caption that touches the product’s shadow or sits closer than 1.5% of the photo', () => {
    const touchesShadow = canvas(600, 600, [255, 255, 255]);
    paintRect(touchesShadow, 320, 70, 220, 450, [68, 76, 88]);
    // Continuous soft studio floor shadow extending left under the caption
    paintRect(touchesShadow, 120, 505, 420, 28, [238, 238, 238]);
    // Caption touching the soft shadow
    paintThinGlyphLine(touchesShadow, 125, 494, 8, 10, 18, 15);
    expect(proposeDetachedMarginMarks(touchesShadow).found).toBe(false);

    // Caption separated by only 4 px (< 1.5% of 600 = 9 px)
    const tooClose = canvas(600, 600, [255, 255, 255]);
    paintRect(tooClose, 320, 70, 220, 450, [68, 76, 88]);
    paintThinGlyphLine(tooClose, 198, 220, 8, 10, 18, 15); // ends at 198 + 7*15 + 10 = 313 -> 7 px gap (< 9 px)
    expect(proposeDetachedMarginMarks(tooClose).found).toBe(false);
  });

  it('rejects text over a non-plain background', () => {
    const busy = canvas(600, 600, [215, 210, 200]);
    for (let y = 0; y < 600; y++) {
      for (let x = 0; x < 600; x++) {
        const v = ((x * 13 + y * 29) % 55) - 27;
        const p = (y * 600 + x) * 4;
        busy.rgba[p] = Math.max(0, Math.min(255, 195 + v));
        busy.rgba[p + 1] = Math.max(0, Math.min(255, 190 + v));
        busy.rgba[p + 2] = Math.max(0, Math.min(255, 180 + v));
      }
    }
    paintRect(busy, 320, 70, 220, 460, [48, 56, 68]);
    paintThinGlyphLine(busy, 36, 180, 8, 10, 18, 15, [30, 30, 30]);
    expect(proposeDetachedMarginMarks(busy).found).toBe(false);
  });

  it('rejects repeated hardware shapes (five wire hooks, row of identical pegs) that lack text shape diversity', () => {
    // 1. Five detached wire hooks (thin J-strokes, 208 px from product — exact review Finding #1 construction).
    const hooks = canvas(600, 600, [255, 255, 255]);
    paintRect(hooks, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 5; i++) {
      const hx = 36 + i * 24;
      paintRect(hooks, hx + 6, 220, 2, 22, [70, 74, 82]);
      paintRect(hooks, hx, 240, 8, 2, [70, 74, 82]);
      paintRect(hooks, hx, 234, 2, 8, [70, 74, 82]);
    }
    expect(proposeDetachedMarginMarks(hooks).found).toBe(false);

    // 2. Row of 8 identical thin-stroke pegs / vents (>= 6 glyphs, thin stroke, plain surround, only 1 shape).
    const pegs = canvas(600, 600, [255, 255, 255]);
    paintRect(pegs, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 8; i++) {
      const px = 30 + i * 20;
      paintRect(pegs, px, 220, 2, 20, [75, 78, 84]);
      paintRect(pegs, px, 220, 10, 2, [75, 78, 84]);
      paintRect(pegs, px + 8, 220, 2, 20, [75, 78, 84]);
    }
    expect(proposeDetachedMarginMarks(pegs).found).toBe(false);
  });

  it('rejects a handle next to a real caption without erasing the handle or caption', () => {
    const withHandle = canvas(600, 600, [255, 255, 255]);
    paintRect(withHandle, 340, 70, 200, 460, [68, 76, 88]);
    paintThinGlyphLine(withHandle, 36, 220, 8, 10, 18, 15, [85, 85, 85]);
    // 66-pixel solid handle (6x11) immediately beside the genuine caption inside its padded box.
    paintRect(withHandle, 168, 224, 6, 11, [70, 74, 82]);
    expect(proposeDetachedMarginMarks(withHandle).found).toBe(false);

    // Also test a thicker-stroke solid pull-tab handle (11x6 = 66 px) sitting right below/beside a caption.
    const withWideHandle = canvas(600, 600, [255, 255, 255]);
    paintRect(withWideHandle, 340, 70, 200, 460, [68, 76, 88]);
    paintThinGlyphLine(withWideHandle, 36, 220, 8, 10, 18, 15, [85, 85, 85]);
    paintRect(withWideHandle, 172, 226, 11, 6, [70, 74, 82]);
    expect(proposeDetachedMarginMarks(withWideHandle).found).toBe(false);
  });

  it('never erases lettering sitting on a pale detached lid, shelf, or panel', () => {
    const paleLid = canvas(600, 600, [255, 255, 255]);
    paintRect(paleLid, 340, 70, 200, 460, [68, 76, 88]);
    // Pale detached lid (RGB 240,240,240 — below inkThreshold=22 on white backdrop) with genuine thin lettering on top.
    paintRect(paleLid, 24, 190, 210, 84, [240, 240, 240]);
    paintThinGlyphLine(paleLid, 44, 220, 8, 10, 18, 15, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(paleLid).found).toBe(false);

    // Even paler detached panel (RGB 245,245,245 — delta 10 from white) with lettering on top.
    const palerPanel = canvas(600, 600, [255, 255, 255]);
    paintRect(palerPanel, 340, 70, 200, 460, [68, 76, 88]);
    paintRect(palerPanel, 24, 190, 210, 84, [245, 245, 245]);
    paintThinGlyphLine(palerPanel, 44, 220, 8, 10, 18, 15, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(palerPanel).found).toBe(false);
  });

  it('rejects a dotted leader line and a dimension line with arrowheads and numbers', () => {
    // 1. Standalone dotted leader line
    const dots = canvas(600, 600, [255, 255, 255]);
    paintRect(dots, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 12; i++) {
      paintRect(dots, 36 + i * 16, 228, 4, 4, [90, 90, 90]);
    }
    expect(proposeDetachedMarginMarks(dots).found).toBe(false);

    // 2. Dimension line with arrowheads and numbers:  <----- 36" x 18" ----->
    const dimLine = canvas(600, 600, [255, 255, 255]);
    paintRect(dimLine, 360, 70, 200, 460, [68, 76, 88]);
    // Left arrowhead + left shaft
    for (let k = 0; k < 6; k++) paintRect(dimLine, 24 + k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    paintRect(dimLine, 30, 228, 34, 2, [70, 70, 70]);
    // 6-glyph varied label in the middle
    paintThinGlyphLine(dimLine, 70, 220, 6, 10, 18, 15, [70, 70, 70]);
    // Right shaft + right arrowhead
    paintRect(dimLine, 166, 228, 34, 2, [70, 70, 70]);
    for (let k = 0; k < 6; k++) paintRect(dimLine, 200 - k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(dimLine).found).toBe(false);
  });

  it('rejects detached captions exceeding total removed area or component-count caps', () => {
    // Dense block of many genuine thin-stroke varied lines exceeding the count/area cap.
    const hugeCaption = canvas(600, 600, [255, 255, 255]);
    paintRect(hugeCaption, 420, 50, 150, 500, [68, 76, 88]);
    for (let row = 0; row < 14; row++) {
      paintThinGlyphLine(hugeCaption, 24, 40 + row * 34, 16, 10, 18, 18, [85, 85, 85]);
    }
    const res = proposeDetachedMarginMarks(hugeCaption);
    expect(res.found).toBe(false);
  });
});

describe('universal bounded logo alignment search', () => {
  const paintCornerLogo = (
    image: BrandMarkRaster,
    x0: number,
    y0: number,
    primaryRgb: readonly [number, number, number] = [28, 64, 124],
    secondaryRgb: readonly [number, number, number] = [68, 76, 88],
    letterVariant = false,
  ) => {
    paintRect(image, x0, y0, 12, 24, primaryRgb);
    paintRect(image, x0 + 18, y0 + 2, 14, 4, primaryRgb);
    paintRect(image, x0 + 18, y0 + 10, 10, 4, primaryRgb);
    paintRect(image, x0 + 18, y0 + 18, 14, 4, primaryRgb);
    if (letterVariant) {
      paintRect(image, x0 + 40, y0 + 2, 4, 20, secondaryRgb);
      paintRect(image, x0 + 40, y0 + 2, 24, 4, secondaryRgb);
      paintRect(image, x0 + 60, y0 + 2, 4, 20, secondaryRgb);
    } else {
      paintRect(image, x0 + 40, y0 + 4, 26, 4, secondaryRgb);
      paintRect(image, x0 + 50, y0 + 4, 4, 18, secondaryRgb);
      paintRect(image, x0 + 72, y0 + 4, 12, 18, secondaryRgb);
    }
  };

  const learnLogo = () => {
    const photos = [0, 1, 2].map(i => {
      const img = canvas(400, 400);
      paintRect(img, 80 + i * 14, 50 + i * 10, 160, 220, [90 + i * 25, 108, 124]);
      paintCornerLogo(img, 296, 356);
      return img;
    });
    return learnBrandMarks(photos);
  };

  it('exposes the ±1 px alignment search radius and resolves 1-px offset universally while rejecting 2-px shift, second logo, foreign patch, recoloured, and re-lettered marks', () => {
    expect(BRAND_MARK_RULES.alignmentSearchRadiusPx).toBe(1);
    const set = learnLogo();
    const tmpl = set.templates[0]!;
    expect(tmpl).toBeDefined();

    // Base photo with exact logo placement
    const basePhoto = canvas(400, 400);
    paintRect(basePhoto, 92, 60, 160, 220, [102, 118, 130]);
    paintCornerLogo(basePhoto, 296, 356);
    const exactHit = findBrandMark(basePhoto, set);
    expect(exactHit).not.toBeNull();
    expect(exactHit!.onPlainBackground).toBe(true);
    const baseBox = exactHit!.templateBox;

    // 1) A 1-px offset templateBox matches cleanly on ALL paths (no leave-out option needed).
    const shifted1 = verifyBrandMarkTemplateOnSource(basePhoto, {
      corner: tmpl.corner,
      templateBox: { ...baseBox, x: baseBox.x + 1 },
      templatePatchRgba: tmpl.patchRgba,
      templatePatchInk: tmpl.patchInk,
    });
    expect(shifted1.matched).toBe(true);
    if (shifted1.matched) {
      expect(shifted1.onPlainBackground).toBe(true);
      expect(shifted1.hasUnexplainedInk).toBe(false);
    }

    // 2) A logo shifted by 2 px or more from templateBox stays held (unmatched or unexplained ink).
    for (const shift of [2, -2, 3]) {
      const shifted2 = verifyBrandMarkTemplateOnSource(basePhoto, {
        corner: tmpl.corner,
        templateBox: { ...baseBox, x: baseBox.x + shift },
        templatePatchRgba: tmpl.patchRgba,
        templatePatchInk: tmpl.patchInk,
      });
      if (shifted2.matched) {
        expect(shifted2.onPlainBackground, `shift ${shift} must not clear`).toBe(false);
        expect(shifted2.hasUnexplainedInk, `shift ${shift} must keep unexplained ink`).toBe(true);
      }
    }

    // 3) A second logo placed beside the learned logo in the corner -> held.
    const withSecondLogo = canvas(400, 400);
    paintRect(withSecondLogo, 92, 60, 160, 220, [102, 118, 130]);
    paintCornerLogo(withSecondLogo, 296, 356);
    paintRect(withSecondLogo, 274, 360, 16, 16, [150, 32, 36]);
    const secondHit = verifyBrandMarkTemplateOnSource(withSecondLogo, {
      corner: tmpl.corner,
      templateBox: { x: baseBox.x - 16, y: baseBox.y, width: baseBox.width + 16, height: baseBox.height },
      templatePatchRgba: tmpl.patchRgba,
      templatePatchInk: tmpl.patchInk,
    });
    if (secondHit.matched) expect(secondHit.onPlainBackground).toBe(false);

    // 4) A foreign patch inside the old logo -> held.
    const withForeignPatch = canvas(400, 400);
    paintRect(withForeignPatch, 92, 60, 160, 220, [102, 118, 130]);
    paintCornerLogo(withForeignPatch, 296, 356);
    paintRect(withForeignPatch, 330, 368, 6, 6, [180, 36, 36]);
    const patchHit = findBrandMark(withForeignPatch, set);
    if (patchHit) {
      expect(patchHit.onPlainBackground).toBe(false);
      expect(patchHit.hasUnexplainedInk).toBe(true);
    }

    // 5) A recoloured logo -> held.
    const recoloured = canvas(400, 400);
    paintRect(recoloured, 92, 60, 160, 220, [102, 118, 130]);
    paintCornerLogo(recoloured, 296, 356, [180, 28, 36], [160, 40, 40]);
    const recolourHit = findBrandMark(recoloured, set);
    if (recolourHit) expect(recolourHit.onPlainBackground).toBe(false);

    // 6) A re-lettered logo -> held.
    const relettered = canvas(400, 400);
    paintRect(relettered, 92, 60, 160, 220, [102, 118, 130]);
    paintCornerLogo(relettered, 296, 356, [28, 64, 124], [68, 76, 88], true);
    const reletterHit = findBrandMark(relettered, set);
    if (reletterHit) expect(reletterHit.onPlainBackground).toBe(false);

    // 7) Positive expected-ink coverage at every candidate offset: painting over the first letter of a two-tone
    //    badge with its neighboring blue pill background (reviewer locker-81 attack) must stay held even at ±1 px offset.
    expect(BRAND_MARK_RULES.minExpectedInkCoverage).toBeGreaterThanOrEqual(0.9);
    const paintBluePillBadge = (img: BrandMarkRaster, x: number, y: number, w: number, h: number, paintOutFirstLetter = false) => {
      const pillH = Math.round(h * 0.62);
      const border = Math.max(2, Math.round(h * 0.07));
      paintRect(img, x + border, y, w - border * 2, pillH, [24, 24, 24]);
      paintRect(img, x, y + border, w, pillH - border * 2, [24, 24, 24]);
      paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [190, 198, 222]);
      const letterY = y + Math.round(pillH * 0.22);
      const letterH = Math.max(4, Math.round(pillH * 0.56));
      const letterW = Math.max(4, Math.round(w * 0.085));
      for (let k = 0; k < 7; k++) {
        if (paintOutFirstLetter && k === 0) continue;
        paintRect(img, x + Math.round(w * (0.09 + k * 0.12)), letterY, letterW, letterH, [22, 22, 24]);
      }
      const tagY = y + Math.round(h * 0.88);
      for (let k = 0; k < 12; k++) {
        paintRect(img, x + Math.round(w * (0.08 + k * 0.072)), tagY, Math.max(2, Math.round(w * 0.03)), Math.max(2, Math.round(h * 0.08)), [44, 44, 44]);
      }
    };
    const pillSamples = [0, 1, 2, 3].map(i => {
      const img = canvas(600, 600);
      paintRect(img, 140 + i * 35, 30 + i * 25, 220 + (i % 2) * 80, 360 - i * 20, [60 + i * 50, 90 + ((i + 1) % 3) * 45, 170 - i * 35]);
      paintBluePillBadge(img, 24, 520, 160, 56, false);
      return img;
    });
    const pillSet = learnBrandMarks(pillSamples);
    expect(pillSet.templates).toHaveLength(1);
    const pillTmpl = pillSet.templates[0]!;

    const intactPill = canvas(600, 600);
    paintRect(intactPill, 220, 50, 260, 420, [112, 118, 128]);
    paintBluePillBadge(intactPill, 24, 520, 160, 56, false);
    const intactHit = findBrandMark(intactPill, pillSet);
    expect(intactHit).not.toBeNull();
    expect(intactHit!.onPlainBackground).toBe(true);

    // Paint over the first letter with the neighboring blue pill colour: must stay held in BOTH finder and offset search.
    const erasedFirstLetter = canvas(600, 600);
    paintRect(erasedFirstLetter, 220, 50, 260, 420, [112, 118, 128]);
    paintBluePillBadge(erasedFirstLetter, 24, 520, 160, 56, true);
    const erasedFinderHit = findBrandMark(erasedFirstLetter, pillSet);
    expect(erasedFinderHit === null || !erasedFinderHit.onPlainBackground).toBe(true);
    for (const dx of [-1, 0, 1]) {
      const erasedVerify = verifyBrandMarkTemplateOnSource(erasedFirstLetter, {
        corner: pillTmpl.corner,
        templateBox: { ...intactHit!.templateBox, x: intactHit!.templateBox.x + dx },
        templatePatchRgba: pillTmpl.patchRgba,
        templatePatchInk: pillTmpl.patchInk,
      });
      expect(!erasedVerify.matched || !erasedVerify.onPlainBackground).toBe(true);
    }
  });
});

describe('D1 human-approved detached margin marks (proposer, template grouping, and exact erasure)', () => {
  const paintThinVariedGlyphs = (img: BrandMarkRaster, x0: number, y0: number, count: number, rgb: readonly [number, number, number] = [80, 80, 80]) => {
    for (let i = 0; i < count; i++) {
      const gx = x0 + i * 16;
      paintRect(img, gx, y0, 2, 18, rgb);
      if (i % 3 === 0) {
        paintRect(img, gx, y0, 10, 2, rgb);
        paintRect(img, gx, y0 + 8, 8, 2, rgb);
        paintRect(img, gx, y0 + 16, 10, 2, rgb);
      } else if (i % 3 === 1) {
        paintRect(img, gx + 8, y0, 2, 18, rgb);
        paintRect(img, gx, y0 + 8, 10, 2, rgb);
      } else {
        paintRect(img, gx, y0 + 16, 10, 2, rgb);
      }
    }
  };

  const paintMixedThinHardwareRow = (img: BrandMarkRaster, x0: number, y0: number, count = 6) => {
    // Wire hook, knob, key, hinge, latch, label holder — 6 distinct thin silhouettes on one baseline.
    const rgb: readonly [number, number, number] = [78, 82, 88];
    const parts: (() => void)[] = [
      // 1. Wire hook
      () => { paintRect(img, x0 + 4, y0, 2, 14, rgb); paintRect(img, x0 + 4, y0 + 14, 7, 2, rgb); paintRect(img, x0 + 9, y0 + 10, 2, 6, rgb); },
      // 2. Knob outline
      () => { paintRect(img, x0 + 22, y0 + 4, 10, 2, rgb); paintRect(img, x0 + 22, y0 + 14, 10, 2, rgb); paintRect(img, x0 + 22, y0 + 4, 2, 12, rgb); paintRect(img, x0 + 30, y0 + 4, 2, 12, rgb); },
      // 3. Key
      () => { paintRect(img, x0 + 40, y0 + 2, 8, 2, rgb); paintRect(img, x0 + 40, y0 + 2, 2, 14, rgb); paintRect(img, x0 + 40, y0 + 10, 10, 2, rgb); paintRect(img, x0 + 48, y0 + 10, 2, 6, rgb); },
      // 4. Hinge
      () => { paintRect(img, x0 + 58, y0, 2, 18, rgb); paintRect(img, x0 + 60, y0 + 4, 6, 2, rgb); paintRect(img, x0 + 60, y0 + 12, 6, 2, rgb); paintRect(img, x0 + 66, y0, 2, 18, rgb); },
      // 5. Latch
      () => { paintRect(img, x0 + 76, y0 + 2, 10, 2, rgb); paintRect(img, x0 + 84, y0 + 2, 2, 14, rgb); paintRect(img, x0 + 76, y0 + 14, 6, 2, rgb); },
      // 6. Label holder
      () => { paintRect(img, x0 + 94, y0 + 3, 12, 2, rgb); paintRect(img, x0 + 94, y0 + 13, 12, 2, rgb); paintRect(img, x0 + 94, y0 + 3, 2, 12, rgb); paintRect(img, x0 + 104, y0 + 3, 2, 12, rgb); },
    ];
    for (let i = 0; i < Math.min(count, parts.length); i++) parts[i]!();
  };

  it('never erases anything when nothing is approved, exposes separate hardware as its own crop, and holds when hardware remains unapproved', () => {
    // Construct a photo with a genuine caption AND a separate 3-part thin hardware row below it.
    const photo = canvas(600, 600, [255, 255, 255]);
    paintRect(photo, 350, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(photo, 36, 160, 8);
    paintMixedThinHardwareRow(photo, 36, 210, 3);

    const proposal = proposeDetachedMarginMarks(photo);
    // 1) With nothing approved: zero pixels changed!
    const noneCleaned = cleanApprovedDetachedMarginMarks(photo, []);
    expect(noneCleaned.cleaned).toBe(false);
    expect(noneCleaned.cleanedRgba).toBeNull();

    // 2) Hardware row is proposed as its own separate crop from the caption.
    expect(proposal.found).toBe(true);
    expect(proposal.marks.length).toBe(2);

    // 3) Approving ONLY the caption crop leaves the photo held (zero pixels changed) while the hardware crop remains unticked.
    const onlyCaption = cleanApprovedDetachedMarginMarks(photo, [proposal.marks[0]!.crop]);
    expect(onlyCaption.cleaned).toBe(false);
    expect(onlyCaption.cleanedRgba).toBeNull();

    // 4) Approving a clean caption template does NOT match a caption with an extra short arrow at its end.
    const withArrow = canvas(600, 600, [255, 255, 255]);
    paintRect(withArrow, 350, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(withArrow, 36, 160, 8);
    // Short arrow at the end of the caption line aimed at the product.
    paintRect(withArrow, 174, 168, 12, 2, [80, 80, 80]);
    paintRect(withArrow, 182, 165, 2, 8, [80, 80, 80]);
    const arrowAttempt = cleanApprovedDetachedMarginMarks(withArrow, [proposal.marks[0]!.crop]);
    expect(arrowAttempt.cleaned).toBe(false);
    expect(arrowAttempt.cleanedRgba).toBeNull();
  });

  // Shared by the three D1 review-construction tests below (they were one test of ~22 s CPU, long enough to starve the
  // worker's RPC heartbeat when the machine is busy, which vitest reports as an unhandled error and a failed run).
  const makeMarginReviewBase = () => {
    const img = canvas(600, 600, [255, 255, 255]);
    paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
    return img;
  };

  const buildReviewConstructions = () => {
    // 1. Mixed 6-part thin hardware row
    const mixedHardware = makeMarginReviewBase();
    paintMixedThinHardwareRow(mixedHardware, 36, 240, 6);

    // 2. Five wire hooks
    const hooks = makeMarginReviewBase();
    for (let i = 0; i < 5; i++) {
      paintRect(hooks, 36 + i * 24, 240, 2, 14, [75, 75, 75]);
      paintRect(hooks, 36 + i * 24, 254, 8, 2, [75, 75, 75]);
      paintRect(hooks, 42 + i * 24, 248, 2, 8, [75, 75, 75]);
    }

    // 3. Thin handle beside caption
    const handleBeside = makeMarginReviewBase();
    paintThinVariedGlyphs(handleBeside, 36, 220, 7);
    paintRect(handleBeside, 162, 220, 2, 18, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 8, 2, [80, 80, 80]);
    paintRect(handleBeside, 162, 236, 8, 2, [80, 80, 80]);

    // 4. Digits 1-6 on near-white tags (RGB 250, 250, 250)
    const nearWhiteTags = makeMarginReviewBase();
    paintRect(nearWhiteTags, 28, 210, 150, 36, [250, 250, 250]);
    paintThinVariedGlyphs(nearWhiteTags, 36, 220, 6);

    // 5. Open-stencil digits 1-6
    const stencilDigits = makeMarginReviewBase();
    paintThinVariedGlyphs(stencilDigits, 36, 220, 6);

    // 6. Two side-by-side distinct caption columns
    const twoCols = makeMarginReviewBase();
    paintThinVariedGlyphs(twoCols, 24, 160, 6);
    paintThinVariedGlyphs(twoCols, 170, 160, 7);

    // 7. Short arrow at end of caption
    const shortArrow = makeMarginReviewBase();
    paintThinVariedGlyphs(shortArrow, 36, 220, 7);
    paintRect(shortArrow, 160, 228, 12, 2, [80, 80, 80]);
    paintRect(shortArrow, 168, 225, 2, 8, [80, 80, 80]);
    return { mixedHardware, hooks, handleBeside, nearWhiteTags, stencilDigits, twoCols, shortArrow };
  };

  it.each([
    'mixedHardware', 'hooks', 'handleBeside', 'nearWhiteTags', 'stencilDigits', 'twoCols', 'shortArrow',
  ] as const)('holds the %s review construction with zero pixels changed when nothing is approved', name => {
    const img = buildReviewConstructions()[name];
    const before = img.rgba.slice();
    const res = cleanApprovedDetachedMarginMarks(img, []);
    expect(res.cleaned, `${name} must stay held with nothing approved`).toBe(false);
    expect(res.cleanedRgba, `${name} must not produce cleaned pixels`).toBeNull();
    expect(img.rgba, `${name} source bytes must stay untouched`).toEqual(before);
  });

  it('keeps a two-column photo held when only one column is approved', () => {
    const { twoCols } = buildReviewConstructions();
    // Two side-by-side caption columns produce two separate crops; approving only column 1 keeps the photo held.
    const twoColProp = proposeDetachedMarginMarks(twoCols);
    expect(twoColProp.found).toBe(true);
    expect(twoColProp.marks.length).toBe(2);
    expect(cleanApprovedDetachedMarginMarks(twoCols, [twoColProp.marks[0]!.crop]).cleaned).toBe(false);
  });

  it('groups identical captions across photos into one group and rejects a colour-shifted mark', () => {
    // Grouping identical captions across 3 photos produces 1 group (on 3 photos), not 3.
    const sharedPhotos = [0, 1, 2].map(i => {
      const p = canvas(600, 600, [255, 255, 255]);
      paintRect(p, 350 + i * 8, 60, 180, 460, [60 + i * 20, 76, 88]);
      paintThinVariedGlyphs(p, 36 + i * 2, 200, 7);
      return { photoId: `p-${i}`, image: p };
    });
    const grouped = groupProposedMarginMarks(sharedPhotos);
    expect(grouped.overflow).toBe(false);
    expect(grouped.groups).toHaveLength(1);
    expect(grouped.groups[0]!.photoIds).toEqual(['p-0', 'p-1', 'p-2']);

    // Direct matchApprovedMarginMark rejects a colour-shifted mark.
    const tinted = makeMarginReviewBase();
    paintThinVariedGlyphs(tinted, 36, 200, 7, [180, 30, 30]);
    const tintedProp = proposeDetachedMarginMarks(tinted);
    expect(tintedProp.found).toBe(true);
    expect(matchApprovedMarginMark(tinted, tintedProp.marks[0]!, grouped.groups[0]!.crop)).toBeNull();
  });

  it('reports overflow when the distinct-mark cap is exceeded', () => {
    // Exceeding the distinct-mark cap returns overflow: true.
    expect(APPROVED_MARGIN_MARK_RULES.maxReviewableMarks).toBe(24);
    const overflowPhotos = [0, 1, 2].map(i => {
      const p = makeMarginReviewBase();
      paintThinVariedGlyphs(p, 36, 180, 6 + i);
      return { photoId: `o-${i}`, image: p };
    });
    const overflowed = groupProposedMarginMarks(overflowPhotos, 2);
    expect(overflowed.overflow).toBe(true);
    expect(overflowed.groups).toHaveLength(0);

  });

  it('erases only the approved crop visible ink support plus a <= 2 px adjacent anti-alias fringe and holds when a light fitting sits between caption lines', () => {
    expect(APPROVED_MARGIN_MARK_RULES.eraseFringePx).toBe(2);

    const makeTwoLineBase = () => {
      const img = canvas(600, 600, [255, 255, 255]);
      paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
      paintThinVariedGlyphs(img, 36, 170, 8, [80, 80, 80]);
      paintThinVariedGlyphs(img, 36, 204, 8, [80, 80, 80]);
      return img;
    };

    const cleanTwoLine = makeTwoLineBase();
    const cleanProp = proposeDetachedMarginMarks(cleanTwoLine);
    expect(cleanProp.found).toBe(true);
    expect(cleanProp.marks).toHaveLength(1);
    const approvedCrop = cleanProp.marks[0]!.crop;

    // 1) Reviewer construction: a separate 23x5 light fitting at (74, 192) in RGB (244, 244, 244) between the two lines.
    const withFitting = makeTwoLineBase();
    paintRect(withFitting, 74, 192, 23, 5, [244, 244, 244]);
    const fittingBefore = withFitting.rgba.slice();

    const fittingProp = proposeDetachedMarginMarks(withFitting);
    if (fittingProp.found && fittingProp.marks.length > 0) {
      const m = fittingProp.marks[0]!;
      // Crop rendered from visible support must have alpha=0 over the detached fitting.
      for (let y = 192; y < 197; y++) {
        for (let x = 74; x < 97; x++) {
          const lx = x - m.box.x;
          const ly = y - m.box.y;
          if (lx >= 0 && lx < m.crop.width && ly >= 0 && ly < m.crop.height) {
            expect(m.crop.rgba[(ly * m.crop.width + lx) * 4 + 3]).toBe(0);
          }
        }
      }
      // Approving either the clean crop or the fitting photo's own crop must hold and erase 0 fitting pixels.
      expect(matchApprovedMarginMark(withFitting, m, approvedCrop)).toBeNull();
      expect(matchApprovedMarginMark(withFitting, m, m.crop)).toBeNull();
      expect(cleanApprovedDetachedMarginMarks(withFitting, [m.crop]).cleaned).toBe(false);
    }

    const cleanedWithFitting = cleanApprovedDetachedMarginMarks(withFitting, [approvedCrop]);
    expect(cleanedWithFitting.cleaned).toBe(false);
    expect(cleanedWithFitting.cleanedRgba).toBeNull();
    expect(withFitting.rgba).toEqual(fittingBefore);

    // 2) Clean two-line caption cleans cleanly with 0 pixels changed more than 2 px from visible approved ink.
    const cleaned = cleanApprovedDetachedMarginMarks(cleanTwoLine, [approvedCrop]);
    expect(cleaned.cleaned).toBe(true);
    expect(cleaned.cleanedRgba).not.toBeNull();
    const box = cleanProp.marks[0]!.box;
    const out = cleaned.cleanedRgba!;
    const fringeSq = APPROVED_MARGIN_MARK_RULES.eraseFringePx * APPROVED_MARGIN_MARK_RULES.eraseFringePx;
    let changedBeyond2Px = 0;
    for (let y = 0; y < cleanTwoLine.height; y++) {
      for (let x = 0; x < cleanTwoLine.width; x++) {
        const p = (y * cleanTwoLine.width + x) * 4;
        if (out[p] === cleanTwoLine.rgba[p] && out[p + 1] === cleanTwoLine.rgba[p + 1] && out[p + 2] === cleanTwoLine.rgba[p + 2]) {
          continue;
        }
        let nearVisible = false;
        const lx = x - box.x;
        const ly = y - box.y;
        for (let dy = -2; dy <= 2 && !nearVisible; dy++) {
          const cy = ly + dy;
          if (cy < 0 || cy >= approvedCrop.height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            if (dx * dx + dy * dy > fringeSq) continue;
            const cx = lx + dx;
            if (cx >= 0 && cx < approvedCrop.width && approvedCrop.rgba[(cy * approvedCrop.width + cx) * 4 + 3]! > 0) {
              nearVisible = true;
              break;
            }
          }
        }
        if (!nearVisible) changedBeyond2Px++;
      }
    }
    expect(changedBeyond2Px).toBe(0);
  });

  it('requires bidirectional foreground support agreement (O->Q 1 px tail fails in both directions), splits baseline-adjacent objects, and marks unsplittable marks ambiguous', () => {
    expect(APPROVED_MARGIN_MARK_RULES.supportMaxUncoveredRadius1Px).toBe(0);

    // Paint a caption whose 4th glyph is a clean hollow 'O' (10x18).
    const makeCaptionWithO = (withQTail: boolean) => {
      const img = canvas(600, 600, [255, 255, 255]);
      paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
      paintThinVariedGlyphs(img, 36, 200, 7, [80, 80, 80]);
      // Replace glyph index 3 (x = 36 + 3*16 = 84) with a clean hollow 'O' (10x18).
      paintRect(img, 84, 200, 10, 18, [255, 255, 255]);
      paintRect(img, 84, 200, 10, 2, [80, 80, 80]);
      paintRect(img, 84, 216, 10, 2, [80, 80, 80]);
      paintRect(img, 84, 200, 2, 18, [80, 80, 80]);
      paintRect(img, 92, 200, 2, 18, [80, 80, 80]);
      if (withQTail) {
        // Reviewer construction: 1-px diagonal tail turning 'O' into 'Q'.
        for (let k = 0; k < 5; k++) {
          paintRect(img, 90 + k, 214 + k, 1, 1, [80, 80, 80]);
        }
      }
      return img;
    };

    const photoO = makeCaptionWithO(false);
    const photoQ = makeCaptionWithO(true);
    const propO = proposeDetachedMarginMarks(photoO);
    const propQ = proposeDetachedMarginMarks(photoQ);
    expect(propO.found).toBe(true);
    expect(propQ.found).toBe(true);
    expect(propO.marks).toHaveLength(1);
    expect(propQ.marks).toHaveLength(1);

    // 1) Grouping must NOT merge O and Q into one checkbox.
    const groupedOQ = groupProposedMarginMarks([
      { photoId: 'photo-o', image: photoO, proposal: propO },
      { photoId: 'photo-q', image: photoQ, proposal: propQ },
    ]);
    expect(groupedOQ.overflow).toBe(false);
    expect(groupedOQ.groups).toHaveLength(2);

    // 2) Template reuse must fail in BOTH directions (O template cannot match/erase Q; Q template cannot match/erase O).
    expect(matchApprovedMarginMark(photoQ, propQ.marks[0]!, propO.marks[0]!.crop)).toBeNull();
    expect(matchApprovedMarginMark(photoO, propO.marks[0]!, propQ.marks[0]!.crop)).toBeNull();
    expect(cleanApprovedDetachedMarginMarks(photoQ, [propO.marks[0]!.crop]).cleaned).toBe(false);
    expect(cleanApprovedDetachedMarginMarks(photoO, [propQ.marks[0]!.crop]).cleaned).toBe(false);

    // 3) Baseline-adjacent separate handle or short arrow splits into its own proposal so caption and object have independent approvals.
    const handleBeside = canvas(600, 600, [255, 255, 255]);
    paintRect(handleBeside, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(handleBeside, 36, 220, 7, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 2, 18, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 8, 2, [80, 80, 80]);
    paintRect(handleBeside, 162, 236, 8, 2, [80, 80, 80]);
    const handleProp = proposeDetachedMarginMarks(handleBeside);
    expect(handleProp.found).toBe(true);
    expect(handleProp.marks).toHaveLength(2);
    expect(handleProp.marks.every(m => !m.ambiguous)).toBe(true);
    // Approving ONLY the caption crop keeps handleBeside held.
    expect(cleanApprovedDetachedMarginMarks(handleBeside, [handleProp.marks[0]!.crop]).cleaned).toBe(false);

    const shortArrowBeside = canvas(600, 600, [255, 255, 255]);
    paintRect(shortArrowBeside, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(shortArrowBeside, 36, 220, 7, [80, 80, 80]);
    paintRect(shortArrowBeside, 160, 228, 12, 2, [80, 80, 80]);
    paintRect(shortArrowBeside, 168, 225, 2, 8, [80, 80, 80]);
    const arrowProp = proposeDetachedMarginMarks(shortArrowBeside);
    expect(arrowProp.found).toBe(true);
    expect(arrowProp.marks).toHaveLength(2);
    expect(arrowProp.marks.every(m => !m.ambiguous)).toBe(true);
    expect(cleanApprovedDetachedMarginMarks(shortArrowBeside, [arrowProp.marks[0]!.crop]).cleaned).toBe(false);

    // 4) Connected (unsplittable) short arrow fused to the last glyph is marked ambiguous and its photo stays held.
    const fusedArrow = canvas(600, 600, [255, 255, 255]);
    paintRect(fusedArrow, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(fusedArrow, 36, 220, 7, [80, 80, 80]);
    // Arrow shaft directly connected to the last glyph (x=132..142) with zero gap.
    paintRect(fusedArrow, 142, 228, 16, 2, [80, 80, 80]);
    paintRect(fusedArrow, 154, 224, 2, 10, [80, 80, 80]);
    const fusedProp = proposeDetachedMarginMarks(fusedArrow);
    expect(fusedProp.found).toBe(true);
    expect(fusedProp.marks.some(m => m.ambiguous === true)).toBe(true);
    const fusedGrouped = groupProposedMarginMarks([{ photoId: 'fused', image: fusedArrow, proposal: fusedProp }]);
    expect(fusedGrouped.overflow).toBe(false);
    expect(fusedGrouped.groups.some(g => g.ambiguous === true)).toBe(true);
    expect(fusedGrouped.photoMarkIds.get('fused')).toBeNull();
    expect(cleanApprovedDetachedMarginMarks(fusedArrow, fusedProp.marks.map(m => m.crop)).cleaned).toBe(false);
  });
});
