import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ACCENT_PRESETS,
  NON_TEXT_CONTRAST_FLOOR,
  TEXT_CONTRAST_FLOOR,
  accentVarsFor,
  contrastRatio,
  type ResolvedThemeMode,
} from '@/lib/platform/appearance';

/*
 * Contrast floors for the `--success` / `--warn` token families.
 *
 * These tokens exist because the hard-coded palette classes they replace carry
 * one fixed hue across both themes — `text-yellow-100` measures 1.03:1 on the
 * light panel. So the whole point of the pair is that each theme's value is
 * measured against that theme's surfaces, and this file is what keeps that true
 * when someone retunes a hue.
 *
 * Ratios are asserted against the floors, never against exact hexes, so
 * retuning stays possible and regressing below AA does not. Surfaces are read
 * back out of tokens.css for the same reason the sibling accent/danger suite
 * does it: the stylesheet is the only copy that ships.
 */

const TOKENS_CSS = readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8');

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

const SELECTOR: Readonly<Record<ResolvedThemeMode, string>> = {
  dark: ':root',
  light: ":root[data-theme='light']",
};

const THEMES: readonly ResolvedThemeMode[] = ['dark', 'light'];
const STATES = ['success', 'warn'] as const;

/**
 * The surfaces a state card actually sits on. `hover` is included because the
 * agent surface puts these cards inside hoverable rows, and `hover` is the
 * lowest-contrast common backdrop on the dark theme.
 */
function surfacesFor(theme: ResolvedThemeMode) {
  const selector = SELECTOR[theme];
  return {
    app: tokenValue(selector, 'bg-app'),
    hover: tokenValue(selector, 'bg-hover'),
    panel: tokenValue(selector, 'bg-panel'),
    panelRaised: tokenValue(selector, 'bg-panel-raised'),
  };
}

describe('--success / --warn state hues', () => {
  for (const theme of THEMES) {
    const surfaces = surfacesFor(theme);

    for (const state of STATES) {
      it('--' + state + ' clears the text floor on every ' + theme + ' surface', () => {
        // Floored at 4.5 rather than 3, unlike --accent and --danger. Those two
        // are pinned by other duties (--accent is the fill under white button
        // labels; --danger likewise), so they can only ever be a border or a
        // glyph. --success and --warn have no such constraint, so they are
        // chosen strictly enough that a short label in them is still legible.
        const hue = tokenValue(SELECTOR[theme], state);

        for (const [name, surface] of Object.entries(surfaces)) {
          expect(contrastRatio(hue, surface), state + ' on ' + name).toBeGreaterThanOrEqual(
            TEXT_CONTRAST_FLOOR,
          );
        }
      });

      it('--' + state + ' stays legible on its own ' + theme + ' wash', () => {
        const hue = tokenValue(SELECTOR[theme], state);
        const wash = tokenValue(SELECTOR[theme], state + '-surface');
        expect(contrastRatio(hue, wash)).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      });

      it('--' + state + '-border frames its ' + theme + ' wash at the non-text floor', () => {
        // 1.4.11: the frame is what separates the card from the panel, so it is
        // judged against both the panel behind it and the wash inside it.
        const border = tokenValue(SELECTOR[theme], state + '-border');
        const wash = tokenValue(SELECTOR[theme], state + '-surface');
        expect(contrastRatio(border, wash)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(border, surfaces.panel)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(border, surfaces.panelRaised)).toBeGreaterThanOrEqual(
          NON_TEXT_CONTRAST_FLOOR,
        );
      });

      it('--' + state + '-surface carries prose on the ' + theme + ' theme', () => {
        // The wash replaces `bg-yellow-400/10`, whose companion `text-yellow-100`
        // was the light-theme defect. Both text tokens a card may use are pinned
        // here; `text-muted` is deliberately absent because it measures 3.77
        // (warn) / 3.94 (success) on the dark washes and is NOT admissible.
        const wash = tokenValue(SELECTOR[theme], state + '-surface');
        expect(contrastRatio(tokenValue(SELECTOR[theme], 'text-primary'), wash))
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(tokenValue(SELECTOR[theme], 'text-secondary'), wash))
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      });
    }
  }

  for (const state of STATES) {
    it('--' + state + ' is theme-aware rather than one fixed hue', () => {
      // The failure mode this whole family was added to remove: a single hue
      // that reads on one theme and vanishes on the other.
      expect(tokenValue(SELECTOR.light, state)).not.toBe(tokenValue(SELECTOR.dark, state));
      expect(tokenValue(SELECTOR.light, state + '-surface'))
        .not.toBe(tokenValue(SELECTOR.dark, state + '-surface'));
    });
  }

  it('keeps success and warn distinguishable from danger on both themes', () => {
    for (const theme of THEMES) {
      const danger = tokenValue(SELECTOR[theme], 'danger');
      expect(tokenValue(SELECTOR[theme], 'warn')).not.toBe(danger);
      expect(tokenValue(SELECTOR[theme], 'success')).not.toBe(danger);
    }
  });
});

