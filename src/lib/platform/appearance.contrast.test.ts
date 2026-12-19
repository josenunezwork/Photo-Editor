import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ACCENT_PRESETS,
  GRAPHITE_ACCENT,
  NON_TEXT_CONTRAST_FLOOR,
  TEXT_CONTRAST_FLOOR,
  accentVarsFor,
  contrastRatio,
  relativeLuminance,
  type ResolvedThemeMode,
} from '@/lib/platform/appearance';

/*
 * Contrast floors for the two theme-aware colour systems: the derived accent
 * trio (lib/platform/appearance.ts) and the `--danger` token (theme/tokens.css).
 *
 * These assert measured ratios rather than exact hexes, so retuning a hue stays
 * possible while regressing below AA does not. The surface hexes are read back
 * out of tokens.css so the appearance module's own copy of `--bg-panel` cannot
 * silently drift away from the stylesheet it is measuring against.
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

describe('derived accent contrast across every preset and theme', () => {
  for (const theme of THEMES) {
    const surfaces = SURFACES[theme];

    for (const preset of ACCENT_PRESETS) {
      it(preset.name + ' clears the ring floor on ' + theme, () => {
        const vars = accentVarsFor(preset.value, theme);
        // The focus ring is drawn in --accent-hover (see the .focus-ring rule in
        // index.css, whose comment claims exactly this floor).
        expect(contrastRatio(vars.accentHover, surfaces.panel)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(vars.accentHover, surfaces.panelRaised)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(vars.accentHover, surfaces.app)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      });
    }
  }

  for (const preset of ACCENT_PRESETS) {
    it(preset.name + ' reads as body text on the light theme', () => {
      const vars = accentVarsFor(preset.value, 'light');
      expect(contrastRatio(vars.accent, SURFACES.light.panel)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      expect(contrastRatio(vars.accent, SURFACES.light.panelRaised)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    });
  }

  it('leaves the dark-theme accent exactly as the user chose it', () => {
    for (const preset of ACCENT_PRESETS.filter((entry) => entry.value !== GRAPHITE_ACCENT)) {
      expect(accentVarsFor(preset.value, 'dark').accent).toBe(preset.value);
    }
  });

  it('puts the better-reading ink on every accent fill', () => {
    for (const theme of THEMES) {
      for (const preset of ACCENT_PRESETS) {
        const vars = accentVarsFor(preset.value, theme);
        // 3:1 is the glyph floor (a check mark, a switch knob); presets are not label fills.
        expect(contrastRatio(vars.onAccent, vars.accent), preset.name + ' on ' + theme)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    }
  });

  it('rescues a near-black custom hue on the dark theme', () => {
    // The custom picker accepts any hex, including hues that derive a ring far
    // below the floor (#101015 lands at 1.2:1 before clamping).
    const vars = accentVarsFor('#101015', 'dark');
    expect(contrastRatio(vars.accentHover, SURFACES.dark.panel)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
  });

  it('rescues a near-white custom hue on the light theme', () => {
    const vars = accentVarsFor('#fafafa', 'light');
    expect(contrastRatio(vars.accent, SURFACES.light.panel)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    expect(contrastRatio(vars.accentHover, SURFACES.light.panel)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
  });

  it('keeps the muted tint pale on light and deep on dark', () => {
    const light = accentVarsFor('#3b82f6', 'light');
    const dark = accentVarsFor('#3b82f6', 'dark');
    expect(relativeLuminance(light.accentMuted)).toBeGreaterThan(relativeLuminance(dark.accentMuted));
  });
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
