import { describe, expect, it } from 'vitest';
import {
  BRAND_MARK_RULES,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  findBrandMark,
  findRenderedDetachedIslands,
  learnBrandMarks,
  type BrandMarkRaster,
} from './brandMarks';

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

/** Synthetic wordmark ("MAILBOXES · SALSBURY") matching the aspect and stroke structure of template family M1. */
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

/** Synthetic rounded blue pill badge ("SALSBURY INDUSTRIES") matching template family M2 across scale tiers. */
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

  it('documents the two real catalogue mark templates (Mailboxes wordmark at 1000px and Salsbury pill across 320/420/1000px)', () => {
    // Template 1 (M1): 1000 x 1000 Mailboxes wordmark at (754, 928, 226 x 52), 20 px right/bottom inset (22.6% x 5.2%).
    const mailboxes = [0, 1, 2].map(i => {
      const img = canvas(1000, 1000);
      paintRect(img, 220 + i * 25, 110 + i * 20, 520 - i * 20, 740 - i * 30, [160 - i * 25, 165, 172]);
      paintWordmark(img, 754, 928, 226, 52);
      return img;
    });
    // Template 2 (M2): Salsbury blue pill across three resolutions and three pre-downscaled width tiers:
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
  });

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

    // 3) Connected cable fitting: a dark cable attached to the main product extends into the corner mark box
    //    and overlaps the template's strokes. Must be reported as touching the product and never cleared.
    const withCable = canvas(320, 320);
    paintRect(withCable, 84, 40, 136, 210, [40, 52, 68]);
    // Cable runs continuously from main product (x=219, y=240) down-right into the corner mark (x=236, y=292)
    for (let t = 0; t <= 56; t++) {
      const cx = Math.round(218 + (t * 22) / 56);
      const cy = Math.round(240 + (t * 54) / 56);
      paintRect(withCable, cx, cy, 4, 4, [34, 42, 54]);
    }
    paintGapped(withCable, 232, 286, 84, 30);
    // Fitting overlaps the badge's left stroke in the same dark blue-grey range.
    paintRect(withCable, 234, 290, 8, 8, [28, 64, 124]);
    const cableHit = findBrandMark(withCable, learned);
    if (cableHit) {
      expect(cableHit.touchesProduct).toBe(true);
      expect(cableHit.onPlainBackground).toBe(false);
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
});
