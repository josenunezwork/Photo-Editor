import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { cutoutBorderStatistics, removeEnclosedBackground, trimSpillWork, trimStudioWhiteMatteSpill } from './cutoutDetails';
import { labelComponents } from './morphology';

// es-trimspill: trimStudioWhiteMatteSpill was cut with exact-output changes (one fused first pass that also finds the
// subject's bounding box, a byte table for frame-touching paper ids, and the keep pass plus the output conversion
// bounded to that box as typed loops). The reference below is main's code at 277ffb79e3, verbatim but for its name.

/** Recover studio white inside a broad subject matte. Only frame-connected color and proven holes count. */
function mainTrimStudioWhiteMatteSpill(source: PixelBuffer, subject: Uint8Array): Uint8Array {
  const { width, height, data } = source;
  const stats = cutoutBorderStatistics(source);
  if (!stats || stats.sigma > 2 || stats.mean.some(value => value < 247) || subject.length !== width * height) return subject;
  const paper = new Uint8Array(subject.length);
  let spilled = false, foreground = 0;
  const distance = (i: number) => Math.max(
    Math.abs(data[4 * i]! - stats.mean[0]!),
    Math.abs(data[4 * i + 1]! - stats.mean[1]!),
    Math.abs(data[4 * i + 2]! - stats.mean[2]!),
  );
  for (let i = 0; i < subject.length; i++) {
    if (data[4 * i + 3] !== 255) return subject;
    const delta = distance(i);
    paper[i] = delta <= 14 ? 1 : 0;
    if (!subject[i]) continue;
    if (paper[i]) spilled = true;
    else if (subject[i]! >= 128 && delta >= 32) foreground++;
  }
  if (!spilled || foreground < Math.max(16, subject.length * 0.01)) return subject;
  const { components, labels } = labelComponents(paper, width, height, 4);
  const exterior = new Set(components.filter(part => part.touchesFrame).map(part => part.id));
  const normalized = new Float32Array(subject.length);
  let changed = false;
  for (let i = 0; i < subject.length; i++) {
    const keep = subject[i] && exterior.has(labels[i]!) ? Math.max(0, (distance(i) - 6) / 8) : 1;
    normalized[i] = subject[i]! * keep / 255;
    if (keep < 1) changed = true;
  }
  const removedHoles = removeEnclosedBackground(source, normalized, stats, { studioJpeg: true });
  return changed || removedHoles ? Uint8Array.from(normalized, value => Math.round(value * 255)) : subject;
}

type Rgba = readonly [number, number, number, number];
type Paint = (x: number, y: number) => Rgba | null;
const rect = (x0: number, y0: number, x1: number, y1: number, rgba: Rgba): Paint =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? rgba : null);
const disk = (cx: number, cy: number, r: number, rgba: Rgba): Paint =>
  (x, y) => ((x - cx) ** 2 + (y - cy) ** 2 <= r * r ? rgba : null);
const STUDIO: Rgba = [251, 251, 250, 255];
const INK: Rgba = [40, 46, 58, 255];
const SHADOW: Rgba = [205, 205, 203, 255];
const CREAM: Rgba = [236, 236, 232, 255];

function render(width: number, height: number, backdrop: Rgba, paints: readonly Paint[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let rgba: Rgba = [backdrop[0] - ((x * 7 + y * 3) % 2), backdrop[1], backdrop[2], backdrop[3]];
    for (const paint of paints) rgba = paint(x, y) ?? rgba;
    data.set(rgba, (y * width + x) * 4);
  }
  return data;
}
type Matte = (x: number, y: number) => number;
const box = (x0: number, y0: number, x1: number, y1: number, value = 255): Matte =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? value : 0);
const round = (cx: number, cy: number, r: number): Matte => (x, y) => ((x - cx) ** 2 + (y - cy) ** 2 <= r * r ? 255 : 0);
const union = (...mattes: Matte[]): Matte => (x, y) => mattes.reduce((m, f) => Math.max(m, f(x, y)), 0);
const minus = (outer: Matte, hole: Matte): Matte => (x, y) => (hole(x, y) ? 0 : outer(x, y));

