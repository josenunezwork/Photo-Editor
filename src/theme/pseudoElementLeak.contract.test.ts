import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig';
import { expect, it } from 'vitest';

/**
 * Tailwind copies a whole `@layer` rule onto `::before` or `::after` when a class it names is used with that variant.
 * The copy has `content: ''`, so a rule meant for a filled card or a hovered button also drew an empty box inside it.
 */
it('gives no filled card or plain button an empty pseudo-element through a before: or after: class', async () => {
  const names = ['bg-panel', 'bg-panel-raised', 'bg-elevated', 'bg-inset', 'bg-control-fill', 'rounded', 'text-secondary', 'text-muted'];
  const raw = names.flatMap(name => [name, `before:${name}`, `after:${name}`]).join(' ');
  const css = readFileSync('src/index.css', 'utf8');
  const config = loadConfig(resolve('tailwind.config.js'));
  const built = await postcss([tailwindcss({ ...config, content: [{ raw }] })]).process(css, { from: 'src/index.css' });
  const leaks: string[] = [];
  built.root.walkRules(rule => {
    if (/\.(?:before|after)\\:/.test(rule.selector) && /\bdiv\b|\bbutton:is\(/.test(rule.selector)) leaks.push(rule.selector.slice(0, 160));
  });
  expect(leaks).toEqual([]);
});
