import { describe, expect, it } from 'vitest';
import { parseTextContent } from '@/lib/project/gimpshop';
import type { VectorPath } from '@/model/VectorContent';
import { curvedDecorationSpan, placeTextOnBend, placeTextOnPath, textPathNearestStart, textPathStartHandle, type TextBendLine } from './textBend';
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
});
