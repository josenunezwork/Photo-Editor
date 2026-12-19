// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { inferGridColumns, inferGridColumnsFromContainer, nextGridIndex } from './gridRoving';

describe('nextGridIndex', () => {
  it('moves left, right, up, down, home, and end across a 2D grid', () => {
    // 6 items in a 4-column grid:
    // row 0: 0 1 2 3
    // row 1: 4 5
    expect(nextGridIndex('ArrowRight', 0, 6, 4)).toBe(1);
    expect(nextGridIndex('ArrowRight', 3, 6, 4)).toBe(4);
    expect(nextGridIndex('ArrowRight', 5, 6, 4)).toBe(5);

    expect(nextGridIndex('ArrowLeft', 5, 6, 4)).toBe(4);
    expect(nextGridIndex('ArrowLeft', 4, 6, 4)).toBe(3);
    expect(nextGridIndex('ArrowLeft', 0, 6, 4)).toBe(0);

    expect(nextGridIndex('ArrowDown', 0, 6, 4)).toBe(4);
    expect(nextGridIndex('ArrowDown', 1, 6, 4)).toBe(5);
    // Row 0 above a shorter last row clamps to the final item rather than stalling.
    expect(nextGridIndex('ArrowDown', 2, 6, 4)).toBe(5);
    expect(nextGridIndex('ArrowDown', 3, 6, 4)).toBe(5);
    // Already on the last row: stays in place.
    expect(nextGridIndex('ArrowDown', 4, 6, 4)).toBe(4);
    expect(nextGridIndex('ArrowDown', 5, 6, 4)).toBe(5);

    expect(nextGridIndex('ArrowUp', 4, 6, 4)).toBe(0);
    expect(nextGridIndex('ArrowUp', 5, 6, 4)).toBe(1);
    // Already on the first row: stays in place.
    expect(nextGridIndex('ArrowUp', 0, 6, 4)).toBe(0);
    expect(nextGridIndex('ArrowUp', 3, 6, 4)).toBe(3);

    expect(nextGridIndex('Home', 4, 6, 4)).toBe(0);
    expect(nextGridIndex('End', 1, 6, 4)).toBe(5);
  });

  it('returns null for unhandled keys or empty grids and normalises invalid counts', () => {
    expect(nextGridIndex('Enter', 0, 6, 4)).toBeNull();
    expect(nextGridIndex('Tab', 0, 6, 4)).toBeNull();
    expect(nextGridIndex('ArrowRight', 0, 0, 4)).toBeNull();
    expect(nextGridIndex('ArrowDown', 0, 3, 0)).toBe(1);
    expect(nextGridIndex('ArrowRight', -5, 3, 2)).toBe(1);
    expect(nextGridIndex('ArrowLeft', 99, 3, 2)).toBe(1);
  });
});

describe('inferGridColumns', () => {
  function cell(offsetTop: number, offsetWidth = 0): HTMLDivElement {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetTop', { configurable: true, value: offsetTop });
    Object.defineProperty(el, 'offsetWidth', { configurable: true, value: offsetWidth });
    return el;
  }

  it('infers column count from sibling offsetTop transitions', () => {
    const cells = [cell(0), cell(0), cell(0), cell(120), cell(120)];
    expect(inferGridColumns(cells, 1)).toBe(3);
  });

  it('falls back to getBoundingClientRect().top when offsetTop is uniform', () => {
    const cells = Array.from({ length: 5 }, (_, index) => {
      const el = cell(0);
      const top = Math.floor(index / 2) * 80;
      el.getBoundingClientRect = () => new DOMRect(0, top, 100, 60);
      return el;
    });
    expect(inferGridColumns(cells, 4)).toBe(2);
  });

  it('returns item count when measured layout fits on one row, and fallback when unmeasured', () => {
    const measuredSingleRow = [cell(10, 224), cell(10, 224), cell(10, 224)];
    expect(inferGridColumns(measuredSingleRow, 8)).toBe(3);

    const unmeasuredJsdom = [cell(0, 0), cell(0, 0), cell(0, 0), cell(0, 0)];
    expect(inferGridColumns(unmeasuredJsdom, 8)).toBe(8);
  });

  it('reads direct children or matching selector from a grid container', () => {
    const container = document.createElement('div');
    [0, 0, 0, 0, 100, 100].forEach((top) => {
      const wrap = cell(top);
      wrap.dataset.item = 'true';
      container.appendChild(wrap);
    });
    expect(inferGridColumnsFromContainer(container, ':scope > [data-item]', 1)).toBe(4);
    expect(inferGridColumnsFromContainer(null, undefined, 4)).toBe(4);
  });
});
