import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

import { NON_TEXT_CONTRAST_FLOOR, TEXT_CONTRAST_FLOOR, contrastRatio } from '@/lib/platform/appearance';

/*
 * Every ink the chrome uses, on every surface it is used on, in both themes, computed from tokens.css. Translucent
 * fills are composited over the panel they sit on, which is where quiet text used to fall short: a hex-to-hex check
 * passes `--text-muted` on the panel and never sees the placeholder on a hovered field. A failure names the pair; fix
 * the token, not the list.
 */

type Rgba = [number, number, number, number];
type Theme = ReadonlyMap<string, string>;

const root = postcss.parse(readFileSync(resolve(import.meta.dirname, './tokens.css'), 'utf8'));
const STYLES = postcss.parse(readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8'));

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
      text(['text-on-canvas'], ['bg-canvas']);
      text(['ruler-ink'], ['bg-app']);
    });
  });

  describe(`${name} theme: controls, frames and focus at 3:1`, () => {
    const mark = (inks: readonly string[], surfaces: readonly string[]) =>
      expect(shortfalls(theme, inks, surfaces, NON_TEXT_CONTRAST_FLOOR)).toEqual([]);

    it('the outline of a control with no words inside it, against the panel and its own fill', () => {
      mark(['control-edge'], [...SURFACES, ...FIELDS]);
    });

    it('the white knob on an off switch', () => {
      for (const host of PANELS) {
        const track = hex(surface(theme, `control-edge / ${host}`));
        expect(contrastRatio('#ffffff', track), host).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    });

    it('the keyboard ring, plain and Ask, on every surface and fill it is drawn inside', () => {
      mark(['accent-hover', 'ask-hover'], [...SURFACES, 'segment-thumb', 'bg-active', ...STATE_WASHES, 'accent-muted', ...FIELDS,
        ...on('button-fill'), ...on('button-fill-hover')]);
      mark(['on-ask-action'], ['ask-action']);
      mark(['text-on-canvas'], ['bg-canvas']);
    });

    it('increased-contrast outlines, state frames and icons', () => {
      mark(['border-control'], [...SURFACES, 'bg-active', ...FIELDS.filter(at => !at.endsWith('bg-panel-raised'))]);
      mark(['danger'], [...SURFACES, 'danger-surface']);
      mark(['warn-border'], [...SURFACES, 'warn-surface']);
      mark(['success-border'], [...SURFACES, 'success-surface']);
    });

    it('disabled words: dimmer than quiet text, still readable', () => {
      const flat = on('button-disabled-fill');
      mark(['button-disabled-text'], [...flat, ...PANELS]);
      for (const at of flat) expect(ratio(theme, 'button-disabled-text', at), at).toBeLessThan(ratio(theme, 'text-muted', at));
    });
  });
}

describe('the chosen segment lifts off its track', () => {
  // Light lifts a white plate off a grey track with a shadow, as macOS does; in Dark a shadow cannot show, so the fill does
  // it alone. The raised panel is the lightest dark host, so its track sits closest to the thumb.
  const floor = (name: string, track: string) => (name === 'light' ? 1.05 : track.endsWith('bg-panel-raised') ? 1.25 : 1.5);
  it.each(['dark', 'light'] as const)('%s: lighter than every track it can sit on', name => {
    const theme = THEMES[name];
    const fromBlack = (at: string) => contrastRatio('#000000', hex(surface(theme, at)));
    for (const track of on('field-fill')) {
      expect(fromBlack('segment-thumb'), track).toBeGreaterThan(fromBlack(track));
      expect(ratio(theme, 'segment-thumb', track), track).toBeGreaterThanOrEqual(floor(name, track));
    }
  });
});

