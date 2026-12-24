import { describe, expect, it } from 'vitest';

import { type ToolbarStop, toolbarGridKeyboardAction } from './toolbarNav';

// Rows: [a b] [c d] [e .] | [f .] | [g h]
const families: Record<string, string> = { a: '1', b: '1', c: '1', d: '1', e: '1', f: '2', g: '3', h: '3' };
const stops = Object.keys(families).map((key) => ({ key, toolId: 'move' }) satisfies ToolbarStop);
const press = (key: string, from: string) => toolbarGridKeyboardAction(key, from, stops, (stop) => families[stop.key])?.key;
const walk = (key: string, from: string) => {
  const seen = [from];
  for (let next = press(key, from); next && next !== from && seen.length < 20; next = press(key, next)) seen.push(next);
  return seen.join('');
};

describe('two-column tool rail arrows', () => {
  it('runs down one column and into the next, reaching every tool either way', () => {
    expect(walk('ArrowDown', 'a')).toBe('acefgbdh');
    expect(walk('ArrowUp', 'a')).toBe('ahdbgfec');
  });

  it('moves across a row and stays put at an edge or beside an empty seat', () => {
    expect([press('ArrowRight', 'c'), press('ArrowLeft', 'd')]).toEqual(['d', 'c']);
    expect([press('ArrowRight', 'e'), press('ArrowLeft', 'c'), press('ArrowRight', 'd')]).toEqual(['e', 'c', 'd']);
    expect([press('Home', 'd'), press('End', 'd')]).toEqual(['a', 'h']);
  });
});
