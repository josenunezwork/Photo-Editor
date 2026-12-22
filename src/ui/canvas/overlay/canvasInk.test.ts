// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { inkAlpha } from './canvasInk';

const root = document.documentElement;
afterEach(() => { root.removeAttribute('style'); delete root.dataset.theme; });

describe('canvas ink', () => {

  it('applies alpha to a hex ink and leaves any other colour valid', () => {
    expect(inkAlpha('#54a7ff', 0.5)).toBe('#54a7ff80');
    expect(inkAlpha('#54a7ff', 0.01)).toBe('#54a7ff03');
    expect(inkAlpha('white', 0.5)).toBe('white');
  });

  it('keeps the canvas and its painters free of their own blues', () => {
    for (const file of ['../CanvasView.tsx', './overlayPainters.tsx', './selectionDragOverlay.ts', './selectionOutline.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/#(?:3b82f6|5a98ff|7aa8ff|7ab0ff|6da6ff|93bbff)|rgba\((?:90, ?152|122, ?168|59, ?130|52, ?211)/u);
    }
  });
});
