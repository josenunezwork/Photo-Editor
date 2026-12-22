import { describe, expect, it } from 'vitest';

import {
  GUIDE_SNAP_FADE_STEPS, guideSnapFadeStep, guideSnapTargets, layerSnapMarks, nearestGuideTarget, nextGuideSnapMarks,
} from './guideSnap';
import { snapRectToGuides } from './guides';

const canvas = { width: 400, height: 300 };

describe('what a dragged guide snaps to', () => {
  const targets = guideSnapTargets('vertical', canvas, [{ x: 50, y: 20, w: 100, h: 40 }]);

  it('offers the canvas and each layer by edges and centre, with the stretch each one owns', () => {
    expect(targets.map(({ position, label }) => [position, label])).toEqual([
      [0, 'Canvas edge'], [200, 'Canvas center'], [400, 'Canvas edge'],
      [50, 'Layer edge'], [100, 'Layer center'], [150, 'Layer edge'],
    ]);
    expect(targets[1]).toMatchObject({ from: 0, to: 300 });
    expect(targets[3]).toMatchObject({ from: 20, to: 60 });
  });

  it('leaves out layer lines that lie outside the photo', () => {
    expect(guideSnapTargets('horizontal', canvas, [{ x: 0, y: -100, w: 10, h: 120 }]).slice(3).map(({ position }) => position)).toEqual([20]);
  });

  it('catches within six screen pixels at any zoom, nearest first', () => {
    expect(nearestGuideTarget(targets, 206, 1)?.position).toBe(200);
    expect(nearestGuideTarget(targets, 206.5, 1)).toBeNull();
    expect(nearestGuideTarget(targets, 206, 2)).toBeNull();
    expect(nearestGuideTarget(targets, 80, 0.1)?.position).toBe(100);
  });

  it('gives a tie to the canvas over a layer that fills it', () => {
    const full = guideSnapTargets('vertical', canvas, [{ x: 0, y: 0, w: 400, h: 300 }]);
    expect(nearestGuideTarget(full, 201, 1)?.label).toBe('Canvas center');
  });
});

describe('snap marks', () => {
  const box = { x: 98, y: 50, w: 60, h: 40 };

  it('marks the side of the moved box on each axis that snapped', () => {
    const snap = snapRectToGuides(box, [{ id: 'v', orientation: 'vertical', position: 100 }], 1);
    expect(layerSnapMarks(snap, { ...box, x: 100 })).toEqual([{ orientation: 'vertical', position: 100, from: 50, to: 90 }]);
    expect(nextGuideSnapMarks(null, [], 10)).toBeNull();
  });

  it('keeps its start time while the drag slides along one guide, and restarts on another', () => {
    const at = (position: number, from: number) => [{ orientation: 'vertical' as const, position, from, to: from + 10 }];
    const first = nextGuideSnapMarks(null, at(100, 0), 1000);
    const slid = nextGuideSnapMarks(first, at(100, 5), 1200);
    expect(slid).toEqual([{ orientation: 'vertical', position: 100, from: 5, to: 15, since: 1000 }]);
    expect(nextGuideSnapMarks(slid, at(130, 5), 1300)?.[0]?.since).toBe(1300);
  });

  it('fades once within half a second, and holds still under reduced motion', () => {
    expect(guideSnapFadeStep(1000, 1000, false)).toBe(0);
    expect(guideSnapFadeStep(1000, 1240, false)).toBeGreaterThan(0);
    expect(guideSnapFadeStep(1000, 1500, false)).toBe(GUIDE_SNAP_FADE_STEPS);
    expect(guideSnapFadeStep(1000, 9000, true)).toBe(0);
  });
});
