import { describe, expect, it } from 'vitest';
import { accuracy } from './quality';
import { geometry, LIMIT, parseManifest, parseJson, POLICY, parsePolicy, policyFor, profileMode, profilesFor, scoreNumber, type Row } from './contract';
import type { Raster } from '../graphicsPack/decode';
const image = (width: number, height: number): Raster => ({ format: 'png', width, height, data: new Uint8Array(width * height * 4).fill(255) });
const row: Row = { id: 'photo', name: 'photo', path: '/tmp/photo.png', sha256: 'a'.repeat(64), colorSpace: 'srgb', role: 'photo', maxBytes: 1000, rois: [] };
describe('frozen quality and closed input', () => {
  it('binds unchanged QC and explicit search modes while retaining exact exhaustive v1 identity', () => {
    expect(profilesFor(parsePolicy(POLICY))).toBe('all');
    for (const mode of ['first-passing', 'all'] as const) {
      const policy = policyFor(mode);
      expect(parsePolicy(JSON.parse(JSON.stringify(policy)))).toEqual(policy);
      expect(profilesFor(policy)).toBe(mode);
      for (const [key, value] of Object.entries(POLICY)) if (key !== 'version' && key !== 'codec') expect(Reflect.get(policy, key)).toEqual(value);
      for (const patch of [{ whole: 37 }, { qualities: [95, 92, 88] }, { profiles: 'skip-large' }, { version: 'web-delivery-v3' }, { extra: true }]) {
        expect(() => parsePolicy({ ...policy, ...patch })).toThrow('unsupported');
      }
    }
    expect(() => profileMode('')).toThrow('unknown-profile-mode');
    expect(() => geometry(8192, 976)).not.toThrow();
    expect(() => geometry(8191, 977)).toThrow('working-set');
  });
  it('serializes equality and empty edges without nonfinite JSON numbers', () => {
    const a = image(1, 1), result = accuracy(a, a, []);
    expect(result.whole).toBe('Infinity'); expect(result.edge).toBe('Infinity'); expect(result.failures).toEqual([]);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
  it('holds local damage diluted by a mostly white image even when whole-image PSNR passes', () => {
    const a = image(512, 512), b = image(512, 512);
    for (let y = 240; y < 248; y++) for (let x = 224; x < 232; x++) for (let c = 0; c < 3; c++) b.data[(y * 512 + x) * 4 + c] = 215;
    const q = accuracy(a, b, []);
    expect(scoreNumber(q.whole)).toBeGreaterThan(POLICY.whole); expect(q.maxError).toBeLessThan(POLICY.maxError);
    expect(q.failures).toContain('worst-tile-rgb'); expect(q.worstTile.x).toBe(224); expect(q.worstTile.y).toBe(240);
  });
  it('protects hidden RGB and alpha in exact regions', () => {
    const a = image(1, 1), b = image(1, 1); a.data[3] = b.data[3] = 0; b.data[0] = 254;
    expect(accuracy(a, b, [{ name: 'hidden', kind: 'exact', x: 0, y: 0, width: 1, height: 1 }]).failures).toContain('roi-exact: hidden');
  });
  it('rejects decoded duplicate keys, ambiguous paths/names, unknown fields, floats and overlarge banks', () => {
    expect(() => parseJson('{"name":1,"na\\u006de":2}')).toThrow('duplicate-json-key');
    const valid = { version: 1, kind: 'web-delivery-input', studio: null, rows: [row] };
    expect(parseManifest(valid).rows).toEqual([row]);
    for (const changed of [{ ...row, name: '../escape' }, { ...row, name: 'Photo' }, { ...row, name: 'con' }, { ...row, maxBytes: 1.5 },
      { ...row, path: '/tmp/../escape.png' }, { ...row, extra: true }, { ...row, rois: [{ name: 'r', kind: 'photo', x: 0.5, y: 0, width: 1, height: 1 }] }]) {
      expect(() => parseManifest({ ...valid, rows: [changed] })).toThrow();
    }
    expect(() => parseManifest({ ...valid, rows: [row, { ...row, id: 'two' }] })).toThrow('collision');
    expect(() => parseManifest({ ...valid, rows: Array(LIMIT.rows + 1).fill(row) })).toThrow('row-limit');
    expect(() => geometry(8192, 8192)).toThrow('ceiling'); expect(() => geometry(4000, 2000)).toThrow('working-set'); expect(() => geometry(1.1, 1)).toThrow('integer');
  });
});
