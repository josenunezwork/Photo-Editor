import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { detectScatteredSpecks, protectedNounsFromGoal, scatteredDefectRoute, type ScatteredSpeckTrace } from './scatteredSpecks';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneRawSegmentMask } from './sceneModelTypes';

describe('scattered small-defect routing', () => {
  it.each([
    ['crumbs on the table', 'crumbs', 'table'],
    ['crumbs', 'crumbs', null],
    ['bread crumbs', 'crumbs', null],
    ['the dust on the lens', 'dust', 'lens'],
    ['dust specks', 'dust', null],
    ['dust spots', 'dust', null],
    ['specks', 'specks', null],
    ['tiny white specks on the counter', 'specks', 'counter'],
    ['lint on the sweater', 'lint', 'sweater'],
    ['sawdust from the workbench', 'sawdust', 'workbench'],
    ['debris on the floor', 'debris', 'floor'],
    ['stray flecks', 'flecks', null],
    ['small particles', 'particles', null],
    ['grit', 'grit', null],
    ['crumb', 'crumb', null],
  ])('routes %j to the speck detector', (noun, head, surface) => {
    const route = scatteredDefectRoute(noun);
    expect(route).not.toBeNull();
    expect(route!.head).toBe(head);
    expect(route!.surface).toBe(surface);
  });

  it.each([
    'mug', 'green mug', 'white charging cable and its plugs', 'logo', 'watermark', 'dust jacket', 'dustpan', 'crumb cake',
    'scratches', 'dust spot', 'stain', 'person', 'dust bag on the shelf', 'plate with crumbs',
  ])('keeps %j on the ordinary detector', noun => {
    expect(scatteredDefectRoute(noun)).toBeNull();
  });

  it('reads the polarity a person names', () => {
    expect(scatteredDefectRoute('white specks')!.polarity).toBe('light');
    expect(scatteredDefectRoute('dark specks on the counter')!.polarity).toBe('dark');
    expect(scatteredDefectRoute('crumbs')!.polarity).toBeNull();
  });

  it('knows singular from plural', () => {
    expect(scatteredDefectRoute('crumbs')!.plural).toBe(true);
    expect(scatteredDefectRoute('dust')!.plural).toBe(true);
    expect(scatteredDefectRoute('crumb')!.plural).toBe(false);
    expect(scatteredDefectRoute('speck on the lens')!.plural).toBe(false);
  });
});

describe('protected nouns in the goal', () => {
  it('reads the kept objects of the live mug request', () => {
    expect(protectedNounsFromGoal('Remove the crumbs from the table, keep the mug, spoon and plate exactly as they are.'))
      .toEqual(['mug', 'spoon', 'plate']);
  });

  it.each([
    ['Clean the dust off the desk but leave the keyboard alone', ['keyboard']],
    ['remove the lint except the buttons', ['buttons']],
    ['remove the crumbs without touching the knife or the fork', ['knife', 'fork']],
    ['remove the crumbs', []],
    ['remove the crumbs and keep it natural', []],
  ])('%j', (goal, nouns) => {
    expect(protectedNounsFromGoal(goal)).toEqual(nouns);
  });
});

// A wood table with a glare patch (the live w12-mug photo, 2026-12-07): crumbs read light on the dark wood, light or
// dark on the bright patch, thin bright sheen streaks cross the patch, and long dark grain lines cross everything.
const GW = 480, GH = 320;
const mugCx = 100, mugCy = 100, mugR = 42;

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

interface GlareFixture {
  data: Uint8Array;
  mug: Uint8Array;
  specks: { kind: 'light-wood' | 'light-glare' | 'dark-glare'; pixels: number[] }[];
  grain: number[];
  sheen: number[];
}

