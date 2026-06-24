import { describe, expect, it } from 'vitest';

import type { ToolOptionsState } from '@/state/editorStore';
import { brushCursorMetrics } from './brushCursor';

const options: Pick<ToolOptionsState, 'brushHardness' | 'brushSize'> = {
  brushHardness: 80,
  brushSize: 40,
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
    expect(brushCursorMetrics('clone', { brushHardness: 100, brushSize: 40 }, 1)).toEqual({
      innerRadius: null,
      outerRadius: 20,
    });
  });

  it('returns null for tools without a brush cursor', () => {
    expect(brushCursorMetrics('crop', options, 1)).toBeNull();
  });
});
