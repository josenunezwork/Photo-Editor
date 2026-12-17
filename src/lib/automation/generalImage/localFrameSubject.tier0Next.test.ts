import { describe, expect, it } from 'vitest';
import { trimStudioWhiteMatteSpill } from '@/lib/marketplace/cutoutDetails';
import { labelComponents, nearestSiteIndex } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import {
  proposeStraighten, straightenAbstentions, straightenWork,
  type StraightenAxis, type StraightenProposal, type StraightenSample,
} from '@/tools/autoStraighten';
import { framingMatteWork, framingProductMatte } from './localFrameSubject';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModelBuilder';

// es-tier0next: framingProductMatte and proposeStraighten were cut with exact-output changes (typed threshold and keep
// loops; one axis partition, edge-major voting over each edge's admissible steps, window sums once per step). The
// reference copies below are main's code at 65b10a91c3, verbatim but for their names; every case must deep-equal them.

const MIN_LINE_EVIDENCE = 100 * .05;
const mainAbstentions = { outOfWindow: 0, weakOtherAxis: 0, noLine: 0 };

function mainFramingProductMatte(alpha: Uint8Array, source: RgbaImage, opaque: boolean): Uint8Array {
  const { width, height } = source;
  let solid = Uint8Array.from(alpha, value => Number(value >= 128));
  let labelled = labelComponents(solid, width, height, 8);
  if (labelled.components.length === 1 && opaque) {
    // A softened studio matte can join nearby ink and the product across paper
    // that is visibly connected to the backdrop. Check that paper before grouping.
    const trimmed = trimStudioWhiteMatteSpill(source, alpha);
    if (trimmed !== alpha) {
      solid = Uint8Array.from(trimmed, value => Number(value >= 128));
      labelled = labelComponents(solid, width, height, 8);
    }
  }
  const { components, labels } = labelled;
  if (components.length < 2) return alpha;
  const largest = components.reduce((max, part) => Math.max(max, part.pixels), 0);
  const included = new Set(components.filter(part => part.pixels >= largest * 0.2).map(part => part.id));
  if (included.size === components.length) return alpha;
  const nearest = nearestSiteIndex(solid, width, height, 4);
  return Uint8Array.from(alpha, (value, i) => {
    const core = labels[i] || (nearest[i]! >= 0 ? labels[nearest[i]!] : 0);
    return core && included.has(core) ? value : 0;
  });
}


function mainBestAxisPeak(scores: readonly number[]) {
  let best = 0;
  let sum = scores[0]!;
  for (let i = 1; i < scores.length; i++) {
    const value = scores[i]!;
    sum += value;
    if (value > scores[best]!) best = i;
  }
  const peak = scores[best]!;
  const average = sum / scores.length;
  const confidence = peak > 0 ? Math.max(0, Math.min(1, 1 - average / peak)) : 0;
  return { best, peak, confidence, angle: -(best - 60) * Math.PI / 720 };
}

