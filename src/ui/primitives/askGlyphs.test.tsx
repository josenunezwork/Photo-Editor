// @vitest-environment jsdom
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_GLYPH_NAMES, ASK_GLYPH_STROKE_PX, AskGlyph } from './askGlyphs';
import type { AskGlyphName, AskGlyphSize } from './askGlyphs';
import { AskMark } from './AskMark';
import { ASK_CORNER_SPARK, ASK_SATELLITE_SPARK, askSparkPath } from './askSpark';

const SIZES: readonly AskGlyphSize[] = [12, 14, 16, 20, 24, 32];
const NAMES: readonly AskGlyphName[] = [
  'remove', 'add', 'relight', 'recolour', 'background', 'cleanUp', 'reframe', 'tone', 'retry', 'area', 'whole',
  'reference', 'referenceAdd', 'referenceUsed', 'draft', 'fullSize', 'onDevice', 'engine', 'spark', 'photoSpark',
];
const INK = { min: 1.5, max: 14.5 } as const;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (Element.prototype as { animate?: unknown }).animate; });

function glyph(name: AskGlyphName): SVGSVGElement {
  const svg = document.querySelector<SVGSVGElement>(`svg[data-ask-glyph="${name}"]`);
  expect(svg, name).not.toBeNull();
  return svg!;
}

/** Every coordinate a path visits. Absolute commands only; arc radii, rotation and flags are not positions. */
function pathPoints(d: string): number[] {
  const points: number[] = [];
  for (const [, command, body] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const values = (body!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === 'Z') continue;
    if (command === 'H' || command === 'V') points.push(...values);
    else if (command === 'M' || command === 'L' || command === 'Q') points.push(...values);
    else if (command === 'A') values.forEach((value, index) => { if (index % 7 >= 5) points.push(value); });
    else throw new Error(`relative or unknown path command ${command} in ${d}`);
  }
  return points;
}

function extents(svg: SVGSVGElement): number[] {
  const all: number[] = [];
  const num = (node: Element, name: string) => Number(node.getAttribute(name));
  for (const node of svg.querySelectorAll('path')) all.push(...pathPoints(node.getAttribute('d')!));
  for (const node of svg.querySelectorAll('circle')) {
    all.push(num(node, 'cx') - num(node, 'r'), num(node, 'cx') + num(node, 'r'), num(node, 'cy') - num(node, 'r'), num(node, 'cy') + num(node, 'r'));
  }
  for (const node of svg.querySelectorAll('rect')) {
    all.push(num(node, 'x'), num(node, 'y'), num(node, 'x') + num(node, 'width'), num(node, 'y') + num(node, 'height'));
  }
  return all;
}

function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const cancel = vi.fn();
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({ cancel }));
  (Element.prototype as { animate?: unknown }).animate = animate;
  return { animate, cancel };
}

describe('askSparkPath', () => {
  it('is the AskMark drawing at full size, and the two named sparks at theirs', () => {
    render(<AskMark />);
    expect(askSparkPath(8, 8, 5.75)).toBe(document.querySelector('svg[data-ask-mark="true"] path')!.getAttribute('d'));
    expect(ASK_CORNER_SPARK).toBe('M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z');
    expect(ASK_SATELLITE_SPARK).toBe('M13 1.5Q13.23 2.77 14.5 3Q13.23 3.23 13 4.5Q12.77 3.23 11.5 3Q12.77 2.77 13 1.5Z');
  });
});