interface Cell { readonly width: number; readonly height: number; readonly paints: readonly Paint[]; readonly matte: Matte; readonly backdrop?: Rgba }
const CELLS: Record<string, Cell> = {
  'white sweep with a grey cast shadow': {
    width: 160, height: 120, paints: [rect(40, 30, 100, 90, INK), rect(100, 70, 140, 92, SHADOW)],
    matte: union(box(32, 24, 146, 98, 200), box(40, 30, 100, 90)),
  },
  'near-white product touching the frame edge': {
    width: 140, height: 100, paints: [rect(0, 20, 70, 100, CREAM), rect(10, 40, 60, 80, INK)],
    matte: box(0, 14, 80, 100),
  },
  'near-white product with its matte on the frame edge': {
    width: 140, height: 100, paints: [rect(8, 20, 70, 92, CREAM), rect(16, 40, 60, 80, INK)],
    matte: box(0, 14, 80, 100),
  },
  'empty matte': { width: 64, height: 48, paints: [rect(20, 10, 40, 30, INK)], matte: () => 0 },
  'full matte': { width: 96, height: 72, paints: [rect(20, 10, 70, 60, INK)], matte: () => 255 },
  'matte with holes': {
    width: 180, height: 140, paints: [rect(30, 30, 150, 110, INK), rect(70, 60, 90, 80, STUDIO), rect(110, 60, 118, 68, STUDIO)],
    matte: union(minus(box(24, 24, 156, 116), box(70, 60, 90, 80)), box(20, 20, 160, 26, 180)),
  },
  'enclosed studio hole only': {
    width: 180, height: 140, paints: [rect(30, 30, 150, 110, INK), disk(90, 70, 12, STUDIO)],
    matte: box(30, 30, 150, 110),
  },
  'transparent source': {
    width: 120, height: 90, paints: [rect(30, 20, 90, 70, INK), rect(110, 80, 112, 82, [251, 251, 250, 0])],
    matte: box(26, 16, 94, 74),
  },
  '1xN frame': { width: 1, height: 64, paints: [rect(0, 20, 1, 44, INK)], matte: box(0, 14, 1, 50) },
  'Nx1 frame': { width: 64, height: 1, paints: [rect(20, 0, 44, 1, INK)], matte: box(14, 0, 50, 1) },
  'soft matte spilling across the whole sweep': {
    width: 200, height: 150, paints: [disk(100, 75, 40, INK), rect(150, 20, 156, 26, INK)],
    matte: union(box(4, 4, 196, 146, 90), round(100, 75, 44), box(150, 20, 156, 26)),
  },
};

function cellInputs(name: string): { source: PixelBuffer; subject: Uint8Array } {
  const c = CELLS[name]!;
  const data = render(c.width, c.height, c.backdrop ?? STUDIO, c.paints);
  const subject = Uint8Array.from({ length: c.width * c.height }, (_, i) => c.matte(i % c.width, Math.floor(i / c.width)));
  return { source: { width: c.width, height: c.height, data } as PixelBuffer, subject };
}

function subjectBox(subject: Uint8Array, width: number) {
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  for (let i = 0; i < subject.length; i++) if (subject[i]) {
    const x = i % width, y = (i - x) / width;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return maxX < 0 ? 0 : (maxX - minX + 1) * (maxY - minY + 1);
}

describe('trimStudioWhiteMatteSpill (es-trimspill)', () => {
  for (const name of Object.keys(CELLS)) {
    it(`matches main on ${name}`, () => {
      const { source, subject } = cellInputs(name);
      const expected = mainTrimStudioWhiteMatteSpill(source, subject.slice());
      const before = subject.slice();
      const actual = trimStudioWhiteMatteSpill(source, subject);
      expect(Array.from(subject)).toEqual(Array.from(before));
      expect(Array.from(actual)).toEqual(Array.from(expected));
    });
  }

  it('returns the input object exactly when main does', () => {
    for (const name of Object.keys(CELLS)) {
      const { source, subject } = cellInputs(name);
      const mainSame = mainTrimStudioWhiteMatteSpill(source, subject) === subject;
      expect([name, trimStudioWhiteMatteSpill(source, subject) === subject]).toEqual([name, mainSame]);
    }
  });

  it('covers every changed branch and visits only the subject box', () => {
    const rows = Object.keys(CELLS).map(name => {
      const { source, subject } = cellInputs(name);
      const visits = trimSpillWork.boundedVisits;
      const out = trimStudioWhiteMatteSpill(source, subject);
      return { name, same: out === subject, visits: trimSpillWork.boundedVisits - visits, box: subjectBox(subject, source.width), frame: subject.length };
    });
    const row = (name: string) => rows.find(r => r.name === name)!;
    // Early exits: no backdrop proof (1xN, Nx1 have no 3x3 border), transparent pixel outside the box, empty matte.
    for (const name of ['1xN frame', 'Nx1 frame', 'transparent source', 'empty matte', 'near-white product touching the frame edge']) expect(row(name)).toMatchObject({ same: true, visits: 0 });
    // Trimmed cells: keep pass plus output conversion, each over the box only.
    for (const name of ['white sweep with a grey cast shadow', 'near-white product with its matte on the frame edge', 'matte with holes', 'full matte',
      'soft matte spilling across the whole sweep']) {
      const r = row(name);
      expect(r.same).toBe(false);
      expect(r.visits).toBe(2 * r.box);
    }
    expect(row('white sweep with a grey cast shadow').box).toBeLessThan(row('white sweep with a grey cast shadow').frame / 2);
    // A hole proven by removeEnclosedBackground alone still converts the box.
    expect(row('enclosed studio hole only')).toMatchObject({ same: false });
    expect(row('enclosed studio hole only').visits).toBe(2 * row('enclosed studio hole only').box);
  });
});

describe('tier-0 production path (rule 12)', () => {
  it('buildTier0SceneModel reaches the bounded trim passes', () => {
    const width = 240, height = 200;
    const data = render(width, height, STUDIO, [rect(70, 50, 170, 160, INK), rect(170, 120, 200, 165, [215, 215, 213, 255])]);
    const visits = trimSpillWork.boundedVisits;
    const scene = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'trimspill',
    });
    expect(scene).not.toBeNull();
    expect(trimSpillWork.boundedVisits - visits).toBeGreaterThan(0);
  });
});
