import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Tailwind utilities live in `@layer utilities`, which outranks `@layer components` whatever the selector specificity.
 * A box-shadow focus ring in a layer is therefore erased by any `shadow-*`, `ring-*` or `!shadow-none` on the same
 * element (the pressed toggles and floating buttons a11y found). The ring that cannot be defeated is an outline in an
 * UNLAYERED rule: unlayered normal declarations beat every layer, and utilities such as `outline-none` are layered.
 * This pins that the outline exists, is unlayered and is not transparent, with no call site involved.
 */

interface Rule { selector: string; body: string; layered: boolean; forced: boolean }

function parseRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const stack: string[] = [];
  let header = '';
  let body = '';
  let leaf = false;
  for (const ch of text) {
    if (ch === '{') { stack.push(header.trim()); header = ''; body = ''; leaf = true; }
    else if (ch === '}') {
      const selector = stack.pop() ?? '';
      if (leaf) rules.push({ selector, body, layered: stack.some(h => h.startsWith('@layer')), forced: stack.some(h => h.includes('forced-colors')) });
      leaf = false; header = ''; body = '';
    } else if (leaf) body += ch; else header += ch;
  }
  return rules;
}

const RULES = parseRules(readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8'));

function unlayered(selector: string): Rule | undefined {
  return RULES.find(rule => !rule.layered && !rule.forced && rule.selector.split(',').map(s => s.trim()).includes(selector)
    && /(?:^|[\s;])outline:/.test(rule.body));
}

describe('the keyboard focus ring cannot be defeated by shadow or ring utilities', () => {
  // `.ask-focus-ring` alone (the recorded Ask cards' Send) had only the halo; with the halo gone it needs the outline.
  for (const selector of ['.focus-ring:focus-visible', '.focus-ring-danger:focus-visible', '.ask-focus-ring:focus-visible', '.focus-ring-within:focus-within']) {
    it(selector + ' draws a visible outline in an unlayered rule', () => {
      const outline = /(?:^|[\s;])outline:\s*([^;]+)/.exec(unlayered(selector)?.body ?? '')?.[1]?.trim();
      expect(outline, selector + ' needs an unlayered outline declaration').toBeDefined();
      expect(outline).toMatch(/^2px solid /);
      expect(outline).not.toMatch(/transparent/);
    });
  }

  it('draws one ring: the plain focus rules add no box-shadow halo beside the outline', () => {
    const plain = ['.focus-ring:focus-visible', '.focus-ring-danger:focus-visible', '.ask-focus-ring:focus-visible', '.ask-focus-ring.bg-ask-action:focus-visible'];
    const halos = RULES.filter(rule => !rule.forced && rule.selector.split(',').map(sel => sel.trim()).some(sel => plain.includes(sel)) && /box-shadow:/.test(rule.body));
    expect(halos.map(rule => rule.selector)).toEqual([]);
  });

  it('lights a field frame with the outline alone: no recoloured border or halo', () => {
    const rules = RULES.filter(rule => !rule.forced && rule.selector.split(',').map(sel => sel.trim()).includes('.focus-ring-within:focus-within'));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.body).not.toMatch(/box-shadow:|border-color:/);
      expect(rule.body).toMatch(/outline:\s*2px solid var\(--accent-hover\)/);
    }
  });

  it('keeps the ring inside the box so an overflow-hidden parent cannot clip it', () => {
    expect(unlayered('.focus-ring:focus-visible')?.body).toMatch(/outline-offset:\s*-2px/);
  });
});
