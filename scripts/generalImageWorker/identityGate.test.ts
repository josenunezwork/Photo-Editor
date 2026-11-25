import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { buildCollateralRegions } from './collateralGate';
import { evaluateIdentityGate, identityErodeRadius, IDENTITY_GATE_HARD_RULES, IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE, IDENTITY_GATE_REASONS, IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE, IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE, IDENTITY_GATE_THRESHOLDS, skimageCanny, type IdentityInstance } from './identityGate';

// 128 px synthetic scene written by __fixtures__/identityGate/make-golden.py: a textured blue product with a lettering plate
// (rows 8..72, cols 8..80), a skin-tone person (cols 88..122) and a background; golden.json is identity_score.py's output.
const DIR = path.join(__dirname, '__fixtures__', 'identityGate'), W = 128, H = 128, N = W * H;
const png = async (name: string) => new Uint8Array((await decodePngPixels(fs.readFileSync(path.join(DIR, name + '.png')))).data);
const maskOf = async (name: string) => { const rgba = await png(name), m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = rgba[i * 4]! > 127 ? 1 : 0; return m; };
const golden = JSON.parse(fs.readFileSync(path.join(DIR, 'golden.json'), 'utf8')) as { rows: Record<string, { erode_px: number; frame_de_p95: number; products: Record<string, number | null>; people: Record<string, number | null> }> };
async function scene() {
  const source = await png('source'), product = await maskOf('product'), person = await maskOf('person');
  const instances = (productRole: IdentityInstance['role'] = 'protected'): IdentityInstance[] => [{ kind: 'product', mask: product, id: 'product', role: productRole }, { kind: 'person', mask: person, id: 'person' }];
  return { source, product, person, instances, cand: (name: string) => png('cand-' + name) };
}

