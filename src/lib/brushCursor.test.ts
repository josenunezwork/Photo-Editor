import { describe, expect, it } from 'vitest';

import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { brushCursorMetrics } from './brushCursor';

const options: Pick<ToolOptionsState, 'brushHardness' | 'brushSize' | 'liquifySize'> = {
  brushHardness: 80,
  brushSize: 40,
  liquifySize: 120,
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

  it('omits the inner ring at full hardness', () => {
    expect(brushCursorMetrics('clone', { brushHardness: 100, brushSize: 40, liquifySize: 120 }, 1)).toEqual({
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

  it('returns null for tools without a brush cursor', () => {
    expect(brushCursorMetrics('crop', options, 1)).toBeNull();
  });
});
