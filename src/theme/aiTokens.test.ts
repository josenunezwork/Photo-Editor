import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const tokens = readFileSync(resolve(root, 'src/theme/tokens.css'), 'utf8');
const energy = readFileSync(resolve(root, 'src/theme/energy.css'), 'utf8');
const darkRoot = tokens.slice(0, tokens.indexOf(":root[data-theme='light']"));

const hex = (block: string, name: string): string => {
  const value = new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i').exec(block)?.[1];
  if (!value) throw new Error(`--${name} is not a hex colour`);
  return value;
};
const channel = (byte: number) => { const unit = byte / 255; return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4; };
const luminance = (css: string) => {
  const [r, g, b] = [1, 3, 5].map(at => channel(parseInt(css.slice(at, at + 2), 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (first: string, second: string) => {
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

describe('AI motion and state tokens', () => {
  it('declares the AI durations and easings, and collapses the durations under reduced motion', () => {
    for (const token of ['--motion-ai-enter: 320ms', '--motion-ai-reveal: 480ms', '--motion-ai-region: 420ms', '--ease-ai:', '--ease-ai-settle:', '--energy-step:']) {
      expect(darkRoot).toContain(token);
    }
    const reduced = tokens.slice(tokens.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const token of ['--motion-ai-enter: 1ms', '--motion-ai-reveal: 1ms', '--motion-ai-region: 1ms', '--energy-step: 1ms']) expect(reduced).toContain(token);
  });

  it('names the four AI states, with a raised-surface error colour that clears 4.5:1 on raised panels', () => {
    for (const token of ['--ai-working: var(--ask)', '--ai-ready:', '--ai-advisory: var(--text-primary)', '--ai-advisory-surface: var(--warn-surface)', '--ai-error: var(--danger)']) {
      expect(darkRoot).toContain(token);
    }
    const raised = hex(darkRoot, 'ai-error-raised');
    for (const surface of ['bg-panel', 'bg-panel-raised']) expect(contrast(raised, hex(darkRoot, surface)), surface).toBeGreaterThanOrEqual(4.5);
    // The ordinary danger hue does not, which is why the raised one exists.
    expect(contrast(hex(darkRoot, 'danger'), hex(darkRoot, 'bg-panel-raised'))).toBeLessThan(4.5);
  });
});

describe('energy light on a whole photo', () => {
  it('registers the arc so a step change is a transition, and keeps the photo edge free of photo tones', () => {
    expect(energy).toMatch(/@property --energy-arc\s*\{[^}]*syntax: '<number>'/);
    expect(energy).toContain('transition: --energy-arc var(--energy-step)');
    const photo = energy.slice(energy.indexOf(".energy-edge[data-energy-on='photo'] .energy-edge-light {"));
    const comet = photo.slice(0, photo.indexOf('}'));
    expect(comet).toContain('#fff');
    expect(comet).not.toMatch(/--energy-[ab]\b/);
  });

  it('fades a leaving edge and keeps a still ring under reduced motion', () => {
    expect(energy).toContain(".energy-edge[data-energy-leaving='true']");
    const reduced = energy.slice(energy.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain(".energy-edge[data-energy-on='photo'][data-energy-progress='unknown'] .energy-edge-light");
    expect(reduced).toContain('.energy-scan::before');
  });
});
