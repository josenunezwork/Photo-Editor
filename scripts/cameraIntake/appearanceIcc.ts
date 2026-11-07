import { sha256 } from '../graphicsPack/contract';
import { createHash } from 'node:crypto';
import { refuse } from './contract';

export interface ProfileEvidence { sha256: string; bytes: number; version: number; model: 'rgb-matrix-trc'; agreesWithSrgb: boolean }
const D50 = [0.9642, 1, 0.8249];
const SRGB = [[0.43607, 0.22249, 0.01392], [0.38515, 0.71687, 0.09708], [0.14307, 0.06061, 0.71410]];
const fail = (): never => refuse('icc-profile-unsupported-or-malformed');

/** Only a bounded matrix/shaper profile is understood; labels never establish colour identity. */
export function validateProfile(b: Buffer): ProfileEvidence {
  if (b.length < 132 || b.length % 4 || b.length > 256 * 1024 || b.readUInt32BE(0) !== b.length || b.toString('latin1', 36, 40) !== 'acsp'
    || ![2, 4].includes(b[8]!) || b[10] || b[11] || !['mntr', 'scnr'].includes(b.toString('latin1', 12, 16))
    || b.toString('latin1', 16, 20) !== 'RGB ' || b.toString('latin1', 20, 24) !== 'XYZ '
    || b.readUInt32BE(44) > 3 || b.readUInt32BE(56) || b.readUInt32BE(60) || b.readUInt32BE(64) > 3 || b.subarray(100, 128).some(v => v !== 0)) fail();
  const date = [24, 26, 28, 30, 32, 34].map(at => b.readUInt16BE(at));
  const [year, month, day, hour, minute, second] = date as [number, number, number, number, number, number];
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()
    || hour > 23 || minute > 59 || second > 59) fail();
  const id = b.subarray(84, 100);
  if (b[8] === 2 && id.some(v => v !== 0)) fail();
  if (b[8] === 4 && id.some(v => v !== 0)) {
    const copy = Buffer.from(b); copy.fill(0, 44, 48); copy.fill(0, 64, 68); copy.fill(0, 84, 100);
    if (!createHash('md5').update(copy).digest().equals(id)) fail();
  }
  const fixed = (at: number): number => b.readInt32BE(at) / 65536;
  if (D50.some((v, i) => Math.abs(fixed(68 + i * 4) - v) > 0.001)) fail();
  const n = b.readUInt32BE(128), start = 132 + 12 * n;
  if (n < 7 || n > 32 || start > b.length) fail();
  const tags = new Map<string, Buffer>(), spans: { at: number; end: number; type: string }[] = [];
  const allowed = new Set(['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC', 'wtpt', 'bkpt', 'chad', 'desc', 'cprt', 'dmnd', 'dmdd']);
  // ICC v2 monitor metadata has different luminance/description semantics from v4; other shapes remain unqualified.
  if (b[8] === 2 && b.toString('latin1', 12, 16) === 'mntr') for (const sig of ['vued', 'view', 'lumi', 'meas', 'tech']) allowed.add(sig);
  for (let i = 0; i < n; i++) {
    const row = 132 + i * 12, sig = b.toString('latin1', row, row + 4), at = b.readUInt32BE(row + 4), size = b.readUInt32BE(row + 8);
    if (!allowed.has(sig) || tags.has(sig) || at % 4 || at < start || size < 8 || at + size > b.length) fail();
    const type = b.toString('latin1', at, at + 4);
    if (b.readUInt32BE(at + 4) || spans.some(s => at < s.end && at + size > s.at && !(at === s.at && at + size === s.end && type === s.type))) fail();
    spans.push({ at, end: at + size, type }); tags.set(sig, b.subarray(at, at + size));
  }
  const xyz = (sig: string): number[] => {
    const t = tags.get(sig);
    if (!t || t.length !== 20 || t.toString('latin1', 0, 4) !== 'XYZ ') return fail();
    return [8, 12, 16].map(at => t.readInt32BE(at) / 65536);
  };
  const matrix = ['rXYZ', 'gXYZ', 'bXYZ'].map(xyz), white = xyz('wtpt');
  const whiteD50 = white.every((v, i) => Math.abs(v - D50[i]!) <= 0.005);
  const legacyD65 = b[8] === 2 && white.every((v, i) => Math.abs(v - [0.950455, 1, 1.08905][i]!) <= 0.005);
  if (!whiteD50 && !legacyD65) fail();
  if (matrix.flat().some(v => !Number.isFinite(v) || v < -0.1 || v > 1.5)
    || [0, 1, 2].some(i => Math.abs(matrix.reduce((sum, c) => sum + c[i]!, 0) - D50[i]!) > 0.015)) fail();
  const [r, g, bl] = matrix as [number[], number[], number[]];
  const det = r[0]! * (g[1]! * bl[2]! - g[2]! * bl[1]!) - g[0]! * (r[1]! * bl[2]! - r[2]! * bl[1]!) + bl[0]! * (r[1]! * g[2]! - r[2]! * g[1]!);
  if (det < 0.01 || det > 1) fail();
  if (tags.has('bkpt') && xyz('bkpt').some(v => v < 0 || v > 0.005)) fail();
  const chad = tags.get('chad');
  if (chad) {
    // Separate adaptation matrices need their own qualification; header/PCS checks do not establish their meaning.
    fail();
  }
  const physicalXyz = (values: number[]): void => {
    if (values.some(v => !Number.isFinite(v) || v < 0)) fail();
  };
  const optional = (sig: string, type: string, size: number): Buffer | undefined => {
    const t = tags.get(sig);
    if (t && (t.length !== size || t.toString('latin1', 0, 4) !== type)) fail();
    return t;
  };
  if (tags.has('lumi')) {
    const luminance = xyz('lumi'); physicalXyz(luminance);
    if (luminance[1]! <= 0) fail();
  }
  const view = optional('view', 'view', 36);
  if (view) {
    physicalXyz([8, 12, 16, 20, 24, 28].map(at => view.readInt32BE(at) / 65536));
    if (view.readInt32BE(12) <= 0 || view.readUInt32BE(32) < 1 || view.readUInt32BE(32) > 8) fail();
  }
  const meas = optional('meas', 'meas', 36);
  if (meas) {
    physicalXyz([12, 16, 20].map(at => meas.readInt32BE(at) / 65536));
    if (![1, 2].includes(meas.readUInt32BE(8)) || meas.readUInt32BE(24) > 2 || meas.readUInt32BE(28) > 65536
      || meas.readUInt32BE(32) < 1 || meas.readUInt32BE(32) > 8) fail();
  }
  const tech = optional('tech', 'sig ', 12);
  if (tech && !['CRT ', 'PMD ', 'AMD ', 'vidm', 'pjtv'].includes(tech.toString('latin1', 8, 12))) fail();
  const curves = ['rTRC', 'gTRC', 'bTRC'].map(sig => {
    const t = tags.get(sig); if (!t) return fail();
    const type = t.toString('latin1', 0, 4);
    let curve: (x: number) => number;
    if (type === 'curv') {
      if (t.length < 12) return fail();
      const count = t.readUInt32BE(8);
      if (count > 4096 || t.length !== 12 + count * 2) return fail();
      if (!count) curve = x => x;
      else if (count === 1) {
        const gamma = t.readUInt16BE(12) / 256;
        if (gamma < 0.1 || gamma > 5) return fail();
        curve = x => x ** gamma;
      } else {
        const samples = Array.from({ length: count }, (_, i) => t.readUInt16BE(12 + 2 * i) / 65535);
        if (samples[0] !== 0 || samples.at(-1) !== 1 || samples.some((v, i) => i > 0 && v < samples[i - 1]!)) return fail();
        curve = x => { const p = x * (count - 1), i = Math.min(count - 2, Math.floor(p)); return samples[i]! + (p - i) * (samples[i + 1]! - samples[i]!); };
      }
    } else if (type === 'para') {
      if (t.length < 16 || t.readUInt16BE(10)) return fail();
      const kind = t.readUInt16BE(8), counts = [1, 3, 4, 5, 7];
      if (![0, 3, 4].includes(kind) || t.length !== 12 + 4 * counts[kind]!) return fail();
      const p = Array.from({ length: counts[kind]! }, (_, i) => t.readInt32BE(12 + 4 * i) / 65536);
      const gamma = p[0]!;
      if (gamma < 0.1 || gamma > 5 || p.some(v => Math.abs(v) > 8)) return fail();
      if (kind === 0) curve = x => x ** gamma;
      else {
        const [, a, offset, c, d] = p as [number, number, number, number, number], e = p[5] ?? 0, f = p[6] ?? 0;
        if (a <= 0 || c < 0 || d < 0 || d > 1 || a * d + offset < 0 || Math.abs((a * d + offset) ** gamma + e - (c * d + f)) > 0.001) return fail();
        curve = x => x >= d ? (a * x + offset) ** gamma + e : c * x + f;
      }
    } else return fail();
    let previous = -1;
    for (let i = 0; i <= 4096; i++) {
      const v = curve(i / 4096);
      if (!Number.isFinite(v) || v < -0.0001 || v > 1.0001 || v < previous) return fail();
      previous = v;
    }
    if (Math.abs(curve(0)) > 0.0001 || Math.abs(curve(1) - 1) > 0.001) return fail();
    return curve;
  });
  for (const sig of ['desc', 'cprt', 'dmnd', 'dmdd', 'vued']) {
    const t = tags.get(sig); if (!t) continue;
    const type = t.toString('latin1', 0, 4);
    if (sig === 'vued' && type !== 'desc') fail();
    if (type === 'text') { if (t.length < 9 || t.at(-1) !== 0) fail(); }
    else if (type === 'desc') {
      if (t.length < 12) fail();
      const len = t.readUInt32BE(8), end = 12 + len;
      if (!len || end + 8 > t.length || t[end - 1] !== 0) fail();
      const unicode = t.readUInt32BE(end + 4), tail = end + 8 + 2 * unicode;
      if (tail + 70 !== t.length || t[tail + 2]! > 67) fail();
      if (sig === 'vued') {
        // The supported v2 description subset is ASCII plus optional Roman ScriptCode; Unicode variants stay held.
        const ascii = t.subarray(12, end - 1), count = t[tail + 2]!, script = tail + 3;
        if (!ascii.length || ascii.some(v => v === 0 || v > 127) || t.readUInt32BE(end) || unicode || t.readUInt16BE(tail)
          || (count > 0 && (t[script + count - 1] !== 0 || t.subarray(script, script + count - 1).some(v => v === 0 || v > 127)))
          || t.subarray(script + count).some(v => v !== 0)) fail();
      }
    } else if (type === 'mluc') {
      if (t.length < 16 || t.readUInt32BE(12) !== 12) fail();
      const count = t.readUInt32BE(8), end = 16 + count * 12;
      if (!count || count > 16 || end > t.length) fail();
      for (let i = 0; i < count; i++) {
        const len = t.readUInt32BE(20 + i * 12), at = t.readUInt32BE(24 + i * 12);
        if (len % 2 || at % 2 || at < end || at + len > t.length) fail();
      }
    } else fail();
  }
  const agreesWithSrgb = matrix.every((c, i) => c.every((v, j) => Math.abs(v - SRGB[i]![j]!) < 0.003))
    && curves.every(curve => Array.from({ length: 257 }, (_, i) => i / 256).every(x => Math.abs(curve(x) - (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) < 0.003));
  return { sha256: sha256(b), bytes: b.length, version: b[8]!, model: 'rgb-matrix-trc', agreesWithSrgb };
}
