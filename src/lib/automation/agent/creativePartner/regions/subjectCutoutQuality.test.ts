import { describe, expect, it } from 'vitest';
import { localMethodCatalog } from '@/lib/automation/generalImage/methodLocalCatalog';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { createSelectionFromNormalizedMask, growSelection } from '@/model/Selection';
import { assessSubjectMatteConfidenceV1 } from './subjectCutoutRefinement';
import { measureStudioRimAgreement, measureSubjectCutoutQuality, studioBaseHasResidual, STUDIO_GLASS_MIN_RIM_AGREEMENT } from './subjectCutoutQuality';

function fixture(jaggedPhoto = false) {
  const width = 160, height = 160, rgba = new Uint8Array(width * height * 4).fill(255), subjectAlpha = new Uint8Array(width * height);
  for (let y = 20; y < 140; y++) for (let x = 40 + (jaggedPhoto && y % 12 < 6 ? 8 : 0); x < 120; x++) {
    subjectAlpha[y * width + x] = 255;
    rgba.set([80, 55, 35, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, subjectAlpha, method: 'plain-background' as const, hasFace: false };
}

function glassBottle(slab = false) {
  const width = 192, height = 256;
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const halfWidth = (y: number) => y < 78 ? 18 : Math.min(43, 18 + Math.floor((y - 78) / 2));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const on = y >= 25 && y < 220 && x >= 96 - halfWidth(y) && x < 96 + halfWidth(y);
    const rim = x < 99 - halfWidth(y) || x > 92 + halfWidth(y) || y < 28 || y > 216;
    const sweep = 234 + Math.round(12 * y / height) + (x + 2 * y) % 3 - 1;
    const value = sweep - (on ? (rim ? 12 : 4) : slab && y >= 220 && y < 235 && x >= 39 && x < 153 ? 8 : 0);
    rgba.set(on && y >= 155 && y < 188 && x >= 67 && x < 125 ? [193, 132, 104, 255] : [value, value, value, 255], i * 4);
    subjectAlpha[i] = on ? 255 : 0;
  }
  return { width, height, rgba, subjectAlpha };
}

async function whiteGlassMethod() {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'Glass on white', purpose: 'Centre one bottle', appliesWhen: 'One whole product',
    excludes: 'Uncertain edges', guidance: '', parameters: [], referenceSlots: [],
    artifact: {
      kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'remove' }, limits: catalog.limits,
      helpers: [
        { ...catalog.helpers.find(h => h.op === 'subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...catalog.helpers.find(h => h.op === 'frame-subject'), margin: 0.1 },
        { ...catalog.helpers.find(h => h.op === 'background-fill'), mode: 'plain-or-admitted-matte' },
      ],
      checks: [
        { ...catalog.checks.find(c => c.metric === 'background-residual'), scope: 'background', unit: 'channel-rms', maximum: 4, required: true },
        { ...catalog.checks.find(c => c.metric === 'source-preservation'), scope: 'subject', unit: 'fraction', maximum: 0, required: true },
        { ...catalog.checks.find(c => c.metric === 'output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      recipe: { id: 'white-glass', name: 'Glass on white', description: 'White background', loop: 'product-cleanup', tags: [],
        steps: [{ type: 'fit-to-window' }] },
      onCheckFailure: 'needs-check',
    },
  };
}

describe('source-supported cutout quality', () => {
  it('admits a single clear bottle with a faint source-supported rim on a quiet sweep', () => {
    const f = glassBottle();
    const { evidence } = deriveClassicalSubject(f);
    expect(evidence).toMatchObject({ reason: null, borderContact: 0 });
    expect(evidence.alpha?.[130 * f.width + 96]).toBe(255);
    expect(evidence.alpha?.[232 * f.width + 96]).toBe(0);
  });

  it('refuses a faint rectangular slab attached to the bottom of a clear bottle', () => {
    const f = glassBottle(true);
    const sweep = estimateStudioSweepField({ ...f, data: f.rgba })!;
    expect(studioBaseHasResidual(f.width, f.height, f.rgba, f.subjectAlpha, sweep)).toBe(true);
    const { evidence } = deriveClassicalSubject(f);
    expect(evidence.reason).toBe('not-separated');
    expect(evidence.alpha).toBeNull();
  });

  it('requires the faint rim to be aligned and refuses shifted or dilated contours', () => {
    const { width, height, rgba, subjectAlpha } = glassBottle();
    const sweep = estimateStudioSweepField({ width, height, data: rgba })!;
    expect(sweep.noiseSigma).toBeLessThanOrEqual(2);
    const shifted = new Uint8Array(subjectAlpha.length);
    shifted.set(subjectAlpha.subarray(0, subjectAlpha.length - 8), 8);
    const selection = createSelectionFromNormalizedMask(width, height, Float32Array.from(subjectAlpha, v => v / 255));
    const grown = Uint8Array.from(growSelection(selection, 6).data, v => Math.round(v * 255));
    const agreement = (alpha: Uint8Array) => measureStudioRimAgreement(width, height, rgba, alpha, sweep);
    expect(agreement(subjectAlpha)).toBeGreaterThanOrEqual(STUDIO_GLASS_MIN_RIM_AGREEMENT);
    expect(agreement(shifted)).toBeLessThan(STUDIO_GLASS_MIN_RIM_AGREEMENT);
    expect(agreement(grown)).toBeLessThan(STUDIO_GLASS_MIN_RIM_AGREEMENT);
  });

  it('renders the glass method below the residual cap and stages no candidate for a base slab', async () => {
    const method = await whiteGlassMethod();
    const source = (slab: boolean) => ({ ...glassBottle(slab), identity: 'glass', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const });
    const clean = await runLocalMethod(method, source(false));
    expect(clean.status, clean.receipt.failures.join(', ')).toBe('checks-passed');
    const residual = clean.receipt.checks.find(c => c.metric === 'background-residual');
    expect(residual?.status).toBe('pass');
    expect(residual?.value).toBeLessThanOrEqual(2.5);
    const slab = await runLocalMethod(method, source(true));
    expect(slab.status).toBe('needs-check');
    expect(slab.receipt.failures).toContain('not-separated');
    expect(slab).not.toHaveProperty('draft');
  });
  it('grades jagged cuts through smooth source material without penalizing real serrated edges', () => {
    const clean = fixture(), serrated = fixture(true);
    expect(assessSubjectMatteConfidenceV1(clean)).toBe('high');
    expect(assessSubjectMatteConfidenceV1(serrated)).toBe('high');
    for (let y = 20; y < 140; y++) if (y % 12 < 6) clean.subjectAlpha.fill(0, y * 160 + 40, y * 160 + 48);
    expect(assessSubjectMatteConfidenceV1(clean)).toBe('low');
  });
  it('finds missing subject-coloured shoulders open to the exterior and leaves the matte byte-identical', () => {
    const f = fixture();
    for (let y = 20; y < 70; y++) f.subjectAlpha.fill(0, y * 160 + 40, y * 160 + 60);
    const original = f.subjectAlpha.slice(), pixels = f.rgba.slice();
    expect(measureSubjectCutoutQuality(f.width, f.height, f.rgba, f.subjectAlpha).missingSubjectFraction).toBeGreaterThan(.08);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
    expect(f.subjectAlpha).toEqual(original);
    expect(f.rgba).toEqual(pixels);
  });
  it('measures a thin refractive rim at the contour instead of only the equal colours on either side', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i++) f.rgba.set([230, 232, 234, 255], i * 4);
    for (let y = 20; y < 140; y++) for (let x = 40; x < 120; x++) {
      if (x === 40 || x === 119 || y === 20 || y === 139) f.rgba.set([80, 90, 100, 255], (y * 160 + x) * 4);
    }
    const before = f.subjectAlpha.slice();
    expect(measureSubjectCutoutQuality(f.width, f.height, f.rgba, f.subjectAlpha).unsupportedEdgeFraction).toBeLessThan(.01);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
    expect(f.subjectAlpha).toEqual(before);
    for (let i = 0; i < f.subjectAlpha.length; i++) f.rgba.set([230, 232, 234, 255], i * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('requires a check for background-like glass interiors with weak rims', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i++) if (f.subjectAlpha[i]) f.rgba.set([244, 246, 248, 255], i * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('does not confuse an opaque white label inside a strongly supported outline with glass', () => {
    const f = fixture();
    for (let y = 60; y < 100; y++) for (let x = 55; x < 105; x++) f.rgba.set([255, 255, 255, 255], (y * 160 + x) * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
  });

  it('accepts a faint rim above the lighting fit’s noise while rejecting a shifted rim', () => {
    const { width, height, rgba, subjectAlpha } = glassBottle();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const background = 232 + Math.round(22 * y / height);
      rgba.fill(background - (subjectAlpha[index] ? 8 : 0), index * 4, index * 4 + 3);
    }
    const sweep = { ...estimateStudioSweepField({ width, height, data: rgba })!, noiseSigma: 4, fieldRms: 2.6 };
    const shifted = new Uint8Array(subjectAlpha.length);
    shifted.set(subjectAlpha.subarray(0, subjectAlpha.length - 8), 8);
    expect(measureStudioRimAgreement(width, height, rgba, subjectAlpha, sweep)).toBeGreaterThanOrEqual(STUDIO_GLASS_MIN_RIM_AGREEMENT);
    expect(measureStudioRimAgreement(width, height, rgba, shifted, sweep)).toBeLessThan(STUDIO_GLASS_MIN_RIM_AGREEMENT);
  });

  it.each([[239, 'high'], [238, 'low'], [80, 'low']] as const)(
    'distinguishes an antialiased backdrop slit from a hole in the product at level %i', (value, expected) => {
      const f = fixture();
      for (let y = 70; y < 90; y++) for (let x = 78; x < 81; x++) {
        const i = y * 160 + x;
        f.subjectAlpha[i] = 0;
        if (value !== 80) f.rgba.set([value, value, value, 255], i * 4);
      }
      expect(assessSubjectMatteConfidenceV1(f)).toBe(expected);
    });
});
