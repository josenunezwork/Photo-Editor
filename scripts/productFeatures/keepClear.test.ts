import { describe, expect, it } from 'vitest';
import { parseJob, parseRow, type Row } from './contract';
import { parseJsonBytes } from './io';
import { design, type Marker } from './design';
import { assertInkClear, badgeBox, leaderTouches, markerTouches, pairClear, project, protectedMarkers, segmentDistance, CLEARANCE } from './keepClear';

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
