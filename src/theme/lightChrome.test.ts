import { readFileSync } from 'node:fs';

import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(readFileSync(new URL('../index.css', import.meta.url), 'utf8'));

function declarationsFor(selector: string): Record<string, string> {
  const values: Record<string, string> = {};
  css.walkRules(selector, rule => {
    rule.walkDecls(declaration => { values[declaration.prop] = declaration.value; });
  });
  return values;
}

describe('light chrome treatments', () => {
  it('keeps light draft controls opaque while retaining dark recession', () => {
    const selectors: string[] = [];
    css.walkDecls('opacity', declaration => {
      const rule = declaration.parent;
      if (declaration.value === '0.6' && rule?.type === 'rule' && rule.selector.includes('[data-ask-draft-bar]')) {
        selectors.push(rule.selector);
      }
    });
    expect(selectors).toHaveLength(1);
    expect(selectors[0]).toContain(":root:not([data-theme='light']) ");
  });

  it('changes black elevation shadows only inside the explicit light theme', () => {
    const tiers: string[] = [];
    css.walkDecls('--tw-shadow-color', declaration => {
      const rule = declaration.parent;
      if (rule?.type !== 'rule' || !rule.selector.includes('shadow-black/')) return;
      expect(rule.selector.startsWith(":root[data-theme='light'] ")).toBe(true);
      tiers.push(declaration.value);
    });
    expect(tiers.sort()).toEqual(['var(--shadow-floating)', 'var(--shadow-modal)', 'var(--shadow-raised)']);
  });

  it('defines the light side of every edge, casing and shadow a component leans on', () => {
    const tokens = postcss.parse(readFileSync(new URL('./tokens.css', import.meta.url), 'utf8'));
    const read = (selector: string) => {
      const values: Record<string, string> = {};
      tokens.walkRules(rule => { if (rule.selector === selector && rule.parent?.type === 'root') rule.walkDecls(decl => { values[decl.prop] = decl.value; }); });
      return values;
    };
    const dark = read(':root');
    const light = read(":root[data-theme='light']");
    // Dark keeps the values these replaced; light turns each one round or down.
    expect([dark['--mark-casing'], light['--mark-casing']]).toEqual(['transparent', 'rgba(255, 255, 255, 0.85)']);
    expect([dark['--tile-edge'], light['--tile-edge']]).toEqual(['rgba(255, 255, 255, 0.1)', 'rgba(0, 0, 0, 0.12)']);
    expect([dark['--scroll-edge'], light['--scroll-edge']]).toEqual(['rgba(0, 0, 0, 0.38)', 'rgba(0, 0, 0, 0.14)']);
    expect([dark['--skeleton-band'], light['--skeleton-band']]).toEqual(['rgba(255, 255, 255, 0.6)', 'rgba(255, 255, 255, 0.6)']);
  });

  it('sweeps a grey band over a waiting placeholder whose light surface is white', () => {
    const well = declarationsFor(":root[data-theme='light'] :is(.bg-inset, .bg-input, .bg-panel-raised) > [data-skeleton-sheen]");
    expect(well['--skeleton-band']).toBe('rgba(0, 0, 0, 0.08)');
  });

  it('separates keyboard focus from the solid blue action in light appearance', () => {
    const actionFocus = declarationsFor(":root[data-theme='light'] .focus-ring.bg-action:focus-visible");
    expect(actionFocus['box-shadow']).toContain('inset 0 0 0 2px var(--bg-input)');
    expect(actionFocus['box-shadow']).toContain('0 0 0 3px var(--action-border)');
    // One ring everywhere: the outline alone, never a second halo layered on it.
    expect(declarationsFor('.focus-ring:focus-visible')['box-shadow']).toBeUndefined();
  });
});
