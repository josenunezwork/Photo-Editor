import { expect, it } from 'vitest';
import { askSetInspectionRegions } from './askSetInspectionRegions';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';

it('targets the outer base of a tall framed subject and preserves original-image anchors', () => {
  const workingAlpha = new Uint8Array(100 * 100);
  for (let y = 10; y < 90; y++) for (let x = 45; x < 55; x++) workingAlpha[y * 100 + x] = 255;
  const cutout: AskSetWorkingCutoutSeed = { workingWidth: 100, workingHeight: 100, workingAlpha,
    seed: null, seedGrid: null, details: null, hasFace: false, matteConfidence: 'high', sourceBorderContact: 0 };
  const fill = { rgb: [255, 255, 255] as const, hex: '#ffffff', label: 'White', transparent: false,
    frameSubject: true, margin: 0.075, shadow: 'keep' as const };
  const regions = askSetInspectionRegions(cutout, fill);
  expect(regions.beforeRegion?.bottom).toBeCloseTo(0.9);
  expect(regions.afterRegion?.bottom).toBeCloseTo(0.925);
  expect(regions.afterRegion?.top).toBeCloseTo(0.075);
  expect(askSetInspectionRegions({ ...cutout, hasFace: true }, fill).afterRegion).toEqual(regions.beforeRegion);
  expect(askSetInspectionRegions(null, null)).toEqual({});
});
