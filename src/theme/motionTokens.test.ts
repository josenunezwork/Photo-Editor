import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

describe('motion tokens', () => {
  const tokens = read('src/theme/tokens.css');
  const config = read('tailwind.config.js');

  it('declares the durations, easings, distance and scale once in :root', () => {
    for (const token of ['--motion-fast: 120ms', '--motion-base: 180ms', '--motion-slow: 240ms', '--ease-out:', '--ease-in:', '--motion-distance: 6px', '--motion-scale: 0.96']) {
      expect(tokens).toContain(token);
    }
  });

  it('collapses travel, scale and duration under prefers-reduced-motion', () => {
    const block = tokens.slice(tokens.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toContain('--motion-distance: 0px');
    expect(block).toContain('--motion-scale: 1');
    expect(block).toContain('--motion-fast: 1ms');
  });

  it('builds every animation from tokens, with no literal duration or easing', () => {
    const animations = config.slice(config.indexOf('animation: {'));
    expect(animations).not.toMatch(/\d+ms/);
    expect(animations).not.toContain('cubic-bezier');
    expect(animations).toContain('var(--motion-base)');
    expect(config).not.toMatch(/scale\(0\.\d+\)/);
    expect(config).not.toMatch(/translateY\(\d+px\)/);
  });

  it('runs every hover colour change on one token: --motion-fast with --ease-out', () => {
    expect(config).toContain("150: 'var(--motion-fast)'");
    const base = read('src/index.css');
    expect(base).toContain('transition-duration: var(--motion-fast);\n\t    transition-timing-function: var(--ease-out);');
    expect(base).not.toContain('transition-duration: 150ms');
    expect(base).not.toContain('cubic-bezier(0.4, 0, 0.2, 1)');
  });

  it('fills the outlier progress bars at the one speed: --motion-base', () => {
    const fill = 'transition-[width] duration-[var(--motion-base)] ease-pro';
    const hub = read('src/ui/hub/ProjectsSection.tsx');
    const ask = read('src/ui/automation/agentRun/creative/partner/AskSetReviewSurface.tsx');
    const jobs = read('src/ui/automation/jobs/AutomationJobsDialog.tsx');
    expect(hub).toContain(`bg-accent ${fill} motion-reduce:transition-none`);
    expect(hub).not.toContain('bg-accent transition-[width] duration-300');
    // The set's bar grows by transform, at the same speed.
    expect(ask).toContain('bg-ask transition-transform duration-[var(--motion-base)] ease-pro');
    expect(ask).not.toContain('bg-ask transition-all');
    expect(jobs.split(`h-full bg-accent ${fill}`)).toHaveLength(3);
    expect(jobs).not.toContain('bg-accent transition-[width] duration-150');
  });

  it('gives every shared floating primitive an enter and an exit animation', () => {
    for (const file of ['Dialog', 'Dropdown', 'Select', 'Tooltip']) {
      // The Dialog's surface and backdrop classes live in dialogLayout, shared with every dialogSurfaceClass caller.
      // The Dropdown's surface classes live in menuStyles, shared with every menu that does not use the component.
      const shared = ({ Dialog: 'dialogLayout.tsx', Dropdown: 'menuStyles.ts' } as Record<string, string | undefined>)[file];
      const source = read(`src/ui/primitives/${file}.tsx`) + (shared ? read(`src/ui/primitives/${shared}`) : '');
      expect(source, file).toMatch(/animate-(pop|dialog|fade)-in/);
      expect(source, file).toMatch(/animate-(pop|dialog|fade)-out/);
    }
  });
});