describe('AskGlyph', () => {
  it('has exactly the twenty names of the family', () => {
    expect([...ASK_GLYPH_NAMES].sort()).toEqual([...NAMES].sort());
  });

  it.each(NAMES)('%s is hidden decoration on the 16-unit grid with its ink inside 1.5..14.5', name => {
    render(<AskGlyph name={name} />);
    const svg = glyph(name);
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('fill')).toBe('none');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
    expect(svg.getAttribute('stroke-linejoin')).toBe('round');
    expect(svg.children.length).toBeGreaterThan(0);
    const reach = extents(svg);
    expect(reach.length).toBeGreaterThan(0);
    expect(Math.min(...reach), `${name} least`).toBeGreaterThanOrEqual(INK.min);
    expect(Math.max(...reach), `${name} most`).toBeLessThanOrEqual(INK.max);
    expect(svg.querySelectorAll('[data-ask-glyph-tint="true"]').length, `${name} tints`).toBeLessThanOrEqual(1);
    expect(svg.querySelectorAll('[data-ask-glyph-spark="true"]').length, `${name} sparks`).toBeLessThanOrEqual(1);
    expect(svg.innerHTML).not.toContain('var(--ask)');
    expect(svg.innerHTML).not.toContain('pathLength');
    expect(svg.querySelector('[class]')).toBeNull();
  });

  it('keeps the spark out of the one plain adjustment and in every glyph where Ask acts', () => {
    const sparkless: readonly AskGlyphName[] = ['tone', 'area', 'whole', 'reference', 'referenceAdd', 'draft', 'fullSize'];
    for (const name of NAMES) {
      render(<AskGlyph name={name} />);
      expect(glyph(name).querySelectorAll('[data-ask-glyph-spark="true"]').length, name).toBe(sparkless.includes(name) ? 0 : 1);
    }
  });

  it('holds the screen stroke weight at every size', () => {
    expect(ASK_GLYPH_STROKE_PX).toEqual({ 12: 1.25, 14: 1.5, 16: 1.5, 20: 1.5, 24: 1.75, 32: 2 });
    for (const size of SIZES) {
      const { unmount } = render(<AskGlyph name="whole" size={size} />);
      const svg = glyph('whole');
      expect(svg.getAttribute('height')).toBe(String(size));
      expect(Number(svg.getAttribute('stroke-width')) * size / 16, `${size} px`).toBeCloseTo(ASK_GLYPH_STROKE_PX[size], 2);
      unmount();
    }
  });

  it('keeps every spark in its own colour, with AskMark\'s stroke at full size and at most 0.75 units below it', () => {
    render(<AskMark />);
    const askMark = document.querySelector('svg[data-ask-mark="true"] path')!;
    for (const name of NAMES) {
      render(<AskGlyph name={name} tone="ask" className="text-secondary" />);
      const svg = glyph(name);
      expect(svg.getAttribute('class')).toBe('shrink-0 text-secondary');
      for (const node of svg.children) {
        const isSpark = node.getAttribute('data-ask-glyph-spark') === 'true';
        expect(node.outerHTML.includes('var(--ask)'), `${name} ${node.tagName}`).toBe(isSpark);
        if (!isSpark) continue;
        expect(node.getAttribute('fill')).toBe('var(--ask)');
        expect(node.getAttribute('stroke')).toBe('var(--ask)');
        if (name !== 'spark') expect(Number(node.getAttribute('stroke-width')), name).toBeLessThanOrEqual(0.75);
        else for (const attribute of ['d', 'fill', 'stroke', 'stroke-width']) expect(node.getAttribute(attribute), attribute).toBe(askMark.getAttribute(attribute));
      }
    }
  });

  it('turns only the spark on hover, and only when asked to', () => {
    render(<AskGlyph name="retry" motion="twinkle" />);
    const svg = glyph('retry');
    const classed = [...svg.querySelectorAll('[class]')];
    expect(classed).toHaveLength(1);
    expect(classed[0]!.getAttribute('data-ask-glyph-spark')).toBe('true');
    expect(classed[0]!.getAttribute('class')).toContain('motion-safe:group-hover:rotate-45');
    expect(classed[0]!.getAttribute('class')).toContain('motion-safe:group-focus-visible:rotate-45');
  });

  it('draws itself once on mount and leaves no pattern behind', () => {
    const { animate, cancel } = stubMotion(false);
    const { unmount } = render(<AskGlyph name="photoSpark" motion="draw" />);
    const svg = glyph('photoSpark');
    expect(animate).toHaveBeenCalledTimes(svg.children.length);
    const [frames, options] = animate.mock.calls[0]!;
    expect(frames[0]).toMatchObject({ strokeDashoffset: 1.15 });
    expect(frames[1]).toMatchObject({ strokeDashoffset: 0 });
    expect(options).toMatchObject({ duration: 320, delay: 0, fill: 'backwards' });
    expect(animate.mock.calls[1]![1]).toMatchObject({ duration: 320, delay: 40 });
    const sparkCall = animate.mock.calls.at(-1)!;
    expect(sparkCall[0][0]).toMatchObject({ opacity: 0, transform: 'scale(0.4)' });
    expect(sparkCall[1]).toMatchObject({ duration: 160, delay: 200 });
    for (const [, each] of animate.mock.calls) expect(each.iterations).toBeUndefined();
    expect(svg.querySelector('[stroke-dasharray]')).toBeNull();
    unmount();
    expect(cancel).toHaveBeenCalledTimes(animate.mock.calls.length);
  });

  it('fades the dashed glyphs in whole instead of drawing them solid first', () => {
    const { animate } = stubMotion(false);
    for (const name of ['remove', 'area'] as const) {
      animate.mockClear();
      render(<AskGlyph name={name} motion="draw" />);
      expect(animate, name).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]![0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 240 });
      expect(glyph(name).querySelector('[stroke-dasharray]'), name).not.toBeNull();
    }
  });

  it('marches the area dashes only while work is live, one whole period per loop', () => {
    const { animate, cancel } = stubMotion(false);
    const { rerender } = render(<AskGlyph name="area" motion="march" />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<AskGlyph name="area" motion="march" live />);
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, options] = animate.mock.calls[0]!;
    expect(options).toMatchObject({ duration: 1200, easing: 'linear', iterations: Infinity });
    const dashes = glyph('area').firstElementChild!;
    const [dash, gap] = dashes.getAttribute('stroke-dasharray')!.split(' ').map(Number);
    const travelled = Number(frames[0]!.strokeDashoffset) - Number(frames[1]!.strokeDashoffset);
    expect(travelled).toBeCloseTo(dash! + gap!, 3);
    expect(Number(frames[0]!.strokeDashoffset)).toBe(Number(dashes.getAttribute('stroke-dashoffset')));
    rerender(<AskGlyph name="area" motion="march" />);
    expect(cancel).toHaveBeenCalledTimes(1);
    animate.mockClear();
    render(<AskGlyph name="whole" motion="march" live />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('closes the dash patterns exactly round their shapes', () => {
    render(<AskGlyph name="remove" />);
    render(<AskGlyph name="area" />);
    const period = (node: Element) => node.getAttribute('stroke-dasharray')!.split(' ').map(Number).reduce((sum, part) => sum + part, 0);
    const ring = glyph('remove').querySelector('circle')!;
    expect(period(ring) * 6).toBeCloseTo(2 * Math.PI * Number(ring.getAttribute('r')), 1);
    const box = glyph('area').querySelector('rect')!;
    const [side, rx] = [Number(box.getAttribute('width')), Number(box.getAttribute('rx'))];
    expect(period(box) * 8).toBeCloseTo(4 * (side - 2 * rx) + 2 * Math.PI * rx, 1);
  });

  it('mounts as drawn and never animates under reduced motion', () => {
    const { animate } = stubMotion(true);
    for (const name of NAMES) {
      const { container, unmount } = render(<>
        <AskGlyph name={name} motion="draw" />
        <AskGlyph name={name} motion="march" live />
        <AskGlyph name={name} motion="twinkle" />
      </>);
      expect(container.querySelector('animate, animateTransform, animateMotion, set'), name).toBeNull();
      expect(container.innerHTML, name).not.toContain('pathLength');
      const [drawn, , twinkling] = [...container.querySelectorAll('svg')];
      unmount();
      render(<AskGlyph name={name} />);
      const still = glyph(name);
      expect(drawn!.innerHTML, name).toBe(still.innerHTML);
      // The hover turn is CSS under `motion-safe:`, so reduced motion needs no other switch.
      expect(twinkling!.innerHTML.replaceAll(/ class="[^"]*"/g, ''), name).toBe(still.innerHTML);
      cleanup();
    }
    expect(animate).not.toHaveBeenCalled();
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(ts|tsx|css)$/.test(file)).map(file => join(dir, file));
}

describe('askGlyphs source', () => {
  it('draws every glyph by hand: no stock icon set', () => {
    for (const file of ['src/ui/primitives/askGlyphs.tsx', 'src/ui/primitives/askSpark.ts']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/lucide/);
    }
    expect(readFileSync('src/ui/primitives/askSpark.ts', 'utf8')).not.toMatch(/\bimport\b/);
  });

  it('stays out of boot chrome and out of the primitives barrel', () => {
    const boot = [...sources('src/ui/layout'), ...sources('src/ui/hub')];
    expect(boot.length).toBeGreaterThan(10);
    const offenders = boot.filter(file => !/\.test\.tsx?$/.test(file) && /askGlyphs/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
    expect(readFileSync('src/ui/primitives/index.ts', 'utf8')).not.toMatch(/askGlyphs/);
  });
});

/**
 * The specimen sheet, written only on request (`ASK_GLYPH_SHEET=1`): every glyph at 12/14/16/24 px on the dark and
 * light panel colours, in the text colour and with the Ask-hued spark, plus one enlarged drawing over the grid.
 * `specimen.html` is for a browser at 100% and 200%; the two `.svg` files hold the same rows for a rasteriser.
 */
describe.runIf(process.env.ASK_GLYPH_SHEET === '1')('askGlyphs specimen sheet', () => {
  const THEMES = [
    { id: 'dark', panel: '#2c2c2e', ink: '#aeaeb2', label: '#adadb1', ask: '#ff7a50', grid: '#48484a' },
    { id: 'light', panel: '#f2f2f2', ink: '#505050', label: '#5e5e5e', ask: '#a63811', grid: '#d0d0d0' },
  ] as const;
  const SHEET_SIZES: readonly AskGlyphSize[] = [12, 14, 16, 24];
  const mark = (name: AskGlyphName, size: AskGlyphSize, tone: 'ask' | 'current') => renderToStaticMarkup(<AskGlyph name={name} size={size} tone={tone} />);

  it('writes .tmp/ask-glyphs/specimen.html and one svg per theme', () => {
    mkdirSync('.tmp/ask-glyphs', { recursive: true });
    const panels = THEMES.map(theme => {
      const rows = NAMES.map(name => {
        const cells = (['current', 'ask'] as const).flatMap(tone => SHEET_SIZES.map(size => `<td>${mark(name, size, tone)}</td>`)).join('');
        const big = mark(name, 32, 'ask').replace('width="32" height="32"', 'width="96" height="96"').replace(/stroke-width="[^"]*"/, 'stroke-width="1.5"');
        return `<tr><th>${name}</th>${cells}<td class="big">${big}</td></tr>`;
      }).join('');
      const head = `<tr><th></th>${[...SHEET_SIZES, ...SHEET_SIZES].map(size => `<th>${size}</th>`).join('')}<th>16 px drawing, 6x</th></tr>`;
      return `<section style="--ask:${theme.ask};background:${theme.panel};color:${theme.ink};--label:${theme.label};--grid:${theme.grid}"><h2>${theme.id}</h2><table>${head}${rows}</table></section>`;
    }).join('');
    const css = 'body{margin:0;display:flex;font:12px/1.3 system-ui,sans-serif}section{padding:16px 24px;flex:1}h2{font-size:12px;color:var(--label)}'
      + 'th{font-weight:400;color:var(--label);text-align:left;padding:4px 12px 4px 0}td{padding:6px 10px;vertical-align:middle}svg{display:block}'
      + '.big svg{background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:6px 6px}';
    writeFileSync('.tmp/ask-glyphs/specimen.html', `<!doctype html><meta charset="utf-8"><title>Ask glyphs</title><style>${css}</style>${panels}`);

    const [rowHeight, labelWidth, cell] = [40, 16, 40];
    for (const theme of THEMES) {
      const place = (markup: string, x: number, y: number) => markup
        .replace('<svg ', `<svg x="${x}" y="${y}" color="${theme.ink}" `).replaceAll('var(--ask)', theme.ask).replaceAll('currentColor', theme.ink);
      const body = NAMES.map((name, row) => (['current', 'ask'] as const).flatMap((tone, group) => SHEET_SIZES.map((size, column) => (
        place(mark(name, size, tone), labelWidth + (group * SHEET_SIZES.length + column) * cell, 8 + row * rowHeight)
      ))).join('')).join('');
      const [width, height] = [labelWidth + 8 * cell, 8 + NAMES.length * rowHeight];
      writeFileSync(`.tmp/ask-glyphs/specimen-${theme.id}.svg`,
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${theme.panel}"/>${body}</svg>`);
    }
    expect(readFileSync('.tmp/ask-glyphs/specimen.html', 'utf8').match(/data-ask-glyph="/g)).toHaveLength(NAMES.length * 9 * THEMES.length);
  });
});
