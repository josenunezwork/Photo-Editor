import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const TOKENS_CSS = readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8');
const INDEX_CSS = readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8');

function block(selector: string): string {
  const start = TOKENS_CSS.indexOf(selector + ' {');
  expect(start).toBeGreaterThanOrEqual(0);
  return TOKENS_CSS.slice(start, TOKENS_CSS.indexOf('}', start));
}

/*
 * `.floating-material` carries the project selection bar over white product photos and their captions.
 * At the 85% of `--bg-floating` both read through it, so the material has its own, denser token.
 */
it('gives floating material a fill dense enough that a white photo cannot read through', () => {
  const dark = /--bg-floating-material:\s*color-mix\(in srgb, var\(--bg-canvas\) (\d+)%, transparent\)/u.exec(block(':root'));
  expect(dark).not.toBeNull();
  expect(Number(dark![1])).toBeGreaterThanOrEqual(95);
  // The light theme has no translucent material at all.
  expect(block(":root[data-theme='light']")).toMatch(/--bg-floating-material:\s*var\(--bg-panel-raised\);/u);
});

it('paints `.floating-material` from that token wherever backdrop blur is available', () => {
  const supports = INDEX_CSS.slice(INDEX_CSS.indexOf('@supports ((backdrop-filter'));
  const rule = supports.slice(0, supports.indexOf('@media (prefers-reduced-transparency'));
  expect(rule).toContain('.floating-material');
  expect(rule).toContain('background-color: var(--bg-floating-material);');
  expect(rule).not.toContain('var(--bg-floating);');
});
