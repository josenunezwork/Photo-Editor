import { describe, expect, it } from 'vitest';
import {
  MIN_SEPARATION, assertDevelopmentPath, placementMargin, planCaseVariants, planVariants, variantFamily, type VariantBaseCase,
} from './oracleBudgetVariants';
import { isolateSandboxKill } from './oracleBudget';

const sha = (n: number) => n.toString(16).padStart(64, '0');
// Synthetic rows shaped like the prepared banks: a v1 tile case, a v1 panel case, a v1 native case, a physics-v2
// text crop, a v2 native case and a v2 registered sticker near a corner.
const BASES: VariantBaseCase[] = [
  { id: 'shadow-01', group: 'shadow', sha256: sha(1), photo: 'a.jpg', grounding: 'find', nativeSize: [1000, 1000],
    nativeBox: [0, 220, 1000, 820], seedBox: [416, 289, 608, 313] },
  { id: 'uniform-09', group: 'uniform', sha256: sha(2), photo: 'b.jpg', grounding: 'find', nativeSize: [1000, 1000],
    nativeBox: [0, 210, 1000, 810], seedBox: [440, 290, 560, 310] },
  { id: 'native-50', group: 'native', sha256: sha(3), photo: 'c.jpg', grounding: 'mark-stroke', nativeSize: [4000, 4000],
    nativeBox: [0, 0, 4000, 4000], seedBox: [1826, 1986, 2178, 2174] },
  { id: 'v2-shadow-1-find', group: 'shadow', sha256: sha(4), photo: 'smb/x/d.jpg', grounding: 'find',
    nativeSize: [1000, 760], nativeBox: [0, 80, 1000, 840], seedBox: [382, 332, 621, 430], shadowModel: [3, -3, 4, .7, .6] },
  { id: 'v2-native-2', group: 'native', sha256: sha(5), photo: 'stores/e.jpg', grounding: 'mark-stroke',
    nativeSize: [4000, 3000], nativeBox: [0, 0, 4000, 3000], seedBox: [1700, 1450, 2300, 1650], shadowModel: null },
  { id: 'v2-r10-white-margin-sticker', group: 'opaque', sha256: sha(6), photo: 'smb/y/f.jpg', grounding: 'mark-stroke',
    nativeSize: [1000, 1000], nativeBox: [0, 0, 1000, 1000], seedBox: [893, 135, 947, 185], shadowModel: null },
];

function centre(item: VariantBaseCase, offset: readonly [number, number]) {
  const [x0, y0, x1, y1] = item.seedBox;
  const [ox, oy] = item.id.startsWith('v2-') ? [0, 0] : [item.nativeBox[0], item.nativeBox[1]];
  return [ox + (x0 + x1) / 2 + offset[0], oy + (y0 + y1) / 2 + offset[1]] as const;
}

