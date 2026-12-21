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

  it('separates keyboard focus from the solid blue action in light appearance', () => {
    const actionFocus = declarationsFor(":root[data-theme='light'] .focus-ring.bg-action:focus-visible");
    expect(actionFocus['box-shadow']).toContain('inset 0 0 0 2px var(--bg-input)');
    expect(actionFocus['box-shadow']).toContain('0 0 0 3px var(--action-border)');
    // One ring everywhere: the outline alone, never a second halo layered on it.
    expect(declarationsFor('.focus-ring:focus-visible')['box-shadow']).toBeUndefined();
  });
});
