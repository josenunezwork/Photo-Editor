import { describe, expect, it, vi } from 'vitest';

import { createFallbackCataloguePorts } from '@/lib/automation/generalImage/catalogueLayerRunner';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  prepareProjectRoleSample,
  runProjectRoleMethodPhoto,
  synthesizeProjectRoleMethod,
} from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import * as recordedBatchModule from './recordedBatch';
import { recordedBatchRouteV1, toProjectRoleMethodProgram } from './recordedBatch';
import * as recordedCompileModule from './recordedCompile';
import { generalizeRecordedV1 } from './recordedGeneralize';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';

type Rect = readonly [number, number, number, number];

function syntheticAtlas(width: number, height: number, parts: Readonly<Record<string, readonly Rect[]>>): PartAtlas {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => {
    const mask = new Uint8Array(width * height);
    for (const [x0, y0, x1, y1] of rects) {
      for (let y = y0; y < y1; y += 1) mask.fill(255, y * width + x0, y * width + x1);
    }
    return [id, mask] as const;
  }));
  const ids = [...masks.keys()];
  return {
    workingSize: { width, height },
    nativeSize: { width, height },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true,
    listPicks: () => ids.map((_, index) => index + 1),
    listParts: () => ids,
    getPartMeta: () => null,
  };
}

function syntheticPhoto(width: number, height: number, subjectRect: Rect | null, level = 100) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([235, 236, 238, 255], i * 4);
  const subjectMask = new Uint8Array(width * height);
  if (subjectRect) {
    const [x0, y0, x1, y1] = subjectRect;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const idx = y * width + x;
        subjectMask[idx] = 255;
        data.set([level, level - 8, level + 12, 255], idx * 4);
      }
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' as const };
}

function rawBrightenStep(historyIndex = 1): RecordedStepV1 {
  return {
    id: 's1',
    say: 'Brightness contrast on the whole photo',
    from: { historyIndex, producer: 'operator-add-adjustment' },
    kind: 'role-layer',
    literal: {
      id: 's1',
      kind: 'adjust',
      intent: 'Recorded brightness contrast',
      where: { role: 'full-frame' },
      node: { type: 'brightness-contrast', params: { brightness: 0.45 } },
    },
    binding: { kind: 'role', where: { role: 'full-frame' } },
    status: 'decided',
  };
}

function automationNamed(steps: readonly RecordedStepV1[], name = 'My automation'): RecordedAutomationV1 {
  return {
    schema: 'recorded-automation-v1',
    id: 'rec-fixedplace2-auto',
    name,
    createdAt: '2026-12-15T00:00:00.000Z',
    steer: null,
    constraints: [],
    steps,
  };
}

