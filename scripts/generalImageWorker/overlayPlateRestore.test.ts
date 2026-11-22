import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentOutcome } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import {
  OVERLAY_PLATE_RESTORE_PROGRAM,
  isOverlayTextRemovalTask,
  mergeOverlayPlateMeasurements,
  parseOverlayPlateRestoreMeasurements,
  runPostEditOverlayPlateRestore,
} from './overlayPlateRestore';

const W = 16;
const H = 16;
const solid = (r: number, g: number, b: number, a = 255) => {
  const bytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) bytes.set([r, g, b, a], i * 4);
  return encodeGeneralImagePixels(W, H, bytes)!;
};
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...solid(180, 70, 50) };
const mask = solid(255, 255, 255, 255);
const editResult = solid(120, 120, 120);
const restoredPixels = solid(240, 240, 240);

describe('isOverlayTextRemovalTask', () => {
  it('matches overlay-text, promotional text, lettering, and watermark removals', () => {
    expect(isOverlayTextRemovalTask(['Remove the red promotional text. Keep the mailbox exactly as it is.'])).toBe(true);
    expect(isOverlayTextRemovalTask(['Erase the diagonal red CUSTOM watermark across the product.'])).toBe(true);
    expect(isOverlayTextRemovalTask(['Strip the overlay lettering from the photo.'])).toBe(true);
    expect(isOverlayTextRemovalTask(['Make it clean', 'LOCAL EDIT: Erase the red CUSTOM overlay across the mailbox.'])).toBe(true);
  });

  it('does not narrow a backdrop replacement to text strokes when the proposed edit mentions caption removal', () => {
    expect(isOverlayTextRemovalTask(['Remove the caption.', 'Replace the backdrop with white.'], ['Erase the red caption.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['Remove the text from the mailbox door.'], ['Erase the red text overlay.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['Clean up this photo.'], ['Erase the red text overlay.'])).toBe(true);
  });

  it('does not match corner badges without text, glass realism, composites, recolors, upscales, or background removals', () => {
    expect(isOverlayTextRemovalTask(['Remove the old logo badge. Keep the locker exactly as it is.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['Remove the white background.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['Make this locker dark blue. Keep everything else the same.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['The things inside the lockers look pasted in. Make what you see through the locker glass look real.'])).toBe(false);
    expect(isOverlayTextRemovalTask(['Make this a sharp 1000 x 1000 product photo without changing the product.'])).toBe(false);
  });
});

describe('parseOverlayPlateRestoreMeasurements & mergeOverlayPlateMeasurements', () => {
  it('parses plate measurements and clamped plateRects, returning null when telemetry is absent', () => {
    expect(parseOverlayPlateRestoreMeasurements({}, 1000, 1000)).toBeNull();
    const parsed = parseOverlayPlateRestoreMeasurements({
      overlayPlateRestoreApplied: 1,
      overlayPlateIsTranslucent: 1,
      overlayPlateHasDropShadow: 0,
      overlayPlateCount: 2,
      overlayPlatePixels: 412,
      overlayPlateWhiteCleanedPx: 6862,
      overlayPlateChangedPixels: 7321,
      overlayPlate1X0: 549,
      overlayPlate1Y0: 475,
      overlayPlate1X1: 561,
      overlayPlate1Y1: 494,
      overlayPlate2X0: 546,
      overlayPlate2Y0: 385,
      overlayPlate2X1: 569,
      overlayPlate2Y1: 397,
    }, 1000, 1000);
    expect(parsed).toEqual({
      applied: true,
      isTranslucent: true,
      hasDropShadow: false,
      platesRecovered: 2,
      platePixels: 412,
      whiteBackdropCleanedPx: 6862,
      changedPixels: 7321,
      plateRects: [
        { x: 549, y: 475, width: 12, height: 19 },
        { x: 546, y: 385, width: 23, height: 12 },
      ],
      flatPanelLeveled: false,
      flatPanelCount: 0,
      flatPanelPixels: 0,
      flatPanelShiftBefore: 0,
      flatPanelShiftAfter: 0,
      flatPanelRects: [],
    });
  });

  it('parses flat-panel tonal levelling measurements and clamped panel rects', () => {
    const parsed = parseOverlayPlateRestoreMeasurements({
      overlayPlateRestoreApplied: 0,
      overlayPlateIsTranslucent: 1,
      overlayPlateHasDropShadow: 1,
      overlayPlateCount: 1,
      overlayPlatePixels: 0,
      overlayPlateWhiteCleanedPx: 0,
      overlayPlateChangedPixels: 4200,
      flatPanelLeveled: 1,
      flatPanelCount: 2,
      flatPanelPixels: 4200,
      flatPanelShiftBefore: 3.45,
      flatPanelShiftAfter: 1.12,
      flatPanel1X0: 368,
      flatPanel1Y0: 384,
      flatPanel1X1: 528,
      flatPanel1Y1: 639,
    }, 1000, 1000);
    expect(parsed).toMatchObject({
      applied: false,
      hasDropShadow: true,
      flatPanelLeveled: true,
      flatPanelCount: 2,
      flatPanelPixels: 4200,
      flatPanelShiftBefore: 3.45,
      flatPanelShiftAfter: 1.12,
      flatPanelRects: [{ x: 368, y: 384, width: 160, height: 255 }],
    });
  });

  it('merges overlay-plate telemetry while respecting the 32-key measurement cap', () => {
    const existing: Record<string, number> = {};
    for (let i = 0; i < 30; i += 1) existing[`m${i}`] = i;
    const merged = mergeOverlayPlateMeasurements(existing, {
      overlayPlateRestoreApplied: 1,
      overlayPlateCount: 2,
      overlayPlatePixels: 412,
      overlayPlateWhiteCleanedPx: 6862,
      overlayPlateHasDropShadow: 0,
      overlayPlateChangedPixels: 7321,
    });
    expect(Object.keys(merged).length).toBeLessThanOrEqual(32);
    expect(merged.overlayPlateRestoreApplied).toBe(1);
    expect(merged.overlayPlateCount).toBe(2);
    expect(merged.overlayPlateWhiteCleanedPx).toBe(6862);
  });
});

describe('runPostEditOverlayPlateRestore', () => {
  it('invokes unmix_overlay_text(mode="plates", clean_white_backdrop=True) and returns restored pixels and plateRects when shadow-free plates are recovered', async () => {
    const experiment = vi.fn<(req: GeneralImageExperimentRequest, signal: AbortSignal) => Promise<GeneralImageExperimentOutcome>>(async req => {
      expect(req.program).toBe(OVERLAY_PLATE_RESTORE_PROGRAM);
      expect(req.program).toContain('unmix_overlay_text(');
      expect(req.program).toContain("mode='plates'");
      expect(req.program).toContain('clean_white_backdrop=True');
      expect(req.assets.map(asset => asset.id)).toEqual(['source', 'mask', 'edit_result']);
      return {
        kind: 'candidate',
        pixels: restoredPixels,
        report: {
          summary: 'Restored overlay-text plates on device.',
          measurements: {
            overlayPlateRestoreApplied: 1,
            overlayPlateIsTranslucent: 1,
            overlayPlateHasDropShadow: 0,
            overlayPlateCount: 1,
            overlayPlatePixels: 24,
            overlayPlateWhiteCleanedPx: 18,
            overlayPlateChangedPixels: 42,
            overlayPlate1X0: 2,
            overlayPlate1Y0: 3,
            overlayPlate1X1: 10,
            overlayPlate1Y1: 11,
          },
        },
      };
    });
    const out = await runPostEditOverlayPlateRestore({
      taskId: 'task-t4',
      intentEpoch: 0,
      source,
      editResult,
      mask,
      runner: { experiment },
      signal: new AbortController().signal,
    });
    expect(experiment).toHaveBeenCalledOnce();
    expect(out).not.toBeNull();
    expect(out!.applied).toBe(true);
    expect(out!.pixels).toEqual(restoredPixels);
    expect(out!.measurements).toMatchObject({
      overlayPlateRestoreApplied: 1,
      overlayPlateCount: 1,
      overlayPlatePixels: 24,
      overlayPlateWhiteCleanedPx: 18,
      overlayPlateHasDropShadow: 0,
      overlayPlateChangedPixels: 42,
    });
    expect(out!.review).toEqual({
      platesRecovered: 1,
      restoreApplied: true,
      hasDropShadow: false,
      plateRects: [{ x: 2, y: 3, width: 8, height: 8 }],
    });
  });

  it('keeps editResult pixels untouched when hasDropShadow is 1 while recording telemetry', async () => {
    const out = await runPostEditOverlayPlateRestore({
      taskId: 'task-t3',
      intentEpoch: 0,
      source,
      editResult,
      mask,
      runner: {
        experiment: async () => ({
          kind: 'observation',
          report: {
            summary: 'Skipped overlay-text plate composite.',
            measurements: {
              overlayPlateRestoreApplied: 0,
              overlayPlateIsTranslucent: 1,
              overlayPlateHasDropShadow: 1,
              overlayPlateCount: 1,
              overlayPlatePixels: 12,
              overlayPlateWhiteCleanedPx: 0,
              overlayPlateChangedPixels: 0,
              overlayPlate1X0: 4,
              overlayPlate1Y0: 4,
              overlayPlate1X1: 12,
              overlayPlate1Y1: 12,
            },
          },
        }),
      },
      signal: new AbortController().signal,
    });
    expect(out).not.toBeNull();
    expect(out!.applied).toBe(false);
    expect(out!.pixels).toBe(editResult);
    expect(out!.measurements.overlayPlateRestoreApplied).toBe(0);
    expect(out!.measurements.overlayPlateHasDropShadow).toBe(1);
    expect(out!.review?.plateRects).toEqual([{ x: 4, y: 4, width: 8, height: 8 }]);
  });

  it('applies flat-panel tonal levelling even when hasDropShadow skips plate compositing, recording measurements and flatPanelRects', async () => {
    const out = await runPostEditOverlayPlateRestore({
      taskId: 'task-t3-flat-panel',
      intentEpoch: 0,
      source,
      editResult,
      mask,
      runner: {
        experiment: async () => ({
          kind: 'candidate',
          pixels: restoredPixels,
          report: {
            summary: 'Leveled flat panels after overlay-text removal.',
            measurements: {
              overlayPlateRestoreApplied: 0,
              overlayPlateIsTranslucent: 1,
              overlayPlateHasDropShadow: 1,
              overlayPlateCount: 1,
              overlayPlatePixels: 0,
              overlayPlateWhiteCleanedPx: 0,
              overlayPlateChangedPixels: 64,
              flatPanelLeveled: 1,
              flatPanelCount: 1,
              flatPanelPixels: 64,
              flatPanelShiftBefore: 3.1,
              flatPanelShiftAfter: 0.9,
              flatPanel1X0: 2,
              flatPanel1Y0: 2,
              flatPanel1X1: 12,
              flatPanel1Y1: 14,
            },
          },
        }),
      },
      signal: new AbortController().signal,
    });
    expect(out).not.toBeNull();
    expect(out!.applied).toBe(true);
    expect(out!.pixels).toEqual(restoredPixels);
    expect(out!.measurements).toMatchObject({
      overlayPlateRestoreApplied: 0,
      overlayPlateHasDropShadow: 1,
      flatPanelLeveled: 1,
      flatPanelCount: 1,
      flatPanelPixels: 64,
      flatPanelShiftBefore: 3.1,
      flatPanelShiftAfter: 0.9,
    });
    expect(out!.summaryNote).toContain('flat-panel tonal levelling');
    expect(out!.review?.flatPanelRects).toEqual([{ x: 2, y: 2, width: 10, height: 12 }]);
  });

  it('returns null when a stub runner omits overlay-plate telemetry so unrelated tests stay unaffected', async () => {
    const out = await runPostEditOverlayPlateRestore({
      taskId: 'task-stub',
      intentEpoch: 0,
      source,
      editResult,
      mask,
      runner: {
        experiment: async () => ({
          kind: 'candidate',
          pixels: restoredPixels,
          report: { summary: 'Computed', measurements: {} },
        }),
      },
      signal: new AbortController().signal,
    });
    expect(out).toBeNull();
  });

  it('stays within the 32-key measurement cap and preserves all 6 plates + 4 panels when executing OVERLAY_PLATE_RESTORE_PROGRAM', async () => {
    const pyDriver = [
      'import json, numpy as np',
      OVERLAY_PLATE_RESTORE_PROGRAM,
      'plates = [(10 + i * 20, 20 + i * 10, 25 + i * 20, 40 + i * 10) for i in range(6)]',
      'panels = [(100 + i * 30, 200 + i * 20, 180 + i * 30, 320 + i * 20) for i in range(4)]',
      'def unmix_overlay_text(src, mask, **kwargs):',
      "    return {'pixels': src.copy(), 'plateRects': plates, 'measurements': {'isTranslucent': 1, 'hasDropShadow': 0, 'platePixels': 900, 'whiteBackdropCleanedPx': 120, 'changedPixels': 1020}}",
      'def level_flat_panels(working, mask, protect_mask=None):',
      "    return {'pixels': working.copy(), 'panelRects': panels, 'measurements': {'flatPanelLeveled': 1, 'flatPanelCount': 4, 'flatPanelPixels': 18000, 'flatPanelShiftBefore': 2.4, 'flatPanelShiftAfter': 0.35}}",
      'img = np.full((16, 16, 4), 200, dtype=np.uint8)',
      'msk = np.full((16, 16, 4), 255, dtype=np.uint8)',
      "res = edit({'source': img, 'mask': msk, 'edit_result': img}, {'sourceAssetId': 'source'})",
      "print(json.dumps({'summary': res['summary'], 'measurements': res['measurements']}))",
    ].join('\n');
    const stdout = execFileSync('python3', ['-I', '-c', pyDriver], { encoding: 'utf8' });
    const rawReport = JSON.parse(stdout) as { summary: string; measurements: Record<string, number> };
    expect(Object.keys(rawReport.measurements).length).toBeLessThanOrEqual(32);
    expect(Object.keys(rawReport.measurements).length).toBe(12);

    const wireOutcome = parseGeneralImageExperimentOutcome({
      kind: 'candidate',
      pixels: restoredPixels,
      report: rawReport,
    });
    expect(wireOutcome).not.toBeNull();

    const parsed1000 = parseOverlayPlateRestoreMeasurements(rawReport.measurements, 1000, 1000, rawReport.summary);
    expect(parsed1000).not.toBeNull();
    expect(parsed1000!.applied).toBe(true);
    expect(parsed1000!.flatPanelLeveled).toBe(true);
    expect(parsed1000!.plateRects).toHaveLength(6);
    expect(parsed1000!.flatPanelRects).toHaveLength(4);
    expect(parsed1000!.plateRects[5]).toEqual({ x: 110, y: 70, width: 15, height: 20 });
    expect(parsed1000!.flatPanelRects[3]).toEqual({ x: 190, y: 260, width: 80, height: 120 });

    const out = await runPostEditOverlayPlateRestore({
      taskId: 'task-6p-4fp',
      intentEpoch: 0,
      source,
      editResult,
      mask,
      runner: {
        experiment: async () => wireOutcome!,
      },
      signal: new AbortController().signal,
    });
    expect(out).not.toBeNull();
    expect(out!.applied).toBe(true);
    expect(out!.measurements.overlayPlateRestoreApplied).toBe(1);
    expect(out!.measurements.flatPanelLeveled).toBe(1);
    expect(out!.review?.plateRects).toHaveLength(6);
    expect(out!.review?.flatPanelRects).toHaveLength(4);
  });

  it('never silently drops an unparseable, refused, or failing experiment outcome — records a visible failure note and falls back explicitly', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      // 1. Outcome fails protocol parsing (>32 measurement keys).
      const overflowMeasurements: Record<string, number> = {};
      for (let i = 0; i < 40; i += 1) overflowMeasurements[`k${i}`] = i;
      const unparseable = await runPostEditOverlayPlateRestore({
        taskId: 'task-unparseable',
        intentEpoch: 0,
        source,
        editResult,
        mask,
        runner: {
          experiment: async () => ({
            kind: 'candidate',
            pixels: restoredPixels,
            report: { summary: 'Too many keys', measurements: overflowMeasurements },
          }),
        },
        signal: new AbortController().signal,
      });
      expect(unparseable).not.toBeNull();
      expect(unparseable!.applied).toBe(false);
      expect(unparseable!.pixels).toBe(editResult);
      expect(unparseable!.measurements).toMatchObject({ overlayPlateRestoreFailed: 1, overlayPlateRestoreApplied: 0, flatPanelLeveled: 0 });
      expect(unparseable!.summaryNote).toContain('outcome failed to parse');

      // 2. Sandbox refused with invalid-result (the dockerRunner path when JSON fails protocol validation).
      const refused = await runPostEditOverlayPlateRestore({
        taskId: 'task-refused',
        intentEpoch: 0,
        source,
        editResult,
        mask,
        runner: {
          experiment: async () => ({
            kind: 'refused',
            diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null },
          }),
        },
        signal: new AbortController().signal,
      });
      expect(refused).not.toBeNull();
      expect(refused!.applied).toBe(false);
      expect(refused!.pixels).toBe(editResult);
      expect(refused!.measurements.overlayPlateRestoreFailed).toBe(1);
      expect(refused!.summaryNote).toContain('invalid-result');

      // 3. Runner threw a non-abort execution error.
      const errored = await runPostEditOverlayPlateRestore({
        taskId: 'task-error',
        intentEpoch: 0,
        source,
        editResult,
        mask,
        runner: {
          experiment: async () => { throw new Error('sandbox crashed'); },
        },
        signal: new AbortController().signal,
      });
      expect(errored).not.toBeNull();
      expect(errored!.applied).toBe(false);
      expect(errored!.pixels).toBe(editResult);
      expect(errored!.measurements.overlayPlateRestoreFailed).toBe(1);
      expect(errored!.summaryNote).toContain('execution error');
    } finally {
      stderrSpy.mockRestore();
    }
  });
});
