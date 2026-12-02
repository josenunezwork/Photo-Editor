import { describe, expect, it } from 'vitest';
import {
  buildDamageSourceExclusion,
  DAMAGE_CORROBORATION_RADIUS,
  DAMAGE_KINDS,
  DAMAGE_SHADOW_SEARCH_RADIUS,
  detectDamage,
  dilateDamageMask,
  type DamageInput,
  type DamageKind,
} from './damageDetectors';
import type { Raster } from './layerProgramTypes';

const width = 44;
const height = 34;

function paint(raster: Raster, x: number, y: number, w: number, h: number, rgb: readonly number[]) {
  for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
    raster.data.set(rgb, (row * width + col) * 4);
  }
}

function fixture(kind: DamageKind | 'clean'): DamageInput {
  const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  paint(source, 0, 0, width, height, [130, 130, 130]);
  const draft = { ...source, data: source.data.slice() };
  const markCore = new Uint8Array(width * height);
  for (let y = 10; y <= 22; y++) markCore[y * width + 9] = 255;
  paint(source, 9, 10, 1, 13, [222, 34, 24]);
  if (kind === 'residual-ink-sliver') paint(draft, 9, 14, 1, 5, [186, 88, 84]);
  if (kind === 'knockout-shadow-cloud') paint(draft, 14, 12, 5, 8, [102, 102, 102]);
  if (kind === 'broken-rail-or-silhouette') {
    paint(source, 15, 10, 23, 3, [31, 33, 35]);
    paint(draft, 15, 10, 23, 3, [31, 33, 35]);
    paint(draft, 23, 10, 7, 3, [130, 130, 130]);
  }
  if (kind === 'smooth-seam-step') paint(draft, 24, 14, 7, 7, [140, 140, 140]);
  if (kind === 'erased-or-duplicated-hardware') paint(draft, 27, 18, 3, 3, [57, 57, 57]);
  if (kind === 'rim-halo-or-wiped-grain') paint(draft, 25, 20, 7, 1, [210, 210, 210]);
  const authorizedWriteMask = new Uint8Array(width * height).fill(255);
  return { source, draft, authorizedWriteMask, markCore, sourceExclusion: markCore.slice(), sigmaFlat: 1 };
}

