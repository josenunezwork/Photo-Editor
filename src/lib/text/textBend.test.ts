import { describe, expect, it } from 'vitest';
import { parseTextContent } from '@/lib/project/gimpshop';
import type { VectorPath } from '@/model/VectorContent';
import { resolveTextEditingLayout } from './text';
import { curvedDecorationSpan, paintTextOnBend, placeTextBendStops, placeTextOnBend, placeTextOnPath, textPathNearestStart, textPathStartHandle, type TextBendLine } from './textBend';
import { buildTextPathBend } from './textOnPath';

const line = (count: number, width: number, drop = 0): TextBendLine => ({
  drop,
  pieces: Array.from({ length: count }, (_unused, index) => ({ s: (index + 0.5) * width - (count * width) / 2, width })),
});

const archPath: VectorPath = {
  subpaths: [{
    closed: false,
    anchors: [
      { x: 0, y: 100, hOut: { x: 80, y: 0 } },
      { x: 300, y: 100, hIn: { x: 220, y: 0 } },
    ],
  }],
};

const squareLoop: VectorPath = {
  subpaths: [{
    closed: true,
    anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
  }],
};

describe('text bend', () => {
  it('opens a stored bend (curve or path), and opens a damaged one as straight text instead of failing', () => {
    expect(parseTextContent({ content: 'Hi', bend: { style: 'circle', amount: 250 } })?.bend).toEqual({ style: 'circle', amount: 100 });
    expect(parseTextContent({ content: 'Hi', bend: { style: 'spiral', amount: 40 } })).toMatchObject({ content: 'Hi' });
    expect(parseTextContent({ content: 'Hi', bend: { style: 'spiral', amount: 40 } })?.bend).toBeUndefined();
    expect(parseTextContent({ content: 'Hi', bend: 'arc' })?.bend).toBeUndefined();
    expect(parseTextContent({ content: 'Hi', bend: { style: 'path', path: archPath, start: 1.5, flip: true } })?.bend)
      .toEqual({ style: 'path', path: archPath, start: 1, flip: true });
    expect(parseTextContent({ content: 'Hi', bend: { style: 'path', path: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }] }] }, start: 0 } })?.bend).toBeUndefined();
    expect(parseTextContent({ content: 'Hi', bend: { style: 'path', path: archPath, start: Number.NaN } })?.bend).toBeUndefined();
  });

  it('closes a ring at 100 without running over itself, puts the second line inside, and stays near the text at 1', () => {
    const sweep = (places: readonly { angle: number }[]) => places.at(-1)!.angle - places[0]!.angle + (places[1]!.angle - places[0]!.angle);
    const [first, inner] = placeTextOnBend({ style: 'circle', amount: 100 }, [line(20, 30), line(20, 30, 60)], { x: 0, y: 0 }, 40);
    expect(sweep(inner!)).toBeLessThan(Math.PI * 2);
    expect(sweep(inner!)).toBeGreaterThan(Math.PI * 1.9);
    expect(sweep(first!)).toBeLessThan(sweep(inner!));
    expect(inner![10]!.y).toBeGreaterThan(first![10]!.y);
    // A barely bent badge keeps its second line where the straight text had it: no line flies off and grows the layer.
    const [, second] = placeTextOnBend({ style: 'circle', amount: 1 }, [line(11, 30), line(10, 30, 70)], { x: 0, y: 0 }, 56);
    for (const place of second!) expect(Math.abs(place.y - 70)).toBeLessThan(6);
  });

  it('keeps the gaps even at the letters\' middle over a wave\'s crest and in its trough', () => {
    const middle = 40 * 0.35;
    const [places] = placeTextOnBend({ style: 'wave', amount: 100 }, [line(40, 20)], { x: 0, y: 0 }, 40);
    const middles = places!.map(({ x, y, angle }) => ({ x: x + middle * Math.sin(angle), y: y - middle * Math.cos(angle) }));
    const gaps = middles.slice(1).map((point, index) => Math.hypot(point.x - middles[index]!.x, point.y - middles[index]!.y));
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.04);
  });

  it('places words on a Pen path with start handle, flip and closed-loop overlap cap', () => {
    const bend = { style: 'path' as const, path: archPath, start: 0.2 };
    const [forward] = placeTextOnPath(bend, [line(6, 20)], { x: 50, y: 40 }, 32, -60);
    const [flipped] = placeTextOnPath({ ...bend, flip: true }, [line(6, 20)], { x: 50, y: 40 }, 32, -60);
    expect(forward![5]!.x).toBeGreaterThan(forward![0]!.x);
    expect(flipped![5]!.x).toBeLessThan(flipped![0]!.x);

    const handle = textPathStartHandle(bend, { x: 50, y: 40 })!;
    expect(textPathNearestStart(bend, { x: 50, y: 40 }, handle)).toBeCloseTo(0.2, 2);

    // Centered words stand round their place, so more words grow to both sides.
    for (const letters of [6, 10]) {
      const [centered] = placeTextOnPath({ ...bend, start: 0.5 }, [line(letters, 20)], { x: 50, y: 40 }, 32);
      const middle = textPathStartHandle({ ...bend, start: 0.5 }, { x: 50, y: 40 })!;
      expect(Math.abs((centered![letters / 2 - 1]!.x + centered![letters / 2]!.x) / 2 - middle.x)).toBeLessThan(1);
      expect(centered![0]!.x).toBeLessThan(centered![1]!.x);
    }

    // An open stroke drawn right-to-left flips automatically so words read upright left-to-right.
    const reversed: VectorPath = { subpaths: [{ closed: false, anchors: [{ x: 400, y: 120 }, { x: 100, y: 120 }] }] };
    const built = buildTextPathBend(reversed, { letters: 8, fontSize: 26 }, { w: 800, h: 600 })!;
    expect(built).toMatchObject({ position: { x: 100, y: 120 }, fontSize: 26, bend: { flip: true, start: 0.5 } });
    // On a closed line the words stand in the middle of its top.
    expect(buildTextPathBend(squareLoop, { letters: 8, fontSize: 12 }, { w: 800, h: 600 })!.bend.start).toBeCloseTo(0.125);
    // Also when the line begins there, as an oval does, or at the right end of a flat top.
    const diamond: VectorPath = { subpaths: [{ closed: true, anchors: [{ x: 200, y: 100 }, { x: 300, y: 200 }, { x: 200, y: 300 }, { x: 100, y: 200 }] }] };
    expect(buildTextPathBend(diamond, { letters: 8, fontSize: 12 }, { w: 800, h: 600 })!.bend.start).toBeCloseTo(0);
    const fromTopRight: VectorPath = { subpaths: [{ closed: true, anchors: [{ x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }, { x: 100, y: 100 }] }] };
    expect(buildTextPathBend(fromTopRight, { letters: 8, fontSize: 12 }, { w: 800, h: 600 })!.bend.start).toBeCloseTo(0.875);
    // Words too large for a short line are made small enough to stand on it.
    expect(buildTextPathBend(reversed, { letters: 8, fontSize: 200 }, { w: 800, h: 600 })!.fontSize).toBeLessThan(60);

    // Long text on a closed loop stops before hitting its own first letter.
    const [looped] = placeTextOnPath({ style: 'path', path: squareLoop, start: 0 }, [line(40, 25)], { x: 0, y: 0 }, 24, -500);
    expect(Math.hypot(looped!.at(-1)!.x - looped![0]!.x, looped!.at(-1)!.y - looped![0]!.y)).toBeGreaterThan(5);
  });

  it('stretches underline spans across a smile so rotated segments meet without gaps', () => {
    const row = line(10, 30);
    const [smile] = placeTextOnBend({ style: 'arc', amount: -80 }, [row], { x: 0, y: 0 }, 60);
    const pieces = row.pieces.map(({ width }) => ({ width, hasBar: true }));
    const yUnder = 60 * 0.15;
    const span = curvedDecorationSpan(smile!, pieces, 5, yUnder);
    // On a smile the underline sits on a wider radius than the letters' middle, so the bar must be wider than 30.
    expect(span.width).toBeGreaterThan(33);
    // Its right edge meets the next piece's left edge along the underline arc.
    const nextSpan = curvedDecorationSpan(smile!, pieces, 6, yUnder);
    const p5 = smile![5]!, p6 = smile![6]!;
    const end5 = {
      x: p5.x + (span.x + span.width) * Math.cos(p5.angle) - yUnder * Math.sin(p5.angle),
      y: p5.y + (span.x + span.width) * Math.sin(p5.angle) + yUnder * Math.cos(p5.angle),
    };
    const start6 = {
      x: p6.x + nextSpan.x * Math.cos(p6.angle) - yUnder * Math.sin(p6.angle),
      y: p6.y + nextSpan.x * Math.sin(p6.angle) + yUnder * Math.cos(p6.angle),
    };
    expect(Math.hypot(end5.x - start6.x, end5.y - start6.y)).toBeLessThan(1.5);
  });

  it('steps letters cleanly over a sharp inner corner (heart cleft) without crowding or overlapping', () => {
    // Heart from readyShapes scaled to 300 px; cleft sits at (150, 52.8) at start = 0.5.
    const s = 300 / 108;
    const pt = (x: number, y: number) => ({ x: x * s, y: y * s });
    const heartPath: VectorPath = {
      subpaths: [{
        closed: true,
        anchors: [
          { ...pt(54, 98), hIn: pt(84, 76), hOut: pt(24, 76) },
          { ...pt(4, 34), hIn: pt(4, 58), hOut: pt(4, 16) },
          { ...pt(32, 4), hIn: pt(17, 4), hOut: pt(42, 4) },
          { ...pt(54, 19), hIn: pt(50, 10), hOut: pt(58, 10) },
          { ...pt(76, 4), hIn: pt(66, 4), hOut: pt(91, 4) },
          { ...pt(104, 34), hIn: pt(104, 16), hOut: pt(104, 58) },
        ],
      }],
    };
    const fontSize = 28;
    const letterWidth = 18;
    const capH = fontSize * 0.72;
    const [places] = placeTextOnPath({ style: 'path', path: heartPath, start: 0.5 }, [line(10, letterWidth)], { x: 0, y: 0 }, fontSize);
    const tops = places!.map(({ x, y, angle }) => ({ x: x + capH * Math.sin(angle), y: y - capH * Math.cos(angle) }));
    // Every consecutive pair of letter tops stays well separated (no crowding or crossing in the cleft).
    for (let i = 1; i < tops.length; i += 1) {
      const dist = Math.hypot(tops[i]!.x - tops[i - 1]!.x, tops[i]!.y - tops[i - 1]!.y);
      expect(dist).toBeGreaterThan(letterWidth * 0.7);
    }
    // No letter sits buried inside the cleft point itself.
    for (const place of places!) {
      expect(Math.hypot(place.x - 150, place.y - 52.8)).toBeGreaterThan(fontSize * 0.45);
    }
  });

  it('leaves gentle Bezier curves and smooth circles unchanged (no inner-corner jump)', () => {
    const gentleCurve: VectorPath = {
      subpaths: [{
        closed: false,
        anchors: [
          { x: 0, y: 120, hOut: { x: 140, y: 170 } },
          { x: 420, y: 120, hIn: { x: 280, y: 170 } },
        ],
      }],
    };
    const fontSize = 24;
    const width = 18;
    const middle = fontSize * 0.35;
    const [gentlePlaces] = placeTextOnPath({ style: 'path', path: gentleCurve, start: 0.5 }, [line(10, width)], { x: 0, y: 0 }, fontSize);
    const gentleMiddles = gentlePlaces!.map(({ x, y, angle }) => ({ x: x + middle * Math.sin(angle), y: y - middle * Math.cos(angle) }));
    const gentleGaps = gentleMiddles.slice(1).map((p, i) => Math.hypot(p.x - gentleMiddles[i]!.x, p.y - gentleMiddles[i]!.y));
    // Every consecutive gap matches the requested glyph width without any sudden jump.
    for (const gap of gentleGaps) {
      expect(Math.abs(gap - width)).toBeLessThan(0.35);
    }
    // Symmetric curve centered at start = 0.5 stays exactly symmetric about x = 210.
    expect(gentlePlaces![0]!.x + gentlePlaces!.at(-1)!.x).toBeCloseTo(420, 1);

    // Smooth closed circle (radius 180, cubic kappa = 0.55228475).
    const r = 180;
    const k = r * 0.55228475;
    const circlePath: VectorPath = {
      subpaths: [{
        closed: true,
        anchors: [
          { x: r, y: 0, hIn: { x: r, y: -k }, hOut: { x: r, y: k } },
          { x: 0, y: r, hIn: { x: k, y: r }, hOut: { x: -k, y: r } },
          { x: -r, y: 0, hIn: { x: -r, y: k }, hOut: { x: -r, y: -k } },
          { x: 0, y: -r, hIn: { x: -k, y: -r }, hOut: { x: k, y: -r } },
        ],
      }],
    };
    // Both upright (outer) and flipped (inner concave side) on a smooth circle stay perfectly evenly spaced.
    for (const flip of [false, true]) {
      const [circlePlaces] = placeTextOnPath({ style: 'path', path: circlePath, start: 0.5, flip }, [line(14, width)], { x: 200, y: 200 }, fontSize);
      const middles = circlePlaces!.map(({ x, y, angle }) => ({ x: x + middle * Math.sin(angle), y: y - middle * Math.cos(angle) }));
      const gaps = middles.slice(1).map((p, i) => Math.hypot(p.x - middles[i]!.x, p.y - middles[i]!.y));
      for (const gap of gaps) {
        expect(Math.abs(gap - width)).toBeLessThan(0.4);
      }
    }
  });

  it('places right-to-left curved caret stops once (starting on the right) and keeps mixed LTR lines mirrored as before', () => {
    const measure = { measureText: (value: string) => ({ width: Array.from(value).length * 20 } as TextMetrics) };
    const bend = { style: 'arc' as const, amount: 50 };
    const base = { align: 'center' as const, bold: false, color: '#fff', fontFamily: 'Arial', fontSize: 32, italic: false, letterSpacing: 0, lineHeight: 1.2, x: 200, y: 100, bend };

    const hebrew = { ...base, content: 'שלום, עולם!' };
    const hebrewLayout = resolveTextEditingLayout(hebrew, measure);
    const [hebrewStops] = placeTextBendStops(bend, hebrewLayout, hebrew);
    // Offset 0 stands on the right end of the arc and the final offset on the left end.
    expect(hebrewStops![0]!.x).toBeGreaterThan(hebrewStops!.at(-1)!.x);
    expect(Math.abs((hebrewStops![0]!.x + hebrewStops!.at(-1)!.x) / 2 - 200)).toBeLessThan(1);

    const mixedLtr = { ...base, content: 'Hello שלום!' };
    const mixedLayout = resolveTextEditingLayout(mixedLtr, measure);
    expect(mixedLayout.editingLines[0]!.rightToLeft).toBe(false);
    const [mixedStops] = placeTextBendStops(bend, mixedLayout, mixedLtr);
    expect(mixedStops![0]!.x).toBeGreaterThan(mixedStops!.at(-1)!.x);
  });

  it('paints non-RTL runs on an RTL curve with ltr direction and RTL edge spacing', () => {
    const measure = { measureText: (value: string) => ({ width: Array.from(value).length * 20 } as TextMetrics) };
    const bend = { style: 'arc' as const, amount: 35 };
    const base = { align: 'center' as const, bold: false, color: '#fff', fontFamily: 'Arial', fontSize: 32, italic: false, letterSpacing: 0, lineHeight: 1.2, x: 200, y: 100, bend };
    const record = (text: typeof base & { content: string; runs: { start: number; end: number; style: { bold: boolean } }[] }) => {
      const draws: Array<{ value: string; direction: string; x: number }> = [];
      let tx = 0;
      const ctx = {
        direction: 'ltr', fillStyle: '', textAlign: 'left', textBaseline: 'alphabetic',
        measureText: measure.measureText,
        save() { /* noop */ },
        restore() { tx = 0; },
        translate(x: number) { tx = x; },
        rotate() { /* noop */ },
        fillText(value: string) { draws.push({ value, direction: ctx.direction, x: tx }); },
      };
      const layout = resolveTextEditingLayout(text, measure);
      paintTextOnBend(ctx as unknown as CanvasRenderingContext2D, bend, layout, text, () => { /* noop */ }, () => { /* noop */ });
      return draws;
    };

    // Bold '(20%)' stays LTR so '(' and ')' do not mirror inside-out into ')20%('.
    const parens = record({ ...base, content: 'מבצע (20%) הנחה!', runs: [{ start: 5, end: 10, style: { bold: true } }] });
    expect(parens.map(({ value, direction }) => [value, direction])).toEqual([
      ['הנחה!', 'rtl'], ['(', 'ltr'], ['2', 'ltr'], ['0', 'ltr'], ['%', 'ltr'], [')', 'ltr'], ['מבצע', 'rtl'],
    ]);

    // Bold '20% ' puts its trailing space on the left (next to 'הנחה!') instead of doubling the gap next to 'מבצע'.
    const spaced = record({ ...base, content: 'מבצע 20% הנחה!', runs: [{ start: 5, end: 9, style: { bold: true } }] });
    const hebrewLeft = spaced.find((d) => d.value === 'הנחה!')!;
    const two = spaced.find((d) => d.value === '2')!;
    const pct = spaced.find((d) => d.value === '%')!;
    const hebrewRight = spaced.find((d) => d.value === 'מבצע')!;
    // Gap from 'הנחה!' right edge to '2' left edge matches gap from '%' right edge to 'מבצע' left edge (one space each).
    const leftGap = (two.x - 10) - (hebrewLeft.x + 50);
    const rightGap = (hebrewRight.x - 40) - (pct.x + 10);
    expect(leftGap).toBeGreaterThan(10);
    expect(Math.abs(leftGap - rightGap)).toBeLessThan(3);
  });
});
