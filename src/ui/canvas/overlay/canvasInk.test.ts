// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { CANVAS_INK_FALLBACK, inkAlpha, inkCasing, inkHandleFill, readCanvasInk, strokeInk } from './canvasInk';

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

  it('applies alpha to a hex ink and leaves any other colour valid', () => {
    expect(inkAlpha('#54a7ff', 0.5)).toBe('#54a7ff80');
    expect(inkAlpha('#54a7ff', 0.01)).toBe('#54a7ff03');
    expect(inkAlpha('white', 0.5)).toBe('white');
  });

  it('cases a dark ink in white and a light ink in near-black', () => {
    expect(inkCasing({ ink: '#54a7ff', light: false }, 0.9)).toBe('rgba(14,14,16,0.9)');
    expect(inkCasing({ ink: '#1d4ed8', light: true }, 0.9)).toBe('rgba(255,255,255,0.9)');
  });

  it('strokes a wider casing under the ink and gives the line width back', () => {
    const strokes: [string, number][] = [];
    const context = { lineWidth: 1, strokeStyle: '', stroke() { strokes.push([this.strokeStyle, this.lineWidth]); } };
    strokeInk(context as unknown as CanvasRenderingContext2D, { ink: '#1d4ed8', light: true });
    expect(strokes).toEqual([['rgba(255,255,255,0.7)', 3], ['#1d4ed8ff', 1]]);
    expect(context.lineWidth).toBe(1);
  });

  it('fills a handle with the tone its ink shows on', () => {
    expect(inkHandleFill({ ink: '#54a7ff', light: false })).toBe('#1f1f22');
    expect(inkHandleFill({ ink: '#1d4ed8', light: true })).toBe('#ffffff');
    for (const file of ['../CanvasView.tsx', './overlayPainters.tsx', './selectionDragOverlay.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).toContain('inkHandleFill(');
      expect(source.match(/'#1f1f22'/gu)?.length ?? 0, file).toBe(file === '../CanvasView.tsx' ? 1 : 0);
    }
  });

  it('keeps the canvas and its painters free of their own blues', () => {
    for (const file of ['../CanvasView.tsx', './overlayPainters.tsx', './selectionDragOverlay.ts', './selectionOutline.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/#(?:3b82f6|5a98ff|7aa8ff|7ab0ff|6da6ff|93bbff)|rgba\((?:90, ?152|122, ?168|59, ?130|52, ?211)/u);
    }
  });
});
