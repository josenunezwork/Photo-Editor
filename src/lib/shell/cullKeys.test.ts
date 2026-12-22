import { describe, expect, it } from 'vitest';

import { type CullAction, cullActionAdvances, cullKeyAction, cullShortcutRows } from './cullKeys';
import { CULL_SHORTCUT_HINTS } from './cullShortcutHints';
import * as cullModeCopy from '@/ui/projects/cullModeCopy';

describe('cullKeyAction', () => {
  it('navigates with the arrow keys', () => {
    expect(cullKeyAction('ArrowRight')).toEqual({ type: 'navigate', delta: 1 });
    expect(cullKeyAction('ArrowLeft')).toEqual({ type: 'navigate', delta: -1 });
  });

  it('jumps to the first, last and next unflagged photo, and leaves the bare arrows alone', () => {
    expect(cullKeyAction('Home')).toEqual({ type: 'jump', to: 'first' });
    expect(cullKeyAction('End')).toEqual({ type: 'jump', to: 'last' });
    expect(cullKeyAction('ArrowRight', { shiftKey: true })).toEqual({ type: 'jump', to: 'next-unflagged' });
    expect(cullKeyAction('ArrowLeft', { shiftKey: true })).toEqual({ type: 'navigate', delta: -1 });
    expect(cullKeyAction('Home', { metaKey: true })).toBeNull();
    expect(cullActionAdvances({ type: 'jump', to: 'last' })).toBe(false);
  });

  it('treats Space as advance-to-next', () => {
    expect(cullKeyAction(' ')).toEqual({ type: 'navigate', delta: 1 });
  });

  it('maps digit keys 1–5 to a star rating', () => {
    expect(cullKeyAction('1')).toEqual({ type: 'rate', rating: 1 });
    expect(cullKeyAction('3')).toEqual({ type: 'rate', rating: 3 });
    expect(cullKeyAction('5')).toEqual({ type: 'rate', rating: 5 });
  });

  it('clears the rating on 0 (never a rate action)', () => {
    expect(cullKeyAction('0')).toEqual({ type: 'clear-rating' });
  });

  it('flags pick on p and reject on x', () => {
    expect(cullKeyAction('p')).toEqual({ type: 'flag', flag: 'pick' });
    expect(cullKeyAction('x')).toEqual({ type: 'flag', flag: 'reject' });
  });

  it('clears the flag on u', () => {
    expect(cullKeyAction('u')).toEqual({ type: 'clear-flag' });
  });

  it('consumes digits 6–9 so background-layer opacity can never mutate mid-cull', () => {
    expect(cullKeyAction('6')).toEqual({ type: 'consume' });
    expect(cullKeyAction('7')).toEqual({ type: 'consume' });
    expect(cullKeyAction('8')).toEqual({ type: 'consume' });
    expect(cullKeyAction('9')).toEqual({ type: 'consume' });
  });

  it('matches letter keys case-insensitively (a stray Shift still works)', () => {
    expect(cullKeyAction('P')).toEqual({ type: 'flag', flag: 'pick' });
    expect(cullKeyAction('X')).toEqual({ type: 'flag', flag: 'reject' });
    expect(cullKeyAction('U')).toEqual({ type: 'clear-flag' });
  });

  it('closes on Escape', () => {
    expect(cullKeyAction('Escape')).toEqual({ type: 'close' });
  });

  it('returns null for keys the overlay does not own', () => {
    expect(cullKeyAction('Enter')).toBeNull();
    expect(cullKeyAction('Tab')).toBeNull();
    expect(cullKeyAction('a')).toBeNull();
    expect(cullKeyAction('PageUp')).toBeNull();
    expect(cullKeyAction('PageDown')).toBeNull();
  });
});

describe('cullActionAdvances', () => {
  it('auto-advances after a rate or flag mutation', () => {
    expect(cullActionAdvances({ type: 'rate', rating: 4 })).toBe(true);
    expect(cullActionAdvances({ type: 'flag', flag: 'pick' })).toBe(true);
  });

  it('keeps both photos in place when rating or flagging in Compare', () => {
    expect(cullActionAdvances({ type: 'rate', rating: 4 }, true)).toBe(false);
    expect(cullActionAdvances({ type: 'flag', flag: 'pick' }, true)).toBe(false);
  });

  it('does not advance after clearing, navigating, or closing', () => {
    const stay: CullAction[] = [
      { type: 'clear-rating' },
      { type: 'clear-flag' },
      { type: 'consume' },
      { type: 'navigate', delta: 1 },
      { type: 'navigate', delta: -1 },
      { type: 'close' },
    ];
    for (const action of stay) {
      expect(cullActionAdvances(action)).toBe(false);
    }
  });
});

it('maps Z to deliberate zoom without advancing', () => {
  expect(cullKeyAction('z')).toEqual({ type: 'zoom' });
  expect(cullKeyAction('Z')).toEqual({ type: 'zoom' });
  expect(cullActionAdvances({ type: 'zoom' })).toBe(false);
});