/** Bounded Sobel/Hough voting favours long horizontal and vertical edges over local texture. */
function mainProposeStraighten(sample: StraightenSample, axis?: StraightenAxis): StraightenProposal | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8 || width * height > 512 * 512 || data.length !== width * height * 4) return null;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * .2126 + data[i * 4 + 1]! * .7152 + data[i * 4 + 2]! * .0722) * data[i * 4 + 3]! / 255;
  const edges = new Float32Array(width * height * 5);
  let edgeCount = 0;
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
    const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
    const weight = Math.hypot(gx, gy);
    if (weight < 70) continue;
    const edge = edgeCount++ * 5;
    edges[edge] = x; edges[edge + 1] = y; edges[edge + 2] = gx / weight; edges[edge + 3] = gy / weight; edges[edge + 4] = Math.min(100, weight);
  }
  if (edgeCount < 20) return null;
  const radius = Math.ceil(Math.hypot(width, height));
  const horizontalScores: number[] = [], verticalScores: number[] = [];
  const horizontalLines: number[][] = [], verticalLines: number[][] = [];
  for (let step = -60; step <= 60; step++) {
    const angle = step * Math.PI / 720;
    const c = Math.cos(angle), s = Math.sin(angle);
    const horizontal = new Float32Array(radius * 2 + 1), vertical = new Float32Array(radius * 2 + 1);
    for (let edge = 0; edge < edgeCount * 5; edge += 5) {
      const x = edges[edge]!, y = edges[edge + 1]!, weight = edges[edge + 4]!;
      const alignment = Math.abs(edges[edge + 2]! * c + edges[edge + 3]! * s);
      if (alignment > .96) vertical[Math.round(x * c + y * s) + radius]! += weight;
      if (alignment < .28 && y > height * .15 && y < height * .8) horizontal[Math.round(-x * s + y * c) + radius]! += weight;
    }
    const scoreLines = (votes: Float32Array) => {
      const selected: number[] = [];
      let score = 0;
      for (let line = 0; line < 3; line++) {
        let bestValue = 0, bestIndex = -1;
        for (let i = 2; i < votes.length - 2; i++) {
          if (selected.some(index => Math.abs(index - i) < 8)) continue;
          const value = votes[i - 1]! + votes[i]! + votes[i + 1]!;
          if (value > bestValue) { bestValue = value; bestIndex = i; }
        }
        if (bestIndex < 0) break;
        selected.push(bestIndex);
        score += bestValue;
      }
      return { score, selected };
    };
    const prior = Math.exp(-Math.abs(step) / 240);
    const horizontalLinesAtStep = scoreLines(horizontal), verticalLinesAtStep = scoreLines(vertical);
    horizontalScores.push(horizontalLinesAtStep.score / width * prior);
    verticalScores.push(verticalLinesAtStep.score / height * prior);
    horizontalLines.push(horizontalLinesAtStep.selected);
    verticalLines.push(verticalLinesAtStep.selected);
  }
  /**
   * Orientation (radians, same convention as the steps) of the edges that voted for the axis's winning lines,
   * read from their own gradients: the weighted mean signed difference between each edge's normal and the
   * step's normal, added to the step angle. A line inside the window reads back near the step; edges of a line
   * past the window all lean the same way and read back past it.
   */
  const supportingOrientation = (lineAxis: StraightenAxis, stepIndex: number) => {
    const angle = (stepIndex - 60) * Math.PI / 720, c = Math.cos(angle), s = Math.sin(angle);
    const [ix, iy] = lineAxis === 'vertical' ? [c, s] : [-s, c];
    const lines = (lineAxis === 'vertical' ? verticalLines : horizontalLines)[stepIndex]!;
    let sum = 0, total = 0;
    for (let edge = 0; edge < edgeCount * 5; edge += 5) {
      const x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!, weight = edges[edge + 4]!;
      const dot = nx * ix + ny * iy;
      if (lineAxis === 'vertical' ? Math.abs(dot) <= .96 : Math.abs(nx * c + ny * s) >= .28 || y <= height * .15 || y >= height * .8) continue;
      const bin = Math.round(lineAxis === 'vertical' ? x * c + y * s : -x * s + y * c) + radius;
      if (!lines.some(line => Math.abs(line - bin) <= 1)) continue;
      const sign = dot < 0 ? -1 : 1;
      sum += weight * Math.atan2(sign * (ix * ny - iy * nx), sign * dot);
      total += weight;
    }
    return total > 0 ? angle + sum / total : angle;
  };
  const verticalPeak = mainBestAxisPeak(verticalScores);
  const horizontalPeak = mainBestAxisPeak(horizontalScores);
  // The alignment gate (|cos| > .96 / < .28) admits edges up to ~16 degrees off each step, so a line lying
  // 15-31 degrees off its axis (a pen or key placed diagonally) still votes near the window's last step, and its
  // votes concentrate more the closer the step gets to the line. Its score maximum therefore lands at the window
  // edge, where the clamp turned it into a 15 degree roll. Reading the winning lines' orientation back from their
  // own gradients tells the two apart: past the window means a product at an angle, not camera roll, so that axis
  // carries no roll evidence. The other axis is used only when its own lines are comparable in strength (the
  // existing .45 ratio); otherwise they are likely the same angled product's short ends.
  const windowEdge = 60 * Math.PI / 720;
  const verticalAliased = Math.abs(supportingOrientation('vertical', verticalPeak.best)) > windowEdge;
  const horizontalAliased = Math.abs(supportingOrientation('horizontal', horizontalPeak.best)) > windowEdge;
  let chosenAxis: StraightenAxis;
  if (axis) chosenAxis = axis;
  else if (verticalAliased !== horizontalAliased) {
    const [kept, dropped] = verticalAliased ? [horizontalPeak, verticalPeak] : [verticalPeak, horizontalPeak];
    if (kept.peak < dropped.peak * .45) { mainAbstentions.weakOtherAxis++; return null; }
    chosenAxis = verticalAliased ? 'horizontal' : 'vertical';
  } else {
    // Architectural verticals stay plumb under horizontal 1-point perspective while receding
    // ceiling, floor, and cabinet lines slope toward the vanishing point. Prefer verticals
    // whenever they form a confident architectural peak relative to horizontals.
    chosenAxis = (verticalPeak.confidence >= .30 && verticalPeak.peak >= horizontalPeak.peak * .45)
      || (verticalPeak.confidence >= .18 && verticalPeak.peak > horizontalPeak.peak * .8)
      ? 'vertical'
      : 'horizontal';
  }
  if (chosenAxis === 'vertical' ? verticalAliased : horizontalAliased) { mainAbstentions.outOfWindow++; return null; }
  const chosen = chosenAxis === 'vertical' ? verticalPeak : horizontalPeak;
  // Scores are the three best lines' gradient weight (capped at 100 per pixel) over the axis length, so a peak
  // under MIN_LINE_EVIDENCE is less than one full-contrast straight edge spanning 5% of the frame: corner
  // pixels of a product at 45 degrees, not a line.
  if (!Number.isFinite(chosen.confidence) || chosen.confidence < .18) return null;
  if (chosen.peak < MIN_LINE_EVIDENCE) { mainAbstentions.noLine++; return null; }
  return { angle: chosen.angle, confidence: chosen.confidence, axis: chosenAxis };
}

