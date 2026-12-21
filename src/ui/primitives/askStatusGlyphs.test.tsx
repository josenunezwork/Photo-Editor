// @vitest-environment jsdom
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ASK_TICK_PATH, AskSelectedCheck, AskStatusGlyph, askStatusStrokeWidth, type AskStatusSize, type AskStatusState } from './askStatusGlyphs';

const STATES: readonly AskStatusState[] = ['open', 'pending', 'met', 'review', 'look', 'cannot'];
const SIZES: readonly AskStatusSize[] = [12, 14, 16, 20, 24, 32];

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const still = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined }));
function glyph(state: AskStatusState): SVGSVGElement {
  const svg = document.querySelector<SVGSVGElement>(`svg[data-ask-status-glyph="${state}"]`);
  expect(svg, state).not.toBeNull();
  return svg!;
}
/** Every number in a path's `d` that is a coordinate pair is checked against the stroke-centre box. */
function numbers(d: string): number[] { return (d.match(/-?\d*\.?\d+/g) ?? []).map(Number); }

describe('AskStatusGlyph', () => {
  it('draws every state on the 16 grid as hidden decoration in currentColor', () => {
    for (const state of STATES) {
      render(<AskStatusGlyph state={state} />);
      const svg = glyph(state);
      expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(svg.getAttribute('width')).toBe('14');
      for (const c of svg.querySelectorAll('circle')) {
        const [cx, cy, r] = ['cx', 'cy', 'r'].map((a) => Number(c.getAttribute(a)));
        expect(cx! - r!).toBeGreaterThanOrEqual(1.5 - 1e-9);
        expect(cx! + r!).toBeLessThanOrEqual(14.5 + 1e-9);
        expect(cy! - r!).toBeGreaterThanOrEqual(1.5 - 1e-9);
        expect(cy! + r!).toBeLessThanOrEqual(14.5 + 1e-9);
      }
      for (const p of svg.querySelectorAll('path')) {
        const d = p.getAttribute('d') ?? '';
        if (/[a-z]/.test(d)) continue; // relative commands (the tick) are pinned by exact string instead
        for (const n of numbers(d)) { expect(n).toBeGreaterThanOrEqual(0); expect(n).toBeLessThanOrEqual(16); }
      }
      cleanup();
    }
  });

  it('keeps the ring radius at 5.75 for all six states', () => {
    for (const state of STATES) {
      render(<AskStatusGlyph state={state} />);
      const svg = glyph(state);
      if (state === 'review') {
        const arcs = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d'));
        expect(arcs).toEqual(['M8 2.25A5.75 5.75 0 0 0 8 13.75', 'M8 2.25A5.75 5.75 0 0 1 8 13.75', ASK_TICK_PATH]);
      } else {
        const ring = svg.querySelector('circle')!;
        expect(ring.getAttribute('r')).toBe('5.75');
        expect(ring.getAttribute('cx')).toBe('8');
        expect(ring.getAttribute('cy')).toBe('8');
      }
      cleanup();
    }
  });

  it('tells the states apart by shape: dashes, tick, dot and cross', () => {
    render(<AskStatusGlyph state="pending" />);
    expect(glyph('pending').querySelector('circle')!.getAttribute('stroke-dasharray')).toBe('3 3.02');
    cleanup();
    render(<AskStatusGlyph state="open" />);
    expect(glyph('open').querySelector('circle')!.hasAttribute('stroke-dasharray')).toBe(false);
    cleanup();
    render(<AskStatusGlyph state="met" />);
    expect(glyph('met').querySelector('path')!.getAttribute('d')).toBe(ASK_TICK_PATH);
    expect(ASK_TICK_PATH).toBe('M5.2 8.3l2 2 3.6-4');
    cleanup();
    render(<AskStatusGlyph state="look" />);
    expect(glyph('look').querySelector('path')!.getAttribute('d')).toBe('M8 4.9V8.4');
    expect(glyph('look').querySelectorAll('circle')).toHaveLength(2);
    cleanup();
    render(<AskStatusGlyph state="cannot" />);
    expect(glyph('cannot').querySelector('path')!.getAttribute('d')).toBe('M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25');
  });

  it('tells review from pending by a mark inside, not only by dash count', () => {
    render(<AskStatusGlyph state="pending" />);
    expect(glyph('pending').querySelectorAll('path')).toHaveLength(0);
    cleanup();
    render(<AskStatusGlyph state="review" />);
    const [solid, half, tick] = [...glyph('review').querySelectorAll('path')];
    expect(solid!.hasAttribute('stroke-dasharray')).toBe(false);
    expect(tick!.getAttribute('d')).toBe(ASK_TICK_PATH);
    // Three dashes and four equal gaps fill the half arc (pi * 5.75), and each gap outlasts a 12 px stroke.
    const [dash, gap] = half!.getAttribute('stroke-dasharray')!.split(' ').map(Number);
    expect(3 * dash! + 4 * gap!).toBeCloseTo(Math.PI * 5.75, 1);
    expect(gap! - askStatusStrokeWidth(12)).toBeGreaterThan(1.2);
  });

  it('converts stroke from screen px at each size', () => {
    expect(SIZES.map((s) => (askStatusStrokeWidth(s) * s) / 16)).toEqual([1.25, 1.5, 1.5, 1.5, 1.75, 2]);
  });

  it('orbits a pending ring only when asked, and draws a met tick only when asked', () => {
    still(false);
    render(<AskStatusGlyph state="pending" />);
    expect(glyph('pending').querySelector('animateTransform')).toBeNull();
    cleanup();
    render(<AskStatusGlyph state="pending" motion="orbit" />);
    expect(glyph('pending').querySelector('animateTransform')?.getAttribute('dur')).toBe('2400ms');
    cleanup();
    render(<AskStatusGlyph state="met" motion="orbit" />);
    expect(glyph('met').querySelector('animateTransform, animate')).toBeNull();
    cleanup();
    render(<AskStatusGlyph state="met" motion="draw" />);
    expect(glyph('met').querySelector('animate')?.getAttribute('dur')).toBe('220ms');
  });

  it('renders final geometry with no animation node under reduced motion', () => {
    still(true);
    render(<AskStatusGlyph state="pending" motion="orbit" />);
    expect(glyph('pending').querySelector('animateTransform, animate')).toBeNull();
    cleanup();
    render(<AskStatusGlyph state="met" motion="draw" />);
    const tick = glyph('met').querySelector('path')!;
    expect(glyph('met').querySelector('animate')).toBeNull();
    expect(tick.getAttribute('d')).toBe(ASK_TICK_PATH);
    expect(tick.hasAttribute('stroke-dashoffset')).toBe(false);
  });

  it('does not import lucide-react', () => {
    const source = readFileSync('src/ui/primitives/askStatusGlyphs.tsx', 'utf8');
    expect(source).not.toMatch(/lucide-react/);
  });

  it.runIf(process.env.ASK_GLYPH_SHEET === '1')('writes the status specimen sheet', () => {
    still(false);
    const tones: ReadonlyArray<readonly [string, string]> = [['success', '#2e9e5b'], ['warn', '#c98a00'], ['danger', '#d64545'], ['muted', '#8a8a93']];
    const themes: ReadonlyArray<readonly [string, string, string]> = [['light', '#ffffff', '#111'], ['dark', '#16161c', '#eee']];
    const sections = themes.map(([name, bg, fg]) => `<section style="background:${bg};color:${fg};padding:16px"><h2>${name}</h2>${tones.map(([tone, color]) =>
      `<div style="color:${color};display:flex;gap:18px;align-items:center;margin:8px 0"><span style="width:70px;color:${fg}">${tone}</span>${STATES.map((s) =>
        `<span style="display:inline-flex;gap:6px;align-items:center">${([12, 14, 16] as const).map((z) => renderToStaticMarkup(<AskStatusGlyph state={s} size={z} />)).join('')}</span>`).join('')}</div>`).join('')}</section>`).join('');
    mkdirSync('.tmp/ask-glyphs', { recursive: true });
    writeFileSync('.tmp/ask-glyphs/status.html', `<!doctype html><meta charset="utf-8"><body style="font:12px sans-serif;margin:0"><p style="padding:8px">${STATES.join(' | ')}</p>${sections}</body>`);
  });
});

describe('AskSelectedCheck', () => {
  it('is the one 12 px selected tick: ring 7.25, the shared tick path, 1.5 stroke, its own data attribute and classes', () => {
    render(<AskSelectedCheck className="absolute right-0.5 top-0.5" dataAttribute="data-demo-check" />);
    const svg = document.querySelector<SVGSVGElement>('svg[data-demo-check="true"]')!;
    expect(svg.getAttribute('width')).toBe('12');
    expect(svg.getAttribute('height')).toBe('12');
    expect(svg.getAttribute('class')).toBe('absolute right-0.5 top-0.5');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('circle')!.getAttribute('r')).toBe('7.25');
    expect(svg.querySelector('circle')!.getAttribute('stroke-width')).toBe('1.5');
    expect(svg.querySelector('path')!.getAttribute('d')).toBe(ASK_TICK_PATH);
    expect(svg.querySelector('path')!.getAttribute('stroke-width')).toBe('1.5');
  });
});
