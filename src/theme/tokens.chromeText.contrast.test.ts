import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TEXT_CONTRAST_FLOOR, contrastRatio } from '@/lib/platform/appearance';

/*
 * Hover and pressed fills lift a control to the lightest neutral fill the chrome uses (`--bg-active` and
 * `--control-button-hover-on-panel`). `--text-muted` is deliberately not prose there (tokens.contrast.test.ts), so a
 * caption inside a hoverable tile switches to `--text-primary` on hover (`group-hover:text-primary`). This pins that
 * the switch actually clears AA on every fill a tile can hover to, in both themes. Measured at 1440x900 before the
 * switch: muted captions read 4.08:1 on the dark `#48484a` hover fill.
 */

const TOKENS_CSS = readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8');

function block(selector: string): string {
  const start = TOKENS_CSS.indexOf(selector + ' {');
  expect(start, selector + ' block').toBeGreaterThanOrEqual(0);
  return TOKENS_CSS.slice(start, TOKENS_CSS.indexOf('}', start));
}

function hex(selector: string, name: string): string {
  const match = new RegExp('--' + name + ':\\s*(#[\\da-f]{6})').exec(block(selector));
  expect(match, '--' + name + ' in ' + selector).not.toBeNull();
  return match?.[1] ?? '';
}

const THEMES = [
  { name: 'dark', selector: ':root' },
  { name: 'light', selector: ":root[data-theme='light']" },
] as const;

const TEXT = ['text-primary'] as const;
const FILLS = ['bg-panel', 'bg-hover', 'bg-active', 'control-button-hover-on-panel', 'control-button-fill-on-panel'] as const;

describe('hovered-tile captions (--text-primary) on resting, hover and pressed fills', () => {
  for (const theme of THEMES) {
    for (const text of TEXT) {
      for (const fill of FILLS) {
        it(theme.name + ' --' + text + ' on --' + fill + ' clears AA', () => {
          const ratio = contrastRatio(hex(theme.selector, text), hex(theme.selector, fill));
          expect(ratio).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
        });
      }
    }
  }
});