describe('identity gate', () => {
  it.each([
    [17, 13, 1, 'b3888e059424be0c57c624d0f014d7db846dccc43af7d7d1639a0011dac31853'],
    [5, 7, 2, '1c8b63f355ddc5468c7bd45d6d07ae089348e8ad8b109923edd098183560083b'],
  ] as const)('preserves exact Canny edges on a %i × %i frame with sigma %i', (width, height, sigma, expected) => {
    const plane = Float32Array.from({ length: width * height }, (_, i) => ((i * i * 11 + i * 17) % 256) * (100 / 255));
    expect(createHash('sha256').update(skimageCanny(plane, width, height, sigma, 1, 3)).digest('hex')).toBe(expected);
  });
  it('passes identical images with every dE at 0', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('identical'), width: W, height: H, instances: s.instances() });
    expect(r.pass).toBe(true); expect(r.failures).toEqual([]);
    expect(r.measured).toEqual(['product-hue', 'product-lettering', 'person-identity']);
    for (const region of [r.metrics.products!, r.metrics.people!]) { expect(region.de_p95).toBe(0); expect(region.de_median).toBe(0); expect(region.de_frac_gt5).toBe(0); expect(region.ssim).toBe(1); }
    expect(r.metrics.frame_de_p95).toBe(0);
  });
  it('fails product-hue on a hue rotation inside the product mask and passes the same rotation outside it', async () => {
    const s = await scene();
    const inside = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue'), width: W, height: H, instances: s.instances() });
    expect(inside.pass).toBe(false); expect(inside.failures).toEqual(['product-hue']);
    expect(inside.metrics.products!.de_p95).toBeGreaterThanOrEqual(IDENTITY_GATE_THRESHOLDS.productHueDeP95);
    const outside = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue-outside'), width: W, height: H, instances: s.instances() });
    expect(outside.pass).toBe(true); expect(outside.metrics.products!.de_p95).toBe(0);
    expect(outside.metrics.frame_de_p95).toBeGreaterThan(0);
  });
  it('exempts a target product from the hue check but still measures its lettering', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue'), width: W, height: H, instances: s.instances('target') });
    expect(r.pass).toBe(true); expect(r.failures).not.toContain('product-hue');
    expect(r.metrics.products).toBeNull(); expect(r.measured).not.toContain('product-hue');
    expect(r.metrics.unmeasured['product-hue']).toBe('no protected product mask');
    expect(r.measured).toContain('product-lettering'); expect(r.metrics.lettering!.edge_f1).not.toBeNull();
    const blurred = evaluateIdentityGate({ source: s.source, candidate: await s.cand('lettering-blur'), width: W, height: H, instances: s.instances('target') }, { hardRules: { ...IDENTITY_GATE_HARD_RULES, productLettering: true } });
    expect(blurred.failures).toEqual(['product-lettering']);
  });
  it('measures lettering loss on a blurred plate; the rule is measurement-only, so it fails only when made hard', async () => {
    expect(IDENTITY_GATE_HARD_RULES.productLettering).toBe(false);
    const s = await scene(), candidate = await s.cand('lettering-blur'), input = { source: s.source, candidate, width: W, height: H, instances: s.instances() };
    const measured = evaluateIdentityGate(input);
    expect(measured.metrics.lettering!.edge_f1!).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productLetteringEdgeF1);
    expect(measured.failures).not.toContain('product-lettering');
    expect(evaluateIdentityGate(input, { hardRules: { ...IDENTITY_GATE_HARD_RULES, productLettering: true } }).failures).toContain('product-lettering');
  });
  it('fails person-identity when the person region is swapped', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('person-swap'), width: W, height: H, instances: s.instances() });
    expect(r.failures).toEqual(['person-identity']);
    expect(r.metrics.people!.ssim).toBeLessThan(IDENTITY_GATE_THRESHOLDS.personSsim);
    expect(r.metrics.people!.de_p95).toBeGreaterThanOrEqual(IDENTITY_GATE_THRESHOLDS.personDeP95);
  });
  it('passes with nothing measured when there are no masks, treats an eroded-empty product mask as unmeasured, and still checks a thin person mask without erosion', async () => {
    const s = await scene(), candidate = await s.cand('person-swap');
    const none = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H });
    expect(none).toMatchObject({ pass: true, failures: [], measured: [] });
    const sliver = new Uint8Array(N); for (let y = 20; y < 100; y++) for (let x = 100; x < 103; x++) sliver[y * W + x] = 1;
    const thinProduct = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H, instances: [{ kind: 'product', mask: sliver }] });
    expect(thinProduct).toMatchObject({ pass: true, failures: [], measured: [] });
    expect(thinProduct.metrics.unmeasured['product-hue']).toBe('protected product region is empty after erosion');
    const thinPerson = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H, instances: [{ kind: 'person', mask: sliver }] });
    expect(thinPerson.measured).toContain('person-identity');
    expect(thinPerson.pass).toBe(false);
    expect(thinPerson.notes?.some(n => /small person/i.test(n))).toBe(true);
  });
  it('fails a size mismatch as dimensions without throwing', async () => {
    const s = await scene();
    const r = evaluateIdentityGate({ source: s.source, candidate: new Uint8Array(64 * 64 * 4), width: W, height: H, instances: s.instances() });
    expect(r).toMatchObject({ pass: false, failures: ['dimensions'], measured: [] });
    expect(evaluateIdentityGate({ source: s.source, candidate: s.source, width: W, height: H, instances: [{ kind: 'product', mask: new Uint8Array(10) }] }).failures).toEqual(['dimensions']);
    expect(evaluateIdentityGate({ source: s.source, candidate: s.source, width: 0, height: H }).failures).toEqual(['dimensions']);
  });
  it('uses the scorer erosion radius max(2, round(0.004 * max(H, W)))', () => {
    expect(identityErodeRadius(1300, 1300)).toBe(5);
    expect(identityErodeRadius(517, 517)).toBe(2);
    expect(identityErodeRadius(2650, 512)).toBe(11);
    expect(identityErodeRadius(128, 128)).toBe(2);
  });
  it('fails collateral-strong only when collateral regions are passed and a strong a/c finding is present', async () => {
    const s = await scene(), candidate = await s.cand('hue-outside');
    const regions = buildCollateralRegions({ width: W, height: H, people: [s.person], products: [s.product] });
    const r = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H, instances: s.instances(), collateralRegions: regions });
    expect(r.failures).toEqual(['collateral-strong']); expect(r.measured).toContain('collateral-strong');
    expect(r.metrics.collateral!.strong.map(f => f.metric)).toContain('a_task_comparea');
    expect(evaluateIdentityGate({ source: s.source, candidate: await s.cand('identical'), width: W, height: H, instances: s.instances(), collateralRegions: regions }).pass).toBe(true);
  });
  it('matches identity_score.py on the golden fixture (dE within 0.05, ssim and edge_f1 within 0.01)', async () => {
    const s = await scene();
    for (const [name, py] of Object.entries(golden.rows)) {
      const r = evaluateIdentityGate({ source: s.source, candidate: await s.cand(name), width: W, height: H, instances: s.instances() });
      expect(r.metrics.erode_px, name).toBe(py.erode_px);
      expect(Math.abs(r.metrics.frame_de_p95! - py.frame_de_p95), name).toBeLessThanOrEqual(0.05);
      for (const [region, ts] of [[py.products, r.metrics.products!], [py.people, r.metrics.people!]] as const) {
        expect(ts.px, name).toBe(region.px);
        for (const k of ['de_median', 'de_p95'] as const) expect(Math.abs(ts[k] - (region[k] as number)), `${name} ${k}`).toBeLessThanOrEqual(0.05);
        expect(Math.abs(ts.ssim - (region.ssim as number)), `${name} ssim`).toBeLessThanOrEqual(0.01);
        expect(Math.abs(ts.edge_f1! - (region.edge_f1 as number)), `${name} edge_f1`).toBeLessThanOrEqual(0.01);
        expect(ts.text_tiles, `${name} text_tiles`).toBe(region.text_tiles);
      }
    }
  });
  it('catches skin-tone shift, chroma loss (greying), edge-band smear, and facial geometry change while passing gentle harmonisations', () => {
    const pw = 160, ph = 200, pn = pw * ph;
    const base = new Uint8Array(pn * 4);
    const personMask = new Uint8Array(pn);
    // Cool grey warehouse background [175, 182, 188], person bbox x=[50..110), y=[20..180)
    // Head y=[20..65) with warm skin [222, 178, 148], dark hair cap y=[20..30), eyes/brows/mouth contrast features
    // Shirt y=[65..130) khaki [192, 185, 142], trousers y=[130..180) navy [35, 52, 76]
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 175, g = 182, b = 188;
      if (x >= 50 && x < 110 && y >= 20 && y < 180) {
        personMask[i] = 1;
        if (y < 30) { r = 52; g = 40; b = 32; }
        else if (y < 65) {
          r = 222; g = 178; b = 148;
          // Facial features: left/right eyes, nose bridge, mouth
          const leftEye = x >= 63 && x <= 73 && y >= 40 && y <= 45;
          const rightEye = x >= 87 && x <= 97 && y >= 40 && y <= 45;
          const mouth = x >= 70 && x <= 90 && y >= 55 && y <= 58;
          if (leftEye || rightEye) { r = 48; g = 38; b = 34; }
          else if (mouth) { r = 155; g = 92; b = 88; }
        } else if (y < 130) { r = 192; g = 185; b = 142; }
        else { r = 35; g = 52; b = 76; }
      }
      base.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [{ kind: 'person', mask: personMask, id: 'person-0' }];
    const clone = () => new Uint8Array(base);

    // 1. Acceptable gentle luminance match (-7% brightness, neutral WB) + 2px outer edge blend -> MUST PASS
    const gentle = clone();
    for (let y = 20; y < 180; y++) for (let x = 50; x < 110; x++) {
      const i = (y * pw + x) * 4;
      const distEdge = Math.min(x - 50, 109 - x, y - 20, 179 - y);
      if (distEdge < 2) {
        gentle[i] = Math.round(gentle[i]! * 0.75 + 175 * 0.25);
        gentle[i + 1] = Math.round(gentle[i + 1]! * 0.75 + 182 * 0.25);
        gentle[i + 2] = Math.round(gentle[i + 2]! * 0.75 + 188 * 0.25);
      } else {
        gentle[i] = Math.round(gentle[i]! * 0.93);
        gentle[i + 1] = Math.round(gentle[i + 1]! * 0.93);
        gentle[i + 2] = Math.round(gentle[i + 2]! * 0.93);
      }
    }
    const gentleResult = evaluateIdentityGate({ source: base, candidate: gentle, width: pw, height: ph, instances: inst });
    expect(gentleResult.pass).toBe(true);
    expect(gentleResult.failures).toEqual([]);

    // 2. Ashen grey skin (Attempt B failure mode: whole-person cooling + desaturation) -> MUST FAIL with plain skin reasons
    const greySkin = clone();
    for (let y = 20; y < 180; y++) for (let x = 50; x < 110; x++) {
      const i = (y * pw + x) * 4;
      const r = greySkin[i]!, g = greySkin[i + 1]!, b = greySkin[i + 2]!;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      greySkin[i] = Math.max(0, Math.round((r * 0.55 + lum * 0.45) - 10));
      greySkin[i + 1] = Math.max(0, Math.round((g * 0.55 + lum * 0.45) - 4));
      greySkin[i + 2] = Math.min(255, Math.round((b * 0.55 + lum * 0.45) + 8));
    }
    const greyResult = evaluateIdentityGate({ source: base, candidate: greySkin, width: pw, height: ph, instances: inst });
    expect(greyResult.pass).toBe(false);
    expect(greyResult.failures).toContain('person-identity');
    expect(greyResult.reasons).toEqual(expect.arrayContaining([IDENTITY_GATE_REASONS.personToneShifted, IDENTITY_GATE_REASONS.personGreyed]));

    // 3. Pure hue shift on head (greenish cast, same luminance) -> MUST FAIL with personToneShifted
    const hueShift = clone();
    for (let y = 30; y < 65; y++) for (let x = 50; x < 110; x++) {
      const i = (y * pw + x) * 4;
      if (hueShift[i]! > 200) { hueShift[i] = 196; hueShift[i + 1] = 192; hueShift[i + 2] = 148; }
    }
    const hueResult = evaluateIdentityGate({ source: base, candidate: hueShift, width: pw, height: ph, instances: inst });
    expect(hueResult.pass).toBe(false);
    expect(hueResult.failures).toContain('person-identity');
    expect(hueResult.reasons).toContain(IDENTITY_GATE_REASONS.personToneShifted);

    // 4. Edge-band smear (defringe reaching 6px into hair/clothes/skin) -> MUST FAIL with 'edges smeared into the subject'
    const smeared = clone();
    for (let y = 20; y < 180; y++) for (let x = 50; x < 110; x++) {
      const distEdge = Math.min(x - 50, 109 - x, y - 20, 179 - y);
      if (distEdge < 6) {
        const i = (y * pw + x) * 4;
        smeared[i] = Math.round(smeared[i]! * 0.35 + 175 * 0.65);
        smeared[i + 1] = Math.round(smeared[i + 1]! * 0.35 + 182 * 0.65);
        smeared[i + 2] = Math.round(smeared[i + 2]! * 0.35 + 188 * 0.65);
      }
    }
    const smearResult = evaluateIdentityGate({ source: base, candidate: smeared, width: pw, height: ph, instances: inst });
    expect(smearResult.pass).toBe(false);
    expect(smearResult.failures).toContain('person-identity');
    expect(smearResult.reasons).toContain('edges smeared into the subject');

    // 5. Facial feature geometry change (shifted/wiped eyes & mouth) -> MUST FAIL with 'facial features shifted'
    const shiftedFace = clone();
    for (let y = 32; y < 62; y++) for (let x = 55; x < 105; x++) {
      const i = (y * pw + x) * 4;
      shiftedFace.set([222, 178, 148, 255], i);
      const movedLeftEye = x >= 58 && x <= 68 && y >= 47 && y <= 52;
      const movedRightEye = x >= 92 && x <= 102 && y >= 47 && y <= 52;
      if (movedLeftEye || movedRightEye) shiftedFace.set([48, 38, 34, 255], i);
    }
    const geomResult = evaluateIdentityGate({ source: base, candidate: shiftedFace, width: pw, height: ph, instances: inst });
    expect(geomResult.pass).toBe(false);
    expect(geomResult.failures).toContain('person-identity');
    expect(geomResult.reasons).toContain('facial features shifted');
  });

  it('gives the exact same verdict across six complexions (very dark to very pale), grayscale, and blue-tinted sources without classifying skin by colour', () => {
    const pw = 120, ph = 180, pn = pw * ph;
    const cases: readonly (readonly [string, readonly [number, number, number]])[] = [
      ['very-dark', [58, 33, 24]],
      ['dark', [105, 65, 48]],
      ['medium-dark', [153, 99, 73]],
      ['medium', [196, 146, 114]],
      ['light', [228, 188, 162]],
      ['very-pale', [254, 242, 228]],
      ['grayscale', [150, 150, 150]],
      ['blue-tinted', [115, 138, 178]],
    ];

    for (const [label, faceRgb] of cases) {
      const base = new Uint8Array(pn * 4);
      const mask = new Uint8Array(pn);
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        const i = y * pw + x;
        let r = 170, g = 175, b = 180;
        if (x >= 35 && x < 85 && y >= 20 && y < 160) {
          mask[i] = 1;
          if (y < 60) {
            [r, g, b] = faceRgb;
            // Subtle eyes so face structure exists without dominating the head area.
            if (((x >= 46 && x <= 53) || (x >= 67 && x <= 74)) && y >= 36 && y <= 40) { r = 30; g = 28; b = 26; }
          } else {
            r = 85; g = 92; b = 104;
          }
        }
        base.set([r, g, b, 255], i * 4);
      }
      const inst: IdentityInstance[] = [{ kind: 'person', mask, id: `person-${label}` }];

      // Damaging cooling + greying applied inside the person region.
      const damaged = new Uint8Array(base);
      for (let y = 20; y < 160; y++) for (let x = 35; x < 85; x++) {
        const p = (y * pw + x) * 4;
        const r = damaged[p]!, g = damaged[p + 1]!, b = damaged[p + 2]!;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        damaged[p] = Math.max(0, Math.min(255, Math.round(r * 0.75 + lum * 0.25 - 14)));
        damaged[p + 1] = Math.max(0, Math.min(255, Math.round(g * 0.75 + lum * 0.25 - 4)));
        damaged[p + 2] = Math.max(0, Math.min(255, Math.round(b * 0.75 + lum * 0.25 + 12)));
      }
      const dmgResult = evaluateIdentityGate({ source: base, candidate: damaged, width: pw, height: ph, instances: inst });
      expect(dmgResult.pass, `${label}: damaging transform must fail`).toBe(false);
      expect(dmgResult.failures, `${label}: must fail person-identity`).toContain('person-identity');

      // Gentle luminance harmonisation (-7% brightness, neutral WB) -> must pass for every complexion/tint.
      const gentle = new Uint8Array(base);
      for (let y = 20; y < 160; y++) for (let x = 35; x < 85; x++) {
        const p = (y * pw + x) * 4;
        gentle[p] = Math.round(gentle[p]! * 0.93);
        gentle[p + 1] = Math.round(gentle[p + 1]! * 0.93);
        gentle[p + 2] = Math.round(gentle[p + 2]! * 0.93);
      }
      const gentleResult = evaluateIdentityGate({ source: base, candidate: gentle, width: pw, height: ph, instances: inst });
      expect(gentleResult.pass, `${label}: gentle luminance harmonisation must pass`).toBe(true);
      expect(gentleResult.failures, `${label}: gentle must have no failures`).toEqual([]);
    }

    // Explicit faceBox overrides the default top-28% band (e.g., a person holding something overhead).
    const fbBase = new Uint8Array(pn * 4);
    const fbMask = new Uint8Array(pn);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 170, g = 175, b = 180;
      if (x >= 35 && x < 85 && y >= 20 && y < 160) {
        fbMask[i] = 1;
        r = y >= 70 && y < 105 ? 196 : 85;
        g = y >= 70 && y < 105 ? 146 : 92;
        b = y >= 70 && y < 105 ? 114 : 104;
      }
      fbBase.set([r, g, b, 255], i * 4);
    }
    const fbShifted = new Uint8Array(fbBase);
    // Shift ONLY the face region at y=[70..105) by ~4.0 Lab ab (strict head fails >= 3.0, body average would dilute/pass).
    for (let y = 70; y < 105; y++) for (let x = 35; x < 85; x++) {
      const p = (y * pw + x) * 4;
      fbShifted[p] = 188; fbShifted[p + 1] = 148; fbShifted[p + 2] = 124;
    }
    const withFaceBox = evaluateIdentityGate({
      source: fbBase,
      candidate: fbShifted,
      width: pw,
      height: ph,
      instances: [{ kind: 'person', mask: fbMask, id: 'person-fb', faceBox: { x0: 35, y0: 70, x1: 85, y1: 105 } }],
    });
    expect(withFaceBox.pass).toBe(false);
    expect(withFaceBox.failures).toContain('person-identity');
  });

  it('catches half-face damage, single damaged body patches, simultaneous near-limit shifts, and abrupt jaw seams', () => {
    const pw = 160, ph = 220, pn = pw * ph;
    const base = new Uint8Array(pn * 4);
    const mask = new Uint8Array(pn);
    // Person bbox x=[40..120) (w=80), y=[20..200) (h=180); head band y=[20..70)
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 172, g = 178, b = 184;
      if (x >= 40 && x < 120 && y >= 20 && y < 200) {
        mask[i] = 1;
        if (y < 78) { r = 218; g = 172; b = 142; } // head + neck
        else { r = 185; g = 176; b = 138; }        // shirt/body
      }
      base.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [{ kind: 'person', mask, id: 'person-0' }];

    // 1. Half-face damage: apply cooling/greying ONLY to x < 72 inside head (left ~40% of head; right side & body untouched).
    const halfFace = new Uint8Array(base);
    for (let y = 24; y < 68; y++) for (let x = 44; x < 72; x++) {
      const p = (y * pw + x) * 4;
      const r = halfFace[p]!, g = halfFace[p + 1]!, b = halfFace[p + 2]!;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      halfFace[p] = Math.round(r * 0.65 + lum * 0.35 - 6);
      halfFace[p + 1] = Math.round(g * 0.65 + lum * 0.35 - 2);
      halfFace[p + 2] = Math.round(b * 0.65 + lum * 0.35 + 4);
    }
    const halfRes = evaluateIdentityGate({ source: base, candidate: halfFace, width: pw, height: ph, instances: inst });
    expect(halfRes.pass).toBe(false);
    expect(halfRes.failures).toContain('person-identity');

    // 2. Single damaged body patch (20x20 greyed hand patch in body while rest of body is untouched) -> MUST FAIL locally.
    const handPatch = new Uint8Array(base);
    for (let y = 120; y < 142; y++) for (let x = 52; x < 74; x++) {
      const p = (y * pw + x) * 4;
      handPatch[p] = 152; handPatch[p + 1] = 156; handPatch[p + 2] = 162;
    }
    const patchRes = evaluateIdentityGate({ source: base, candidate: handPatch, width: pw, height: ph, instances: inst });
    expect(patchRes.pass).toBe(false);
    expect(patchRes.failures).toContain('person-identity');

    // 3. Simultaneous near-limit shift (ab ~2.5, hue ~4.6 deg, chroma loss ~10% — each individually below 3.0 / 5.5 / 12%,
    //    but combined norm > 1.0) -> MUST FAIL.
    const nearAllThree = new Uint8Array(base);
    for (let y = 20; y < 78; y++) for (let x = 40; x < 120; x++) {
      const p = (y * pw + x) * 4;
      // Shifts [218, 172, 142] slightly cooler/pinker/paler: dab ~2.5, hue ~4.8 deg, closs ~10%
      nearAllThree[p] = 214; nearAllThree[p + 1] = 170; nearAllThree[p + 2] = 148;
    }
    const nearAllRes = evaluateIdentityGate({ source: base, candidate: nearAllThree, width: pw, height: ph, instances: inst });
    expect(nearAllRes.pass).toBe(false);
    expect(nearAllRes.failures).toContain('person-identity');

    // 4. Abrupt jaw seam: pure luminance jump (-14 RGB) ending abruptly at y=58 (inside head/neck, zero chroma/hue shift) -> MUST FAIL with seam.
    const jawSeam = new Uint8Array(base);
    for (let y = 20; y < 58; y++) for (let x = 40; x < 120; x++) {
      const p = (y * pw + x) * 4;
      jawSeam[p] = 204; jawSeam[p + 1] = 158; jawSeam[p + 2] = 128;
    }
    const seamRes = evaluateIdentityGate({ source: base, candidate: jawSeam, width: pw, height: ph, instances: inst });
    expect(seamRes.pass).toBe(false);
    expect(seamRes.failures).toContain('person-identity');
    expect(seamRes.reasons.some(r => r.includes('seam'))).toBe(true);

    // 5. Truly subtle, smoothly feathered shift well inside combined budget -> MUST PASS.
    const subtle = new Uint8Array(base);
    for (let y = 20; y < 200; y++) for (let x = 40; x < 120; x++) {
      const p = (y * pw + x) * 4;
      subtle[p] = Math.round(subtle[p]! * 0.96);
      subtle[p + 1] = Math.round(subtle[p + 1]! * 0.96);
      subtle[p + 2] = Math.round(subtle[p + 2]! * 0.96);
    }
    const subtleRes = evaluateIdentityGate({ source: base, candidate: subtle, width: pw, height: ph, instances: inst });
    expect(subtleRes.pass).toBe(true);
    expect(subtleRes.failures).toEqual([]);
  });

  it('passes uniform whole-photo edits (B&W, warm, cool, brighten, contrast) derived from scene pixels and fails when local person damage or edge smear is added on top', () => {
    const pw = 180, ph = 200, pn = pw * ph;
    const base = new Uint8Array(pn * 4);
    const mask = new Uint8Array(pn);
    // Rich multi-colour scene background (walls, coloured props, floor) + person at x=[60..120), y=[24..184).
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 165, g = 172, b = 178;
      if (y < 60 && x < 50) { r = 195; g = 88; b = 62; }        // warm red/orange crate
      else if (y < 60 && x >= 130) { r = 68; g = 115; b = 186; } // blue wall sign
      else if (y >= 60 && y < 130 && x < 50) { r = 78; g = 148; b = 82; } // green foliage/bin
      else if (y >= 60 && y < 130 && x >= 130) { r = 212; g = 186; b = 74; } // yellow helmet/bin
      else if (y >= 130) { r = 118 + (x % 20); g = 122 + (x % 15); b = 128 + (x % 12); } // concrete floor
      if (x >= 60 && x < 120 && y >= 24 && y < 184) {
        mask[i] = 1;
        if (y < 36) { r = 46; g = 36; b = 30; }
        else if (y < 70) {
          r = 218; g = 174; b = 144;
          if (((x >= 72 && x <= 80) || (x >= 100 && x <= 108)) && y >= 46 && y <= 51) { r = 42; g = 34; b = 30; }
        } else if (y < 132) { r = 196; g = 178; b = 118; }
        else { r = 44; g = 62; b = 96; }
      }
      base.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [{ kind: 'person', mask, id: 'person-0' }];
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const transformFrame = (fn: (r: number, g: number, b: number) => readonly [number, number, number]) => {
      const out = new Uint8Array(base.length);
      for (let i = 0; i < pn; i++) {
        const p = i * 4;
        const [r, g, b] = fn(base[p]!, base[p + 1]!, base[p + 2]!);
        out.set([clamp8(r), clamp8(g), clamp8(b), 255], p);
      }
      return out;
    };
    const addAttemptBDamage = (img: Uint8Array) => {
      const out = new Uint8Array(img);
      for (let y = 24; y < 184; y++) for (let x = 60; x < 120; x++) {
        const p = (y * pw + x) * 4;
        const r = out[p]!, g = out[p + 1]!, b = out[p + 2]!;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        out[p] = clamp8(r * 0.6 + lum * 0.4 - 14);
        out[p + 1] = clamp8(g * 0.6 + lum * 0.4 - 4);
        out[p + 2] = clamp8(b * 0.6 + lum * 0.4 + 12);
      }
      return out;
    };

    const globals: readonly (readonly [string, (r: number, g: number, b: number) => readonly [number, number, number]])[] = [
      ['black-and-white', (r, g, b) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return [y, y, y]; }],
      ['warm', (r, g, b) => [r + 12, g + 3, b - 10]],
      ['cool', (r, g, b) => [r - 12, g - 3, b + 10]],
      ['brighten', (r, g, b) => [r + 22, g + 22, b + 22]],
      ['contrast', (r, g, b) => [(r - 128) * 1.25 + 128, (g - 128) * 1.25 + 128, (b - 128) * 1.25 + 128]],
    ];

    for (const [name, fn] of globals) {
      const uniform = transformFrame(fn);
      const passRes = evaluateIdentityGate({ source: base, candidate: uniform, width: pw, height: ph, instances: inst });
      expect(passRes.pass, `uniform ${name} must pass`).toBe(true);
      expect(passRes.failures, `uniform ${name} must have no failures`).toEqual([]);

      const damaged = addAttemptBDamage(uniform);
      const failRes = evaluateIdentityGate({ source: base, candidate: damaged, width: pw, height: ph, instances: inst });
      expect(failRes.pass, `${name} + Attempt B local damage must fail`).toBe(false);
      expect(failRes.failures, `${name} + Attempt B local damage must fail person-identity`).toContain('person-identity');
    }

    // Uniform B&W + 6px edge smear on the person -> must fail on residual edge smear.
    const bwSmeared = transformFrame((r, g, b) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return [y, y, y]; });
    for (let y = 24; y < 184; y++) for (let x = 60; x < 120; x++) {
      const distEdge = Math.min(x - 60, 119 - x, y - 24, 183 - y);
      if (distEdge < 6) {
        const p = (y * pw + x) * 4;
        const v = clamp8(bwSmeared[p]! * 0.25 + 170 * 0.75);
        bwSmeared.set([v, v, v, 255], p);
      }
    }
    const bwSmearRes = evaluateIdentityGate({ source: base, candidate: bwSmeared, width: pw, height: ph, instances: inst });
    expect(bwSmearRes.pass).toBe(false);
    expect(bwSmearRes.reasons).toContain(IDENTITY_GATE_REASONS.edgesSmeared);
  });

  it('never skips a small 40 px-tall person under erosion: checks the whole small region with relative shift and carries a plain note', () => {
    // 1000x500 frame -> identityErodeRadius = 4 px, so a 40x6 (240 px) person vanishes completely under erosion.
    const pw = 1000, ph = 500, pn = pw * ph;
    const base = new Uint8Array(pn * 4);
    const smallMask = new Uint8Array(pn);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 165, g = 172, b = 180;
      if (y < 200 && x < 300) { r = 190; g = 92; b = 68; }
      else if (y >= 250 && x >= 600) { r = 74; g = 122; b = 185; }
      if (x >= 497 && x < 503 && y >= 220 && y < 260) {
        smallMask[i] = 1; // 6 x 40 = 240 px person, vanishes under 4 px erosion
        r = y < 232 ? 216 : 92;
        g = y < 232 ? 172 : 104;
        b = y < 232 ? 142 : 122;
      }
      base.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [{ kind: 'person', mask: smallMask, id: 'small-worker' }];

    // 1. Local cooling/greying on the small person -> MUST FAIL (not skipped!), and carry a plain note.
    const damaged = new Uint8Array(base);
    for (let y = 220; y < 260; y++) for (let x = 497; x < 503; x++) {
      const p = (y * pw + x) * 4;
      damaged[p] = Math.max(0, damaged[p]! - 18);
      damaged[p + 1] = Math.max(0, damaged[p + 1]! - 6);
      damaged[p + 2] = Math.min(255, damaged[p + 2]! + 14);
    }
    const dmgRes = evaluateIdentityGate({ source: base, candidate: damaged, width: pw, height: ph, instances: inst });
    expect(dmgRes.measured).toContain('person-identity');
    expect(dmgRes.pass).toBe(false);
    expect(dmgRes.failures).toContain('person-identity');
    expect(dmgRes.notes?.some(n => /small person/i.test(n))).toBe(true);

    // 2. Uniform global warm shift on the whole frame -> MUST PASS for the small person too, with the plain note.
    const warm = new Uint8Array(base);
    for (let i = 0; i < pn; i++) {
      const p = i * 4;
      warm[p] = Math.min(255, warm[p]! + 12);
      warm[p + 1] = Math.min(255, warm[p + 1]! + 3);
      warm[p + 2] = Math.max(0, warm[p + 2]! - 10);
    }
    const warmRes = evaluateIdentityGate({ source: base, candidate: warm, width: pw, height: ph, instances: inst });
    expect(warmRes.measured).toContain('person-identity');
    expect(warmRes.pass).toBe(true);
    expect(warmRes.notes?.some(n => /small person/i.test(n))).toBe(true);
  });

  it('reports people could not be checked when expectPeople is true and detection returned no person mask', async () => {
    const s = await scene();
    const res = evaluateIdentityGate({ source: s.source, candidate: await s.cand('identical'), width: W, height: H, instances: [], expectPeople: true });
    expect(res.measured).not.toContain('person-identity');
    expect(res.metrics.unmeasured['person-identity']).toBe('people could not be checked');
    expect(res.notes).toContain('people could not be checked');
  });

  it('judges each person against their local surroundings ring: passes gradients, vignettes, 56% grayscale on neutral wall, background-only blue, and regional surroundings greying while failing distant-background shifts and holding unchecked full-frame edits', () => {
    const pw = 240, ph = 200, pn = pw * ph;
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const base = new Uint8Array(pn * 4);
    const mask = new Uint8Array(pn);
    // Rich warehouse-like scene with person on the right half x=[150..210), y=[24..180)
    // so distant left quarter x=[0..60) is completely outside the person's local ring.
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      let r = 160 + ((x * 3 + y) % 18) - 9;
      let g = 165 + ((x * 2 + y * 3) % 16) - 8;
      let b = 172 + ((x + y * 5) % 14) - 7;
      if (y < 70 && x < 70) { r = 195; g = 88; b = 62; }
      else if (y >= 70 && y < 140 && x < 70) { r = 74; g = 148; b = 82; }
      else if (y < 70 && x >= 110 && x < 145) { r = 68; g = 115; b = 186; }
      else if (y >= 70 && y < 140 && x >= 110 && x < 145) { r = 208; g = 180; b = 76; }
      else if (y >= 140) { r = 138 + (x % 15); g = 126 + (x % 12); b = 112 + (x % 10); }
      if (x >= 150 && x < 210 && y >= 24 && y < 180) {
        mask[i] = 1;
        if (y < 36) { r = 46; g = 36; b = 30; }
        else if (y < 74) {
          r = 216; g = 170; b = 140;
          if (((x >= 162 && x <= 170) || (x >= 190 && x <= 198)) && y >= 48 && y <= 53) { r = 42; g = 34; b = 30; }
        } else if (y < 130) { r = 190; g = 176; b = 122; }
        else { r = 42; g = 60; b = 94; }
      }
      base.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [{ kind: 'person', mask, id: 'person-0' }];
    const addPersonDamage = (img: Uint8Array) => {
      const out = new Uint8Array(img);
      for (let i = 0; i < pn; i++) {
        if (!mask[i]) continue;
        const p = i * 4;
        const r = out[p]!, g = out[p + 1]!, b = out[p + 2]!;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        out[p] = clamp8(r * 0.55 + lum * 0.45 - 12);
        out[p + 1] = clamp8(g * 0.55 + lum * 0.45 - 3);
        out[p + 2] = clamp8(b * 0.55 + lum * 0.45 + 12);
      }
      return out;
    };

    // 1. Clean horizontal gradient (-50 across width) -> PASS; + person damage -> FAIL.
    const gradient = new Uint8Array(base.length);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const p = (y * pw + x) * 4;
      const d = -50 * (x / (pw - 1));
      gradient.set([clamp8(base[p]! + d), clamp8(base[p + 1]! + d), clamp8(base[p + 2]! + d), 255], p);
    }
    const gradRes = evaluateIdentityGate({ source: base, candidate: gradient, width: pw, height: ph, instances: inst });
    expect(gradRes.pass, 'clean horizontal gradient must pass').toBe(true);
    const gradDmgRes = evaluateIdentityGate({ source: base, candidate: addPersonDamage(gradient), width: pw, height: ph, instances: inst });
    expect(gradDmgRes.pass, 'horizontal gradient + person damage must fail').toBe(false);

    // 2. Clean quadratic vignette (corners -55) -> PASS; + person damage -> FAIL.
    const vignette = new Uint8Array(base.length);
    const cx = pw / 2, cy = ph / 2;
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const p = (y * pw + x) * 4;
      const d = -55 * ((((x - cx) / cx) ** 2 + ((y - cy) / cy) ** 2) / 2);
      vignette.set([clamp8(base[p]! + d), clamp8(base[p + 1]! + d), clamp8(base[p + 2]! + d), 255], p);
    }
    const vigRes = evaluateIdentityGate({ source: base, candidate: vignette, width: pw, height: ph, instances: inst });
    expect(vigRes.pass, 'clean quadratic vignette must pass').toBe(true);
    const vigDmgRes = evaluateIdentityGate({ source: base, candidate: addPersonDamage(vignette), width: pw, height: ph, instances: inst });
    expect(vigDmgRes.pass, 'vignette + person damage must fail').toBe(false);

    // 3. Uniform grayscale with a 56.25% person against a neutral grey wall -> PASS.
    const gn = 192;
    const neutralSrc = new Uint8Array(gn * gn * 4);
    const neutralCand = new Uint8Array(gn * gn * 4);
    const bigMask = new Uint8Array(gn * gn);
    for (let y = 0; y < gn; y++) for (let x = 0; x < gn; x++) {
      const i = y * gn + x;
      if (x >= 42 && x < 150) {
        bigMask[i] = 1; // 108 / 192 = 56.25%
        neutralSrc.set([153, 99, 73, 255], i * 4);
        neutralCand.set([109, 109, 109, 255], i * 4);
      } else {
        const v = 120 + ((x + y) % 45);
        neutralSrc.set([v, v, v, 255], i * 4);
        neutralCand.set([v, v, v, 255], i * 4);
      }
    }
    const neutralRes = evaluateIdentityGate({ source: neutralSrc, candidate: neutralCand, width: gn, height: gn, instances: [{ kind: 'person', mask: bigMask, id: 'big-person' }] });
    expect(neutralRes.pass, '56.25% person uniform grayscale on neutral wall must pass').toBe(true);

    // 4. Person damage + matching shift painted ONLY on a distant quarter (x < 60) -> FAIL (ring is unchanged).
    const distantShift = addPersonDamage(base);
    for (let y = 0; y < ph; y++) for (let x = 0; x < 60; x++) {
      const p = (y * pw + x) * 4;
      const r = distantShift[p]!, g = distantShift[p + 1]!, b = distantShift[p + 2]!;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      distantShift[p] = clamp8(r * 0.55 + lum * 0.45 - 12);
      distantShift[p + 1] = clamp8(g * 0.55 + lum * 0.45 - 3);
      distantShift[p + 2] = clamp8(b * 0.55 + lum * 0.45 + 12);
    }
    const distantRes = evaluateIdentityGate({ source: base, candidate: distantShift, width: pw, height: ph, instances: inst });
    expect(distantRes.pass, 'person damage + distant quarter shift must fail').toBe(false);
    expect(distantRes.failures).toContain('person-identity');

    // 5. Background-only "make the wall blue" -> PASS (person is unchanged).
    const blueWall = new Uint8Array(base);
    for (let i = 0; i < pn; i++) {
      if (mask[i]) continue;
      const p = i * 4;
      blueWall[p] = clamp8(blueWall[p]! - 25);
      blueWall[p + 1] = clamp8(blueWall[p + 1]! - 12);
      blueWall[p + 2] = clamp8(blueWall[p + 2]! + 35);
    }
    const wallRes = evaluateIdentityGate({ source: base, candidate: blueWall, width: pw, height: ph, instances: inst });
    expect(wallRes.pass, 'background-only blue wall must pass').toBe(true);

    // 6. Regional greying: person greyed together with their whole surroundings (x >= 80), leaving left strip in colour -> PASS with plain note.
    const regionalGray = new Uint8Array(base);
    for (let y = 0; y < ph; y++) for (let x = 80; x < pw; x++) {
      const p = (y * pw + x) * 4;
      const yVal = clamp8(0.2126 * base[p]! + 0.7152 * base[p + 1]! + 0.0722 * base[p + 2]!);
      regionalGray.set([yVal, yVal, yVal, 255], p);
    }
    const regRes = evaluateIdentityGate({ source: base, candidate: regionalGray, width: pw, height: ph, instances: inst });
    expect(regRes.pass, 'person greyed together with whole surroundings must pass').toBe(true);
    expect(regRes.notes).toContain('people in the edited area were changed with it');

    // 7. Full-frame person (no non-person pixels anywhere) + changed candidate -> HELD as 'people could not be checked', never passed silently.
    const fw = 64, fh = 64, fn = fw * fh;
    const fullSrc = new Uint8Array(fn * 4);
    const fullCand = new Uint8Array(fn * 4);
    const fullMask = new Uint8Array(fn).fill(1);
    for (let i = 0; i < fn; i++) {
      fullSrc.set([195, 145, 115, 255], i * 4);
      fullCand.set([145, 145, 145, 255], i * 4);
    }
    const heldRes = evaluateIdentityGate({ source: fullSrc, candidate: fullCand, width: fw, height: fh, instances: [{ kind: 'person', mask: fullMask, id: 'full-person' }] });
    expect(heldRes.pass, '100% frame-filling changed person with no non-person pixels must not pass silently').toBe(false);
    expect(heldRes.metrics.unmeasured['person-identity']).toBe('people could not be checked');
    expect(heldRes.notes).toContain('people could not be checked');
    expect(heldRes.reasons).toContain('people could not be checked');

    // 8. Tight 95.8% frame-filling person (2-px non-person border -> ring unusable, falls back to uniform border allowance):
    // uniform grayscale passes, local person shift fails.
    const bfSrc = new Uint8Array(gn * gn * 4);
    const bfMask = new Uint8Array(gn * gn);
    const bfGray = new Uint8Array(gn * gn * 4);
    const bfLocal = new Uint8Array(gn * gn * 4);
    for (let y = 0; y < gn; y++) for (let x = 0; x < gn; x++) {
      const i = y * gn + x;
      const inside = x >= 2 && x < gn - 2 && y >= 2 && y < gn - 2;
      if (inside) {
        bfMask[i] = 1;
        bfSrc.set([153, 99, 73, 255], i * 4);
        bfGray.set([109, 109, 109, 255], i * 4);
        bfLocal.set([138, 99, 95, 255], i * 4);
      } else {
        bfSrc.set([140, 145, 150, 255], i * 4);
        bfGray.set([144, 144, 144, 255], i * 4);
        bfLocal.set([140, 145, 150, 255], i * 4);
      }
    }
    expect(evaluateIdentityGate({ source: bfSrc, candidate: bfGray, width: gn, height: gn, instances: [{ kind: 'person', mask: bfMask, id: 'tight' }] }).pass, 'tight frame-filling uniform grayscale must pass').toBe(true);
    expect(evaluateIdentityGate({ source: bfSrc, candidate: bfLocal, width: gn, height: gn, instances: [{ kind: 'person', mask: bfMask, id: 'tight' }] }).pass, 'tight frame-filling local damage must fail').toBe(false);
  });

  it('applies one strict threshold across the whole person (no head/body split): catches subtle face casts upright, rotated 90°, with raised arms, seated, wearing a hat, on headless crops, and on a child beside an adult', () => {
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // Upright standing person in 120x200 frame: bbox x=[36..84), y=[20..180); face at y=[26..62), x=[44..76).
    const pw = 120, ph = 200;
    const makePose = (w: number, h: number, personFn: (x: number, y: number) => boolean, faceFn: (x: number, y: number) => boolean, cast: readonly [number, number, number]) => {
      const src = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h);
      const cand = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let r = 152, g = 156, b = 160;
        if (personFn(x, y)) {
          mask[i] = 1;
          if (faceFn(x, y)) { r = 212; g = 168; b = 138; }
          else { r = 54; g = 82; b = 112; }
        }
        src.set([r, g, b, 255], i * 4);
        if (personFn(x, y) && faceFn(x, y)) {
          cand.set([clamp8(r + cast[0]), clamp8(g + cast[1]), clamp8(b + cast[2]), 255], i * 4);
        } else {
          cand.set([r, g, b, 255], i * 4);
        }
      }
      return { src, cand, mask };
    };
    const subtleCast: readonly [number, number, number] = [-4, 0, +4]; // Lab ab ~2.7, hue ~4.0°, closs ~10% -> combined > 1.0 under strict (3.0/5.5/12%), < 1.0 under loose body (5.5/10/24%)

    // 1. Upright
    const up = makePose(pw, ph, (x, y) => x >= 36 && x < 84 && y >= 20 && y < 180, (x, y) => x >= 44 && x < 76 && y >= 26 && y < 62, subtleCast);
    expect(evaluateIdentityGate({ source: up.src, candidate: up.cand, width: pw, height: ph, instances: [{ kind: 'person', mask: up.mask }] }).pass, 'upright subtle face cast must fail').toBe(false);

    // 2. Rotated 90° and 180° (face is completely outside top 28% of mask bbox) -> MUST FAIL.
    const rotW = ph, rotH = pw;
    const rotSrc = new Uint8Array(rotW * rotH * 4), rotCand = new Uint8Array(rotW * rotH * 4), rotMask = new Uint8Array(rotW * rotH);
    const flipSrc = new Uint8Array(pw * ph * 4), flipCand = new Uint8Array(pw * ph * 4), flipMask = new Uint8Array(pw * ph);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const rx = y, ry = pw - 1 - x;
      const si = y * pw + x, di = ry * rotW + rx, fi = (ph - 1 - y) * pw + (pw - 1 - x);
      rotMask[di] = up.mask[si]!;
      rotSrc.set(up.src.subarray(si * 4, si * 4 + 4), di * 4);
      rotCand.set(up.cand.subarray(si * 4, si * 4 + 4), di * 4);
      flipMask[fi] = up.mask[si]!;
      flipSrc.set(up.src.subarray(si * 4, si * 4 + 4), fi * 4);
      flipCand.set(up.cand.subarray(si * 4, si * 4 + 4), fi * 4);
    }
    expect(evaluateIdentityGate({ source: rotSrc, candidate: rotCand, width: rotW, height: rotH, instances: [{ kind: 'person', mask: rotMask }] }).pass, '90°-rotated subtle face cast must fail').toBe(false);
    expect(evaluateIdentityGate({ source: flipSrc, candidate: flipCand, width: pw, height: ph, instances: [{ kind: 'person', mask: flipMask }] }).pass, '180°-rotated subtle face cast must fail').toBe(false);

    // 3. Raised arms extending 90 px above the head (face is at y=[116..152), far below top 28%!)
    const raH = 290;
    const raised = makePose(
      pw, raH,
      (x, y) => (x >= 36 && x < 84 && y >= 110 && y < 270) || (x >= 20 && x < 38 && y >= 10 && y < 130),
      (x, y) => x >= 44 && x < 76 && y >= 116 && y < 152,
      subtleCast,
    );
    expect(evaluateIdentityGate({ source: raised.src, candidate: raised.cand, width: pw, height: raH, instances: [{ kind: 'person', mask: raised.mask }] }).pass, 'raised-arm subtle face cast must fail').toBe(false);

    // 4. Seated (cropped waist) and tall hat
    const seated = makePose(pw, 120, (x, y) => x >= 36 && x < 84 && y >= 16 && y < 110, (x, y) => x >= 44 && x < 76 && y >= 22 && y < 58, subtleCast);
    expect(evaluateIdentityGate({ source: seated.src, candidate: seated.cand, width: pw, height: 120, instances: [{ kind: 'person', mask: seated.mask }] }).pass, 'seated subtle face cast must fail').toBe(false);
    const hat = makePose(pw, 230, (x, y) => (x >= 36 && x < 84 && y >= 60 && y < 210) || (x >= 46 && x < 74 && y >= 10 && y < 60), (x, y) => x >= 44 && x < 76 && y >= 66 && y < 102, subtleCast);
    expect(evaluateIdentityGate({ source: hat.src, candidate: hat.cand, width: pw, height: 230, instances: [{ kind: 'person', mask: hat.mask }] }).pass, 'tall-hat subtle face cast must fail').toBe(false);

    // 5. Headless crop (torso/hand patch cast fails; unchanged passes)
    const headless = makePose(pw, 140, (x, y) => x >= 36 && x < 84 && y >= 10 && y < 130, (x, y) => x >= 44 && x < 76 && y >= 70 && y < 106, subtleCast);
    expect(evaluateIdentityGate({ source: headless.src, candidate: headless.cand, width: pw, height: 140, instances: [{ kind: 'person', mask: headless.mask }] }).pass, 'headless crop subtle cast must fail').toBe(false);
    expect(evaluateIdentityGate({ source: headless.src, candidate: headless.src, width: pw, height: 140, instances: [{ kind: 'person', mask: headless.mask }] }).pass, 'headless crop unchanged must pass').toBe(true);

    // 6. Child beside adult (two instances: subtle cast on small child fails; control passes)
    const cw = 200, ch = 200;
    const adultMask = new Uint8Array(cw * ch), childMask = new Uint8Array(cw * ch);
    const cSrc = new Uint8Array(cw * ch * 4), cCand = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      let r = 152, g = 156, b = 160;
      const inAdult = x >= 24 && x < 84 && y >= 20 && y < 185;
      const inChild = x >= 120 && x < 156 && y >= 105 && y < 185;
      const inChildFace = x >= 125 && x < 151 && y >= 110 && y < 138;
      if (inAdult) { adultMask[i] = 1; r = 212; g = 168; b = 138; }
      else if (inChild) { childMask[i] = 1; r = inChildFace ? 212 : 54; g = inChildFace ? 168 : 82; b = inChildFace ? 138 : 112; }
      cSrc.set([r, g, b, 255], i * 4);
      if (inChildFace) cCand.set([clamp8(r + subtleCast[0]), clamp8(g + subtleCast[1]), clamp8(b + subtleCast[2]), 255], i * 4);
      else cCand.set([r, g, b, 255], i * 4);
    }
    expect(evaluateIdentityGate({ source: cSrc, candidate: cCand, width: cw, height: ch, instances: [{ kind: 'person', mask: adultMask }, { kind: 'person', mask: childMask }] }).pass, 'child beside adult subtle face cast must fail').toBe(false);
    expect(evaluateIdentityGate({ source: cSrc, candidate: cSrc, width: cw, height: ch, instances: [{ kind: 'person', mask: adultMask }, { kind: 'person', mask: childMask }] }).pass, 'child beside adult control must pass').toBe(true);
  });

  it('catches hairline bright outlines and off-axis outer edge damage as edges damaged while passing a correct 2-px defringe and uniform 5-px matte rim removal', () => {
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // 1. Hairline +110 RGB on ~150 pixels within 2 px of top silhouette above hairline -> MUST FAIL as 'edges damaged'.
    const hw = 180, hh = 240, hn = hw * hh;
    const hSrc = new Uint8Array(hn * 4);
    const hMask = new Uint8Array(hn);
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      const i = y * hw + x;
      let r = 182, g = 184, b = 180;
      if (x >= 55 && x < 125 && y >= 24 && y < 220) {
        hMask[i] = 1;
        if (y < 44) { r = 64; g = 54; b = 46; } // dark hair
        else if (y < 86) { r = 214; g = 170; b = 142; } // face
        else { r = 52; g = 74; b = 104; } // torso
      }
      hSrc.set([r, g, b, 255], i * 4);
    }
    const hairline = new Uint8Array(hSrc);
    let hairPx = 0;
    for (let y = 24; y < 44; y++) for (let x = 55; x < 125; x++) {
      const distEdge = Math.min(x - 55, 124 - x, y - 24, 219 - y);
      if (distEdge < 2) {
        hairPx++;
        const p = (y * hw + x) * 4;
        hairline[p] = clamp8(hairline[p]! + 110);
        hairline[p + 1] = clamp8(hairline[p + 1]! + 110);
        hairline[p + 2] = clamp8(hairline[p + 2]! + 110);
      }
    }
    expect(hairPx).toBeGreaterThanOrEqual(140);
    const hairRes = evaluateIdentityGate({ source: hSrc, candidate: hairline, width: hw, height: hh, instances: [{ kind: 'person', mask: hMask }] });
    expect(hairRes.pass, 'hairline +110 bright outline must fail').toBe(false);
    expect(hairRes.failures).toContain('person-identity');
    expect(hairRes.reasons).toContain('edges damaged');

    // 2. Off-axis chromatic outline (+70 green, -50 red/blue) within 2 px of silhouette -> MUST FAIL as 'edges damaged'.
    const offAxis = new Uint8Array(hSrc);
    for (let y = 24; y < 80; y++) for (let x = 55; x < 125; x++) {
      const distEdge = Math.min(x - 55, 124 - x, y - 24, 219 - y);
      if (distEdge < 2) {
        const p = (y * hw + x) * 4;
        offAxis[p] = clamp8(offAxis[p]! - 50);
        offAxis[p + 1] = clamp8(offAxis[p + 1]! + 70);
        offAxis[p + 2] = clamp8(offAxis[p + 2]! - 50);
      }
    }
    const offRes = evaluateIdentityGate({ source: hSrc, candidate: offAxis, width: hw, height: hh, instances: [{ kind: 'person', mask: hMask }] });
    expect(offRes.pass, 'off-axis outer edge damage must fail').toBe(false);
    expect(offRes.reasons).toContain('edges damaged');

    // 3. Correct 2-px defringe on a pale-fringed cut-out AND 4. Uniform 5-px matte rim removal -> BOTH MUST PASS.
    for (const rimWidth of [2, 5]) {
      const dw = 200, dh = 200, dn = dw * dh;
      const dSrc = new Uint8Array(dn * 4);
      const dCand = new Uint8Array(dn * 4);
      const dMask = new Uint8Array(dn);
      const cx = 100, cy = 100, R = 60;
      for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
        const i = y * dw + x;
        const distFromCenter = Math.hypot(x - cx, y - cy);
        if (distFromCenter <= R) {
          dMask[i] = 1;
          const depth = R - distFromCenter;
          if (depth <= rimWidth) {
            dSrc.set([235, 235, 235, 255], i * 4); // pale white matte fringe in source
          } else {
            dSrc.set([40, 60, 140, 255], i * 4); // clean subject interior
          }
          dCand.set([40, 60, 140, 255], i * 4); // matte rim cleanly removed to subject interior
        } else {
          dSrc.set([60, 70, 60, 255], i * 4);
          dCand.set([60, 70, 60, 255], i * 4);
        }
      }
      const rimRes = evaluateIdentityGate({ source: dSrc, candidate: dCand, width: dw, height: dh, instances: [{ kind: 'person', mask: dMask }] });
      expect(rimRes.pass, `uniform ${rimWidth}-px matte rim removal must pass`).toBe(true);
      expect(rimRes.failures).toEqual([]);
    }
  });

  it('never exempts a detected person even when marked role target or covered by a target mask', async () => {
    const s = await scene();
    const res = evaluateIdentityGate({
      source: s.source,
      candidate: await s.cand('person-swap'),
      width: W,
      height: H,
      instances: [{ kind: 'person', mask: s.person, id: 'person-0', role: 'target' }],
      targetMask: s.person,
    });
    expect(res.pass).toBe(false);
    expect(res.failures).toContain('person-identity');
    expect(res.measured).toContain('person-identity');
  });

  it('evaluates large images above the bounded working size with matching verdicts for uniform edits, local person damage, and small people', () => {
    expect(IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE).toBeGreaterThanOrEqual(1024);
    expect(IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE).toBeLessThanOrEqual(1600);
    const lw = 1800, lh = 1200, ln = lw * lh;
    const src = new Uint8Array(ln * 4);
    const bigPerson = new Uint8Array(ln);
    const smallPerson = new Uint8Array(ln);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const i = y * lw + x;
      let r = 158, g = 166, b = 176;
      if (x < 600 && y < 500) { r = 192; g = 92; b = 68; }
      else if (x >= 1200 && y >= 600) { r = 72; g = 120; b = 182; }
      if (x >= 700 && x < 1000 && y >= 150 && y < 1050) {
        bigPerson[i] = 1;
        r = y < 400 ? 214 : 52;
        g = y < 400 ? 170 : 78;
        b = y < 400 ? 140 : 108;
      } else if (x >= 250 && x < 262 && y >= 700 && y < 760) {
        smallPerson[i] = 1;
        r = 214; g = 170; b = 140;
      }
      src.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [
      { kind: 'person', id: 'p0', mask: bigPerson },
      { kind: 'person', id: 'p1', mask: smallPerson },
    ];
    // 1. Uniform warm edit -> PASS
    const warm = new Uint8Array(src.length);
    for (let i = 0; i < ln; i++) {
      const p = i * 4;
      warm[p] = Math.min(255, src[p]! + 12);
      warm[p + 1] = Math.min(255, src[p + 1]! + 3);
      warm[p + 2] = Math.max(0, src[p + 2]! - 10);
      warm[p + 3] = 255;
    }
    const warmRes = evaluateIdentityGate({ source: src, candidate: warm, width: lw, height: lh, instances: inst });
    expect(warmRes.pass, 'downscaled uniform warm edit must pass').toBe(true);

    // 2. Local cooling/greying on bigPerson -> FAIL
    const dmgBig = new Uint8Array(src);
    for (let y = 150; y < 400; y++) for (let x = 700; x < 1000; x++) {
      const p = (y * lw + x) * 4;
      dmgBig[p] = 188; dmgBig[p + 1] = 166; dmgBig[p + 2] = 158;
    }
    const dmgBigRes = evaluateIdentityGate({ source: src, candidate: dmgBig, width: lw, height: lh, instances: inst });
    expect(dmgBigRes.pass, 'downscaled local person damage must fail').toBe(false);
    expect(dmgBigRes.failures).toContain('person-identity');

    // 3. Local damage on small distant person -> FAIL (not lost to downscale)
    const dmgSmall = new Uint8Array(src);
    for (let y = 700; y < 760; y++) for (let x = 250; x < 262; x++) {
      const p = (y * lw + x) * 4;
      dmgSmall[p] = 185; dmgSmall[p + 1] = 165; dmgSmall[p + 2] = 160;
    }
    const dmgSmallRes = evaluateIdentityGate({ source: src, candidate: dmgSmall, width: lw, height: lh, instances: inst });
    expect(dmgSmallRes.pass, 'downscaled small distant person damage must fail').toBe(false);
    expect(dmgSmallRes.failures).toContain('person-identity');
  });

  it('evaluates small people (24 px, 40 px / 248 px, and 64 px tall) uneroded at native resolution on large photos without downscaling them', () => {
    expect(IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE).toBe(72);
    expect(IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE).toBe(24);
    const lw = 2800, lh = 1600, ln = lw * lh;
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // Shared large-photo background (>1400 px so the bounded working size path runs).
    const base = new Uint8Array(ln * 4);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const p = (y * lw + x) * 4;
      let r = 158, g = 164, b = 172;
      if (x < 900 && y < 700) { r = 190; g = 96; b = 70; }
      else if (x >= 1900 && y >= 800) { r = 74; g = 118; b = 182; }
      else if (x >= 900 && x < 1900 && y < 400) { r = 196; g = 174; b = 96; }
      base[p] = r; base[p + 1] = g; base[p + 2] = b; base[p + 3] = 255;
    }

    const buildWorkerCase = (heightPx: number, widthPx: number, targetArea?: number) => {
      const src = new Uint8Array(base);
      const mask = new Uint8Array(ln);
      const x0 = 1350, y0 = 760;
      let count = 0;
      const headEnd = Math.max(4, Math.round(heightPx * 0.25));
      const torsoEnd = Math.max(headEnd + 4, Math.round(heightPx * 0.65));
      for (let dy = 0; dy < heightPx; dy++) {
        // Taper legs slightly to match a realistic silhouette and hit exact 248 px for the 40-px worker.
        const rowW = dy >= torsoEnd ? Math.max(4, Math.round(widthPx * 0.5)) : widthPx;
        const padL = Math.floor((widthPx - rowW) / 2);
        for (let dx = padL; dx < padL + rowW; dx++) {
          if (targetArea !== undefined && count >= targetArea) break;
          const x = x0 + dx, y = y0 + dy;
          const i = y * lw + x;
          mask[i] = 1;
          count++;
          const p = i * 4;
          if (dy < headEnd) { src[p] = 214; src[p + 1] = 170; src[p + 2] = 142; }
          else if (dy < torsoEnd) { src[p] = 186; src[p + 1] = 168; src[p + 2] = 132; }
          else { src[p] = 58; src[p + 1] = 72; src[p + 2] = 94; }
        }
      }
      // Subtle Attempt-B-derived cooling + desaturation (~4.0 Lab ab / ~18% chroma loss on skin/shirt).
      const applyBDamage = (inputRgba: Uint8Array) => {
        const out = new Uint8Array(inputRgba);
        for (let y = y0; y < y0 + heightPx; y++) for (let x = x0; x < x0 + widthPx; x++) {
          const i = y * lw + x;
          if (!mask[i]) continue;
          const p = i * 4;
          const r = out[p]!, g = out[p + 1]!, b = out[p + 2]!;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          out[p] = clamp8(r * 0.78 + lum * 0.22 - 7);
          out[p + 1] = clamp8(g * 0.78 + lum * 0.22 - 2);
          out[p + 2] = clamp8(b * 0.78 + lum * 0.22 + 7);
        }
        return out;
      };
      const uniformWarm = new Uint8Array(src.length);
      for (let i = 0; i < ln; i++) {
        const p = i * 4;
        uniformWarm[p] = clamp8(src[p]! + 12);
        uniformWarm[p + 1] = clamp8(src[p + 1]! + 3);
        uniformWarm[p + 2] = clamp8(src[p + 2]! - 10);
        uniformWarm[p + 3] = 255;
      }
      return { src, mask, count, damaged: applyBDamage(src), uniformWarm, uniformDamaged: applyBDamage(uniformWarm) };
    };

    const cases: readonly (readonly [string, number, number, number | undefined])[] = [
      ['24-px worker', 24, 6, undefined],
      ['40-px worker (248 px)', 40, 8, 248],
      ['64-px worker', 64, 14, undefined],
    ];

    for (const [label, hPx, wPx, exactArea] of cases) {
      const c = buildWorkerCase(hPx, wPx, exactArea);
      if (exactArea !== undefined) expect(c.count, label).toBe(exactArea);
      const inst: IdentityInstance[] = [{ kind: 'person', id: label, mask: c.mask }];

      const unchangedRes = evaluateIdentityGate({ source: c.src, candidate: c.src, width: lw, height: lh, instances: inst });
      expect(unchangedRes.pass, `${label}: unchanged must pass`).toBe(true);
      expect(unchangedRes.measured, `${label}: unchanged must measure person-identity`).toContain('person-identity');

      const gradeRes = evaluateIdentityGate({ source: c.src, candidate: c.uniformWarm, width: lw, height: lh, instances: inst });
      expect(gradeRes.pass, `${label}: uniform grade must pass`).toBe(true);
      expect(gradeRes.measured, `${label}: uniform grade must measure person-identity`).toContain('person-identity');

      const dmgRes = evaluateIdentityGate({ source: c.src, candidate: c.damaged, width: lw, height: lh, instances: inst });
      expect(dmgRes.pass, `${label}: B-derived damage must fail`).toBe(false);
      expect(dmgRes.failures, `${label}: B-derived damage must fail person-identity`).toContain('person-identity');

      const gradeDmgRes = evaluateIdentityGate({ source: c.src, candidate: c.uniformDamaged, width: lw, height: lh, instances: inst });
      expect(gradeDmgRes.pass, `${label}: uniform grade + B-derived damage must fail`).toBe(false);
      expect(gradeDmgRes.failures, `${label}: uniform grade + B-derived damage must fail person-identity`).toContain('person-identity');
    }
  });

  it('subtracts dilate(targetMask, 3) from protected product-hue checks and skips wholly-targeted instances (< 64 untargeted px)', async () => {
    const s = await scene();
    // 1. Sub-region edit wholly inside targetMask (< 50% of product): protected product still passes product-hue.
    const subTarget = new Uint8Array(N);
    const candSub = new Uint8Array(s.source);
    for (let y = 24; y < 44; y++) for (let x = 24; x < 44; x++) {
      const i = y * W + x;
      subTarget[i] = 1;
      candSub[i * 4] = 220; candSub[i * 4 + 1] = 40; candSub[i * 4 + 2] = 30;
    }
    const subRes = evaluateIdentityGate({ source: s.source, candidate: candSub, width: W, height: H, instances: s.instances(), targetMask: subTarget });
    expect(subRes.pass).toBe(true);
    expect(subRes.failures).toEqual([]);
    expect(subRes.measured).toContain('product-hue');
    expect(subRes.metrics.products!.de_p95).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productHueDeP95);

    // 2. Adding untargeted hue drift outside dilate(targetMask, 3) on the same protected product still fails product-hue.
    const candDrift = new Uint8Array(candSub);
    for (let y = 52; y < 68; y++) for (let x = 52; x < 72; x++) {
      const i = y * W + x;
      candDrift[i * 4] = 220; candDrift[i * 4 + 1] = 40; candDrift[i * 4 + 2] = 30;
    }
    const driftRes = evaluateIdentityGate({ source: s.source, candidate: candDrift, width: W, height: H, instances: s.instances(), targetMask: subTarget });
    expect(driftRes.pass).toBe(false);
    expect(driftRes.failures).toContain('product-hue');

    // 3. Protected product wholly covered by targetMask (< 64 untargeted pixels remaining): product-hue skipped, passes.
    const fullRes = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue'), width: W, height: H, instances: s.instances('protected'), targetMask: s.product });
    expect(fullRes.pass).toBe(true);
    expect(fullRes.failures).toEqual([]);
    expect(fullRes.measured).not.toContain('product-hue');
    expect(fullRes.metrics.unmeasured['product-hue']).toBe('protected product region is inside the edited area');
  });

  it('excludes boundary-connected foreground occluders on coloured products during background isolation while still catching hue drift and non-background edits', () => {
    const w = 160, h = 120, n = w * h;
    const src = new Uint8Array(n * 4);
    const cand = new Uint8Array(n * 4);
    const product = new Uint8Array(n);
    // Cluttered dark-tan room [115, 102, 86] behind a blue locker bank x=[30..130), y=[25..95) with dark stands
    // occluding a 20% band along the lower edge y=[80..95), x=[50..110).
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const inProd = x >= 30 && x < 130 && y >= 25 && y < 95;
      const inOccluder = x >= 50 && x < 110 && y >= 78 && y < 95;
      product[i] = inProd ? 1 : 0;
      const seam = inProd && (x % 12 === 0);
      const prodRgb: [number, number, number] = seam ? [18, 48, 96] : [32, 86, 152];
      if (inProd) {
        src.set(inOccluder ? [24, 24, 26, 255] : [...prodRgb, 255], i * 4);
        cand.set([...prodRgb, 255], i * 4);
      } else {
        src.set([115, 102, 86, 255], i * 4);
        cand.set([255, 255, 255, 255], i * 4);
      }
    }
    const inst: IdentityInstance[] = [{ kind: 'product', id: 'locker', mask: product }];

    // 1. Clean isolation removing foreground stands while preserving blue locker hue -> MUST PASS.
    const clean = evaluateIdentityGate({ source: src, candidate: cand, width: w, height: h, instances: inst });
    expect(clean.pass).toBe(true);
    expect(clean.failures).toEqual([]);
    expect(clean.measured).toContain('product-hue');
    expect(clean.metrics.products!.de_p95).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productHueDeP95);

    // 2. Same clean occluder removal WITHOUT background replacement must keep strict check and FAIL.
    const noBgReplace = new Uint8Array(cand);
    for (let i = 0; i < n; i++) if (!product[i]) noBgReplace.set(src.subarray(i * 4, i * 4 + 4), i * 4);
    const strictRes = evaluateIdentityGate({ source: src, candidate: noBgReplace, width: w, height: h, instances: inst });
    expect(strictRes.pass).toBe(false);
    expect(strictRes.failures).toContain('product-hue');

    // 3. Coloured-product hue drift during background isolation must STILL FAIL (never relaxed).
    const hueDrifted = new Uint8Array(cand);
    for (let i = 0; i < n; i++) {
      if (!product[i]) continue;
      hueDrifted[i * 4] = 52;
      hueDrifted[i * 4 + 1] = 110;
      hueDrifted[i * 4 + 2] = 132;
    }
    const driftedRes = evaluateIdentityGate({ source: src, candidate: hueDrifted, width: w, height: h, instances: inst });
    expect(driftedRes.pass).toBe(false);
    expect(driftedRes.failures).toContain('product-hue');

    // 4. Interior patch recolour (not connected to silhouette) must STILL FAIL.
    const interiorDamage = new Uint8Array(cand);
    for (let y = 40; y < 60; y++) for (let x = 60; x < 100; x++) {
      const p = (y * w + x) * 4;
      interiorDamage[p] = 170; interiorDamage[p + 1] = 45; interiorDamage[p + 2] = 40;
    }
    const interiorRes = evaluateIdentityGate({ source: src, candidate: interiorDamage, width: w, height: h, instances: inst });
    expect(interiorRes.pass).toBe(false);
    expect(interiorRes.failures).toContain('product-hue');
  });

  it('allows neutral studio-lighting lift on achromatic white products during background isolation while blocking chromatic tinting and distortion', () => {
    const w = 160, h = 120, n = w * h;
    const src = new Uint8Array(n * 4);
    const cand = new Uint8Array(n * 4);
    const product = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const inProd = x >= 24 && x < 136 && y >= 24 && y < 96;
      const inStand = x >= 44 && x < 116 && y >= 78 && y < 96;
      product[i] = inProd ? 1 : 0;
      const seam = inProd && (x % 14 === 0);
      // Warm-dim room neutral light-grey locker [188, 189, 186] -> clean studio white-grey [206, 206, 207] (+6..8 dE L* only, dAB < 2).
      const srcBase: [number, number, number] = seam ? [132, 133, 130] : [188, 189, 186];
      const candBase: [number, number, number] = seam ? [146, 146, 147] : [206, 206, 207];
      if (inProd) {
        src.set(inStand ? [22, 22, 24, 255] : [...srcBase, 255], i * 4);
        cand.set([...candBase, 255], i * 4);
      } else {
        src.set([108, 96, 82, 255], i * 4);
        cand.set([255, 255, 255, 255], i * 4);
      }
    }
    const inst: IdentityInstance[] = [{ kind: 'product', id: 'white-locker', mask: product }];

    // 1. Clean studio isolation of white locker with stand removed and mild neutral brightness lift -> MUST PASS.
    const clean = evaluateIdentityGate({ source: src, candidate: cand, width: w, height: h, instances: inst });
    expect(clean.pass).toBe(true);
    expect(clean.failures).toEqual([]);
    expect(clean.measured).toContain('product-hue');
    expect(clean.metrics.products!.de_p95).toBeGreaterThanOrEqual(IDENTITY_GATE_THRESHOLDS.productHueDeP95);
    expect(clean.metrics.products!.de_p95).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productHueAchromaticDeP95);

    // 2. Subtle chromatic tinting of the white locker (total dE < 12, dE_med < 6, ssim > 0.9, but abDelta >= 5) -> MUST FAIL.
    const tinted = new Uint8Array(cand);
    for (let i = 0; i < n; i++) {
      if (!product[i]) continue;
      const seam = (i % w) % 14 === 0;
      const base = seam ? 133 : 189;
      tinted[i * 4] = base - 4;
      tinted[i * 4 + 1] = base;
      tinted[i * 4 + 2] = base + 8;
    }
    const tintedRes = evaluateIdentityGate({ source: src, candidate: tinted, width: w, height: h, instances: inst });
    expect(tintedRes.metrics.products!.de_p95).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productHueAchromaticDeP95);
    expect(tintedRes.metrics.products!.de_median).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productHueAchromaticMaxDeMedian);
    expect(tintedRes.pass).toBe(false);
    expect(tintedRes.failures).toContain('product-hue');

    // 3. Heavy geometry/washout distortion (erasing locker doors to flat white) -> MUST FAIL.
    const washed = new Uint8Array(cand);
    for (let i = 0; i < n; i++) {
      if (!product[i]) continue;
      washed[i * 4] = 250; washed[i * 4 + 1] = 250; washed[i * 4 + 2] = 250;
    }
    const washedRes = evaluateIdentityGate({ source: src, candidate: washed, width: w, height: h, instances: inst });
    expect(washedRes.pass).toBe(false);
    expect(washedRes.failures).toContain('product-hue');

    // 4. Same neutral lift WITHOUT background replacement -> MUST STILL FAIL strict threshold 5.
    const noBg = new Uint8Array(cand);
    for (let i = 0; i < n; i++) if (!product[i]) noBg.set(src.subarray(i * 4, i * 4 + 4), i * 4);
    const noBgRes = evaluateIdentityGate({ source: src, candidate: noBg, width: w, height: h, instances: inst });
    expect(noBgRes.pass).toBe(false);
    expect(noBgRes.failures).toContain('product-hue');
  });
});
