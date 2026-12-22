import { describe, expect, it } from 'vitest';

import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { SPOT_HEAL_MAX_RADIUS } from '@/tools/paint/spotHeal';
import { HEAL_MAX_DIAMETER, HEAL_MAX_RADIUS } from '@/lib/shell/healReadout';
import { brushCursorMetrics, liquifyRingMark } from './brushCursor';

const options: Pick<ToolOptionsState, 'brushHardness' | 'brushSize' | 'healHardness' | 'liquifySize' | 'quickSelectSize'> = {
  brushHardness: 80,
  healHardness: 80,
  brushSize: 40,
  liquifySize: 120, quickSelectSize: 60,
};

describe('brushCursorMetrics', () => {
  it('returns outer and inner radii for soft brush-like tools', () => {
    expect(brushCursorMetrics('brush', options, 2)).toEqual({
      innerRadius: 32,
      outerRadius: 40,
    });
  });

  it('uses pencil as a hard footprint without a softness ring', () => {
    expect(brushCursorMetrics('pencil', { ...options, brushHardness: 10 }, 2)).toEqual({
      innerRadius: null,
      outerRadius: 40,
    });
  });

  it('omits the inner ring for an image tip, per tool', () => {
    expect(brushCursorMetrics('brush', { ...options, brushTipId: 'starter:chalk' }, 1)?.innerRadius).toBeNull();
    expect(brushCursorMetrics('eraser', { ...options, eraserTipId: 'starter:chalk' }, 1)?.innerRadius).toBeNull();
    expect(brushCursorMetrics('eraser', { ...options, brushTipId: 'starter:chalk' }, 1)?.innerRadius).toBe(16);
    expect(brushCursorMetrics('clone', { ...options, brushTipId: 'starter:chalk' }, 1)?.innerRadius).toBe(16);
  });

  it('omits the inner ring at full hardness', () => {
    expect(brushCursorMetrics('clone', { brushHardness: 100, brushSize: 40, healHardness: 80, liquifySize: 120, quickSelectSize: 60 }, 1)).toEqual({
      innerRadius: null,
      outerRadius: 20,
    });
  });

  it.each(['dodgeBurn', 'sponge', 'blurSharpen', 'smudge'] as const)('uses the shared brush footprint for %s', (tool) => {
    expect(brushCursorMetrics(tool, options, 1)).toEqual({ innerRadius: 16, outerRadius: 20 });
  });

  it('sizes the liquify cursor from its own brush size with no inner ring', () => {
    expect(brushCursorMetrics('liquify', { ...options, liquifySize: 120 }, 1)).toEqual({
      innerRadius: null,
      outerRadius: 60,
    });
  });

  it('responds to liquify size changes independently of the shared brush size', () => {
    expect(brushCursorMetrics('liquify', { ...options, liquifySize: 48 }, 1)).toEqual({
      innerRadius: null,
      outerRadius: 24,
    });
    expect(brushCursorMetrics('liquify', { ...options, liquifySize: 160 }, 1)).toEqual({
      innerRadius: null,
      outerRadius: 80,
    });
  });

  // A heal click repairs at most HEAL_MAX_DIAMETER, but the Size slider reaches
  // 256: above the cap the ring used to promise a footprint a third wider than
  // anything heal will change.
  it('draws the heal ring at the full size while the repair can still reach it', () => {
    expect(brushCursorMetrics('heal', { ...options, brushSize: HEAL_MAX_DIAMETER }, 1)).toEqual({
      innerRadius: HEAL_MAX_RADIUS * 0.8,
      outerRadius: HEAL_MAX_RADIUS,
    });
  });

  it('clamps the heal ring to the diameter a bounded spot actually repairs', () => {
    expect(brushCursorMetrics('heal', { ...options, brushSize: 256 }, 1)).toEqual({
      innerRadius: HEAL_MAX_RADIUS * 0.8,
      outerRadius: HEAL_MAX_RADIUS,
    });
    expect(brushCursorMetrics('heal', { ...options, brushSize: 256 }, 2)).toEqual({
      innerRadius: HEAL_MAX_RADIUS * 2 * 0.8,
      outerRadius: HEAL_MAX_RADIUS * 2,
    });
  });

  it('leaves every other brush-cursor tool sized by its own slider at 256 px', () => {
    for (const tool of ['brush', 'pencil', 'eraser', 'clone', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge'] as const) {
      expect(brushCursorMetrics(tool, { ...options, brushSize: 256 }, 1)?.outerRadius, tool).toBe(128);
    }
  });

  // The cursor must not import the heal tool to read its cap, so the copy is
  // pinned here as well as in healReadout.test.ts.
  it('clamps at the radius the heal tool itself enforces', () => {
    expect(HEAL_MAX_RADIUS).toBe(SPOT_HEAL_MAX_RADIUS);
    expect(HEAL_MAX_DIAMETER).toBe(SPOT_HEAL_MAX_RADIUS * 2);
  });

  it('returns null for tools without a brush cursor', () => {
    expect(brushCursorMetrics('crop', options, 1)).toBeNull();
  });
});


it('shows the firm automatic healing core and its feather at the actual diameter', () => {
  expect(brushCursorMetrics('heal', { brushSize: 60, brushHardness: 90, healHardness: 10, healAutomatic: true, liquifySize: 60, quickSelectSize: 60 }, 1)).toEqual({ outerRadius: 30, innerRadius: 24 });
});

// Heal keeps its own hardness: the Brush value must not size the Heal core, and the other way round.
it('sizes the heal core from the Heal hardness and the brush core from the Brush hardness', () => {
  const split = { brushSize: 100, brushHardness: 30, healHardness: 60, healAutomatic: false, liquifySize: 60, quickSelectSize: 60 };
  expect(brushCursorMetrics('heal', split, 1)).toEqual({ outerRadius: 50, innerRadius: 30 });
  expect(brushCursorMetrics('brush', split, 1)).toEqual({ outerRadius: 50, innerRadius: 15 });
});

describe('liquifyRingMark', () => {
  it('shows each mode and what Alt turns it into, and nothing for Push', () => {
    expect([liquifyRingMark('grow', false), liquifyRingMark('grow', true)]).toEqual(['out', 'in']);
    expect([liquifyRingMark('shrink', false), liquifyRingMark('shrink', true)]).toEqual(['in', 'out']);
    expect([liquifyRingMark('twirl', false), liquifyRingMark('twirl', true)]).toEqual(['counterclockwise', 'clockwise']);
    expect([liquifyRingMark('push', false), liquifyRingMark('push', true)]).toEqual(['none', 'none']);
  });
});

it('outlines a non-square image tip at its own proportions and angle', () => {
  const tipped = { brushHardness: 40, brushSize: 40, healHardness: 50, liquifySize: 60, quickSelectSize: 60, brushTipId: 'nib', eraserTipId: 'nib', brushTipAngle: 90, eraserTipAngle: 45 };
  const nib = { width: 200, height: 50 };
  expect(brushCursorMetrics('brush', tipped, 1, nib)).toEqual({ innerRadius: null, outerRadius: 20, ellipse: { radiusX: 20, radiusY: 5, angle: Math.PI / 2 } });
  expect(brushCursorMetrics('eraser', tipped, 2, { width: 50, height: 200 })).toEqual({ innerRadius: null, outerRadius: 40, ellipse: { radiusX: 10, radiusY: 40, angle: Math.PI / 4 } });
  // A square tip, no tip, and tools that ignore the tip keep the plain ring.
  expect(brushCursorMetrics('brush', tipped, 1, { width: 128, height: 128 })).toEqual({ innerRadius: null, outerRadius: 20 });
  expect(brushCursorMetrics('brush', { ...tipped, brushTipId: null }, 1, nib)).toEqual({ innerRadius: 8, outerRadius: 20 });
  expect(brushCursorMetrics('clone', tipped, 1, nib)).toEqual({ innerRadius: 8, outerRadius: 20 });
});
