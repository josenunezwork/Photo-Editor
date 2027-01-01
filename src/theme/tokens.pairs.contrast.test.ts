import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

import { NON_TEXT_CONTRAST_FLOOR, TEXT_CONTRAST_FLOOR, contrastRatio } from '@/lib/platform/appearance';

/*
 * Every ink the chrome writes words in, on every surface it is used on, in both themes, computed from tokens.css. Translucent
 * fills are composited over the panel they sit on, which is where quiet text used to fall short: a hex-to-hex check
 * passes `--text-muted` on the panel and never sees the placeholder on a hovered field. A failure names the pair; fix
 * the token, not the list.
 */

type Rgba = [number, number, number, number];
type Theme = ReadonlyMap<string, string>;

const root = postcss.parse(readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8'));

function tokens(...selectors: string[]): Theme {
  const values = new Map<string, string>();
  for (const selector of selectors) {
    root.each(node => {
      if (node.type === 'rule' && node.selector === selector) node.walkDecls(/^--/, d => { values.set(d.prop.slice(2), d.value); });
    });
  }
  return values;
}

const THEMES = {
  dark: tokens(':root'),
  light: tokens(':root', ":root[data-theme='light']"),
} as const;

function colour(theme: Theme, value: string): Rgba {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (hex) return [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16), 1];
  const rgba = /^rgba\(([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)$/.exec(value);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  const ref = /^var\(--([\w-]+)\)$/.exec(value);
  if (ref) return token(theme, ref[1]!);
  const mix = /^color-mix\(in srgb, (var\(--[\w-]+\)) (\d+)%, (var\(--[\w-]+\)|transparent)\)$/.exec(value);
  if (mix) {
    const first = colour(theme, mix[1]!);
    const share = Number(mix[2]) / 100;
    if (mix[3] === 'transparent') return [first[0], first[1], first[2], share];
    const second = colour(theme, mix[3]!);
    return first.map((channel, at) => channel * share + second[at]! * (1 - share)) as Rgba;
  }
  throw new Error('cannot read the colour ' + value);
}

function token(theme: Theme, name: string): Rgba {
  const value = theme.get(name);
  if (value === undefined) throw new Error('tokens.css has no --' + name);
  return colour(theme, value);
}

function over(top: Rgba, below: Rgba): Rgba {
  const mix = (at: 0 | 1 | 2) => top[at] * top[3] + below[at] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

const hex = (c: Rgba) => '#' + c.slice(0, 3).map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');

/** A surface is an opaque token, or `fill / host`: a translucent fill painted on a panel. */
function surface(theme: Theme, name: string): Rgba {
  const [top, host] = name.split(' / ');
  return host === undefined ? token(theme, top!) : over(token(theme, top!), token(theme, host));
}

function ratio(theme: Theme, ink: string, on: string): number {
  const below = surface(theme, on);
  return contrastRatio(hex(over(token(theme, ink), below)), hex(below));
}

/** Names each pair under its floor with the ratio it measured, so one run lists them all. */
function shortfalls(theme: Theme, inks: readonly string[], surfaces: readonly string[], floor: number): string[] {
  return inks.flatMap(ink => surfaces.flatMap(on => {
    const measured = ratio(theme, ink, on);
    return measured >= floor ? [] : [`--${ink} on ${on} is ${measured.toFixed(2)}:1, needs ${floor}:1`];
  }));
}

const PANELS = ['bg-app', 'bg-panel', 'bg-panel-raised', 'bg-elevated', 'bg-dialog-footer'] as const;
const SURFACES = [...PANELS, 'bg-input', 'bg-inset', 'bg-hover'] as const;
const STATE_WASHES = ['accent-surface', 'danger-surface', 'success-surface', 'warn-surface', 'ask-muted'] as const;
const on = (fill: string, hosts: readonly string[] = PANELS) => hosts.map(host => `${fill} / ${host}`);
const FIELDS = [...on('field-fill'), ...on('control-fill-hover')];

for (const [name, theme] of Object.entries(THEMES)) {
  describe(`${name} theme: text at 4.5:1`, () => {
    const text = (inks: readonly string[], surfaces: readonly string[]) =>
      expect(shortfalls(theme, inks, surfaces, TEXT_CONTRAST_FLOOR)).toEqual([]);

    it('primary text on every surface, wash and button fill', () => {
      text(['text-primary'], [...SURFACES, ...STATE_WASHES, 'bg-active', 'accent-muted', 'accent-surface-strong',
        'danger-surface-strong', ...FIELDS, ...on('button-fill'), ...on('button-fill-hover')]);
    });

    it('secondary text and muted captions on every surface, state wash and pressed row', () => {
      text(['text-secondary', 'text-muted'], [...SURFACES, ...STATE_WASHES, 'bg-active', 'accent-surface-strong']);
    });

    it('placeholders, which are muted text on a field at rest and hovered', () => {
      text(['text-muted', 'text-secondary'], FIELDS);
    });

    it('quiet words on the resting button fill: an empty Select, a hovered chip', () => {
      text(['text-secondary', 'text-muted'], on('button-fill'));
    });

    it('error words on panels, fields and the red wash', () => {
      text(['ai-error-raised'], [...SURFACES, 'danger-surface', ...on('field-fill', ['bg-app', 'bg-panel', 'bg-elevated'])]);
    });

    it('state words on panels and on their own wash', () => {
      text(['success', 'warn'], [...SURFACES]);
      text(['success'], ['success-surface']);
      text(['warn'], ['warn-surface']);
      text(['ask'], ['bg-app', 'bg-panel', 'bg-elevated', 'ask-muted']);
    });

    it('accent words, and labels on solid fills', () => {
      text(['accent', 'accent-hover'], [...SURFACES, 'accent-surface', 'accent-surface-strong', 'accent-muted']);
      text(['on-accent'], ['accent', 'accent-hover']);
      text(['on-action'], ['action', 'action-hover']);
      text(['on-ask-action'], ['ask-action', 'ask-action-hover']);
    });

    it('the selected segment of a segmented control', () => {
      text(['text-primary'], ['segment-thumb']);
    });

    it('the other segments, resting and hovered on their track', () => {
      text(['text-primary', 'text-secondary'], FIELDS);
    });

    it('messages over the canvas, and ruler numbers', () => {
      text(['text-on-canvas', 'text-on-canvas-strong', 'text-primary', 'text-secondary'], ['bg-canvas']);
      expect(shortfalls(theme, ['ask', 'mark-on-canvas'], ['bg-canvas'], NON_TEXT_CONTRAST_FLOOR)).toEqual([]);
      text(['ruler-ink'], ['bg-app']);
    });

    it('disabled words: dimmer than quiet text, still readable', () => {
      const flat = on('button-disabled-fill');
      expect(shortfalls(theme, ['button-disabled-text'], [...flat, ...PANELS], NON_TEXT_CONTRAST_FLOOR)).toEqual([]);
      for (const at of flat) expect(ratio(theme, 'button-disabled-text', at), at).toBeLessThan(ratio(theme, 'text-muted', at));
    });
  });
}
