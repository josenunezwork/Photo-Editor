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

const TOKENS = readFileSync(resolve(import.meta.dirname, 'tokens.css'), 'utf8');

/** A theme's `#rrggbb` tokens; light inherits what it does not override. */
function tokens(light: boolean): (key: string) => string {
  const values = new Map<string, string>();
  for (const block of TOKENS.matchAll(/^:root(\[data-theme='light'\])?\s*\{([^}]+)\}/gm)) {
    if (block[1] && !light) continue;
    for (const [, key, color] of block[2]!.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)) values.set(key!, color!);
  }
  return (key) => values.get(key) ?? (() => { throw new Error(`no hex token ${key}`); })();
}

function contrast(a: string, b: string): number {
  const [high, low] = [a, b].map((color) => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const unit = parseInt(color.slice(at, at + 2), 16) / 255;
      return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  }).sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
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
    const plain = ['.focus-ring:focus-visible', '.ask-focus-ring:focus-visible'];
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

  // A fill cannot show an inset ring: white on red vanished into the light panel, dark on coral into the dark one.
  const FILLED = [':root .focus-ring-danger:focus-visible', ':root .focus-ring:is(.bg-action, .bg-accent):focus-visible', ":root .ask-focus-ring[class*='bg-ask-action']:focus-visible"];
  const filled = RULES.find(rule => !rule.layered && FILLED.every(selector => rule.selector.includes(selector)));

  it('gives every filled control two tones: a surface-coloured keyline and the ring outside the fill', () => {
    expect(filled?.body).toMatch(/--focus-ring-color:\s*var\(--bg-input\)/);
    expect(filled?.body).toMatch(/box-shadow:\s*0 0 0 2px var\(--focus-ring-outer, var\(--accent-hover\)\)/);
    expect(RULES.find(rule => !rule.layered && rule.selector === FILLED[2] && /--focus-ring-outer/.test(rule.body))?.body).toMatch(/--focus-ring-outer:\s*var\(--ask-hover\)/);
  });

  for (const light of [false, true]) {
    it(`${light ? 'light' : 'dark'}: the danger, Ask and ink rings clear 3:1 on every surface and on their own keyline`, () => {
      const value = tokens(light);
      for (const ring of ['accent-hover', 'ask-hover']) {
        for (const surface of ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-input', 'bg-elevated']) {
          expect(contrast(value(ring), value(surface)), `${ring} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }

  it('rings a menu row for the keyboard only: the pointer has the highlight', () => {
    // High contrast drops the highlight fill, so the ring stays there.
    expect(readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8')).toMatch(
      /@media not \(forced-colors: active\) \{\s*html:not\(\[data-mo-keys\]\) :is\(\[role\^='menuitem'\], \[role='option'\]\)\[data-highlighted\]:focus-visible \{\s*outline-color: transparent;/u);
  });

  it('keeps the ring inside the box so an overflow-hidden parent cannot clip it', () => {
    expect(unlayered('.focus-ring:focus-visible')?.body).toMatch(/outline-offset:\s*-2px/);
  });
});