describe('seeded plant variant generator', () => {
  it('is deterministic for a seed, gives stable ids and differs between seeds', () => {
    const plan = planVariants(BASES, 6, 7);
    expect(planVariants(BASES, 6, 7)).toEqual(plan);
    expect(plan.variants).toHaveLength(36);
    expect(plan.variants.filter(item => item.baseId === 'shadow-01').map(item => item.id))
      .toEqual([1, 2, 3, 4, 5, 6].map(k => `shadow-01-v${k}-s7`));
    // One case's variants do not depend on which other cases are planned with it.
    expect(planCaseVariants(BASES[3]!, 6, 7)).toEqual(plan.variants.filter(item => item.baseId === BASES[3]!.id));
    // The first variants of a longer plan are the shorter plan.
    expect(planVariants(BASES, 9, 7).variants.filter(item => item.k <= 6)).toEqual(plan.variants);
    const other = planVariants(BASES, 6, 8);
    expect(other.variants.map(item => item.offset)).not.toEqual(plan.variants.map(item => item.offset));
  });

  it('never places two marks of one photo case at the same spot, the base plant included', () => {
    let pairs = 0;
    for (const seed of [1, 2, 3, 99]) {
      for (const item of BASES) {
        const offsets = [[0, 0] as const, ...planCaseVariants(item, 12, seed).map(variant => variant.offset)];
        for (let i = 0; i < offsets.length; i++) {
          for (let j = i + 1; j < offsets.length; j++, pairs++) {
            expect(Math.hypot(offsets[i]![0] - offsets[j]![0], offsets[i]![1] - offsets[j]![1])).toBeGreaterThanOrEqual(MIN_SEPARATION);
          }
        }
      }
    }
    expect(pairs).toBe(4 * BASES.length * (13 * 12) / 2);
  });

  it('keeps every variant mark, grown by its size change and cast margin, inside the photo', () => {
    let checked = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const variant of planVariants(BASES, 12, seed).variants) {
        const item = BASES.find(base => base.id === variant.baseId)!;
        const [x, y] = centre(item, variant.offset);
        const scale = variant.parameters.scale ?? 1;
        const margin = placementMargin(item);
        const hx = (item.seedBox[2] - item.seedBox[0]) / 2 * scale + margin, hy = (item.seedBox[3] - item.seedBox[1]) / 2 * scale + margin;
        expect(x - hx).toBeGreaterThanOrEqual(0);
        expect(y - hy).toBeGreaterThanOrEqual(0);
        expect(x + hx).toBeLessThanOrEqual(item.nativeSize[0]);
        expect(y + hy).toBeLessThanOrEqual(item.nativeSize[1]);
        checked++;
      }
    }
    expect(checked).toBe(5 * 12 * BASES.length);
  });

  it('varies only the planter parameters of each family and keeps grounding-deciding ones', () => {
    const plan = planVariants(BASES, 20, 3);
    expect(BASES.map(variantFamily)).toEqual(['v1', 'v1', 'v1', 'v2-text', 'v2-native', 'v2-registered']);
    for (const variant of plan.variants) {
      expect(variant.sourceSha256).toBe(BASES.find(base => base.id === variant.baseId)!.sha256);
      const keys = Object.keys(variant.parameters).sort();
      expect(keys).toEqual({
        'v1': ['index'], 'v2-text': ['colour', 'opacity', 'scale', 'shadow'], 'v2-native': ['colour', 'scale', 'shadow'],
        'v2-registered': ['colour'],
      }[variant.family]);
    }
    // native-50 is index 49 (odd): its variants keep the odd index, so they stay opaque mark-stroke cases.
    expect(plan.variants.filter(item => item.baseId === 'native-50').every(item => item.parameters.index! % 2 === 1)).toBe(true);
    // v2-native-2 has no cast (its mark-stroke route): its variants never gain one.
    expect(plan.variants.filter(item => item.baseId === 'v2-native-2').every(item => item.parameters.shadow === null)).toBe(true);
    expect(new Set(plan.variants.filter(item => item.baseId === 'shadow-01').map(item => item.parameters.index)).size).toBeGreaterThan(5);
  });

  it('refuses held-out paths and identifiers', () => {
    for (const path of ['/x/holdout/a.jpg', 'smb/heldout-fixtures/b.jpg', 'held_out/c.jpg', 'HELD-OUT/d.jpg']) {
      expect(() => assertDevelopmentPath(path)).toThrow(/development photos only/);
      expect(() => planVariants([{ ...BASES[0]!, photo: path }], 2, 1)).toThrow(/development photos only/);
    }
    expect(() => planVariants([{ ...BASES[0]!, id: 'holdout-01' }], 2, 1)).toThrow(/development photos only/);
    expect(assertDevelopmentPath('smb/mailboxes/a.jpg')).toBe('smb/mailboxes/a.jpg');
    expect(() => planVariants([{ ...BASES[0]!, sha256: 'x' }], 2, 1)).toThrow(/sha256/);
    expect(() => planVariants(BASES, 0, 1)).toThrow(/--variants/);
  });

  it('shrinks a text mark that fills its photo instead of pushing it past the edge', () => {
    // Shaped like v2-diagonal-2: a rotated caption 307 of 320 pixels wide, 6 pixels from each side.
    const full: VariantBaseCase = { ...BASES[3]!, id: 'v2-diagonal-2-find', group: 'diagonal', nativeSize: [320, 320],
      nativeBox: [0, 0, 320, 320], seedBox: [6, 85, 313, 250], shadowModel: null };
    expect(placementMargin(full)).toBe(6);
    const variants = planCaseVariants(full, 4, 1);
    expect(variants.every(item => item.parameters.scale! < 1)).toBe(true);
  });

  it('says so when a photo has no room for another placement', () => {
    const tight: VariantBaseCase = { ...BASES[0]!, id: 'wide-15', nativeSize: [250, 80], nativeBox: [0, 0, 250, 80],
      seedBox: [20, 10, 230, 70] };
    expect(() => planCaseVariants(tight, 1, 1)).toThrow(/no room for variant 1 inside the photo/);
  });
});

describe('sandbox kill isolation', () => {
  const item = { id: 'v2-r06-wood-panel-inventory-label', group: 'opaque', sha256: sha(9) } as const;
  const exited = (code: number | string) => Promise.reject(new Error(`Offline sandbox exited with ${code}.`));

  it('records a case whose sandbox was memory-killed as a typed skipped row with the reason', async () => {
    let closes = 0;
    const row = await isolateSandboxKill(item, '512m',
      () => Promise.reject(new Error('The offline sandbox exited during an experiment.')),
      () => { closes++; return [exited(137), Promise.resolve()]; });
    expect(closes).toBe(1);
    expect(row).toEqual({
      id: item.id, group: 'opaque', sha256: sha(9),
      skipped: { kind: 'sandbox-killed', reason: 'Offline sandbox exited with 137. (memory limit 512m) after: The offline sandbox exited during an experiment.' },
    });
    const variant = await isolateSandboxKill({ ...item, id: `${item.id}-v1-s1`, variantOf: item.id }, '512m',
      () => Promise.reject(new Error('x')), () => [exited('SIGKILL')]);
    expect(variant).toMatchObject({ variantOf: item.id, skipped: { kind: 'sandbox-killed' } });
  });

  it('still stops the run on any other failure, and returns a healthy case unchanged', async () => {
    await expect(isolateSandboxKill(item, '512m', () => Promise.reject(new Error('changed in the observational replay')),
      () => [Promise.resolve()])).rejects.toThrow(/observational replay/);
    await expect(isolateSandboxKill(item, '512m', () => Promise.reject(new Error('boom')),
      () => [exited(1)])).rejects.toThrow(/boom/);
    // A case that finished but whose sandbox then failed to close cleanly is not silently kept.
    await expect(isolateSandboxKill(item, '512m', () => Promise.resolve({ ok: true }), () => [exited(137)]))
      .rejects.toThrow(/137/);
    expect(await isolateSandboxKill(item, '512m', () => Promise.resolve({ ok: true }), () => [Promise.resolve()]))
      .toEqual({ ok: true });
  });
});
