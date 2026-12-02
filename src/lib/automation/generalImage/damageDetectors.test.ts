import { describe, expect, it } from 'vitest';
import { DAMAGE_KINDS, detectDamage, type DamageInput, type DamageKind } from './damageDetectors';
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
});
