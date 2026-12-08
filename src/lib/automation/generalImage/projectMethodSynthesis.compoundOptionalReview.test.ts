import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto, type StagedCataloguePorts } from './catalogueLayerRunner';
import type { PartAtlas, Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram, compileRoleProgramToLayerProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

function mockAtlas(parts: readonly string[], width = 120, height = 120): PartAtlas {
  const set = new Set(parts);
  const full = new Uint8Array(width * height).fill(255);
  return {
    workingSize: { width, height },
    nativeSize: { width, height },
    getMask: (ref, _grid, roi) => {
      if (!('part' in ref) || !set.has(ref.part)) return null;
      return roi ? new Uint8Array(roi.width * roi.height).fill(255) : full;
    },
    isReliable: ref => 'part' in ref && set.has(ref.part),
    listPicks: () => [],
    listParts: () => [...set],
  };
}

function smallShopPhoto(index: number, withBadge: boolean): { source: Raster; subjectMask: Uint8Array; peopleChecked: 'clear' } {
  const width = 200;
  const height = 200;
  const bg: Rgb = [250, 250, 250];
  const level = 80 + (index % 4) * 4;
  const product: Rgb = [level, level + 20, level + 45];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...bg, 255], i * 4);
  const subjectMask = new Uint8Array(width * height);
  for (let y = 36; y < 156; y++) {
    for (let x = 44; x < 148; x++) {
      subjectMask[y * width + x] = 255;
      data.set([...product, 255], (y * width + x) * 4);
    }
  }
  if (withBadge) {
    for (let y = 176; y < 192; y++) {
      for (let x = 156; x < 192; x++) data.set([24, 40, 125, 255], (y * width + x) * 4);
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' };
}

const framing = buildCatalogueFramingRoleProgram({
  name: 'Small square', width: 240, height: 240, margin: 0.08, removeCornerMarks: true,
});
const stockPreAndFrameOnly: RoleProgram = {
  ...framing, templateId: 'stock-pre-frame-only', pre: [framing.pre[0]!], post: [],
};

afterEach(() => vi.unstubAllGlobals());

describe('tl4-compoundoptional review round 1 (agy-carbon findings)', () => {
  it('BREAK 1: second ambiguous optional layer is falsely listed in absentOptionalLayerIds', () => {
    const SHA = 'a'.repeat(64);
    const twoMarks = ['subject', 'backdrop', 'corner-marks', 'corner-mark-bottom-right', 'corner-mark-top-left'];
    const progCorner: RoleProgram = {
      ...framing,
      pre: [
        { ...framing.pre[0]!, id: 'first-ambiguous', optional: true,
          where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } },
        { ...framing.pre[0]!, id: 'second-ambiguous', optional: true,
          where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } },
      ],
    };
    const compiled = compileRoleProgramToLayerProgram(progCorner, {
      sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(twoMarks), strictRoleBinding: true,
    });
    expect(compiled.absentOptionalLayerIds ?? []).not.toContain('second-ambiguous');
  });

  it('BREAK 2a: detected corner-badge mark part passes untouched when unbound', async () => {
    const photo = smallShopPhoto(1, false);
    const defaults = createFallbackCataloguePorts();
    const portsWithBadge: StagedCataloguePorts = {
      ...defaults,
      async buildAtlas(source, sha, opts) {
        const base = await defaults.buildAtlas(source, sha, opts);
        const badgeMask = new Uint8Array(source.width * source.height);
        badgeMask[10 * source.width + 10] = 255;
        return {
          ...base,
          listParts: () => [...base.listParts(), 'corner-badge'],
          getMask: (ref, grid, roi) => ('part' in ref && ref.part === 'corner-badge' ? badgeMask : base.getMask(ref, grid, roi)),
          isReliable: ref => ('part' in ref && ref.part === 'corner-badge') || base.isReliable(ref),
        };
      },
    };
    const learnedOnly: RoleProgram = {
      ...stockPreAndFrameOnly,
      pre: [{ ...stockPreAndFrameOnly.pre[0]!, where: { role: 'learned-brand-marks' } }],
    };
    const held = await prepareProjectRoleSample(learnedOnly, { photoId: 'badge-unbound', ...photo, ports: portsWithBadge });
    expect({ hasRaster: held.raster !== null, confidence: held.confidence }).toEqual({
      hasRaster: false,
      confidence: expect.objectContaining({ tier: 'escalate', reasons: ['required-role-missing'] }),
    });
  });

  it('BREAK 2b: detected learnedBrandMark on stock logos:remove auto-passes leaving the mark untouched', async () => {
    const photo = smallShopPhoto(1, false);
    const box = { x: 150, y: 100, width: 20, height: 12 };
    const ink = new Uint8Array(box.width * box.height).fill(255);
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        photo.source.data.set([200, 30, 30, 255], (y * photo.source.width + x) * 4);
      }
    }
    const result = await prepareProjectRoleSample(stockPreAndFrameOnly, {
      photoId: 'learned-finding-only',
      ...photo,
      learnedBrandMark: {
        template: 'learned-badge', corner: 'bottom-right', box, ink, templateBox: box,
        templatePatchRgba: new Uint8Array(box.width * box.height * 4), templatePatchInk: ink,
        onPlainBackground: true, touchesProduct: false, hasUnexplainedInk: false,
        gapToProduct: 6, confidence: 0.99, backgroundRgb: [250, 250, 250],
      },
    });
    if (result.raster !== null) {
      let redPixels = 0;
      for (let i = 0; i < result.raster.data.length; i += 4) {
        if (result.raster.data[i]! > 180 && result.raster.data[i + 1]! < 60 && result.raster.data[i + 2]! < 60) redPixels++;
      }
      expect(redPixels).toBe(0);
    } else {
      expect(result.confidence.tier).toBe('escalate');
    }
  });

  it('BREAK 3: minus subtrahend drops absentIsClean on optional strict layer', () => {
    const SHA = 'b'.repeat(64);
    const markedNoShadow = ['subject', 'backdrop', 'corner-marks', 'corner-mark-bottom-right'];
    const progMinus: RoleProgram = {
      ...framing,
      pre: [{
        ...framing.pre[0]!,
        optional: true,
        where: {
          minus: [
            { union: [{ role: 'corner-marks', selection: 'all' }, { role: 'learned-brand-marks' }] },
            { role: 'cast-shadow' },
          ],
        },
      }],
    };
    const compiled = compileRoleProgramToLayerProgram(progMinus, {
      sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(markedNoShadow), strictRoleBinding: true,
    });
    expect(compiled.incompatibleParameters ?? []).not.toContain('cast-shadow');
  });

  it('BREAK 4: stock compound pre+frame method (post=[]) bypasses split-stage check and unstaged-port hold on clean photos', async () => {
    const samples = await Promise.all([0, 1, 2].map(i =>
      prepareProjectRoleSample(stockPreAndFrameOnly, { photoId: `s-${i}`, ...smallShopPhoto(i, i % 2 === 0) })));
    const method = (await synthesizeProjectRoleMethod(stockPreAndFrameOnly, samples))!;
    const { renderStages: _unused, ...unstagedPorts } = createFallbackCataloguePorts() as StagedCataloguePorts;
    const cleanPhoto = smallShopPhoto(3, false);
    const heldUnstaged = await runProjectRoleMethodPhoto(method, { photoId: 'unstaged-clean', ...cleanPhoto, ports: unstagedPorts });
    expect({ hasRaster: heldUnstaged.raster !== null, reasons: heldUnstaged.confidence.reasons }).toEqual({
      hasRaster: false,
      reasons: ['outside-matte-delta'],
    });
  });
});
