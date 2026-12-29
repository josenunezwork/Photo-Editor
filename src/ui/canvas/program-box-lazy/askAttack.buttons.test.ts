// @vitest-environment jsdom
/** Attacks of lane askattack (29 December 2026): the programs a person kept as buttons, when what is stored is damaged or from a newer app. Red until mended. */
import { beforeEach, expect, it } from 'vitest';

import { changeProgramButtons, programButtons, type ProgramButton } from './programButtons';

const KEY = 'gimpshop:program-buttons-v1', mine: ProgramButton = { id: '1', name: 'White ground', program: 'a()' }, more: ProgramButton = { id: '2', name: 'Sort', program: 'b()' };
beforeEach(() => { localStorage.clear(); });

it('keeps a button of a newer app that this one cannot show', () => {
  const newer = { id: '9', name: 'New kind', steps: ['a()', 'b()'] };
  localStorage.setItem(KEY, JSON.stringify([mine, newer]));
  expect(changeProgramButtons(kept => [...kept, more])).toBe(true);
  expect(localStorage.getItem(KEY)).toContain('New kind');
});

it('does not write over buttons that cannot be read', () => {
  const damaged = `${JSON.stringify([mine]).slice(0, -1)},{"id":`;
  localStorage.setItem(KEY, damaged);
  changeProgramButtons(kept => [...kept, more]);
  expect(Array.from({ length: localStorage.length }, (_, at) => localStorage.getItem(localStorage.key(at)!)).join('\n')).toContain('White ground');
});

it('keeps the button of a second window, and says so when there is no room (this one holds)', () => {
  expect(changeProgramButtons(kept => [...kept, mine])).toBe(true);
  expect(changeProgramButtons(kept => [...kept, more])).toBe(true);
  expect(programButtons()).toEqual([mine, more]);
  expect(changeProgramButtons(kept => Array.from({ length: 41 }, () => kept[0]!))).toBe(false);
  expect(programButtons()).toEqual([mine, more]);
});
