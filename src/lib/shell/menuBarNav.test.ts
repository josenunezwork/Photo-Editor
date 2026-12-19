import { describe, expect, it } from 'vitest';

import { nextMenuBarIndex } from './menuBarNav';

describe('nextMenuBarIndex', () => {
  it('moves left and right with wraparound across the menubar', () => {
    expect(nextMenuBarIndex('ArrowRight', 0, 9)).toBe(1);
    expect(nextMenuBarIndex('ArrowRight', 8, 9)).toBe(0);
    expect(nextMenuBarIndex('ArrowLeft', 0, 9)).toBe(8);
    expect(nextMenuBarIndex('ArrowLeft', 3, 9)).toBe(2);
  });

  it('jumps to the first and last menu on Home and End', () => {
    expect(nextMenuBarIndex('Home', 5, 9)).toBe(0);
    expect(nextMenuBarIndex('End', 0, 9)).toBe(8);
    expect(nextMenuBarIndex('Home', 0, 1)).toBe(0);
    expect(nextMenuBarIndex('End', 0, 1)).toBe(0);
  });

  it('ignores non-navigation keys and empty bars', () => {
    expect(nextMenuBarIndex('ArrowDown', 1, 9)).toBeNull();
    expect(nextMenuBarIndex('Enter', 1, 9)).toBeNull();
    expect(nextMenuBarIndex('Tab', 1, 9)).toBeNull();
    expect(nextMenuBarIndex('ArrowRight', 0, 0)).toBeNull();
    expect(nextMenuBarIndex('ArrowLeft', 0, -1)).toBeNull();
  });

  it('normalizes an out-of-range current index safely', () => {
    expect(nextMenuBarIndex('ArrowRight', -1, 4)).toBe(1);
    expect(nextMenuBarIndex('ArrowLeft', 99, 4)).toBe(3);
  });
});