function glareFixture(seed = 11): GlareFixture {
  const rand = lcg(seed);
  const n = GW * GH;
  const mug = new Uint8Array(n);
  const glare = new Float32Array(n);
  const lum = new Float32Array(n);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x;
    if ((x - mugCx) ** 2 + (y - mugCy) ** 2 <= mugR * mugR) mug[i] = 255;
    glare[i] = Math.exp(-(((x - 330) / 85) ** 2) - (((y - 210) / 70) ** 2));
    lum[i] = 10 * Math.sin(y * 0.31 + 2 * Math.sin(x * 0.02)) + (rand() - 0.5) * 8;
  }
  // Bright sheen streaks across the patch, a few pixels apart: the main pass's candidates run together along them.
  const sheen: number[] = [];
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x;
    if (glare[i]! > 0.35 && Math.floor(y + 0.07 * x) % 7 === 0) { lum[i]! += 45 * glare[i]!; sheen.push(i); }
  }
  // Long dark grain lines across the whole table, the patch included.
  const grain: number[] = [];
  const nearGrain = new Uint8Array(n);
  for (let k = 0; k < 16; k++) {
    const y0 = 10 + rand() * (GH - 20), x0 = rand() * (GW - 200), length = 120 + Math.floor(rand() * 140), slope = 0.12 * (rand() - 0.5);
    for (let t = 0; t < length; t++) {
      const x = Math.round(x0 + t), y = Math.round(y0 + slope * t);
      if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      const i = y * GW + x;
      if (mug[i]) continue;
      lum[i]! -= 42;
      grain.push(i);
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const yy = y + dy, xx = x + dx;
        if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) nearGrain[yy * GW + xx] = 1;
      }
    }
  }
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const l = lum[i]!, g = 120 * glare[i]!;
    data.set([118 + l + g, 66 + l * 0.7 + g, 40 + l * 0.45 + g, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), i * 4);
    if (mug[i]) data.set([108, 128, 78, 255], i * 4);
  }
  const specks: GlareFixture['specks'] = [];
  const taken = new Uint8Array(n);
  const want = { 'light-wood': 22, 'light-glare': 11, 'dark-glare': 11 };
  const colour = { 'light-wood': [222, 200, 158], 'light-glare': [252, 244, 222], 'dark-glare': [74, 36, 20] };
  for (const kind of ['light-wood', 'light-glare', 'dark-glare'] as const) {
    let placed = 0, tries = 0;
    while (placed < want[kind] && tries++ < 20000) {
      const r = 1.3 + rand() * 1.7;
      const cx = 6 + Math.floor(rand() * (GW - 12)), cy = 6 + Math.floor(rand() * (GH - 12));
      const g = glare[cy * GW + cx]!;
      if (kind === 'light-wood' ? g > 0.1 : g < 0.5) continue;
      if ((cx - mugCx) ** 2 + (cy - mugCy) ** 2 <= (mugR + 14) ** 2) continue;
      const pixels: number[] = [];
      let clash = false;
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * GW + x;
        if (taken[i] || nearGrain[i]) clash = true;
        pixels.push(i);
      }
      if (clash) continue;
      for (let y = cy - 9; y <= cy + 9; y++) for (let x = cx - 9; x <= cx + 9; x++) {
        if (x >= 0 && y >= 0 && x < GW && y < GH) taken[y * GW + x] = 1;
      }
      for (const i of pixels) data.set([...colour[kind], 255], i * 4);
      specks.push({ kind, pixels });
      placed++;
    }
  }
  // Specular highlights on the protected mug look exactly like crumbs.
  for (const [dx, dy] of [[-20, -10], [0, -30], [15, 20], [30, 0], [-34, 14]]) {
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) data.set([240, 236, 220, 255], ((mugCy + dy + y) * GW + mugCx + dx + x) * 4);
  }
  // The halo around a crumb that sits on a streak may cover the streak next to it; only the rest is counted.
  const nearSpeck = new Uint8Array(n);
  for (const speck of specks) for (const i of speck.pixels) {
    const x = i % GW, y = (i - x) / GW;
    for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
      const yy = y + dy, xx = x + dx;
      if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) nearSpeck[yy * GW + xx] = 1;
    }
  }
  return { data, mug, specks, grain, sheen: sheen.filter(i => !nearSpeck[i]) };
}

