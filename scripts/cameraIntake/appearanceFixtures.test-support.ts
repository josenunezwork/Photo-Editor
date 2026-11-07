import { segment } from './fixtures.test-support';

export function progressive(scans?: { components: number[]; ss: number; se: number; ah: number; al: number; data?: Buffer }[], selectors: number[] = []): Buffer {
  const jfif = segment(0xe0, Buffer.from([74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const frame = segment(0xc2, Buffer.from([8, 0, 8, 0, 8, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0]));
  const huff = (spec: number) => Buffer.from([spec, 1, ...Array<number>(15).fill(0), 0]);
  const blocks = scans ?? [
    { components: [1, 2, 3], ss: 0, se: 0, ah: 0, al: 1 },
    ...[1, 2, 3].map(c => ({ components: [c], ss: 1, se: 63, ah: 0, al: 1 })),
    { components: [1, 2, 3], ss: 0, se: 0, ah: 1, al: 0 },
    ...[1, 2, 3].map(c => ({ components: [c], ss: 1, se: 63, ah: 1, al: 0 })),
  ];
  return Buffer.concat([Buffer.from([255, 216]), jfif, segment(0xdb, Buffer.from([0, ...Array<number>(64).fill(1)])), frame,
    segment(0xc4, Buffer.concat([huff(0), huff(16)])), ...blocks.flatMap((s, i) => [segment(0xda, Buffer.from([s.components.length,
      ...s.components.flatMap(id => [id, selectors[i] ?? 0]), s.ss, s.se, s.ah * 16 + s.al])), s.data ?? Buffer.from([s.components.length === 3 ? 31 : 127])]), Buffer.from([255, 217])]);
}
export function matrixProfile(curveData?: Buffer, extraTags: [string, Buffer][] = []): Buffer {
  const xyz = (values: number[]) => { const b = Buffer.alloc(20); b.write('XYZ '); values.forEach((v, i) => b.writeInt32BE(Math.round(v * 65536), 8 + i * 4)); return b; };
  const curve = curveData ?? Buffer.alloc(14);
  if (!curveData) { curve.write('curv'); curve.writeUInt32BE(1, 8); curve.writeUInt16BE(563, 12); }
  const tags: [string, Buffer][] = [['rXYZ', xyz([0.43607, 0.22249, 0.01392])], ['gXYZ', xyz([0.38515, 0.71687, 0.09708])],
    ['bXYZ', xyz([0.14307, 0.06061, 0.71410])], ['wtpt', xyz([0.9642, 1, 0.8249])], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve], ...extraTags];
  const head = Buffer.alloc(132 + tags.length * 12), payload: Buffer[] = []; let size = head.length;
  head[8] = 2; head[9] = 16; head.write('mntr', 12); head.write('RGB ', 16); head.write('XYZ ', 20); head.write('acsp', 36);
  head.writeUInt16BE(2000, 24); head.writeUInt16BE(1, 26); head.writeUInt16BE(1, 28);
  [0.9642, 1, 0.8249].forEach((v, i) => head.writeInt32BE(Math.round(v * 65536), 68 + i * 4)); head.writeUInt32BE(tags.length, 128);
  tags.forEach(([sig, data], i) => {
    head.write(sig, 132 + 12 * i); head.writeUInt32BE(size, 136 + 12 * i); head.writeUInt32BE(data.length, 140 + 12 * i);
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4); data.copy(padded); payload.push(padded); size += padded.length;
  });
  head.writeUInt32BE(size, 0); return Buffer.concat([head, ...payload]);
}

// ICC.1:1998-09 §6.5.16: counts include NUL; the 67-byte ScriptCode area is present even when unused.
export function viewingDescription(text = 'Test viewing', roman = ''): Buffer {
  const ascii = Buffer.from(`${text}\0`, 'latin1'), script = roman ? Buffer.from(`${roman}\0`, 'latin1') : Buffer.alloc(0);
  const b = Buffer.alloc(12 + ascii.length + 8 + 70), tail = 12 + ascii.length + 8;
  b.write('desc'); b.writeUInt32BE(ascii.length, 8); ascii.copy(b, 12);
  b[tail + 2] = script.length; script.copy(b, tail + 3); return b;
}

// Constructed values follow ICC.1:1998-09 §§6.5.8, 6.5.15, 6.5.24–25; no source profile bytes are used.
export function monitorMetadata(): [string, Buffer][] {
  const view = Buffer.alloc(36); view.write('view');
  [120, 128, 96, 3, 4, 5].forEach((v, i) => view.writeInt32BE(v * 65536, 8 + 4 * i)); view.writeUInt32BE(1, 32);
  const lumi = Buffer.alloc(20); lumi.write('XYZ ');
  [90, 100, 80].forEach((v, i) => lumi.writeInt32BE(v * 65536, 8 + 4 * i));
  const meas = Buffer.alloc(36); meas.write('meas'); meas.writeUInt32BE(2, 8);
  [0.25, 0.5, 0.75].forEach((v, i) => meas.writeInt32BE(v * 65536, 12 + 4 * i));
  meas.writeUInt32BE(0, 24); meas.writeUInt32BE(32768, 28); meas.writeUInt32BE(2, 32);
  const tech = Buffer.alloc(12); tech.write('sig '); tech.write('AMD ', 8);
  return [['vued', viewingDescription()], ['view', view], ['lumi', lumi], ['meas', meas], ['tech', tech]];
}
export function icc(profile: Buffer): Buffer { return segment(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.from([1, 1]), profile])); }

export function thumbnailExif(jpeg: Buffer, alias: boolean): Buffer {
  const b = Buffer.alloc(110 + jpeg.length); b.write('II'); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4);
  const dir = (at: number, tags: number[][], next = 0) => {
    b.writeUInt16LE(tags.length, at);
    tags.forEach(([id, type, count, value], i) => { const p = at + 2 + i * 12; b.writeUInt16LE(id!, p); b.writeUInt16LE(type!, p + 2); b.writeUInt32LE(count!, p + 4); b.writeUInt32LE(value!, p + 8); });
    b.writeUInt32LE(next, at + 2 + 12 * tags.length);
  };
  dir(8, [[0x112, 3, 1, 6], [0x8769, 4, 1, 38]], 56);
  dir(38, [[0x9286, 7, alias ? jpeg.length : 4, alias ? 110 : 0]]);
  dir(56, [[0x103, 3, 1, 6], [0x112, 3, 1, 1], [0x201, 4, 1, 110], [0x202, 4, 1, jpeg.length]]);
  jpeg.copy(b, 110); return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), b]));
}
