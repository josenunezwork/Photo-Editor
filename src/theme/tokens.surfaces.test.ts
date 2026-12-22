import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TEXT_CONTRAST_FLOOR, contrastRatio, type ResolvedThemeMode } from '@/lib/platform/appearance';

/*
 * The dialog-language tokens (docs/design/dialog-language.md): surface, footer band, hairline, filled-field
 * fills, control track, dialog shadow, thumb shadow, dialog radius. The stylesheet is the only copy that ships,
 * so values are read back out of tokens.css. `--field-fill` is the spec's "--control-fill" (that name is taken
 * by the older opaque fill); Tailwind exposes it as `control-fill`.
 */

const TOKENS_CSS = readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8');

const TAILWIND_CONFIG = readFileSync(resolve(import.meta.dirname, '../../tailwind.config.js'), 'utf8');

const SELECTOR: Readonly<Record<ResolvedThemeMode, string>> = {
  dark: ':root',
  light: ":root[data-theme='light']",
};
const THEMES: readonly ResolvedThemeMode[] = ['dark', 'light'];

function block(selector: string): string {
  const start = TOKENS_CSS.indexOf(selector + ' {');
  expect(start, 'tokens.css is missing the ' + selector + ' block').toBeGreaterThanOrEqual(0);
  return TOKENS_CSS.slice(start, TOKENS_CSS.indexOf('\n}', start));
}

function value(theme: ResolvedThemeMode, name: string): string | null {
  const match = new RegExp('--' + name + ':\\s*([^;]+);').exec(block(SELECTOR[theme]));
  return match?.[1]?.trim() ?? null;
}

const SURFACE_TOKENS = [
  'bg-elevated',
  'bg-dialog-footer',
  'hairline',
  'field-fill',
  'control-fill-hover',
  'control-track',
  'shadow-dialog',
  'thumb-shadow',
] as const;

function channels(color: string): [number, number, number, number] {
  const hex = /^#([\da-f]{6})$/i.exec(color);
  if (hex?.[1]) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  expect(rgba, 'cannot read colour ' + color).not.toBeNull();
  return [Number(rgba?.[1]), Number(rgba?.[2]), Number(rgba?.[3]), Number(rgba?.[4])];
}

function over(fill: string, backdrop: string): string {
  const [fr, fg, fb, fa] = channels(fill);
  const [br, bg, bb] = channels(backdrop);
  const mix = (f: number, b: number) => Math.round(f * fa + b * (1 - fa)).toString(16).padStart(2, '0');
  return '#' + mix(fr, br) + mix(fg, bg) + mix(fb, bb);
}

describe('dialog-language surface tokens', () => {
  for (const theme of THEMES) {
    it('defines every new token in the ' + theme + ' theme', () => {
      for (const name of SURFACE_TOKENS) {
        expect(value(theme, name), '--' + name + ' (' + theme + ')').not.toBeNull();
      }
    });

    it('keeps primary text at the text floor on --bg-elevated and on --field-fill over it (' + theme + ')', () => {
      const elevated = value(theme, 'bg-elevated') ?? '';
      const primary = value(theme, 'text-primary');
      const fill = value(theme, 'field-fill') ?? '';
      const hover = value(theme, 'control-fill-hover') ?? '';
      expect(contrastRatio(primary ?? '', elevated)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      expect(contrastRatio(primary ?? '', over(fill, elevated))).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      expect(contrastRatio(primary ?? '', over(hover, elevated))).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    });
  }

  it('sets the dialog radius to 14px', () => {
    expect(value('dark', 'radius-dialog')).toBe('14px');
  });

  it('maps the tokens in tailwind.config.js', () => {
    for (const mapping of [
      "elevated: 'var(--bg-elevated)'",
      "'dialog-footer': 'var(--bg-dialog-footer)'",
      "hairline: 'var(--hairline)'",
      "'control-fill': 'var(--field-fill)'",
      "'control-fill-hover': 'var(--control-fill-hover)'",
      "'control-track': 'var(--control-track)'",
      "dialog: 'var(--radius-dialog)'",
      "dialog: 'var(--shadow-dialog)'",
      "thumb: 'var(--thumb-shadow)'",
    ]) {
      expect(TAILWIND_CONFIG, mapping).toContain(mapping);
    }
  });
});

describe('the first paint', () => {
  it('gives a light system the light page before data-theme is written', () => {
    const early = /@media \(prefers-color-scheme: light\) \{\s*:root:not\(\[data-theme\]\) \{\s*--bg-app: ([^;]+);/.exec(TOKENS_CSS);
    expect(early?.[1]).toBe(value('light', 'bg-app'));
  });
});
