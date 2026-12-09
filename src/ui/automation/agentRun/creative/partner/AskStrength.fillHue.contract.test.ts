import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/index.css', 'utf8');
const tokens = readFileSync('src/theme/tokens.css', 'utf8');

describe('draft strength slider fill', () => {
  it('uses the Keep fill hue, which is the same in both themes, not the light theme text hue', () => {
    const rule = /\[data-ask-strength-seat\] \.bg-accent \{([^}]*)\}/.exec(css)?.[1] ?? '';

    expect(rule).toContain('background: var(--ask-action)');
    const fills = [...tokens.matchAll(/--ask-action:\s*(#[0-9a-f]{6})/gi)].map(match => match[1]?.toLowerCase());
    expect(fills.length).toBeGreaterThanOrEqual(2);
    expect(new Set(fills).size).toBe(1);
  });
});