it('maps L to zoom lock without advancing', () => {
  expect(cullKeyAction('l')).toEqual({ type: 'lock-zoom' });
  expect(cullKeyAction('L')).toEqual({ type: 'lock-zoom' });
  expect(cullActionAdvances({ type: 'lock-zoom' })).toBe(false);
});

it('maps C to Compare without advancing', () => {
  expect(cullKeyAction('c')).toEqual({ type: 'compare' });
  expect(cullKeyAction('C')).toEqual({ type: 'compare' });
  expect(cullActionAdvances({ type: 'compare' })).toBe(false);
});

it('maps the up and down arrows and S to Compare, and lists them only there', () => {
  expect(cullKeyAction('ArrowUp')).toEqual({ type: 'switch-side' });
  expect(cullKeyAction('ArrowDown')).toEqual({ type: 'switch-side' });
  expect(cullKeyAction('s')).toEqual({ type: 'swap' });
  expect(cullKeyAction('s', { metaKey: true })).toBeNull();
  const single = cullShortcutRows(false).map((row) => row.shortcut);
  expect(single).not.toContain('S');
  expect(single).not.toContain('↑ / ↓');
});

it('maps F to the photo filter without advancing, on wide windows only', () => {
  expect(cullKeyAction('f')).toEqual({ type: 'filter' });
  expect(cullActionAdvances({ type: 'filter' })).toBe(false);
  expect(cullShortcutRows(false, true).map((row) => row.shortcut)).toContain('F');
  expect(cullShortcutRows(false, false).map((row) => row.shortcut)).not.toContain('F');
});

it('maps I to Photo Info without advancing', () => {
  expect(cullKeyAction('i')).toEqual({ type: 'info' });
  expect(cullKeyAction('I')).toEqual({ type: 'info' });
  expect(cullKeyAction('i', { metaKey: true })).toBeNull();
  expect(cullActionAdvances({ type: 'info' })).toBe(false);
});

it('documents the next-photo step for every advancing rating and flag shortcut', () => {
  for (const shortcut of ['1–5', 'P', 'X']) {
    expect(CULL_SHORTCUT_HINTS.find(hint => hint.shortcut === shortcut)?.action).toContain('next');
  }
});

it('maps Cmd+Z and Ctrl+Z to undo without advancing, and ignores Shift/Alt chords', () => {
  expect(cullKeyAction('z', { metaKey: true })).toEqual({ type: 'undo' });
  expect(cullKeyAction('Z', { ctrlKey: true })).toEqual({ type: 'undo' });
  expect(cullKeyAction('z', { metaKey: true, shiftKey: true })).toBeNull();
  expect(cullKeyAction('z', { ctrlKey: true, altKey: true })).toBeNull();
  expect(cullKeyAction('p', { metaKey: true })).toBeNull();
  expect(cullKeyAction('Escape', { metaKey: true })).toEqual({ type: 'close' });
  expect(cullActionAdvances({ type: 'undo' })).toBe(false);
  expect(CULL_SHORTCUT_HINTS.some(hint => /undo/i.test(hint.action))).toBe(true);
});

describe('CULL_SHORTCUT_HINTS and cullShortcutRows', () => {
  it('omits candidate jargon and (desktop) tags across cull hints and copy', () => {
    for (const hint of [...CULL_SHORTCUT_HINTS, ...cullShortcutRows(true)]) {
      expect(hint.action).not.toMatch(/candidate/i);
      expect(hint.action).not.toContain('(desktop)');
    }
    for (const value of Object.values(cullModeCopy)) {
      if (typeof value === 'string') {
        expect(value).not.toMatch(/candidate/i);
        expect(value).not.toContain('(desktop)');
      }
    }
  });

  it('includes ? before Esc and derives compare rows including Space from CULL_SHORTCUT_HINTS', () => {
    const shortcuts = CULL_SHORTCUT_HINTS.map((hint) => hint.shortcut);
    expect(shortcuts.indexOf('?')).toBe(shortcuts.indexOf('Esc') - 1);
    expect(CULL_SHORTCUT_HINTS.find((hint) => hint.shortcut === '?')?.action).toBe('Show these keys');

    const compareRows = cullShortcutRows(true);
    expect(compareRows.map((row) => row.shortcut)).toEqual(shortcuts);
    expect(compareRows.find((row) => row.shortcut === '← →')?.action).toBe('Change the photo on the right');
    expect(compareRows.find((row) => row.shortcut === 'Space')?.action).toBe('Next photo on the right');
    expect(compareRows.find((row) => row.shortcut === '1–5')?.action).toBe('Rate the outlined photo');
    expect(compareRows.find((row) => row.shortcut === 'P')?.action).toBe('Pick the outlined photo');
    expect(compareRows.find((row) => row.shortcut === 'X')?.action).toBe('Reject the outlined photo');
    expect(compareRows.find((row) => row.shortcut === 'C')?.action).toBe('Stop comparing');
  });
});
