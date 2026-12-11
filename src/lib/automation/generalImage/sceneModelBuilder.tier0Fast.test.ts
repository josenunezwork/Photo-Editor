import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import * as analysis from './sceneModelAnalysis';
import { buildTier0SceneModel } from './sceneModelBuilder';
import type { ScenePart } from './sceneModelTypes';

// The tier-0 speed cuts (es-tier0fast) must leave every scene model bit-identical. The digests below were recorded from
// main's sceneModelAnalysis.ts (e2c556629a) on these synthetic scenes; each scene reaches a changed helper.

type Rgb = readonly [number, number, number];
type Paint = (x: number, y: number) => (Rgb & { a?: number }) | readonly [number, number, number, number] | null;

function render(width: number, height: number, backdrop: Rgb | null, paints: readonly Paint[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    let rgba: readonly number[] | null = backdrop ? [backdrop[0] + ((x * 7 + y * 3) % 3) - 1, backdrop[1], backdrop[2], 255] : [0, 0, 0, 0];
    for (const paint of paints) {
      const hit = paint(x, y);
      if (hit) rgba = hit.length === 4 ? hit : [hit[0], hit[1], hit[2], 255];
    }
    data[p] = rgba![0]!; data[p + 1] = rgba![1]!; data[p + 2] = rgba![2]!; data[p + 3] = rgba![3]!;
  }
  return data;
}

const box = (x0: number, y0: number, x1: number, y1: number, rgb: Rgb): Paint =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? rgb : null);
const shaded = (x0: number, y0: number, x1: number, y1: number): Paint =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? [60 + ((x - x0) >> 2), 70, 90 + ((y - y0) >> 3)] as const : null);
const stripes = (x0: number, y0: number, x1: number, y1: number): Paint =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? ((y >> 3) & 1 ? [40, 44, 52] as const : [150, 152, 160] as const) : null);
const tilted = (cx: number, cy: number, hw: number, hh: number, degrees: number): Paint => {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  return (x, y) => {
    const u = (x - cx) * c + (y - cy) * s, v = -(x - cx) * s + (y - cy) * c;
    if (Math.abs(u) > hw || Math.abs(v) > hh) return null;
    return Math.round(u / 6) % 2 === 0 ? [30, 34, 40] as const : [120, 90, 70] as const;
  };
};
const glyphs = (x0: number, y0: number, count: number): Paint =>
  (x, y) => {
    const gx = x - x0, gy = y - y0;
    if (gy < 0 || gy >= 9 || gx < 0 || gx >= count * 8) return null;
    const cell = gx % 8;
    return cell < 5 && (cell === 0 || cell === 4 || gy === 0 || gy === 4) ? [30, 30, 36] as const : null;
  };

const WHITE: Rgb = [246, 246, 244];
const SCENES: Record<string, { width: number; height: number; data: () => Uint8Array }> = {
  'plain product': { width: 240, height: 200, data: () => render(240, 200, WHITE, [shaded(70, 50, 170, 160)]) },
  'periodic surface': { width: 240, height: 200, data: () => render(240, 200, WHITE, [stripes(60, 40, 180, 170)]) },
  'margin marks': {
    width: 260, height: 220,
    data: () => render(260, 220, WHITE, [shaded(90, 60, 170, 150), glyphs(80, 190, 6), glyphs(14, 100, 3)]),
  },
  'tilted product, large frame': {
    width: 640, height: 540,
    data: () => render(640, 540, [180, 176, 170], [tilted(320, 270, 180, 120, 4), box(0, 420, 640, 540, [120, 110, 96])]),
  },
  'two products': { width: 260, height: 200, data: () => render(260, 200, WHITE, [shaded(30, 50, 110, 160), shaded(150, 60, 230, 150)]) },
  'transparent source': { width: 220, height: 200, data: () => render(220, 200, null, [shaded(60, 40, 160, 170), stripes(80, 60, 140, 150)]) },
};

