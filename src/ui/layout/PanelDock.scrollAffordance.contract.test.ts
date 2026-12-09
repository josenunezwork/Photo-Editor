import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// Radix keeps `type` in React context and renders no attribute for it, and its
// `auto` scrollbar needs a real ResizeObserver measurement to appear, so jsdom
// cannot tell `auto` from the default `hover` at the DOM. The prop is pinned at
// the source instead.
const source = readFileSync(new URL('./PanelDock.tsx', import.meta.url), 'utf8');

describe('PanelDock scroll affordance', () => {
  it('gives Essentials the same bounded block content width as Pro', () => {
    const viewports = [...source.matchAll(/<ScrollArea\.Viewport\s+(?:\/\/[^\n]*\n\s*)?className=\{?(?:clsx\()?'([^']+)'/g)];
    expect(viewports).toHaveLength(1);
    for (const [, className] of viewports) {
      expect(className).toContain('[&>div]:!block');
      expect(className).toContain('[&>div]:w-full');
    }
  });

  it('cues overflow on every dock scroll area instead of waiting for a pointer', () => {
    const roots = source.match(/<ScrollArea\.Root[^>]*>/g) ?? [];

    // The Pro dock group viewport and the Essentials panel-content viewport.
    expect(roots).toHaveLength(1);
    for (const root of roots) {
      // `hover` is the Radix default: it paints nothing at rest, and a touch
      // user — who has no hover state — never sees the cue at all.
      expect(root).toContain('type="auto"');
      expect(root).not.toContain('type="hover"');
      expect(root).not.toContain('type="always"');
    }
  });
});
