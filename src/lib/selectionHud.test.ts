import { describe, expect, it } from 'vitest';

import { selectionHudActionLabel, selectionHudActionTooltip, selectionHudSummary } from './selectionHud';

describe('selection HUD helpers', () => {
  it('summarizes selection bounds compactly', () => {
    expect(selectionHudSummary({ x: 4, y: 8, w: 120, h: 64 }, 0)).toBe('120 x 64 px');
  });

  it('includes rounded feathering when present', () => {
    expect(selectionHudSummary({ x: 0, y: 0, w: 12, h: 18 }, 2.6)).toBe('12 x 18 px · feather 3 px');
  });

  it('labels quick actions and includes shortcuts in tooltips', () => {
    expect(selectionHudActionLabel('deselect')).toBe('Deselect');
    expect(selectionHudActionLabel('invert')).toBe('Invert selection');
    expect(selectionHudActionTooltip('deselect', 'Cmd+D')).toBe('Deselect (Cmd+D)');
    expect(selectionHudActionTooltip('invert', 'Shift+Cmd+I')).toBe('Invert selection (Shift+Cmd+I)');
  });
});
