import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import * as styles from './buttonStyles';
import { choiceCard } from './choiceCard';

const tokens = readFileSync(new URL('../../theme/tokens.css', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');

type Rgb = [number, number, number];

/** One theme's declarations; the light block inherits what it does not override. */
function theme(light: boolean): Map<string, string> {
  const values = new Map<string, string>();
  const blocks = [...tokens.matchAll(/^:root(\[data-theme='light'\])?\s*\{([^}]+)\}/gm)];
  for (const block of blocks) {
    if (block[1] && !light) continue;
    for (const match of block[2]!.matchAll(/--([\w-]+):\s*([^;]+);/g)) values.set(match[1]!, match[2]!.trim());
  }
  return values;
}

const hex = (value: string): Rgb => [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16)) as Rgb;

/** A translucent black or white token painted on an opaque surface. */
function over(token: string, surface: Rgb): Rgb {
  const parts = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(token);
  if (!parts) throw new Error(`not an rgba token: ${token}`);
  const alpha = Number(parts[4]);
  return surface.map((channel, at) => Number(parts[at + 1]) * alpha + channel * (1 - alpha)) as Rgb;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(channel => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Resolve a colour token (`#rrggbb`, `var(--...)`, or `color-mix(in srgb, ...)`) within one theme. */
function resolveColor(key: string, value: Map<string, string>, seen = new Set<string>()): Rgb {
  if (seen.has(key)) throw new Error(`cyclic token ${key}`);
  seen.add(key);
  const raw = value.get(key);
  if (!raw) throw new Error(`missing token ${key}`);
  if (/^#[0-9a-f]{6}$/i.test(raw)) return hex(raw);
  const ref = /^var\(--([\w-]+)\)$/.exec(raw);
  if (ref) return resolveColor(ref[1]!, value, seen);
  const mix = /^color-mix\(in srgb,\s*var\(--([\w-]+)\)\s*([\d.]+)%,\s*var\(--([\w-]+)\)\)$/.exec(raw);
  if (mix) {
    const a = resolveColor(mix[1]!, value, seen);
    const weight = Number(mix[2]) / 100;
    const b = resolveColor(mix[3]!, value, seen);
    return a.map((channel, at) => channel * weight + b[at]! * (1 - weight)) as Rgb;
  }
  throw new Error(`unsupported color token ${key}: ${raw}`);
}

const SURFACES = ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-input', 'bg-elevated'] as const;
const DANGER_GHOST_SURFACES = ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-elevated', 'danger-surface'] as const;
const recipes = Object.entries(styles).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0].startsWith('BUTTON_'));

describe('the button system', () => {
  it('gives every recipe the state class, a keyboard ring and the press dip, with no class twice', () => {
    expect(recipes.length).toBeGreaterThanOrEqual(16);
    for (const [name, recipe] of recipes) {
      const classes = recipe.split(' ');
      expect(new Set(classes).size, name).toBe(classes.length);
      expect(classes, name).toContain('btn');
      expect(classes, name).toContain('mo-press');
      expect(classes.some(token => token === 'focus-ring' || token === 'focus-ring-danger'), name).toBe(true);
      // Segments are regular weight: four in a row must fit a panel, and the thumb, not the weight, marks the choice.
      expect(classes.includes('font-medium'), name).toBe(name !== 'BUTTON_SEGMENT');
      expect(classes.some(token => ['rounded', 'rounded-full', 'rounded-inner', 'rounded-[6px]'].includes(token)), name).toBe(true);
    }
  });

  it('leaves pressed, disabled and busy to `.btn`, so no recipe can drift from the others', () => {
    for (const [name, recipe] of recipes) expect(recipe, name).not.toMatch(/(?:disabled|active):|cursor-not-allowed|opacity-/);
    expect(css).toContain(":root .btn.btn:active:not(:disabled, [aria-disabled='true']) {");
    expect(css).toContain(":root .btn.btn:is(:disabled, [aria-disabled='true']):not([aria-busy='true'], [data-swap-held]) {");
    expect(css).toContain(":root .btn.btn[aria-busy='true'] {");
  });

  it('answers a press in fill: one step past hover on quiet and ghost buttons, no shadow under a solid one', () => {
    expect(css).toContain('background-color: var(--button-fill-pressed);');
    expect(css).toContain(":root .btn.btn-solid:active:not(:focus-visible, :disabled, [aria-disabled='true']) {");
  });

  it('marks an on toggle with the strong wash and nothing else, so its width and weight hold still', () => {
    for (const name of ['BUTTON_TOGGLE', 'BUTTON_ICON_TOGGLE', 'BUTTON_CHIP_TOGGLE'] as const) {
      expect(styles[name].split(' ').filter(token => token.startsWith('aria-pressed:')), name).toEqual(['aria-pressed:bg-accent-surface-strong', 'aria-pressed:text-primary']);
    }
  });

  it('answers the pointer on a thing that is already on: toggles, chosen segments and chosen cards', () => {
    expect(css).toMatch(/\[class\*='bg-accent-surface-strong'\]\[aria-pressed='true'\]:hover[^{]*\{\s*background-color: var\(--accent-surface-strong-hover\);/);
    expect(css).toMatch(/\.control-segmented:has\([^{]*:hover\) \{\s*--segment-thumb: var\(--segment-thumb-hover\);/);
    expect(choiceCard(true)).toContain('hover:bg-accent-surface-hover active:bg-accent-surface-strong');
    for (const light of [false, true]) {
      const value = theme(light);
      const mix = (key: string) => resolveColor(key, value);
      const ink = hex(value.get('text-primary')!);
      for (const [rest, hover, pressed] of [['accent-surface-strong', 'accent-surface-strong-hover', 'accent-surface-strong-pressed'], ['accent-surface', 'accent-surface-hover', 'accent-surface-strong']] as const) {
        expect(contrast(mix(hover), mix(rest)), `${hover} step`).toBeGreaterThan(1.08);
        expect(contrast(mix(pressed), mix(hover)), `${pressed} step`).toBeGreaterThan(1.08);
        expect(contrast(ink, mix(pressed)), `${pressed} label`).toBeGreaterThanOrEqual(4.5);
      }
      for (const thumb of ['segment-thumb-hover', 'segment-thumb-pressed']) expect(contrast(ink, mix(thumb)), thumb).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps white and ink labels at 4.5:1 where the sheen is brightest', () => {
    for (const light of [false, true]) {
      const value = theme(light);
      for (const [fill, label, sheen] of [['action', value.get('on-action')!, 'button-solid-sheen'], ['action-hover', value.get('on-action')!, 'button-solid-sheen'], ['ask-action', value.get('on-ask-action')!, 'button-solid-sheen'], ['ask-action-hover', value.get('on-ask-action')!, 'button-solid-sheen']] as const) {
        expect(contrast(hex(label), over(value.get(sheen)!, hex(value.get(fill)!))), fill).toBeGreaterThanOrEqual(4.5);
      }
      for (const fill of ['danger-action', 'danger-action-hover']) expect(contrast(hex('#ffffff'), over('rgba(255, 255, 255, 0.05)', hex(value.get(fill)!))), fill).toBeGreaterThanOrEqual(4.5);
    }
    expect(css).toMatch(/\.btn-danger \{[^}]*--button-solid-sheen: rgba\(255, 255, 255, 0\.05\);/);
  });

  it('draws the chosen segment from its attribute, on the thumb the primitive uses', () => {
    expect(styles.BUTTON_SEGMENT).toContain('btn-segment');
    expect(styles.BUTTON_SEGMENT).not.toContain('aria-pressed:');
    expect(css).toMatch(/\.btn-segment:is\(\[aria-pressed='true'\][^{]*\{\s*background-color: var\(--segment-thumb\);/);
  });

  it('fixes two desktop heights', () => {
    for (const name of ['BUTTON_PRIMARY', 'BUTTON_ASK', 'BUTTON_SECONDARY', 'BUTTON_GHOST', 'BUTTON_DANGER', 'BUTTON_SELECT'] as const) {
      expect(styles[name].split(' '), name).toEqual(expect.arrayContaining(['min-h-7', 'text-[12px]']));
    }
    for (const name of ['BUTTON_PRIMARY_LARGE', 'BUTTON_SECONDARY_LARGE', 'BUTTON_GHOST_LARGE'] as const) {
      expect(styles[name].split(' '), name).toEqual(expect.arrayContaining(['min-h-8', 'text-[13px]']));
    }
  });

  it('puts primary text on the quiet fill: secondary text fails 4.5:1 on the hover fill', () => {
    expect(styles.BUTTON_FILL.secondary.split(' ')).toContain('text-primary');
    expect(styles.BUTTON_FILL.secondary).not.toContain('border-control');
  });

  for (const light of [false, true]) {
    const name = light ? 'light' : 'dark';
    const value = theme(light);
    const token = (key: string): string => {
      const found = value.get(key);
      if (!found) throw new Error(`missing token ${key}`);
      return found;
    };

    it(`${name}: the quiet fill clears the 1.30:1 floor on every surface and carries primary text at 4.5:1, hover included`, () => {
      for (const surface of SURFACES) {
        const host = hex(token(surface));
        const fill = over(token('button-fill'), host);
        const hover = over(token('button-fill-hover'), host);
        const pressed = over(token('button-fill-pressed'), host);
        expect(contrast(fill, host), `${surface} fill`).toBeGreaterThanOrEqual(1.3);
        expect(contrast(hover, fill), `${surface} hover step`).toBeGreaterThan(1.1);
        expect(contrast(hex(token('text-primary')), fill), `${surface} label`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(hex(token('text-primary')), hover), `${surface} hover label`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(pressed, hover), `${surface} pressed step`).toBeGreaterThan(1.08);
        expect(contrast(hex(token('text-primary')), pressed), `${surface} pressed label`).toBeGreaterThanOrEqual(4.5);
        // A ghost's secondary label sits on the bare surface at rest and turns primary on the hover fill.
        expect(contrast(hex(token('text-secondary')), host), `${surface} ghost label`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${name}: a refused button is flat and dim, yet its words stay readable (3:1 or more)`, () => {
      for (const surface of SURFACES) {
        const host = hex(token(surface));
        const fill = over(token('button-disabled-fill'), host);
        const words = contrast(hex(token('button-disabled-text')), fill);
        expect(contrast(fill, host), `${surface} disabled fill`).toBeLessThan(contrast(over(token('button-fill'), host), host));
        expect(words, `${surface} disabled words`).toBeGreaterThanOrEqual(3);
        expect(words, `${surface} disabled words`).toBeLessThan(contrast(hex(token('text-secondary')), host));
      }
    });

    it(`${name}: BUTTON_DANGER_GHOST's label token clears 4.5:1 on every host surface including danger-surface`, () => {
      const labelClass = styles.BUTTON_DANGER_GHOST.split(' ').find(cls => cls.startsWith('text-') && !cls.startsWith('text-['));
      expect(labelClass).toBe('text-ai-error-raised');
      const label = resolveColor(labelClass!.slice('text-'.length), value);
      for (const surface of DANGER_GHOST_SURFACES) {
        expect(contrast(label, resolveColor(surface, value)), `${surface} danger-ghost label`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${name}: solid actions carry their labels at 4.5:1, and the increased-contrast outline clears 3:1 on the quiet fill`, () => {
      expect(contrast(hex(token('on-action')), hex(token('action')))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(token('on-action')), hex(token('action-hover')))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(token('on-ask-action')), hex(token('ask-action')))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex('#ffffff'), hex(token('danger-action')))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex('#ffffff'), hex(token('danger-action-hover')))).toBeGreaterThanOrEqual(4.5);
      for (const surface of SURFACES) {
        const host = hex(token(surface));
        expect(contrast(hex(token('action')), host), `${surface} ink fill`).toBeGreaterThanOrEqual(3);
        expect(contrast(hex(token('border-control')), host), `${surface} outline`).toBeGreaterThanOrEqual(3);
      }
    });
  }

  it('light: the coral action is edged in the Ask ink, which clears 3:1 on every light surface', () => {
    const value = theme(true);
    expect(styles.BUTTON_FILL.ask.split(' ')).toContain('border-ask');
    for (const surface of SURFACES) expect(contrast(hex(value.get('ask')!), hex(value.get(surface)!)), surface).toBeGreaterThanOrEqual(3);
  });
});