describe('post-draft damage evidence', () => {
  it.each(DAMAGE_KINDS)('finds %s on its witnessed support', kind => {
    const input = fixture(kind);
    paint(input.draft, 0, 0, 1, 1, [222, 34, 24]);
    input.authorizedWriteMask[0] = 0;
    const report = detectDamage(input);
    const target = report.findings.find(finding => finding.kind === kind);
    expect(target?.pixels).toBeGreaterThan(0);
    expect(target?.defectSubMask.some((value, p) => value > input.authorizedWriteMask[p]!)).toBe(false);
    expect(report.reached).toBeGreaterThan(0);
    expect(report.adversarialRejected).toBe(1);
    console.info(kind, { reached: report.reached, triggered: target?.pixels, adversarialRejected: report.adversarialRejected });
  });

  it('keeps a clean removal and excludes a protected same-colour neighbour', () => {
    const input = fixture('clean');
    expect(detectDamage(input).findings).toEqual([]);
    paint(input.draft, 10, 11, 1, 8, [222, 34, 24]);
    for (let y = 11; y < 19; y++) input.authorizedWriteMask[y * width + 10] = 0;
    const attack = detectDamage(input);
    expect(attack.findings).toEqual([]);
    expect(attack.reached).toBeGreaterThan(0);
    expect(attack.adversarialRejected).toBe(8);
    const triggered = DAMAGE_KINDS.reduce((n, kind) => n + detectDamage(fixture(kind)).findings.filter(f => f.kind === kind).length, 0);
    expect(triggered).toBeGreaterThan(0);
    console.info('detectDamage', { reached: attack.reached, triggered, adversarialRejected: attack.adversarialRejected });
  });

  it('requires a registered mark and matching raster grids', () => {
    const input = fixture('smooth-seam-step');
    expect(detectDamage({ ...input, markCore: new Uint8Array(width * height) }).reached).toBe(0);
    expect(detectDamage({ ...input, draft: { ...input.draft, height: height - 1 } }).reached).toBe(0);
  });

  it('overlaps the corroboration collar with the D2 shadow search across derived source exclusion', () => {
    const w = 64, h = 48;
    const at = (x: number, y: number) => y * w + x;
    const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) };
    for (let p = 0; p < w * h; p++) source.data.set([150, 150, 150], p * 4);
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    const markCore = new Uint8Array(w * h);
    // Ink stroke at x=20..22, y=14..32 with a knockout shadow inside markCore at x=26..33.
    for (let y = 14; y <= 32; y++) for (let x = 20; x <= 22; x++) {
      markCore[at(x, y)] = 255;
      source.data.set([220, 36, 28], at(x, y) * 4);
    }
    for (let y = 16; y <= 30; y++) for (let x = 26; x <= 33; x++) {
      markCore[at(x, y)] = 255;
      source.data.set([108, 108, 108], at(x, y) * 4);
      draft.data.set([108, 108, 108], at(x, y) * 4);
    }
    // Observed bright deconvolution rim on the far (left) side of the ink stroke, outside markCore.
    for (let y = 16; y <= 30; y++) for (let x = 17; x <= 19; x++) {
      draft.data.set([186, 186, 186], at(x, y) * 4);
    }
    const authorizedWriteMask = new Uint8Array(w * h).fill(255);
    const sourceExclusion = buildDamageSourceExclusion(source, draft, markCore, authorizedWriteMask, 1);
    expect(DAMAGE_CORROBORATION_RADIUS).toBeGreaterThanOrEqual(DAMAGE_SHADOW_SEARCH_RADIUS);
    const report = detectDamage({ source, draft, authorizedWriteMask, markCore, sourceExclusion, sigmaFlat: 1 });
    const shadow = report.findings.find(finding => finding.kind === 'knockout-shadow-cloud');
    expect(shadow?.pixels ?? 0).toBeGreaterThan(20);
  });

  it('excludes a cleanly lifted soft drop shadow while still catching a brightened tone step', () => {
    const w = 64, h = 48;
    const at = (x: number, y: number) => y * w + x;
    const makeBase = () => {
      const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) };
      for (let p = 0; p < w * h; p++) source.data.set([145, 145, 145], p * 4);
      const draft: Raster = { width: w, height: h, data: source.data.slice() };
      const markCore = new Uint8Array(w * h);
      for (let y = 14; y <= 32; y++) for (let x = 18; x <= 20; x++) {
        markCore[at(x, y)] = 255;
        source.data.set([220, 36, 28], at(x, y) * 4);
      }
      return { source, draft, markCore, authorizedWriteMask: new Uint8Array(w * h).fill(255) };
    };
    // Case 1: soft drop shadow outside ink-only markCore cleanly removed in draft.
    const cleanShadow = makeBase();
    for (let y = 16; y <= 30; y++) for (let x = 25; x <= 32; x++) {
      cleanShadow.source.data.set([128, 128, 128], at(x, y) * 4);
    }
    const cleanExcl = buildDamageSourceExclusion(
      cleanShadow.source, cleanShadow.draft, cleanShadow.markCore, cleanShadow.authorizedWriteMask, 1,
    );
    expect(cleanExcl[at(28, 22)]).toBe(255);
    expect(detectDamage({ ...cleanShadow, sourceExclusion: cleanExcl, sigmaFlat: 1 }).findings).toEqual([]);

    // Case 2: brightened tone step introduced by draft over clean substrate near markCore.
    const toneStep = makeBase();
    for (let y = 16; y <= 30; y++) for (let x = 25; x <= 32; x++) {
      toneStep.draft.data.set([160, 160, 160], at(x, y) * 4);
    }
    const stepExcl = buildDamageSourceExclusion(
      toneStep.source, toneStep.draft, toneStep.markCore, toneStep.authorizedWriteMask, 1,
    );
    expect(stepExcl[at(28, 22)]).toBe(0);
    const stepReport = detectDamage({ ...toneStep, sourceExclusion: stepExcl, sigmaFlat: 1 });
    expect(stepReport.findings.some(finding => finding.kind === 'smooth-seam-step')).toBe(true);
  });

  it('ignores unmodified textured detail under a shadow tail and cleanly lifted dark hardware', () => {
    const w = 64, h = 48;
    const at = (x: number, y: number) => y * w + x;
    const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) };
    for (let p = 0; p < w * h; p++) source.data.set([102, 197, 93], p * 4);
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    const markCore = new Uint8Array(w * h);
    // Faint shadow tail over a genuine pale stripe and a dark stamp cleanly preserved in draft.
    for (let y = 16; y <= 32; y++) for (let x = 22; x <= 34; x++) {
      markCore[at(x, y)] = 255;
      source.data.set([76, 148, 70], at(x, y) * 4);
    }
    for (let y = 18; y <= 24; y++) for (let x = 25; x <= 26; x++) {
      draft.data.set([160, 212, 144], at(x, y) * 4);
      source.data.set([112, 148, 101], at(x, y) * 4);
    }
    for (let y = 26; y <= 30; y++) for (let x = 28; x <= 32; x++) {
      draft.data.set([65, 118, 59], at(x, y) * 4);
      source.data.set([40, 74, 37], at(x, y) * 4);
    }
    // Unrelated observed seam nearby to ensure corroboration does not trigger false D1/D2.
    for (let y = 18; y <= 24; y++) for (let x = 14; x <= 18; x++) {
      draft.data.set([118, 212, 108], at(x, y) * 4);
    }
    const authorizedWriteMask = new Uint8Array(w * h).fill(255);
    const report = detectDamage({ source, draft, authorizedWriteMask, markCore, sourceExclusion: markCore.slice(), sigmaFlat: 1 });
    expect(report.findings.some(finding => finding.kind === 'residual-ink-sliver')).toBe(false);
    expect(report.findings.some(finding => finding.kind === 'knockout-shadow-cloud')).toBe(false);
  });

  it('detects occluded broken rail and T-junction continuation across sourceExclusion', () => {
    const w = 64, h = 48;
    const at = (x: number, y: number) => y * w + x;
    const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) };
    for (let p = 0; p < w * h; p++) source.data.set([150, 150, 150], p * 4);
    // Horizontal rail y=20..24 and vertical T-junction stem x=32..35, y=24..42.
    for (let y = 20; y <= 24; y++) for (let x = 6; x < 58; x++) source.data.set([28, 30, 32], at(x, y) * 4);
    for (let y = 24; y <= 42; y++) for (let x = 32; x <= 35; x++) source.data.set([28, 30, 32], at(x, y) * 4);
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    const markCore = new Uint8Array(w * h);
    // Occluding ink block x=24..40, y=14..30.
    for (let y = 14; y <= 30; y++) for (let x = 24; x <= 40; x++) {
      markCore[at(x, y)] = 255;
      source.data.set([210, 42, 34], at(x, y) * 4);
    }
    // Draft erases the rail both slightly outside and across the occluded ink block.
    for (let y = 20; y <= 24; y++) for (let x = 18; x <= 46; x++) draft.data.set([150, 150, 150], at(x, y) * 4);
    for (let y = 24; y <= 36; y++) for (let x = 32; x <= 35; x++) draft.data.set([150, 150, 150], at(x, y) * 4);
    const authorizedWriteMask = new Uint8Array(w * h).fill(255);
    const sourceExclusion = dilateDamageMask(markCore, w, h, 0);
    const report = detectDamage({ source, draft, authorizedWriteMask, markCore, sourceExclusion, sigmaFlat: 1 });
    const occluded = report.findings.find(finding => finding.kind === 'broken-rail-or-silhouette' && finding.occluded);
    expect(occluded?.pixels ?? 0).toBeGreaterThan(60);
    expect(occluded?.defectSubMask[at(32, 22)]).toBe(255);
    expect(occluded?.defectSubMask[at(33, 28)]).toBe(255);
    expect(report.referenceMask[at(32, 22)]).toBe(255);
    expect(report.reference.data[at(32, 22) * 4]).toBeLessThan(40);
  });
});
