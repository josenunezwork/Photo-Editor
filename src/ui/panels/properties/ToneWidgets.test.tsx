// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { HistogramData } from '@/model/Histogram';
import { TooltipProvider } from '@/ui/primitives';
import { HistogramStrip } from './ToneWidgets';

afterEach(cleanup);

describe('HistogramStrip theme-aware channel marks', () => {
  it('draws every RGB overlay with an opaque semantic stroke', () => {
    const histogram: HistogramData = {
      bins: 3,
      luminance: new Uint32Array([1, 2, 3]),
      red: new Uint32Array([3, 1, 2]),
      green: new Uint32Array([2, 3, 1]),
      blue: new Uint32Array([1, 3, 2]),
      max: 3,
      sampleCount: 6,
    };
    const { container } = render(
      <TooltipProvider>
        <HistogramStrip histogram={histogram} />
      </TooltipProvider>,
    );

    const paths = [...container.querySelectorAll('path')];
    const fillIndices: number[] = [];
    const strokeIndices: number[] = [];
    for (const color of ['red', 'green', 'blue']) {
      const fillIndex = paths.findIndex((path) => path.getAttribute('fill')?.includes(`var(--graph-${color})`));
      const strokeIndex = paths.findIndex((path) => (
        path.getAttribute('stroke') === `var(--graph-${color})`
        && path.getAttribute('stroke-width') === '1'
      ));
      expect(fillIndex).toBeGreaterThanOrEqual(0);
      expect(strokeIndex).toBeGreaterThanOrEqual(0);
      expect(paths[strokeIndex]?.getAttribute('fill')).toBe('none');
      fillIndices.push(fillIndex);
      strokeIndices.push(strokeIndex);
    }
    expect(Math.max(...fillIndices)).toBeLessThan(Math.min(...strokeIndices));
  });
});
