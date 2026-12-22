// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANVAS_INK_FALLBACK, inkAlpha, inkCasing, readCanvasInk } from './canvasInk';

const root = document.documentElement;
afterEach(() => { root.removeAttribute('style'); delete root.dataset.theme; });

describe('canvas ink', () => {
  it('reads --canvas-ink in both themes and falls back to the dark token', () => {
    expect(readCanvasInk()).toEqual({ ink: CANVAS_INK_FALLBACK, light: false });
    root.style.setProperty('--canvas-ink', ' #112233 ');
    expect(readCanvasInk()).toEqual({ ink: '#112233', light: false });
    root.dataset.theme = 'light';
    expect(readCanvasInk()).toEqual({ ink: '#112233', light: true });
  });

  it('restyles the page once per theme, not once per overlay frame', () => {
    root.dataset.theme = 'once';
    root.style.setProperty('--canvas-ink', '#445566');
    const read = vi.spyOn(window, 'getComputedStyle');
    for (let frame = 0; frame < 60; frame += 1) expect(readCanvasInk().ink).toBe('#445566');
    expect(read).toHaveBeenCalledTimes(1);
    root.dataset.theme = 'light';
    expect(readCanvasInk().light).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRestore();
  });

  it('applies alpha to a hex ink and leaves any other colour valid', () => {
    expect(inkAlpha('#54a7ff', 0.5)).toBe('#54a7ff80');
    expect(inkAlpha('#54a7ff', 0.01)).toBe('#54a7ff03');
    expect(inkAlpha('white', 0.5)).toBe('white');
  });

  it('cases a dark ink in white and a light ink in near-black', () => {
    expect(inkCasing({ ink: '#54a7ff', light: false }, 0.9)).toBe('rgba(14,14,16,0.9)');
    expect(inkCasing({ ink: '#1d4ed8', light: true }, 0.9)).toBe('rgba(255,255,255,0.9)');
  });

  it('keeps the canvas and its painters free of their own blues', () => {
    for (const file of ['../CanvasView.tsx', './overlayPainters.tsx', './selectionDragOverlay.ts', './selectionOutline.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/#(?:3b82f6|5a98ff|7aa8ff|7ab0ff|6da6ff|93bbff)|rgba\((?:90, ?152|122, ?168|59, ?130|52, ?211)/u);
    }
  });
});