describe('light: shapes that used to melt into a white surface', () => {
  const light = THEMES.light;
  const WHITE_HOSTS = ['bg-panel-raised', 'bg-elevated', 'bg-dialog-footer'] as const;

  it('shows the whole length of a slider at 3:1, and its fill against the rest', () => {
    expect(shortfalls(light, ['slider-track'], [...PANELS, 'bg-inset'], NON_TEXT_CONTRAST_FLOOR)).toEqual([]);
    for (const host of PANELS) {
      expect(ratio(light, 'accent', `slider-track / ${host}`), host).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    }
  });

  it('recesses a well that sits on white, and keeps its words readable', () => {
    for (const host of WHITE_HOSTS) expect(ratio(light, 'bg-inset-on-raised', host), host).toBeGreaterThanOrEqual(1.09);
    expect(shortfalls(light, ['text-primary', 'text-secondary', 'text-muted'], ['bg-inset-on-raised'], TEXT_CONTRAST_FLOOR)).toEqual([]);
    expect(shortfalls(light, ['control-edge'], ['bg-inset-on-raised'], NON_TEXT_CONTRAST_FLOOR)).toEqual([]);
  });

  it('tells the chosen row from the page it sits on', () => {
    for (const host of PANELS) expect(ratio(light, 'accent-surface', host), host).toBeGreaterThanOrEqual(1.15);
  });

  it('tells a resting field from its host', () => {
    for (const at of on('field-fill')) expect(contrastRatio(hex(surface(light, at)), hex(token(light, at.split(' / ')[1]!))), at).toBeGreaterThanOrEqual(1.13);
  });

  it('keeps an unavailable menu row or control readable while it fades', () => {
    const [r, g, b] = token(light, 'text-primary');
    const [r2, g2, b2] = token(light, 'text-secondary');
    const share = Number(light.get('dim-opacity'));
    for (const host of PANELS) {
      const below = token(light, host);
      for (const ink of [[r, g, b, share], [r2, g2, b2, share]] as Rgba[]) {
        expect(contrastRatio(hex(over(ink, below)), hex(below)), host).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    }
  });

  it('starts the page in the system theme, with the colours the app then paints', () => {
    const page = readFileSync(resolve(import.meta.dirname, '../../index.html'), 'utf8');
    const early = /@media \(prefers-color-scheme: light\) \{ :root:not\(\[data-theme\]\) body \{ background: (#[\da-f]{6}); \} \}/.exec(page)?.[1];
    expect(early).toBe(light.get('bg-app'));
    const chrome = (scheme: string) => new RegExp(`name="theme-color" content="(#[\\da-f]{6})" media="\\(prefers-color-scheme: ${scheme}\\)"`).exec(page)?.[1];
    expect([chrome('light'), chrome('dark')]).toEqual([light.get('bg-app'), THEMES.dark.get('bg-app')]);
  });
});

describe('the rules that read those tokens', () => {
  const declared = (selector: string, prop: string) => {
    const values: string[] = [];
    STYLES.walkRules(rule => {
      if (rule.selector === selector) rule.each(node => { if (node.type === 'decl' && node.prop === prop) values.push(node.value); });
    });
    return values;
  };

  it('draws unticked boxes, off switches and colour wells with the control edge', () => {
    expect(declared(":where(input[type='checkbox'], input[type='radio'])", 'box-shadow')).toEqual(['inset 0 0 0 1.5px var(--control-edge)']);
    expect(declared(":where(input[type='checkbox'][role='switch'])", 'background-color')).toEqual(['var(--control-edge)']);
    expect(declared(":where(input[type='color'])", 'box-shadow')).toEqual(['inset 0 0 0 1px var(--control-edge)']);
  });

  it('hands a well on a white host the recessed fill, and the white one back inside a grey panel', () => {
    expect(declared(":root[data-theme='light'] :is(.bg-elevated, .bg-panel-raised)", '--bg-inset')).toEqual(['var(--bg-inset-on-raised)']);
    expect(declared(":root[data-theme='light'] :is(.bg-panel, .bg-app)", '--bg-inset')).toEqual(['var(--bg-input)']);
  });

  it('steps a raised card down on a white dialog, and lifts it again on a panel inside one', () => {
    expect(declared(":root[data-theme='light'] .bg-elevated", '--bg-panel-raised')).toEqual(['var(--bg-panel)']);
    expect(declared(":root[data-theme='light'] :is(.bg-panel, .bg-app)", '--bg-panel-raised')).toEqual([THEMES.light.get('bg-panel-raised')]);
    expect(ratio(THEMES.light, 'bg-panel', 'bg-elevated')).toBeGreaterThanOrEqual(1.07);
  });

  it('keeps rules on shared fills out of every layer, where Tailwind would copy them onto an empty ::after', () => {
    const layered: boolean[] = [];
    STYLES.walkRules(/^(?::root\[data-theme='light'\] :is\(\.bg-(?:elevated|panel),|:root :is\(div, section, article)/, rule => {
      let inside = false;
      let at: postcss.Node | undefined = rule.parent;
      for (; at; at = at.parent) if (at.type === 'atrule' && (at as postcss.AtRule).name === 'layer') inside = true;
      layered.push(inside);
    });
    expect(layered).toEqual([false, false, false]);
  });

  it('gives the select chevron 3:1 on a hovered field in each theme', () => {
    const strokes = { dark: ':where(select:not([multiple], [size]))', light: ":where(:root[data-theme='light'] select:not([multiple], [size]))" };
    for (const theme of ['dark', 'light'] as const) {
      const stroke = /stroke='%23([\da-f]{6})'/.exec(declared(strokes[theme], 'background-image')[0] ?? '')?.[1];
      expect(stroke, theme).toBeDefined();
      for (const at of FIELDS) {
        expect(contrastRatio('#' + stroke, hex(surface(THEMES[theme], at))), `${theme} chevron on ${at}`)
          .toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      }
    }
  });

  it('edges the white slider thumb at 3:1 on light panels', () => {
    const edge = /0 0 0 1px (rgba\([^)]+\))/.exec(THEMES.light.get('thumb-shadow') ?? '')?.[1];
    expect(edge).toBeDefined();
    for (const host of PANELS) {
      const below = token(THEMES.light, host);
      const line = hex(over(colour(THEMES.light, edge!), below));
      expect(contrastRatio(line, hex(below)), host).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
      expect(contrastRatio(line, '#ffffff'), host + ' thumb').toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR);
    }
  });
});