function scoreGlare(f: GlareFixture, mask: Uint8Array) {
  const found = f.specks.filter(speck => speck.pixels.filter(i => mask[i]! >= 128).length >= speck.pixels.length / 2);
  const share = (pixels: readonly number[]) => pixels.filter(i => mask[i]! >= 128).length / Math.max(1, pixels.length);
  let onMug = 0;
  for (let i = 0; i < mask.length; i++) if (f.mug[i] && mask[i]) onMug++;
  return {
    found: found.length / f.specks.length,
    dark: found.filter(s => s.kind === 'dark-glare').length,
    glareLight: found.filter(s => s.kind === 'light-glare').length,
    grain: share(f.grain), sheen: share(f.sheen), onMug,
  };
}

describe('crumbs on a glare patch', () => {
  it('builds the fixture it describes', () => {
    const f = glareFixture();
    expect(f.specks.filter(s => s.kind === 'light-wood')).toHaveLength(22);
    expect(f.specks.filter(s => s.kind === 'light-glare')).toHaveLength(11);
    expect(f.specks.filter(s => s.kind === 'dark-glare')).toHaveLength(11);
    expect(f.grain.length).toBeGreaterThan(1500);
  });

  it('finds light and dark crumbs on the patch, not the grain lines, sheen streaks or the protected mug', () => {
    const f = glareFixture();
    const allowed = new Uint8Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      allowed[y * GW + x] = (x - mugCx) ** 2 + (y - mugCy) ** 2 <= (mugR + 6) ** 2 ? 0 : 1;
    }
    const result = detectScatteredSpecks({ source: { width: GW, height: GH, data: f.data } as never, allowed, polarity: null, plural: true });
    expect(result.status).toBe('found');
    const score = scoreGlare(f, result.status === 'found' ? result.alpha : new Uint8Array(GW * GH));
    expect(score.dark, 'dark crumbs on the patch').toBeGreaterThanOrEqual(10);
    expect(score.glareLight, 'light crumbs on the patch').toBeGreaterThanOrEqual(10);
    expect(score.found, 'crumbs found').toBeGreaterThanOrEqual(0.9);
    expect(score.grain, 'grain lines selected').toBeLessThan(0.03);
    expect(score.sheen, 'sheen streaks selected').toBeLessThan(0.03);
    expect(score.onMug).toBe(0);
  });

  it.each([11, 12, 13, 14])('adds nothing through the late passes on the glare fixture (seed %i)', seed => {
    const f = glareFixture(seed);
    const allowed = new Uint8Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      allowed[y * GW + x] = (x - mugCx) ** 2 + (y - mugCy) ** 2 <= (mugR + 6) ** 2 ? 0 : 1;
    }
    const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
    detectScatteredSpecks({ source: { width: GW, height: GH, data: f.data } as never, allowed, polarity: null, plural: true, trace });
    expect(trace).toEqual({ secondSign: 0, pairs: 0 });
  });

  it('reaches the patch crumbs through the scene model, the way a live "remove the crumbs" request grounds them', async () => {
    const f = glareFixture();
    const table = Uint8Array.from(f.mug, v => (v ? 0 : 255));
    const answer = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: GW, height: GH, score: 0.95, scoreKind: 'predicted-iou' });
    const answers: Record<string, readonly SceneRawSegmentMask[]> = { mug: [answer(f.mug)], table: [answer(table)] };
    const s = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(GW, GH, f.data)!, nativeSize: { width: GW, height: GH }, documentRevision: 'glare-specks',
      tools: { segmentText: async noun => answers[noun] ?? [] },
    })!;
    const result = await s.groundPartQuery('crumbs', { kind: 'find', noun: 'crumbs on the table', count: 'all' }, undefined, {
      goal: 'Remove the crumbs from the table, keep the mug exactly as it is.',
    });
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const score = scoreGlare(f, s.getPart('crumbs')!.mask.resolveWorkingMask());
    expect(score.dark, 'dark crumbs on the patch').toBeGreaterThanOrEqual(10);
    expect(score.found, 'crumbs found').toBeGreaterThanOrEqual(0.9);
    expect(score.grain, 'grain lines selected').toBeLessThan(0.03);
    expect(score.onMug).toBe(0);
  });
});
