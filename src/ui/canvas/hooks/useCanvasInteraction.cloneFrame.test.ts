import { describe, expect, it, vi } from 'vitest';

import { createEmptySelection, createSelectionFromNormalizedMask } from '@/model/Selection';
import { beginBrushStroke, extendBrushStroke, type BrushOptions } from '@/tools/paint/brush';
import type { CloneSession } from '@/ui/canvas/hooks/interactionTypes';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';

import { applyCloneFrame } from './useCanvasInteraction';

const WIDTH = 640;
const HEIGHT = 480;
const OPTIONS: BrushOptions = { size: 32, hardness: 80, opacity: 100, flow: 100, spacing: 25, kind: 'brush' };

function harness(selected: 'nothing-under-stroke' | 'everything') {
  const selection = selected === 'everything'
    ? createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT })
    : createEmptySelection(WIDTH, HEIGHT);
  const stroke = beginBrushStroke(WIDTH, HEIGHT, { x: 0, y: 0 }, { x: 300, y: 200, pressure: 1 }, OPTIONS, selection);
  extendBrushStroke(stroke, { x: 420, y: 230, pressure: 1 }, OPTIONS, selection);
  const readRegion = vi.fn((rect: { x: number; y: number; w: number; h: number }) => ({ width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4).fill(200) }));
  const session = {
    mode: 'clone',
    width: WIDTH,
    height: HEIGHT,
    backupId: 'backup',
    stroke,
    sourceSnapshot: { width: WIDTH, height: HEIGHT, readRegion, dispose: () => {} },
    sourcePixels: { width: WIDTH, height: HEIGHT, data: new Uint8Array(0) },
    destPixels: null,
    outputPixels: new Uint8Array(0),
    sampleOffset: { x: -150, y: -100 },
    sampleSpace: 'layer',
    layerGeometry: { offset: { x: 0, y: 0 }, rotation: 0, size: { w: WIDTH, h: HEIGHT }, sourceSize: { w: WIDTH, h: HEIGHT } },
    gpuClone: null,
  } as unknown as CloneSession;
  const ports = {
    applyImage: vi.fn(),
    applyImageRegion: vi.fn(() => true),
    restoreTarget: vi.fn(),
    toolOptions: { brushOpacity: 100 },
  } as unknown as Parameters<typeof applyCloneFrame>[0];
  const target = { kind: 'layer', width: WIDTH, height: HEIGHT } as unknown as DrawableTarget;
  return { session, ports, target, readRegion };
}

describe('applyCloneFrame inside a selection', () => {
  it('does no GPU work while every dab is clipped away by the selection', () => {
    const { session, ports, target, readRegion } = harness('nothing-under-stroke');

    applyCloneFrame(ports, session, target);
    applyCloneFrame(ports, session, target);

    // Uncovered, each frame used to read the whole source back from the GPU, restore the
    // drawable and upload a transparent whole-drawable image.
    expect(readRegion).not.toHaveBeenCalled();
    expect(ports.restoreTarget).not.toHaveBeenCalled();
    expect(ports.applyImage).not.toHaveBeenCalled();
    expect(ports.applyImageRegion).not.toHaveBeenCalled();
    expect(session.wholeDrawableRewrite).toBeFalsy();
    expect(session.outputPixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(false);
  });

  it('still paints the scoped rect once the stroke has coverage', () => {
    const { session, ports, target, readRegion } = harness('everything');

    applyCloneFrame(ports, session, target);

    expect(ports.applyImageRegion).toHaveBeenCalledTimes(1);
    expect(readRegion).toHaveBeenCalledTimes(1);
    expect(ports.applyImage).not.toHaveBeenCalled();
    expect(session.outputPixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  });
});