const EXPECTED_DIGESTS: Record<string, string> = {
  'plain product': '664f390be13101703caf3744bdc7a0163c482599dee46f038adcdc7251f923d7',
  'periodic surface': '7b4915b7e527054cf2c48aec758de1baa3329a4452643d24672741d0a630bbc9',
  'margin marks': 'f86a7205d1b94302d49a6428afe315f40b4153126788cfa89722c08b83e75fe7',
  'tilted product, large frame': '045c8fa3096bc94c76a414c085a5a0bb7d60234e8d36d162a3341d119f11d4a4',
  'two products': 'fbb992c2abe24686c2ca5f6591c916297c7299af01d68ca22c6bd6cc3c24e41c',
  'transparent source': '17011b8ded5866c422c26e49715e1e329c6c77b17d56bdab359944b848ed1007',
};

function ser(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
  if (ArrayBuffer.isView(value)) {
    const v = value as Uint8Array;
    return { len: v.length, sha: createHash('sha256').update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest('hex') };
  }
  if (value instanceof Map) return [...value.entries()].map(([k, v]) => [k, ser(v)]);
  if (Array.isArray(value)) return value.map(ser);
  return Object.fromEntries(Object.keys(value).map(k => [k, ser((value as Record<string, unknown>)[k])]));
}

function build(name: string) {
  const scene = SCENES[name]!;
  const pixels = encodeGeneralImagePixels(scene.width, scene.height, scene.data())!;
  return buildTier0SceneModel({ pixels, nativeSize: { width: scene.width, height: scene.height }, documentRevision: name })!;
}

/** Parts (bounds, surfaces, masks, mark cores), picks, geometry, relations, corner repairs and frame facts. */
function serialise(model: ReturnType<typeof build>) {
  const s = model as unknown as Record<string, unknown> & { parts: Map<string, ScenePart> };
  const parts = [...s.parts.values()].map(part => ({
    ...(ser({ ...part, mask: undefined }) as object),
    mask: { ...(ser(part.mask) as object), working: ser(part.mask.resolveWorkingMask()) },
  }));
  return { sourceSha256: s.sourceSha256, parts, picks: ser(s.nameToPick), geometry: ser(s._geometry), relations: ser(s._relations),
    cornerRepairs: ser(s.cornerRepairs), frameFacts: ser(s.frameFacts) };
}

describe('tier-0 scene model speed cuts (es-tier0fast)', () => {
  it.each(Object.keys(SCENES))('%s: scene model is deep-equal to main', name => {
    const model = serialise(build(name));
    const digest = createHash('sha256').update(JSON.stringify(model)).digest('hex');
    if (process.env.TIER0_FAST_PRINT) console.log(`DIGEST ${JSON.stringify(name)}: '${digest}',`);
    expect(digest).toBe(EXPECTED_DIGESTS[name]);
  });

  it('each scene reaches the helper it covers', () => {
    const kinds = (name: string) => [...((build(name) as unknown as { parts: Map<string, { provenance: string; surface?: { periodicity: { isPeriodic: boolean } } }> }).parts.values())];
    expect(kinds('margin marks').filter(part => part.provenance === 'tier0-margin-mark').length).toBeGreaterThan(0);
    expect(kinds('periodic surface').some(part => part.surface?.periodicity.isPeriodic)).toBe(true);
    const geometry = build('tilted product, large frame').geometry;
    expect(geometry.working.width).toBeGreaterThan(512); // downsampleForStraighten reduces this frame
    expect(geometry.tilt.verticalDegrees !== null || geometry.tilt.horizontalDegrees !== null).toBe(true);
    expect(build('transparent source').geometry.backdrop).toBe('transparent');
  });

  it('computes the straighten edge field once per build, shared by both tilt axes', () => {
    const counters = (analysis as unknown as { tier0AnalysisCounters?: { axisEdgeFields: number } }).tier0AnalysisCounters;
    expect(counters).toBeDefined();
    for (const name of Object.keys(SCENES)) {
      const before = counters!.axisEdgeFields;
      build(name);
      expect(counters!.axisEdgeFields - before, name).toBe(1);
    }
  });
});
