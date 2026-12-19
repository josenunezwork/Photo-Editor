import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

import {
  ACCENT_PRESETS,
  NON_TEXT_CONTRAST_FLOOR,
  TEXT_CONTRAST_FLOOR,
  accentVarsFor,
  contrastRatio,
  type ResolvedThemeMode,
} from '@/lib/platform/appearance';

import {
  CARRIES_PROSE,
  ELEVATED_SURFACES,
  TEXT_TOKENS,
} from './proseAdmission';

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
    it('keeps action labels at AA on the ' + theme + ' theme', () => {
      // The graphite action is light on the dark theme, so its label is --on-action; danger keeps white.
      for (const name of ['action', 'action-hover']) {
        expect(contrastRatio(tokenValue(SELECTOR[theme], 'on-action'), tokenValue(SELECTOR[theme], name)), name)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
      for (const name of ['danger-action', 'danger-action-hover']) {
        expect(contrastRatio('#ffffff', tokenValue(SELECTOR[theme], name)), name)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    });

    it('keeps the graphite accent legible as a fill, a mark and a focus ring on the ' + theme + ' theme', () => {
      const value = (name: string) => tokenValue(SELECTOR[theme], name);
      for (const fill of ['accent', 'accent-hover']) {
        expect(contrastRatio(value('on-accent'), value(fill)), 'on-accent on ' + fill)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
      for (const host of ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-hover', 'bg-active', 'bg-elevated', 'bg-input']) {
        expect(contrastRatio(value('accent'), value(host)), 'accent fill on ' + host)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(value('accent-hover'), value(host)), 'focus ring on ' + host)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
        expect(contrastRatio(value('action-border'), value(host)), 'action halo on ' + host)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
      expect(contrastRatio(value('accent-hover'), value('accent-muted')), 'focus ring on the selected wash')
        .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      // On a solid ink fill the ring would vanish, so index.css draws a --bg-input keyline inside it instead.
      for (const fill of ['accent', 'action', 'action-hover']) {
        expect(contrastRatio(value('bg-input'), value(fill)), 'focus keyline on ' + fill)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    });

    it('keeps increased-contrast boundaries and graph data distinct from inputs on the ' + theme + ' theme', () => {
      const input = tokenValue(SELECTOR[theme], 'bg-input');
      const control = tokenValue(SELECTOR[theme], 'border-control');
      for (const host of ['bg-input', 'bg-panel', 'bg-panel-raised', 'bg-hover', 'bg-active']) {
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
    // A token that clears one preset can still fail another; only primary is safe across all.
    const secondary = ACCENT_PRESETS.map((preset) =>
      contrastRatio(tokenValue(SELECTOR.dark, 'text-secondary'), accentVarsFor(preset.value, 'dark').accentMuted),
    );
    const muted = ACCENT_PRESETS.map((preset) =>
      contrastRatio(tokenValue(SELECTOR.dark, 'text-muted'), accentVarsFor(preset.value, 'dark').accentMuted),
    );

    expect(Math.min(...secondary)).toBeLessThan(TEXT_CONTRAST_FLOOR);
    expect(Math.min(...muted)).toBeLessThan(TEXT_CONTRAST_FLOOR);
  });

  it('measures the stylesheet accent wash the app boots on before a preset applies', () => {
    // The muted reading is why a dense control may not spell
    // a sentence in `text-muted` on a selected row.
    const wash = tokenValue(SELECTOR.dark, 'accent-muted');

    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-primary'), wash)).toBeGreaterThanOrEqual(
      TEXT_CONTRAST_FLOOR,
    );
    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-secondary'), wash)).toBeLessThan(
      TEXT_CONTRAST_FLOOR,
    );
    expect(contrastRatio(tokenValue(SELECTOR.dark, 'text-muted'), wash)).toBeLessThan(
      TEXT_CONTRAST_FLOOR,
    );
  });
});


describe('Graphite shared chrome', () => {
  it('keeps all dense text readable on panel, raised, and hover surfaces', () => {
    for (const host of ['bg-panel', 'bg-panel-raised', 'bg-hover']) {
      for (const text of ['text-primary', 'text-secondary', 'text-muted']) {
        expect(contrastRatio(tokenValue(':root', text), tokenValue(':root', host)), text + ' on ' + host)
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    }
  });

  it('keeps material prose readable over even a white photograph', () => {
    const canvas = tokenValue(':root', 'bg-canvas');
    const brightestMaterial = '#' + [1, 3, 5].map((i) =>
      Math.round(parseInt(canvas.slice(i, i + 2), 16) * 0.85 + 255 * 0.15)
        .toString(16).padStart(2, '0'),
    ).join('');
    for (const text of ['text-primary', 'text-secondary', 'text-muted']) {
      expect(contrastRatio(tokenValue(':root', text), brightestMaterial), text)
        .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    }
    for (const glyph of ['accent', 'danger', 'success-border', 'border-control']) {
      expect(contrastRatio(tokenValue(':root', glyph), brightestMaterial), glyph)
        .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    }
  });

  it('keeps the default accent and WebGL backdrop in sync with the shipped stylesheet', async () => {
    const { DEFAULT_ACCENT, canvasBackdropRgb } = await import('@/lib/platform/appearance');
    for (const theme of THEMES) {
      const vars = accentVarsFor(DEFAULT_ACCENT, theme);
      expect(vars.accent, theme).toBe(tokenValue(SELECTOR[theme], 'accent'));
      expect(vars.accentHover, theme).toBe(tokenValue(SELECTOR[theme], 'accent-hover'));
      expect(vars.accentMuted, theme).toBe(tokenValue(SELECTOR[theme], 'accent-muted'));
      expect(vars.onAccent, theme).toBe(tokenValue(SELECTOR[theme], 'on-accent'));
    }
    const hex = '#' + canvasBackdropRgb('dark').map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
    expect(hex).toBe(tokenValue(':root', 'bg-canvas'));
  });
});


describe('complete light appearance', () => {
  it('keeps light crop and transform outlines visible on white and black photographs', () => {
    const ink = tokenValue(SELECTOR.light, 'canvas-ink');
    for (const photo of ['#ffffff', '#000000']) {
      expect(contrastRatio(ink, photo)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    }
  });

  it('separates inset editor controls from the photo surround without changing dark fills', () => {
    expect(tokenValue(SELECTOR.dark, 'bg-inset')).toBe(tokenValue(SELECTOR.dark, 'bg-canvas'));
    for (const theme of THEMES) {
      for (const text of ['text-primary', 'text-secondary', 'text-muted']) {
        expect(contrastRatio(tokenValue(SELECTOR[theme], text), tokenValue(SELECTOR[theme], 'bg-inset')),
          theme + ' ' + text + ' on inset controls').toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    }
  });

  it('keeps preview messages readable on the dark surround in both appearances', () => {
    for (const theme of THEMES) {
      expect(contrastRatio(tokenValue(SELECTOR[theme], 'text-on-canvas'), tokenValue(SELECTOR[theme], 'bg-canvas')))
        .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
    }
  });

  it('overrides every colour role rather than inheriting dark fills', () => {
    const colourNames = [...tokenBlock(':root').matchAll(/--([\w-]+):\s*(?:#|rgba?\(|color-mix|var\(--bg)/g)].map(match => match[1]);
    for (const name of colourNames) {
      expect(tokenBlock(SELECTOR.light), name).toContain('--' + name + ':');
    }
  });

  it('keeps light chrome neutrally grey and the photo surround darker than chrome', async () => {
    for (const role of ['bg-canvas', 'bg-app', 'bg-panel', 'bg-panel-raised', 'bg-input', 'bg-hover', 'bg-active', 'border', 'border-strong', 'border-control', 'text-primary', 'text-secondary', 'text-muted', 'ruler-ink']) {
      const hex = tokenValue(SELECTOR.light, role);
      expect(hex.slice(1, 3), role).toBe(hex.slice(3, 5));
      expect(hex.slice(3, 5), role).toBe(hex.slice(5, 7));
    }
    const { canvasBackdropRgb, relativeLuminance } = await import('@/lib/platform/appearance');
    expect(relativeLuminance(tokenValue(SELECTOR.light, 'bg-canvas'))).toBeLessThan(0.1);
    expect('#' + canvasBackdropRgb('light').map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join(''))
      .toBe(tokenValue(SELECTOR.light, 'bg-canvas'));
  });

  for (const theme of THEMES) {
    it('keeps Ask labels and light/dark chrome text at AA in ' + theme, () => {
      const selector = SELECTOR[theme];
      for (const action of ['ask-action', 'ask-action-hover']) {
        expect(contrastRatio(tokenValue(selector, 'on-ask-action'), tokenValue(selector, action)))
          .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
      for (const host of ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-input', 'bg-hover']) {
        for (const text of ['text-primary', 'text-secondary', 'text-muted']) {
          expect(contrastRatio(tokenValue(selector, text), tokenValue(selector, host)), text + ' on ' + host)
            .toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
        }
      }
      for (const host of ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-input', 'bg-hover', 'bg-active']) {
        expect(contrastRatio(tokenValue(selector, 'border-control'), tokenValue(selector, host)))
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    });
  }
});


describe('buttons on panels lift rather than sink', () => {
  // A button on a dark panel used to share the inset field fill, so a dialog's
  // secondary actions read as rows of holes and matched the text fields. The
  // lifted pair is judged on the ADR 0112 fill floor against the panel, and its
  // labels on the prose floor. Fields keep the inset; see docs/adr/0215-buttons-on-panels-lift-fields-stay-inset.md.
  const CONTROL_FILL_FLOOR = 1.3;
  const fill = () => tokenValue(':root', 'control-button-fill-on-panel');
  const hover = () => tokenValue(':root', 'control-button-hover-on-panel');

  it('separates the lifted fill and its hover from the panel at the fill floor', () => {
    const panel = tokenValue(':root', 'bg-panel');
    expect(contrastRatio(fill(), panel)).toBeGreaterThanOrEqual(CONTROL_FILL_FLOOR);
    expect(contrastRatio(hover(), panel)).toBeGreaterThanOrEqual(CONTROL_FILL_FLOOR);
    expect(hover()).not.toBe(fill());
  });

  it('lifts above the panel while fields stay below it', async () => {
    const { relativeLuminance } = await import('@/lib/platform/appearance');
    const panel = relativeLuminance(tokenValue(':root', 'bg-panel'));
    expect(relativeLuminance(fill())).toBeGreaterThan(panel);
    expect(relativeLuminance(hover())).toBeGreaterThan(relativeLuminance(fill()));
    expect(relativeLuminance(tokenValue(':root', 'bg-input'))).toBeLessThan(panel);
  });

  it('keeps button labels at AA on the lifted fill', () => {
    for (const text of ['text-primary', 'text-secondary', 'text-muted']) {
      expect(contrastRatio(tokenValue(':root', text), fill()), text + ' at rest').toBeGreaterThanOrEqual(
        TEXT_CONTRAST_FLOOR,
      );
    }
    // Hover lifts quiet labels to primary (index.css), so only primary is judged on the hover fill.
    expect(contrastRatio(tokenValue(':root', 'text-primary'), hover())).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
  });

  it('gives the lift to panel buttons only, never to fields or nested scopes', () => {
    const styles = postcss.parse(readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8'));
    const scopes = new Map<string, string>();
    styles.walkDecls('--control-button-fill', (declaration) => {
      if (declaration.parent?.type === 'rule') scopes.set((declaration.parent as postcss.Rule).selector, declaration.value);
    });
    const lifted = [...scopes].filter(([, value]) => value === 'var(--control-button-fill-on-panel)');
    expect(lifted).toHaveLength(1);
    expect(lifted[0][0]).toContain('.bg-panel');
    expect(lifted[0][0]).not.toContain('.bg-panel-raised');
    // Every other scope that retunes --control-fill drops the lift for its descendants.
    for (const scope of ['.bg-panel-raised', '.bg-input:not', '.graphite-top.graphite-top', '.control-track {']) {
      expect([...scopes].some(([selector, value]) => (selector + ' {').includes(scope) && value === 'initial'), scope)
        .toBe(true);
    }
    // Only buttons read the lifted fill; fields and comboboxes keep the inset.
    const readers: string[] = [];
    styles.walkDecls('--control-surface', (declaration) => {
      if (declaration.parent?.type === 'rule') readers.push((declaration.parent as postcss.Rule).selector);
    });
    expect(readers).toHaveLength(1);
    expect(readers[0]).toMatch(/ button:not\(/);
    expect(readers[0]).toContain("[role='combobox']");
  });
});

describe('--ask-glow', () => {
  it('is the Ask coral at 22% alpha in both appearances', () => {
    for (const theme of THEMES) {
      const value = /--ask-glow:\s*([^;]+);/.exec(tokenBlock(SELECTOR[theme]))?.[1]?.trim();
      expect(value, theme).toBe('rgba(255, 122, 80, 0.22)');
      expect(tokenValue(SELECTOR[theme], 'ask-action'), theme).toBe('#ff7a50');
    }
  });
});