type Rgba = readonly [number, number, number, number];
type Paint = (x: number, y: number) => Rgba | null;

function render(width: number, height: number, backdrop: Rgba, paints: readonly Paint[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let rgba: Rgba = [backdrop[0] + ((x * 7 + y * 3) % 3) - 1, backdrop[1], backdrop[2], backdrop[3]];
    for (const paint of paints) rgba = paint(x, y) ?? rgba;
    data.set(rgba, (y * width + x) * 4);
  }
  return data;
}
const rect = (x0: number, y0: number, x1: number, y1: number, rgba: Rgba): Paint =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? rgba : null);
const disk = (cx: number, cy: number, r: number, rgba: Rgba): Paint =>
  (x, y) => ((x - cx) ** 2 + (y - cy) ** 2 <= r * r ? rgba : null);
const tilted = (cx: number, cy: number, hw: number, hh: number, degrees: number, rgba: Rgba): Paint => {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  return (x, y) => {
    const u = (x - cx) * c + (y - cy) * s, v = -(x - cx) * s + (y - cy) * c;
    return Math.abs(u) <= hw && Math.abs(v) <= hh ? rgba : null;
  };
};
const WHITE: Rgba = [246, 246, 244, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const INK: Rgba = [40, 46, 58, 255];

/** A matte from the drawing's own alpha (transparent sources) or from distance to the white backdrop (opaque). */
function matteOf(data: Uint8Array, opaque: boolean): Uint8Array {
  const alpha = new Uint8Array(data.length / 4);
  for (let i = 0; i < alpha.length; i++) {
    const p = i * 4;
    alpha[i] = opaque
      ? Math.min(255, Math.round((Math.abs(data[p]! - 246) + Math.abs(data[p + 1]! - 246) + Math.abs(data[p + 2]! - 244)) * 2))
      : data[p + 3]!;
  }
  return alpha;
}

interface FrameCase {
  readonly width: number; readonly height: number; readonly opaque: boolean; readonly paints: readonly Paint[];
  readonly backdrop?: Rgba;
  /** A matte drawn independently of the pixels, e.g. one that spills over studio white. */
  readonly matte?: (x: number, y: number) => number;
}
const STUDIO: Rgba = [250, 250, 250, 255];
const inside = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const FRAME_CASES: Record<string, FrameCase> = {
  'opaque single product': { width: 160, height: 120, opaque: true, paints: [rect(40, 30, 120, 90, INK)] },
  'opaque product with a soft white spill bridge': {
    width: 160, height: 120, opaque: true,
    paints: [rect(30, 30, 90, 90, INK), rect(90, 58, 118, 62, [226, 226, 224, 255]), rect(118, 50, 130, 70, INK)],
  },
  'studio-white spill joining the product to a small mark': {
    width: 160, height: 120, opaque: true, backdrop: STUDIO,
    paints: [rect(30, 30, 90, 90, INK), rect(110, 54, 116, 62, INK)],
    matte: (x, y) => (inside(x, y, 30, 30, 90, 90) || inside(x, y, 110, 54, 116, 62) || inside(x, y, 90, 56, 110, 60) ? 255 : 0),
  },
  'transparent product with a small speck': {
    width: 160, height: 120, opaque: false,
    paints: [rect(30, 20, 120, 100, [200, 60, 50, 255]), rect(140, 10, 144, 14, [10, 10, 10, 255])],
  },
  'transparent product with a soft fringe beside a speck': {
    width: 160, height: 120, opaque: false,
    paints: [rect(26, 16, 124, 104, [200, 60, 50, 90]), rect(30, 20, 120, 100, [200, 60, 50, 255]),
      rect(130, 40, 134, 44, [10, 10, 10, 255]), rect(128, 38, 136, 46, [10, 10, 10, 60])],
  },
  'product touching the frame edge with a far speck': {
    width: 160, height: 120, opaque: false,
    paints: [rect(0, 0, 90, 120, [30, 90, 160, 255]), rect(150, 60, 154, 64, [30, 90, 160, 255])],
  },
  'cast shadow beside the product': {
    width: 200, height: 150, opaque: true,
    paints: [rect(120, 95, 190, 125, [150, 150, 148, 255]), rect(40, 30, 120, 120, INK), rect(150, 20, 156, 26, INK)],
  },
  'two comparable products': {
    width: 200, height: 120, opaque: false,
    paints: [rect(10, 20, 80, 100, [200, 60, 50, 255]), rect(110, 20, 185, 100, [50, 60, 200, 255])],
  },
  'empty matte': { width: 64, height: 48, opaque: false, paints: [] },
};

function frameInputs(name: string) {
  const c = FRAME_CASES[name]!;
  const data = render(c.width, c.height, c.backdrop ?? (c.opaque ? WHITE : CLEAR), c.paints);
  const alpha = c.matte
    ? Uint8Array.from({ length: c.width * c.height }, (_, i) => c.matte!(i % c.width, Math.floor(i / c.width)))
    : matteOf(data, c.opaque);
  return { source: { width: c.width, height: c.height, data } as RgbaImage, alpha, opaque: c.opaque };
}

interface StraightenCase { readonly width: number; readonly height: number; readonly paints: readonly Paint[]; readonly axis?: StraightenAxis }
const STRAIGHTEN_CASES: Record<string, StraightenCase> = {
  'level rectilinear product': { width: 256, height: 200, paints: [rect(60, 40, 200, 170, INK)] },
  '3 degree tilted rectilinear product': { width: 256, height: 200, paints: [tilted(128, 100, 80, 60, 3, INK)] },
  '-3 degree tilted product, wide frame': { width: 512, height: 259, paints: [tilted(256, 130, 180, 80, -3, INK)] },
  'tilted product forced vertical': { width: 256, height: 200, paints: [tilted(128, 100, 80, 60, 3, INK)], axis: 'vertical' },
  'tilted product forced horizontal': { width: 256, height: 200, paints: [tilted(128, 100, 80, 60, -2, INK)], axis: 'horizontal' },
  'round product proposes nothing': { width: 256, height: 200, paints: [disk(128, 100, 70, INK)] },
  'diagonal bar past the window': { width: 256, height: 256, paints: [tilted(128, 128, 110, 10, 25, INK)] },
  'diagonal bar with a level shelf': {
    width: 256, height: 256, paints: [tilted(128, 110, 110, 10, 24, INK), rect(10, 180, 246, 186, INK)],
  },
  'striped texture at 10 degrees': {
    width: 200, height: 200,
    paints: [(x, y) => (Math.floor((-x * Math.sin(0.1745) + y * Math.cos(0.1745)) / 9) % 2 === 0 ? INK : null)],
  },
  'blank frame': { width: 64, height: 64, paints: [] },
  'too small': { width: 6, height: 6, paints: [rect(1, 1, 5, 5, INK)] },
};

function straightenSample(name: string): StraightenSample {
  const c = STRAIGHTEN_CASES[name]!;
  return { width: c.width, height: c.height, data: render(c.width, c.height, WHITE, c.paints) };
}

describe('framingProductMatte (es-tier0next)', () => {
  for (const name of Object.keys(FRAME_CASES)) {
    it(`matches main on ${name}`, () => {
      const { source, alpha, opaque } = frameInputs(name);
      const expected = mainFramingProductMatte(alpha, source, opaque);
      const passes = framingMatteWork.thresholdPasses;
      const actual = framingProductMatte(alpha, source, opaque);
      expect(framingMatteWork.thresholdPasses - passes).toBeGreaterThanOrEqual(1);
      expect(actual === alpha).toBe(expected === alpha);
      expect(Array.from(actual)).toEqual(Array.from(expected));
    });
  }

  it('covers the keep pass, the trimmed relabel and the early returns', () => {
    const outcomes = Object.keys(FRAME_CASES).map(name => {
      const { source, alpha, opaque } = frameInputs(name);
      const before = { ...framingMatteWork };
      const out = framingProductMatte(alpha, source, opaque);
      return {
        name, same: out === alpha,
        thresholds: framingMatteWork.thresholdPasses - before.thresholdPasses,
        keeps: framingMatteWork.keepPasses - before.keepPasses,
      };
    });
    expect(outcomes.some(o => o.keeps === 1 && !o.same)).toBe(true);
    expect(outcomes.find(o => o.name === 'studio-white spill joining the product to a small mark'))
      .toMatchObject({ same: false, thresholds: 2, keeps: 1 });
    expect(outcomes.find(o => o.name === 'two comparable products')).toMatchObject({ same: true, keeps: 0 });
    expect(outcomes.find(o => o.name === 'empty matte')).toMatchObject({ same: true, thresholds: 1, keeps: 0 });
    for (const o of outcomes) expect(o.thresholds).toBeLessThanOrEqual(2);
  });
});

describe('proposeStraighten (es-tier0next)', () => {
  for (const name of Object.keys(STRAIGHTEN_CASES)) {
    it(`matches main on ${name}`, () => {
      const sample = straightenSample(name);
      const axis = STRAIGHTEN_CASES[name]!.axis;
      const mainBefore = { ...mainAbstentions };
      const expected: StraightenProposal | null = mainProposeStraighten(sample, axis);
      const before = { ...straightenAbstentions };
      const partitions = straightenWork.edgePartitions;
      const actual = proposeStraighten(sample, axis);
      expect(actual).toEqual(expected);
      for (const key of Object.keys(mainAbstentions) as (keyof typeof mainAbstentions)[]) {
        expect(straightenAbstentions[key] - before[key]).toBe(mainAbstentions[key] - mainBefore[key]);
      }
      // The axis partition is one pass per call, not one per step.
      expect(straightenWork.edgePartitions - partitions).toBeLessThanOrEqual(1);
    });
  }

  it('proposes on the tilted product, abstains on the round one and votes once per call', () => {
    const partitions = straightenWork.edgePartitions;
    const tilt = proposeStraighten(straightenSample('3 degree tilted rectilinear product'));
    expect(tilt).not.toBeNull();
    expect(Math.abs(tilt!.angle * 180 / Math.PI)).toBeGreaterThan(2);
    expect(proposeStraighten(straightenSample('round product proposes nothing'))).toBeNull();
    expect(straightenWork.edgePartitions - partitions).toBe(2);
  });
});

describe('tier-0 production path (rule 12)', () => {
  it('buildTier0SceneModel reaches both changed functions', () => {
    const width = 240, height = 200;
    const data = render(width, height, WHITE, [rect(70, 50, 170, 160, INK), rect(200, 20, 204, 24, INK)]);
    const frame = framingMatteWork.thresholdPasses, straighten = straightenWork.edgePartitions;
    const scene = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'tier0next',
    });
    expect(scene).not.toBeNull();
    expect(framingMatteWork.thresholdPasses - frame).toBeGreaterThanOrEqual(1);
    expect(straightenWork.edgePartitions - straighten).toBe(1);
  });
});
