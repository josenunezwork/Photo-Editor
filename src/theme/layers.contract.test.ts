import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Holds the stacking order in docs/DESIGN_SYSTEM.md, "Layers". A notice over a dialog, or a safety question under
 * one, leaves a person unable to answer it, and nothing else reports it.
 */

const ROOT = resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');
const zIndex = (await import(/* @vite-ignore */ resolve(ROOT, 'tailwind.config.js')) as {
  default: { theme: { extend: { zIndex: Record<string, string> } } };
}).default.theme.extend.zIndex;
const tokens = [...read('src/theme/tokens.css').matchAll(/--z-([\w-]+):\s*(\d+);/gu)].map(match => ({ name: match[1]!, level: Number(match[2]) }));
const level = (name: string) => tokens.find(token => token.name === name)!.level;

describe('layers', () => {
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