describe('action, field, and graph roles', () => {
  for (const theme of THEMES) {
    it('keeps white action labels at AA on the ' + theme + ' theme', () => {
      for (const name of ['action', 'action-hover', 'danger-action', 'danger-action-hover']) {
        expect(contrastRatio('#ffffff', tokenValue(SELECTOR[theme], name)), name)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    });

    it('keeps control boundaries and graph data distinct from inputs on the ' + theme + ' theme', () => {
      const input = tokenValue(SELECTOR[theme], 'bg-input');
      const control = tokenValue(SELECTOR[theme], 'border-control');
      for (const host of ['bg-input', 'bg-panel', 'bg-panel-raised', 'bg-hover']) {
        expect(contrastRatio(control, tokenValue(SELECTOR[theme], host)), 'border-control on ' + host)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
      for (const name of ['graph-guide', 'graph-neutral', 'graph-red', 'graph-green', 'graph-blue']) {
        expect(contrastRatio(tokenValue(SELECTOR[theme], name), input), name).toBeGreaterThanOrEqual(
          NON_TEXT_CONTRAST_FLOOR,
        );
      }
    });

    it('keeps the inset action boundary distinct from dense chrome on the ' + theme + ' theme', () => {
      const actionBorder = tokenValue(SELECTOR[theme], 'action-border');
      for (const host of ['bg-panel', 'bg-panel-raised', 'bg-hover']) {
        expect(contrastRatio(actionBorder, tokenValue(SELECTOR[theme], host)), 'action-border on ' + host)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    });
  }
});

/*
 * Which text token may carry a SENTENCE on the ELEVATED surfaces.
 *
 * The wash table above covers the flat surfaces. `text-muted` clears AA on those
 * and was then reused, unmeasured, on the raised and state-washed ones — where a
 * dropdown's shortcut chord sat at 4.27 at rest and 3.91 on the very row a
 * keyboard user reads it from.
 *
 * Two-sided on purpose: it records where each token is admissible AND where it
 * is not, so retuning a surface stays possible but cannot quietly change which
 * token a dense control may use. A retune that lifts a token over the floor
 * updates this table in the same commit, which is the review it exists to force.
 *
 * Ratios measured 2026-09-13 and recorded beside each row.
 */
const ELEVATED_SURFACES = ['bg-panel-raised', 'bg-hover', 'bg-active'] as const;
const TEXT_TOKENS = ['text-primary', 'text-secondary', 'text-muted'] as const;

type ElevatedSurface = (typeof ELEVATED_SURFACES)[number];
type TextToken = (typeof TEXT_TOKENS)[number];

const CARRIES_PROSE: Readonly<
  Record<ResolvedThemeMode, Readonly<Record<ElevatedSurface, Readonly<Record<TextToken, boolean>>>>>
> = {
  dark: {
    // 11.45 / 5.59 / 4.27 — every dropdown menu renders here.
    'bg-panel-raised': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
    // 10.47 / 5.11 / 3.91 — the keyboard-highlighted row.
    'bg-hover': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
    // 8.28 / 4.04 / 3.09 — selected rows; only text-primary is prose here.
    'bg-active': { 'text-primary': true, 'text-secondary': false, 'text-muted': false },
  },
  light: {
    // 16.29 / 7.14 / 5.50
    'bg-panel-raised': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 13.62 / 5.97 / 4.60
    'bg-hover': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 11.92 / 5.22 / 4.02
    'bg-active': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
  },
};

describe('text tokens on the elevated surfaces', () => {
  for (const theme of THEMES) {
    for (const surface of ELEVATED_SURFACES) {
      for (const token of TEXT_TOKENS) {
        const admissible = CARRIES_PROSE[theme][surface][token];

        it(
          '--' + token + (admissible ? ' carries prose on ' : ' is not prose on ') + theme + ' --' + surface,
          () => {
            const ratio = contrastRatio(
              tokenValue(SELECTOR[theme], token),
              tokenValue(SELECTOR[theme], surface),
            );

            expect(
              ratio >= TEXT_CONTRAST_FLOOR,
              token + ' on ' + surface + ' measured ' + ratio.toFixed(2),
            ).toBe(admissible);
          },
        );
      }
    }
  }
});

describe('text tokens on an accent wash', () => {
  // `--accent-muted` is a fill: a selected menu row, a pressed segmented button,
  // a preset card. It is derived per accent at runtime, so every preset is
  // measured rather than the one hue the stylesheet ships.
  for (const theme of THEMES) {
    it('keeps --text-primary the prose token on every ' + theme + ' accent wash', () => {
      for (const preset of ACCENT_PRESETS) {
        const wash = accentVarsFor(preset.value, theme).accentMuted;
        expect(contrastRatio(tokenValue(SELECTOR[theme], 'text-primary'), wash), preset.name)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    });
  }

  it('proves --text-secondary and --text-muted are not safe on a dark accent wash', () => {
    // Measured 2026-09-13: Amber is the weakest at 2.96 (secondary) / 2.26
    // (muted), and the strongest preset still leaves muted at 3.38.
    const secondary = ACCENT_PRESETS.map((preset) =>
      contrastRatio(tokenValue(SELECTOR.dark, 'text-secondary'), accentVarsFor(preset.value, 'dark').accentMuted),
    );
    const muted = ACCENT_PRESETS.map((preset) =>
      contrastRatio(tokenValue(SELECTOR.dark, 'text-muted'), accentVarsFor(preset.value, 'dark').accentMuted),
    );

    expect(Math.min(...secondary)).toBeLessThan(TEXT_CONTRAST_FLOOR);
    expect(Math.max(...muted)).toBeLessThan(TEXT_CONTRAST_FLOOR);
  });

  it('measures the stylesheet accent wash the app boots on before a preset applies', () => {
    // 7.21 / 3.52 / 2.69. The muted reading is why a dense control may not spell
    // a sentence in `text-muted` on a selected row.
    const wash = tokenValue(SELECTOR.dark, 'accent-muted');

    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-primary'), wash)).toBeGreaterThanOrEqual(
      TEXT_CONTRAST_FLOOR,
    );
    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-secondary'), wash)).toBeLessThan(
      TEXT_CONTRAST_FLOOR,
    );
    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-muted'), wash)).toBeLessThan(
      NON_TEXT_CONTRAST_FLOOR,
    );
  });
});
