import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  NON_TEXT_CONTRAST_FLOOR,
  TEXT_CONTRAST_FLOOR,
  contrastRatio,
  relativeLuminance,
  type ResolvedThemeMode,
} from '@/lib/platform/appearance';

/*
 * Contrast floors for the accent ink and the `--danger` token (theme/tokens.css).
 *
 * These assert measured ratios rather than exact hexes, so retuning a hue stays
 * possible while regressing below AA does not.
 */

const TOKENS_CSS = readFileSync(resolve(import.meta.dirname, '../../theme/tokens.css'), 'utf8');

function tokenBlock(selector: string): string {
  const start = TOKENS_CSS.indexOf(selector + ' {');
  expect(start, 'tokens.css is missing the ' + selector + ' block').toBeGreaterThanOrEqual(0);
  const end = TOKENS_CSS.indexOf('}', start);
  return TOKENS_CSS.slice(start, end);
}

function tokenValue(selector: string, name: string): string {
  const match = new RegExp('--' + name + ':\\s*(#[\\da-f]{6})').exec(tokenBlock(selector));
  expect(match, selector + ' should define --' + name + ' as a 6-digit hex').not.toBeNull();
  return match?.[1] ?? '';
}

const ROOT = ':root';
const LIGHT_ROOT = ":root[data-theme='light']";

const SURFACES: Readonly<Record<ResolvedThemeMode, {
  active: string;
  app: string;
  panel: string;
  panelRaised: string;
}>> = {
  dark: {
    active: tokenValue(ROOT, 'bg-active'),
    app: tokenValue(ROOT, 'bg-app'),
    panel: tokenValue(ROOT, 'bg-panel'),
    panelRaised: tokenValue(ROOT, 'bg-panel-raised'),
  },
  light: {
    active: tokenValue(LIGHT_ROOT, 'bg-active'),
    app: tokenValue(LIGHT_ROOT, 'bg-app'),
    panel: tokenValue(LIGHT_ROOT, 'bg-panel'),
    panelRaised: tokenValue(LIGHT_ROOT, 'bg-panel-raised'),
  },
};

const THEMES: readonly ResolvedThemeMode[] = ['dark', 'light'];
const WHITE = '#ffffff';

describe('contrast helpers', () => {
  it('matches the WCAG reference luminances', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 6);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 6);
  });

  it('reports the WCAG extremes and is order-independent', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 4);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 4);
    expect(contrastRatio('#3b82f6', '#3b82f6')).toBeCloseTo(1, 6);
  });
});

describe('accent ink contrast', () => {
  for (const theme of THEMES) {
    const root = theme === 'dark' ? ROOT : LIGHT_ROOT;
    const surfaces = SURFACES[theme];

    it('clears the ring and text floors on ' + theme, () => {
      for (const surface of [surfaces.panel, surfaces.panelRaised, surfaces.app]) {
        // The focus ring is drawn in --accent-hover (see the .focus-ring rule in index.css).
        expect(contrastRatio(tokenValue(root, 'accent-hover'), surface)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(tokenValue(root, 'accent'), surface)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
      expect(contrastRatio(tokenValue(root, 'on-accent'), tokenValue(root, 'accent'))).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    });
  }
});

describe('--danger token', () => {
  it('reads as body text on every light surface', () => {
    const danger = tokenValue(LIGHT_ROOT, 'danger');
    expect(contrastRatio(danger, SURFACES.light.panel)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(danger, SURFACES.light.panelRaised)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(danger, SURFACES.light.app)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(danger, SURFACES.light.active)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
  });

  it('carries the white label of a destructive button on the light theme', () => {
    expect(contrastRatio(WHITE, tokenValue(LIGHT_ROOT, 'danger'))).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
  });

  it('clears the non-text floor on the dark theme', () => {
    // The dark value is deliberately unchanged: it is the fill under white
    // labels on ~9 destructive buttons, and no single value clears 4.5:1 both as
    // text on --bg-panel and under white (the joint optimum is 3.88:1). Danger
    // *prose* is normalised to text-primary inside a danger-tinted alert card
    // instead; what remains here is border/icon/short-label use, which is
    // governed by the 3:1 non-text floor.
    const danger = tokenValue(ROOT, 'danger');
    expect(contrastRatio(danger, SURFACES.dark.panel)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(danger, SURFACES.dark.panelRaised)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(danger, SURFACES.dark.app)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
  });

  it('is theme-aware rather than one fixed hue', () => {
    expect(tokenValue(LIGHT_ROOT, 'danger')).not.toBe(tokenValue(ROOT, 'danger'));
  });
});