describe('rec-fixedplace2: fixed-place (relative-box) steps route to role-method and execute strictly inside the box', () => {
  it('generalizes a canvas marquee to relative-box, routes via role-method (not recipe-batch), and runs strictly inside the relative box across photo sizes', async () => {
    const atlas = syntheticAtlas(64, 64, { subject: [[8, 8, 28, 28]] });
    const selection = new Uint8Array(64 * 64);
    for (let y = 32; y < 64; y += 1) selection.fill(255, y * 64 + 32, y * 64 + 64);
    const doc = {
      width: 64,
      height: 64,
      layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: 64, height: 64 } }],
    };
    const context = buildRecordedStepContextV1(doc, { data: selection, width: 64, height: 64 }, atlas);
    const steps = generalizeRecordedV1([rawBrightenStep(1)], new Map([[1, context]]));
    expect(steps[0]?.binding).toEqual({ kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.5, x1: 1, y1: 1 });

    const compileSpy = vi.spyOn(recordedCompileModule, 'compileRecordedV1');
    const routeSpy = vi.spyOn(recordedBatchModule, 'recordedBatchRouteV1');
    try {
      const compiled = compileRecordedForReplayV1(automationNamed(steps));
      expect(compileSpy).toHaveBeenCalledTimes(1);
      expect(compiled.boxLayers).toHaveLength(1);
      expect(recordedBatchRouteV1(compiled)).toBe('role-method');
      expect(routeSpy).toHaveBeenCalledTimes(1);
      console.info('[rec-fixedplace2] reached compileRecordedV1=%d recordedBatchRouteV1=%d boxLayers=%d',
        compileSpy.mock.calls.length, routeSpy.mock.calls.length, compiled.boxLayers.length);

      const program = toProjectRoleMethodProgram(compiled);
      expect(program).not.toBeNull();
      expect(program?.pre[0]?.where).toEqual({ box: { x0: 0.5, y0: 0.5, x1: 1, y1: 1 } });

      const ports = createFallbackCataloguePorts();
      const samples = await Promise.all([96, 104, 112].map((level, index) =>
        prepareProjectRoleSample(program!, { photoId: `s-${index}`, ...syntheticPhoto(64, 64, [8, 8, 28, 28], level), ports })));
      expect(samples.every((sample) => sample.raster !== null)).toBe(true);
      const method = await synthesizeProjectRoleMethod(program!, samples);
      expect(method).not.toBeNull();

      // Run on a different aspect ratio (80x40): only [40..80) x [20..40) may change.
      const target = syntheticPhoto(80, 40, [8, 6, 30, 26], 110);
      const ran = await runProjectRoleMethodPhoto(method!, { photoId: 'target-80x40', ...target, ports });
      expect(ran.raster).not.toBeNull();
      let changedInside = 0;
      let changedOutside = 0;
      for (let y = 0; y < 40; y += 1) {
        for (let x = 0; x < 80; x += 1) {
          const i = (y * 80 + x) * 4;
          const same = ran.raster!.data[i] === target.source.data[i]
            && ran.raster!.data[i + 1] === target.source.data[i + 1]
            && ran.raster!.data[i + 2] === target.source.data[i + 2];
          if (same) continue;
          if (x >= 40 && y >= 20) changedInside += 1;
          else changedOutside += 1;
        }
      }
      expect(changedInside).toBe(40 * 20);
      expect(changedOutside).toBe(0);
    } finally {
      compileSpy.mockRestore();
      routeSpy.mockRestore();
    }
  });

  it('routes a subject-relative fixed-place step to role-method, follows a moved product, and holds with 0 written pixels when the subject is absent', async () => {
    const atlas = syntheticAtlas(64, 64, { subject: [[16, 16, 48, 48]] });
    const selection = new Uint8Array(64 * 64);
    // Right half of the subject [32..48, 16..48] -> relative-box of subject [0.5..1, 0..1].
    for (let y = 16; y < 48; y += 1) selection.fill(255, y * 64 + 32, y * 64 + 48);
    const doc = {
      width: 64,
      height: 64,
      layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: 64, height: 64 } }],
    };
    const context = buildRecordedStepContextV1(doc, { data: selection, width: 64, height: 64 }, atlas);
    const steps = generalizeRecordedV1([rawBrightenStep(1)], new Map([[1, context]]));
    expect(steps[0]?.binding).toEqual({ kind: 'relative-box', of: { role: 'subject' }, x0: 0.5, y0: 0, x1: 1, y1: 1 });

    const compiled = compileRecordedForReplayV1(automationNamed(steps));
    expect(compiled.boxLayers).toHaveLength(1);
    expect(recordedBatchRouteV1(compiled)).toBe('role-method');
    const program = toProjectRoleMethodProgram(compiled);
    expect(program?.pre[0]?.where).toEqual({ box: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, of: { role: 'subject' } });

    const ports = createFallbackCataloguePorts();
    const samples = await Promise.all([96, 102, 108].map((level, index) =>
      prepareProjectRoleSample(program!, { photoId: `s-${index}`, ...syntheticPhoto(64, 64, [16, 16, 48, 48], level), ports })));
    const method = await synthesizeProjectRoleMethod(program!, samples);
    expect(method).not.toBeNull();

    // Product moved to top-left [8..28, 10..30]: right half is [18..28, 10..30].
    const moved = syntheticPhoto(64, 64, [8, 10, 28, 30], 100);
    const ranMoved = await runProjectRoleMethodPhoto(method!, { photoId: 'moved', ...moved, ports });
    expect(ranMoved.raster).not.toBeNull();
    let changedInside = 0;
    let changedOutside = 0;
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const i = (y * 64 + x) * 4;
        const same = ranMoved.raster!.data[i] === moved.source.data[i]
          && ranMoved.raster!.data[i + 1] === moved.source.data[i + 1]
          && ranMoved.raster!.data[i + 2] === moved.source.data[i + 2];
        if (same) continue;
        if (x >= 18 && x < 28 && y >= 10 && y < 30) changedInside += 1;
        else changedOutside += 1;
      }
    }
    expect(changedInside).toBe(10 * 20);
    expect(changedOutside).toBe(0);

    // Adversarial photo with no subject: held (raster === null), never writes the wrong place.
    const noSubject = syntheticPhoto(64, 64, null);
    const held = await runProjectRoleMethodPhoto(method!, { photoId: 'no-subject', ...noSubject, ports });
    expect(held.raster).toBeNull();
    expect(held.confidence.tier).toBe('escalate');
  });

  it('routes a post-frame canvas fixed-place step to role-method and runs it on the framed output grid', async () => {
    const frame = {
      kind: 'frame' as const,
      width: 64,
      height: 64,
      square: true,
      margin: 0.1,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as const,
    };
    const frameStep: RecordedStepV1 = {
      id: 'f1',
      say: 'Frame the product at 64 × 64 with a 10% margin',
      from: { historyIndex: 0, producer: 'operator-resize-canvas' },
      kind: 'reframe',
      literal: frame,
      binding: { kind: 'frame', frame },
      status: 'decided',
    };
    const postBoxStep: RecordedStepV1 = {
      ...rawBrightenStep(1),
      binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0.75, x1: 0.25, y1: 1 },
    };

    const compiled = compileRecordedForReplayV1(automationNamed([frameStep, postBoxStep]));
    expect(compiled.boxLayers).toHaveLength(1);
    expect(recordedBatchRouteV1(compiled)).toBe('role-method');
    const program = toProjectRoleMethodProgram(compiled);
    expect(program?.post[0]?.where).toEqual({ box: { x0: 0, y0: 0.75, x1: 0.25, y1: 1 } });

    const ports = createFallbackCataloguePorts();
    const samples = await Promise.all([96, 100, 104].map((level, index) =>
      prepareProjectRoleSample(program!, { photoId: `sf-${index}`, ...syntheticPhoto(64, 64, [16, 16, 48, 48], level), ports })));
    expect(samples.every((sample) => sample.raster !== null)).toBe(true);
    const method = await synthesizeProjectRoleMethod(program!, samples);
    expect(method).not.toBeNull();

    const ran = await runProjectRoleMethodPhoto(method!, { photoId: 'framed-target', ...syntheticPhoto(64, 64, [16, 16, 48, 48], 100), ports });
    expect(ran.raster).not.toBeNull();
    expect(ran.raster?.width).toBe(64);
    expect(ran.raster?.height).toBe(64);
  });
});
