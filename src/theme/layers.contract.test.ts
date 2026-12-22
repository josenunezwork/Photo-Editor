import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Holds docs/DESIGN_SYSTEM.md, "Layers": what lies over what app-wide is one list of tokens. Two surfaces once shared
 * the number 30, so the one drawn later hid every notice on the project screens.
 */

const ROOT = resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');
const zIndex = (await import(/* @vite-ignore */ resolve(ROOT, 'tailwind.config.js')) as {
  default: { theme: { extend: { zIndex: Record<string, string> } } };
}).default.theme.extend.zIndex;
const tokens = [...read('src/theme/tokens.css').matchAll(/--z-([\w-]+):\s*(\d+);/gu)].map(match => ({ name: match[1]!, level: Number(match[2]) }));
const level = (name: string) => tokens.find(token => token.name === name)!.level;
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/*.tsx', 'src/*.ts', 'src/*.css'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(file => file !== '' && !/\.test\.|\/testing\/|^src\/test\//u.test(file));

/** Numbers from 30 up, however they are written. Under 30 is local to one component. */
const STRAY = /(?<![\w-])z-(?:\[(?:[3-9]\d|\d{3,})\]|(?:[3-9]\d|\d{3,})(?![\w-]))|z-index:\s*(?:[3-9]\d|\d{3,})|zIndex:\s*['"]?(?:[3-9]\d|\d{3,})/gu;

describe('layers', () => {
  it('writes no app-wide level as a number', () => {
    expect(files.length).toBeGreaterThan(500);
    expect('z-30 z-[45] z-index: 100 zIndex: 50 z-20 z-[26] z-page'.match(STRAY)).toEqual(['z-30', 'z-[45]', 'z-index: 100', 'zIndex: 50']);
    expect(files.flatMap(file => [...read(file).matchAll(STRAY)].map(match => `${file}: ${match[0]}`))).toEqual([]);
  });

  it('lists the levels lowest first, one Tailwind class each, no two the same', () => {
    expect(zIndex).toEqual(Object.fromEntries(tokens.map(({ name }) => [name, `var(--z-${name})`])));
    expect(tokens.map(token => token.level)).toEqual([...new Set(tokens.map(token => token.level))].sort((a, b) => a - b));
  });

  it('draws a notice over a page and over what covers it, and under a dialog', () => {
    expect(level('notice')).toBeGreaterThan(level('page'));
    expect(level('notice')).toBeGreaterThan(level('cover'));
    expect(level('notice')).toBeLessThan(level('dialog'));
  });

  it('lets a dialog be raised by adding a class: Tailwind writes classes in alphabetical order, so the later name wins', () => {
    const raised = tokens.filter(token => token.level > level('dialog')).map(token => token.name);
    expect(raised).toEqual([...raised].sort());
    for (const name of raised) expect(name > 'dialog', name).toBe(true);
  });
});
