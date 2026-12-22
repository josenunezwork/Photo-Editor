import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { parseJob, parseRow, type Row, CAPS, json, sha256 } from './contract';
import { cropFor, design, markerFor, crosses, type Marker } from './design';
import { heroFrameProof } from './render';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, parseJsonBytes, parseSavedPlan } from './io';
import {
  assertInkClear,
  badgeBox,
  leaderTouches,
  markerTouches,
  pairClear,
  project,
  protectedMarkers,
  segmentDistance,
  CLEARANCE,
} from './keepClear';
const row: Row = { id: 'A', photo: 'photo.jpg', sha256: 'a'.repeat(64), title: 'Low-top shoe', approved: true,
  features: [{ label: 'Round eyelets', verified: true, anchor: { x: 500, y: 500 }, region: { left: 400, top: 400, right: 600, bottom: 600 } },
    { label: 'Heel panel', verified: true, anchor: { x: 1200, y: 1100 }, region: { left: 1100, top: 1000, right: 1300, bottom: 1200 } }] };
const job = { version: 1, photoRoot: '/photos', font: { path: '/font.ttf', sha256: 'a'.repeat(64), licensed: true, license: 'local raster use' },
  designer: { name: 'Designer', attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1', rows: [row] };
describe('closed approved feature geometry', () => {
  it('preserves exact literals and disjoint source regions', () => {
    expect(parseJob(job).rows).toEqual([row]); expect(parseRow(row, 2000, 2000)).toEqual(row);
  });
  it.each([
    (r: Row) => { r.features[0].anchor.x = 2001; },
    (r: Row) => { r.features[0].region.left = -1; },
    (r: Row) => { r.features[1] = structuredClone(r.features[0]); },
    (r: Row) => { r.features[0].label = 'Certified diamond'; },
    (r: Row) => { Object.assign(r.features[0], { verified: false }); },
    (r: Row) => { Object.assign(r, { approved: false }); },
    (r: Row) => { r.features[0].region.right = 410; },
    (r: Row) => { Object.assign(r.features[0], { hiddenClaim: 'new' }); },
  ])('holds invalid source instructions without rewriting them', mutate => {
    const r = structuredClone(row); mutate(r); expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it('refuses traversal, collision, unknown sizes and extra job authority', () => {
    expect(() => parseJob({ ...job, targets: [{ width: 240, height: 180 }] })).toThrow();
    expect(() => parseJob({ ...job, rows: [row, { ...row, id: 'a' }] })).toThrow();
    expect(() => parseJob({ ...job, rows: [{ ...row, photo: '../source.jpg' }] })).toThrow();
    expect(() => parseJob({ ...job, provider: 'remote' })).toThrow();
    for (const authority of ['path', 'crop', 'trim', 'threshold', 'background', 'provider', 'script']) {
      expect(() => parseJob({ ...job, rows: [{ ...row, [authority]: 'inferred' }] })).toThrow();
    }
  });
  it('keeps all evidence inside two source-anchored non-upscaled crops in both layouts', () => {
    for (const target of ['landscape', 'square'] as const) {
      const d = design(target);
      for (const [i, f] of row.features.entries()) {
        const c = cropFor(f, 2000, 2000, d.details[i]!);
        expect(c.bounds.left).toBeLessThanOrEqual(f.region.left); expect(c.bounds.top).toBeLessThanOrEqual(f.region.top);
        expect(c.bounds.right).toBeGreaterThanOrEqual(f.region.right); expect(c.bounds.bottom).toBeGreaterThanOrEqual(f.region.bottom);
        expect(c.scale).toBeLessThanOrEqual(1);
        expect(c.bounds.left * c.scale + c.originalToOutput.translateX).toBe(c.output.x);
        expect(c.bounds.top * c.scale + c.originalToOutput.translateY).toBe(c.output.y);
      }
    }
  });
  it('holds impossible crop sources and prevents crossing leaders', () => {
    expect(() => cropFor(row.features[0], 400, 400, design('square').details[0]!)).toThrow();
    expect(crosses({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    const a = markerFor(row.features[0], { scale: 0.4, translateX: 0, translateY: 0 }, 25, { x: 0, y: 0, width: 800, height: 800 });
    const b = markerFor(row.features[1], { scale: 0.4, translateX: 0, translateY: 0 }, 25, { x: 0, y: 0, width: 800, height: 800 }, a);
    expect(crosses(...a.leader, ...b.leader)).toBe(false);
  });
});

describe('explicit original-coordinate hero framing', () => {
  const framed = (): Row => ({ ...structuredClone(row), heroFrame: { sourceSha256: row.sha256, approved: true,
    bounds: { left: 100, top: 300, right: 1800, bottom: 1800 } } });
  it('admits a source-bound frame while retaining the original feature coordinates', () => {
    const r = framed();
    expect(parseJob({ ...job, rows: [r] }).rows).toEqual([r]);
    expect(parseRow(r, 2000, 2000).features).toEqual(row.features);
  });
  it.each([
    { bounds: [0, 0, 2000, 2000] }, { bounds: null },
    { bounds: { left: 0, top: 0, right: 2000 } },
    { bounds: { left: -1, top: 0, right: 2000, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: 2001, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: 2000, bottom: 2001 } },
    { bounds: { left: 0, top: 0, right: 0, bottom: 2000 } },
    { bounds: { left: 2000, top: 0, right: 0, bottom: 2000 } },
    { bounds: { left: 0, top: 2000, right: 2000, bottom: 2000 } },
    { bounds: { left: 0.1, top: 0, right: 2000, bottom: 2000 } },
    { bounds: { left: NaN, top: 0, right: Infinity, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: Number.MAX_SAFE_INTEGER + 1, bottom: 2000 } },
    { bounds: { left: 0, top: 401, right: 2000, bottom: 2000 } },
    { bounds: { left: 0, top: 501, right: 2000, bottom: 2000 } },
    { approved: false }, { sourceSha256: 'b'.repeat(64) }, { sourceSha256: 'A'.repeat(64) },
    { threshold: 254 }, { path: '/foreign/photo.jpg' }, { background: 'near-white' },
  ])('holds malformed, unsafe, unapproved, mismatched or evidence-cutting frames: %j', patch => {
    const r = framed(); Object.assign(r.heroFrame!, patch);
    expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it.each([null, false, {}, [], undefined])('holds a present invalid frame rather than treating it as absent: %j', heroFrame => {
    expect(() => parseRow({ ...row, heroFrame }, 2000, 2000)).toThrow();
  });
  it('checks every discarded pixel on all four sides, including a single 254 or nonopaque pixel', () => {
    const r = parseRow(framed(), 2000, 2000), data = new Uint8Array(2000 * 2000 * 4).fill(255);
    const source = { format: 'png' as const, width: 2000, height: 2000, data };
    const retained = (600 * 2000 + 700) * 4; data[retained] = 0;
    expect(heroFrameProof(r, source)).toMatchObject({ discardedPixels: 1_450_000, discardedRgba: [255, 255, 255, 255] });
    for (const [x, y] of [[0, 600], [700, 0], [1999, 600], [700, 1999], [99, 600], [700, 299], [1800, 600], [700, 1800]]) {
      for (let channel = 0; channel < 4; channel++) {
        const p = (y! * 2000 + x!) * 4 + channel; data[p] = 254;
        expect(() => heroFrameProof(r, source)).toThrow(/not exactly opaque RGB white/); data[p] = 255;
      }
    }
    expect(heroFrameProof(row, source)).toBeUndefined();
    expect(data[retained]).toBe(0);
  });
});

describe('io', () => {
const feature = { label: 'Upper detail', verified: true, anchor: { x: 450, y: 450 },
  region: { left: 350, top: 350, right: 550, bottom: 550 } };
const row = { id: 'A', photo: 'photo.png', sha256: 'a'.repeat(64), title: 'Test object', approved: true,
  features: [feature, { ...feature, label: 'Lower detail', anchor: { x: 1100, y: 1100 },
    region: { left: 1000, top: 1000, right: 1200, bottom: 1200 } }] };
const fields = ['id', 'photo', 'sha256', 'title', 'approved', 'feature1', 'feature2'];
const csv = (rows: string[][]) => rows.map(cells => cells.map(cell => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n';

describe('unambiguous authored transport', () => {
  let root: string, manifest: string, authored: string;
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'feature-input-'));
    await mkdir(join(root, 'photos')); await writeFile(join(root, 'font.ttf'), 'bound font bytes');
    manifest = join(root, 'job.json');
    authored = JSON.stringify({ version: 1, photoRoot: 'photos', font: { path: 'font.ttf',
      sha256: sha256(await readFile(join(root, 'font.ttf'))), licensed: true, license: 'test fixture' },
    designer: { name: 'Synthetic fixture', attestation: 'literal-visible-features-only', approved: true },
    typography: 'editorial-v1', rows: [row] });
  });
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it.each([
    ['designer approval', '"approved":true', '"approved":false,"approved":true'],
    ['escaped designer approval', '"approved":true', String.raw`"approved":false,"\u0061pproved":true`],
    ['feature verification', '"verified":true', '"verified":false,"verified":true'],
    ['escaped feature verification', '"verified":true', String.raw`"verified":false,"verifi\u0065d":true`],
    ['reverse approval', '"approved":true', '"approved":true,"approved":false'],
    ['repeated agreement', '"approved":true', '"approved":true,"approved":true'],
    ['font license', '"licensed":true', String.raw`"licensed":false,"licens\u0065d":true`],
    ['row approval', '"features":', String.raw`"\u0061pproved":false,"features":`],
    ['geometry', '"x":450', String.raw`"x":0,"\u0078":450`],
    ['top-level rows', '"rows":', String.raw`"r\u006fws":[],"rows":`],
  ])('rejects real raw duplicate keys: %s', async (_name, from, to) => {
    await writeFile(manifest, authored.replace(from, to));
    await expect(load(manifest)).rejects.toThrow('duplicate-json-key');
  });

  it('preserves authored strings, unique Unicode spelling and the full 100-row contract', async () => {
    const value = JSON.parse(authored);
    value.rows = Array.from({ length: CAPS.rows }, (_, i) => ({ ...row, id: `A${i}`, heroFrame: {
      sourceSha256: row.sha256, approved: true, bounds: { left: 0, top: 0, right: 1600, bottom: 1600 } } }));
    await writeFile(manifest, JSON.stringify(value).replaceAll('"approved":', String.raw`"\u0061pproved":`));
    expect((await load(manifest)).job.rows).toEqual(value.rows);
    expect(parseJsonBytes(Buffer.from(String.raw`{"text":"\"approved\":false,\"approved\":true"}`)))
      .toEqual({ text: '"approved":false,"approved":true' });
  });

  async function csvJob(header = fields, approved = 'true', first = JSON.stringify(feature), second = JSON.stringify(row.features[1])) {
    const bytes = Buffer.from(csv([header, [row.id, row.photo, row.sha256, row.title, approved, first, second]]));
    await writeFile(join(root, 'rows.csv'), bytes);
    const value = JSON.parse(authored); delete value.rows;
    await writeFile(manifest, json({ ...value, rowsCsv: 'rows.csv', rowsCsvSha256: sha256(bytes) }));
  }
  it.each(['"verified":false,"verified":true', String.raw`"verified":false,"\u0076erified":true`])('rejects raw contradictory JSON in either CSV feature cell: %s', async duplicate => {
      for (const position of [0, 1]) {
        const cells = row.features.map(f => JSON.stringify(f));
        cells[position] = cells[position]!.replace('"verified":true', duplicate);
        await csvJob(fields, 'true', cells[0], cells[1]);
        await expect(load(manifest)).rejects.toThrow('duplicate-json-key');
      }
    });
  it.each([
    ['id,photo', ...fields.slice(2)],
    [...fields.slice(0, 5), 'feature1,feature2'],
    [...fields, ''],
    ['photo', 'id', ...fields.slice(2)],
    [...fields.slice(0, 6), 'feature1'],
  ])('checks actual header fields and count: %j', async (...header) => {
    await csvJob(header); await expect(load(manifest)).rejects.toThrow('exact CSV headers required');
  });
  it.each(['', 'TRUE', 'False', ' true', 'false ', '1', '0', 'yes', 'null'])('refuses coercion of CSV approval: %j', async approved => {
    await csvJob(fields, approved); await expect(load(manifest)).rejects.toThrow('CSV approved must be exactly true or false');
  });
  it('keeps valid CSV and explicit row/feature false holds', async () => {
    await csvJob(); expect((await load(manifest)).job.rows).toEqual([row]);
    await csvJob(fields, 'false'); const held = (await load(manifest)).job.rows[0];
    expect(held).toEqual({ ...row, approved: false });
    expect(() => parseRow(held, 1600, 1600)).toThrow('title and features need designer approval');
    await csvJob(fields, 'true', JSON.stringify({ ...feature, verified: false }));
    const heldFeature = { value: (await load(manifest)).job.rows[0] };
    expect(() => parseRow(heldFeature.value, 1600, 1600)).toThrow('feature needs designer verification');
  });
  it('retains byte, UTF-8, token and depth refusal before input IO', async () => {
    for (const [bytes, message] of [
      [Buffer.alloc(CAPS.json + 1, 32), /limit|large|cap/],
      [Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125]), /encoded data/],
      [Buffer.from('['.repeat(9) + '0' + ']'.repeat(9)), /depth/],
      [Buffer.from('[' + '0,'.repeat(16000) + '0]'), /token/],
    ] as const) {
      await writeFile(manifest, bytes); await expect(load(manifest)).rejects.toThrow(message);
    }
  });
});

describe('saved plan canonical bytes', () => {
  it.each([
    String.raw`{"partial":false,"partial":true}`,
    String.raw`{"partial":false,"p\u0061rtial":true}`,
    String.raw`{"manifest":"/a","manif\u0065st":"/b"}`,
    String.raw`{"outcomes":[{"verified":false,"verified":true}]}`,
  ])('refuses ambiguity before using any saved field: %s', raw => {
    expect(() => parseSavedPlan(Buffer.from(raw))).toThrow('noncanonical saved plan');
  });
  it('retains generated plan depth and size beyond authored-input parser limits', () => {
    let nested: unknown = { approved: true };
    for (let i = 0; i < 13; i++) nested = { nested };
    const plan = { outcomes: Array.from({ length: 200 }, () => ({ nested, values: Array(100).fill(0) })) };
    expect(parseSavedPlan(Buffer.from(json(plan)))).toEqual(plan);
  });
});
});

describe('keepClear', () => {
const source = 'a'.repeat(64);
const row = (): Row => ({ id: 'arbitrary-photo', photo: 'photo.jpg', sha256: source, title: 'Bottle', approved: true,
  features: [{ label: 'Pump top', verified: true, anchor: { x: 920, y: 272 }, region: { left: 810, top: 200, right: 1090, bottom: 430 } },
    { label: 'Leaf graphic', verified: true, anchor: { x: 1000, y: 1340 }, region: { left: 890, top: 1220, right: 1150, bottom: 1470 } }],
  heroKeepClear: { sourceSha256: source, approved: true, regions: [
    { id: 'upper', bounds: { left: 770, top: 905, right: 1230, bottom: 1180 } },
    { id: 'lower', bounds: { left: 770, top: 1470, right: 1230, bottom: 1710 } },
  ] } });
const job = (r: Row) => ({ version: 1, photoRoot: '/photos', font: { path: '/font', sha256: source, licensed: true, license: 'local' },
  designer: { name: 'Operator', attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1', rows: [r] });

describe('explicit source-bound hero keep-clear grammar', () => {
  it('admits generic native rectangles without altering evidence, framing or an absent request', () => {
    const r = row(); expect(parseJob(job(r)).rows).toEqual([r]); expect(parseRow(r, 2000, 2000)).toEqual(r);
    r.heroFrame = { sourceSha256: source, approved: true, bounds: { left: 500, top: 100, right: 1500, bottom: 1800 } };
    expect(parseRow(r, 2000, 2000).features).toEqual(row().features);
    delete r.heroKeepClear; expect(parseRow(r, 2000, 2000)).not.toHaveProperty('heroKeepClear');
  });
  it.each([null, false, [], {}, undefined, { approved: false }, { sourceSha256: 'b'.repeat(64) },
    { sourceSha256: 'A'.repeat(64) }, { regions: [] }, { regions: new Array(9).fill({ id: 'r', bounds: { left: 0, top: 0, right: 1, bottom: 1 } }) },
    { regions: [{ id: 'r', bounds: null }] }, { provider: 'remote' }, { scope: 'input-edits' }, { threshold: 254 },
  ])('holds malformed, stale or unapproved requests: %j', patch => {
    const r = row(); Object.assign(r, { heroKeepClear: typeof patch === 'object' && patch !== null && !Array.isArray(patch) && Object.keys(patch).length ? { ...r.heroKeepClear, ...patch } : patch });
    expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it.each([
    { left: -1 }, { right: 2001 }, { bottom: 2001 }, { top: -1 }, { left: 770.5 }, { left: NaN }, { right: Infinity },
    { right: 770 }, { bottom: 905 }, { top: 1181 }, { left: Number.MAX_SAFE_INTEGER + 1 }, { unknown: 1 },
  ])('holds bad native bounds: %j', patch => {
    const r = row(); Object.assign(r.heroKeepClear!.regions[0]!.bounds, patch); expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it('refuses duplicate region identities and frame-trimmed protections', () => {
    const r = row(); r.heroKeepClear!.regions[1]!.id = 'UPPER'; expect(() => parseRow(r, 2000, 2000)).toThrow(/identity/);
    const framed = row(); framed.heroFrame = { sourceSha256: source, approved: true, bounds: { left: 800, top: 100, right: 1500, bottom: 1800 } };
    expect(() => parseRow(framed, 2000, 2000)).toThrow(/excludes a requested/);
  });
  it('refuses contradictory approvals and duplicate escaped native coordinates before interpretation', () => {
    const raw = JSON.stringify(job(row()));
    for (const replacement of ['"approved":false,"approved":true', String.raw`"approved":false,"approv\u0065d":true`]) {
      expect(() => parseJsonBytes(Buffer.from(raw.replace('"approved":true,"regions"', replacement + ',"regions"')))).toThrow(/duplicate-json-key/);
    }
    expect(() => parseJsonBytes(Buffer.from(raw.replace('"left":770', String.raw`"left":771,"l\u0065ft":770`)))).toThrow(/duplicate-json-key/);
  });
});

describe('complete overlay geometry and bounded local search', () => {
  const marker: Marker = { anchor: { x: 0, y: 50 }, centre: { x: 80.49, y: 50.49 }, radius: 10, leader: [{ x: 0, y: 50 }, { x: 70, y: 50 }] };
  it('checks the rounded square corner, its full edge, and the white leader halo at equality', () => {
    expect(badgeBox(marker)).toEqual({ x: 70, y: 40, width: 20, height: 20 });
    expect(markerTouches(marker, { left: 89, top: 59, right: 90, bottom: 60 })).toBe(true);
    const r = { left: 20, top: 54, right: 30, bottom: 64 };
    expect(leaderTouches(marker.leader, r, 4)).toBe(true);
    expect(leaderTouches(marker.leader, { ...r, top: 54.5 }, 4.5)).toBe(true);
    expect(leaderTouches(marker.leader, { ...r, top: 54.500001 })).toBe(false);
    expect(markerTouches(marker, { left: 90.5, top: 40, right: 100, bottom: 60 })).toBe(true);
    const roundedUp = { ...marker, centre: { x: 80.5, y: 50.5 } };
    expect(badgeBox(roundedUp).x).toBe(71);
    expect(markerTouches(roundedUp, { left: 90.5, top: 40.5, right: 91, bottom: 41 })).toBe(true);
  });
  it('rejects glyph ink independently even where no leader or badge was tested', () => {
    expect(() => assertInkClear({ x: 10, y: 10, width: 10, height: 10 }, [{ left: 20.5, top: 12, right: 30, bottom: 18 }])).toThrow(/text ink/);
  });
  it('rejects crossing, touching, parallel halo overlap and either leader through the other badge', () => {
    const m = (a: [number, number], b: [number, number], c: [number, number]): Marker => ({ anchor: { x: a[0], y: a[1] },
      centre: { x: c[0], y: c[1] }, radius: 10, leader: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }] });
    expect(pairClear(m([0, 0], [100, 100], [110, 110]), m([0, 100], [100, 0], [110, -10]))).toBe(false);
    expect(pairClear(m([0, 0], [100, 0], [110, 0]), m([0, 8], [50, 8], [60, 8]))).toBe(false);
    const a = m([0, 50], [200, 50], [210, 50]), b = m([100, 0], [100, 30], [100, 40]);
    expect(pairClear(a, b)).toBe(false); expect(pairClear(b, a)).toBe(false);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 })).toBe(10);
  });
  it.each(['landscape', 'square'] as const)('keeps both original anchors and clears full source protections in %s', target => {
    const r = row(), d = design(target), scale = Math.min(d.hero.width / 2000, d.hero.height / 2000);
    const t = { scale, translateX: d.hero.x + Math.floor((d.hero.width - 2000 * scale) / 2), translateY: d.hero.y };
    const markers = protectedMarkers(r, t, d.marker, d.hero);
    expect(pairClear(...markers)).toBe(true);
    for (const [i, m] of markers.entries()) {
      expect(m.anchor).toEqual({ x: r.features[i]!.anchor.x * scale + t.translateX, y: r.features[i]!.anchor.y * scale + t.translateY });
      expect(Math.hypot(m.centre.x - m.anchor.x, m.centre.y - m.anchor.y)).toBeLessThanOrEqual(d.marker * CLEARANCE.maxDistanceInBadgeSides);
      for (const p of r.heroKeepClear!.regions) expect(markerTouches(m, project(p.bounds, t))).toBe(false);
      expect(markerTouches(m, project(r.features[1 - i]!.region, t))).toBe(false);
    }
    const before = structuredClone(r.features);
    for (const bounds of [{ left: 0, top: 0, right: 2000, bottom: 2000 }, { left: 999, top: 1339, right: 1002, bottom: 1342 }]) {
      r.heroKeepClear!.regions = [{ id: 'blocked', bounds }];
      expect(() => protectedMarkers(r, t, d.marker, d.hero)).toThrow(/no local marker pair/);
      expect(r.features).toEqual(before);
    }
  });
  it('holds the tighter target independently while its larger sibling still has a local pair', () => {
    const r = row(); r.heroKeepClear!.regions = [
      { id: 'above', bounds: { left: 0, top: 1100, right: 2000, bottom: 1255 } },
      { id: 'below', bounds: { left: 0, top: 1425, right: 2000, bottom: 1600 } },
    ];
    parseRow(r, 2000, 2000);
    for (const target of ['landscape', 'square'] as const) {
      const d = design(target), scale = Math.min(d.hero.width / 2000, d.hero.height / 2000);
      const t = { scale, translateX: d.hero.x + Math.floor((d.hero.width - 2000 * scale) / 2), translateY: d.hero.y };
      if (target === 'landscape') expect(protectedMarkers(r, t, d.marker, d.hero)).toHaveLength(2);
      else expect(() => protectedMarkers(r, t, d.marker, d.hero)).toThrow(/no local marker pair/);
    }
  });
  it('projects native boxes and anchors through an offset frame instead of treating them as crop-local', () => {
    const r = row(), t = { scale: 0.5, translateX: -200, translateY: -25 }, well = { x: 0, y: 0, width: 900, height: 950 };
    const markers = protectedMarkers(r, t, 56, well);
    expect(markers[1].anchor).toEqual({ x: 300, y: 645 });
    expect(project(r.heroKeepClear!.regions[0]!.bounds, t)).toEqual({ left: 185, top: 427.5, right: 415, bottom: 565 });
  });
  it('holds far-only alternatives within fixed candidate and pair bounds', () => {
    const r = row(); r.features[0].region = { left: 0, top: 0, right: 2000, bottom: 1000 };
    r.features[0].anchor = { x: 1000, y: 500 };
    expect(() => protectedMarkers(r, { scale: 1, translateX: 0, translateY: 0 }, 56, { x: 0, y: 0, width: 2000, height: 2000 })).toThrow();
    expect(CLEARANCE.candidates ** 2).toBe(CLEARANCE.pairs);
  });
});
});
