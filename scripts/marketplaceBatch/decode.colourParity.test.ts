import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webpSrgbProfileParts } from '@/lib/export/metadata';
import { D50, GREY_GAMMA_22, SPACES, buildGreyIccProfile, buildIccProfile, deltaE2000Srgb8, invert, linearToSrgb, mul, spaceToD50Matrix, srgbToLinear, srgbToSpace, type Rgb, type RgbSpace } from '../bench/compat/colour';
import { refuseHeldOutPath } from '../bench/compat/manifest';
import { samplePixels } from '../bench/compat/score';
import { exifOrientationSegment, iccSegment, insertJpegSegments, writePng } from '../bench/compat/writers';
import * as decode from './decode';
import type { BrowserColorDecoder, DecodeResult, DecodedSource } from './decode';

const TESTDATA = new URL('../../native/colour-wasm/testdata/', import.meta.url);
const pattern = JSON.parse(readFileSync(new URL('pattern.json', TESTDATA), 'utf8')) as {
  patch: number; columns: number; rows: number; rgba: number[][]; cmyk: number[][]; grey: number[];
};
const { patch: P, columns: COLS, rows: ROWS } = pattern;
const W = COLS * P, H = ROWS * P;

function fixture(name: string): Uint8Array {
  const url = new URL(name, TESTDATA);
  refuseHeldOutPath(url.pathname);
  return new Uint8Array(readFileSync(url));
}

const TOL = { lossless: 1.5, managed: 2, jpeg: 3, lossy: 4 } as const;

interface Expected { readonly x: number; readonly y: number; readonly rgba: readonly [number, number, number, number] }
interface Cell {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly expected: readonly Expected[];
  readonly maxDeltaE: number;
  readonly route: 'js-untagged' | 'js-matrix' | 'wasm-transform' | 'wasm-webp' | 'wasm-cmyk';
  readonly alphaInput?: boolean;
}

const to8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
const centres = (index: number) => ({ x: (index % COLS) * P + P / 2, y: Math.floor(index / COLS) * P + P / 2 });

function chart(colour: (index: number) => readonly number[]): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const c = colour(Math.floor(y / P) * COLS + Math.floor(x / P));
      out.set([c[0]!, c[1]!, c[2]!, c[3] ?? 255], (y * W + x) * 4);
    }
  }
  return out;
}

const opaqueRgb = pattern.rgba.map(c => [c[0]!, c[1]!, c[2]!] as const);
const srgbExpected = (colours: readonly (readonly number[])[]): Expected[] =>
  colours.map((c, i) => ({ ...centres(i), rgba: [c[0]!, c[1]!, c[2]!, c[3] ?? 255] as const }));

function encodeJpeg(rgba: Uint8Array, segments: readonly Uint8Array[]): Uint8Array {
  const plain = new Uint8Array(jpeg.encode({ data: Buffer.from(rgba), width: W, height: H }, 95).data);
  return segments.length ? insertJpegSegments(plain, segments) : plain;
}

function inSpace(space: RgbSpace): Uint8Array {
  return chart(i => srgbToSpace([opaqueRgb[i]![0] / 255, opaqueRgb[i]![1] / 255, opaqueRgb[i]![2] / 255], space).map(to8));
}

const s15 = (v: number) => Math.round(v * 65536);
function asciiInto(out: Uint8Array, at: number, value: string) { for (let i = 0; i < 4; i += 1) out[at + i] = value.charCodeAt(i); }

function descTag(text: string): Uint8Array {
  const out = new Uint8Array(12 + text.length + 1 + 4 + 4 + 2 + 1 + 67);
  asciiInto(out, 0, 'desc');
  new DataView(out.buffer).setUint32(8, text.length + 1);
  for (let i = 0; i < text.length; i += 1) out[12 + i] = text.charCodeAt(i);
  return out;
}

function xyzTag(v: Rgb): Uint8Array {
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  asciiInto(out, 0, 'XYZ ');
  v.forEach((value, i) => dv.setInt32(8 + i * 4, s15(value)));
  return out;
}

function lut16(inputs: number, grid: number, pcsXyz: (device: number[]) => Rgb): Uint8Array {
  const clutEntries = grid ** inputs;
  const out = new Uint8Array(52 + inputs * 2 * 2 + clutEntries * 3 * 2 + 3 * 2 * 2);
  const dv = new DataView(out.buffer);
  asciiInto(out, 0, 'mft2');
  out[8] = inputs; out[9] = 3; out[10] = grid;
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => dv.setInt32(12 + i * 4, s15(v)));
  dv.setUint16(48, 2); dv.setUint16(50, 2);
  let at = 52;
  for (let i = 0; i < inputs; i += 1) { dv.setUint16(at, 0); dv.setUint16(at + 2, 65535); at += 4; }
  for (let entry = 0; entry < clutEntries; entry += 1) {
    const device: number[] = [];
    for (let c = inputs - 1, rest = entry; c >= 0; c -= 1) { device[c] = (rest % grid) / (grid - 1); rest = Math.floor(rest / grid); }
    for (const v of pcsXyz(device)) { dv.setUint16(at, Math.max(0, Math.min(65535, Math.round(v * 32768)))); at += 2; }
  }
  for (let i = 0; i < 3; i += 1) { dv.setUint16(at, 0); dv.setUint16(at + 2, 65535); at += 4; }
  return out;
}

function assembleProfile(colourSpace: 'RGB ' | 'CMYK', deviceClass: 'mntr' | 'prtr', tags: readonly { sig: string; data: Uint8Array }[]): Uint8Array {
  let offset = 128 + 4 + tags.length * 12;
  const placed = tags.map(tag => { const at = offset; offset += Math.ceil(tag.data.length / 4) * 4; return { ...tag, at }; });
  const out = new Uint8Array(offset);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, offset);
  dv.setUint32(8, 0x02100000);
  asciiInto(out, 12, deviceClass);
  asciiInto(out, 16, colourSpace);
  asciiInto(out, 20, 'XYZ ');
  dv.setUint16(24, 2026); dv.setUint16(26, 1); dv.setUint16(28, 1);
  asciiInto(out, 36, 'acsp');
  D50.forEach((v, i) => dv.setInt32(68 + i * 4, s15(v)));
  dv.setUint32(128, tags.length);
  placed.forEach((tag, index) => {
    const entry = 132 + index * 12;
    asciiInto(out, entry, tag.sig);
    dv.setUint32(entry + 4, tag.at);
    dv.setUint32(entry + 8, tag.data.length);
    out.set(tag.data, tag.at);
  });
  return out;
}

const SRGB_TO_D50 = spaceToD50Matrix(SPACES.srgb);
const srgbXyz = (rgb: Rgb): Rgb => mul(SRGB_TO_D50, [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])]);

function p3LutProfile(tables: readonly ('A2B0' | 'A2B1')[]): Uint8Array {
  const p3 = spaceToD50Matrix(SPACES['display-p3']);
  const table = lut16(3, 17, d => mul(p3, [srgbToLinear(d[0]!), srgbToLinear(d[1]!), srgbToLinear(d[2]!)]));
  return assembleProfile('RGB ', 'mntr', [
    { sig: 'desc', data: descTag(`Display P3 as a table profile (${tables.join('+')})`) },
    { sig: 'wtpt', data: xyzTag(D50) },
    ...tables.map(sig => ({ sig, data: table })),
  ]);
}

function naiveCmykProfile(): Uint8Array {
  const table = lut16(4, 6, ([c, m, y, k]) => srgbXyz([(1 - c!) * (1 - k!), (1 - m!) * (1 - k!), (1 - y!) * (1 - k!)]));
  return assembleProfile('CMYK', 'prtr', [
    { sig: 'desc', data: descTag('Naive CMYK table profile') },
    { sig: 'wtpt', data: xyzTag(D50) },
    { sig: 'A2B0', data: table },
  ]);
}

const naiveCmykRgb = (ink: readonly number[]) => {
  const [c, m, y, k] = ink.map(v => v / 255) as [number, number, number, number];
  return [to8((1 - c) * (1 - k)), to8((1 - m) * (1 - k)), to8((1 - y) * (1 - k)), 255] as const;
};

function p3NumbersAsSrgb(c: readonly number[]): readonly [number, number, number, number] {
  const lin = [srgbToLinear(c[0]! / 255), srgbToLinear(c[1]! / 255), srgbToLinear(c[2]! / 255)] as const;
  const srgbLin = mul(invert(SRGB_TO_D50), mul(spaceToD50Matrix(SPACES['display-p3']), lin));
  return [to8(linearToSrgb(srgbLin[0])), to8(linearToSrgb(srgbLin[1])), to8(linearToSrgb(srgbLin[2])), c[3] ?? 255];
}

function withWebpProfile(webp: Uint8Array, profile: Uint8Array): Uint8Array {
  return new Uint8Array(Buffer.concat(webpSrgbProfileParts(webp, profile).map(part => Buffer.from(part))));
}

const rotated6 = (expected: readonly Expected[], storedHeight: number): Expected[] =>
  expected.map(e => ({ x: storedHeight - 1 - e.y, y: e.x, rgba: e.rgba }));


function cells(): Cell[] {
  const p3 = buildIccProfile(SPACES['display-p3']);
  const greyChart = chart(i => [pattern.grey[i]!, pattern.grey[i]!, pattern.grey[i]!, 255]);
  const greyAlpha = greyChart.filter((_, i) => i % 4 === 0 || i % 4 === 3);
  const greyExpected = pattern.grey.map((g, i) => {
    const v = to8(linearToSrgb((g / 255) ** GREY_GAMMA_22));
    return { ...centres(i), rgba: [v, v, v, 255] as const };
  });
  const cmykExpected = pattern.cmyk.map((ink, i) => ({ ...centres(i), rgba: naiveCmykRgb(ink) }));
  const cmyk = fixture('cmyk-adobe.jpg');
  const cmykProfile = naiveCmykProfile();
  const lossless = fixture('webp-lossless-alpha.webp');
  const lossy = fixture('webp-lossy.webp');
  const rgbaExpected = srgbExpected(pattern.rgba);
  const opaqueExpected = srgbExpected(opaqueRgb);
  const gamma18 = chart(i => opaqueRgb[i]!.map(v => to8(srgbToLinear(v / 255) ** (1 / 1.8))));
  return [
    { name: 'jpeg-adobe-rgb', bytes: encodeJpeg(inSpace(SPACES['adobe-rgb-1998']), [iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'js-matrix' },
    { name: 'jpeg-display-p3', bytes: encodeJpeg(inSpace(SPACES['display-p3']), [iccSegment(p3)]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'js-matrix' },
    { name: 'jpeg-display-p3-v4', bytes: encodeJpeg(inSpace(SPACES['display-p3']), [iccSegment(buildIccProfile(SPACES['display-p3'], { version: 4 }))]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'js-matrix' },
    { name: 'jpeg-prophoto', bytes: encodeJpeg(inSpace(SPACES.prophoto), [iccSegment(buildIccProfile(SPACES.prophoto))]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'js-matrix' },
    { name: 'jpeg-lut-rgb-a2b0', bytes: encodeJpeg(inSpace(SPACES['display-p3']), [iccSegment(p3LutProfile(['A2B0']))]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'wasm-transform' },
    { name: 'jpeg-lut-rgb-a2b1-only', bytes: encodeJpeg(inSpace(SPACES['display-p3']), [iccSegment(p3LutProfile(['A2B1']))]), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.jpeg, route: 'wasm-transform' },
    { name: 'png-lut-rgb-a2b0', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: inSpace(SPACES['display-p3']), iccProfile: { name: 'P3 table', bytes: p3LutProfile(['A2B0']) } }), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.lossless, route: 'wasm-transform' },
    { name: 'jpeg-grey-gamma22', bytes: insertJpegSegments(fixture('grey.jpg'), [iccSegment(buildGreyIccProfile(GREY_GAMMA_22, 'Grey gamma 2.2'))]), width: W, height: H, expected: greyExpected, maxDeltaE: TOL.jpeg, route: 'wasm-transform' },
    { name: 'png-grey-gamma22', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 4, samples: greyAlpha, iccProfile: { name: 'Grey', bytes: buildGreyIccProfile(GREY_GAMMA_22, 'Grey gamma 2.2') } }), width: W, height: H, expected: greyExpected, maxDeltaE: TOL.lossless, route: 'wasm-transform' },
    { name: 'jpeg-cmyk-profiled', bytes: insertJpegSegments(cmyk, [iccSegment(cmykProfile)]), width: W, height: H, expected: cmykExpected, maxDeltaE: TOL.jpeg, route: 'wasm-cmyk' },
    { name: 'jpeg-cmyk-profiled-rot6', bytes: insertJpegSegments(cmyk, [exifOrientationSegment(6), iccSegment(cmykProfile)]), width: H, height: W, expected: rotated6(cmykExpected, H), maxDeltaE: TOL.jpeg, route: 'wasm-cmyk' },
    { name: 'webp-lossy', bytes: lossy, width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.lossy, route: 'wasm-webp', alphaInput: false },
    { name: 'webp-lossy-p3', bytes: withWebpProfile(lossy, p3), width: W, height: H, expected: opaqueRgb.map((c, i) => ({ ...centres(i), rgba: p3NumbersAsSrgb(c) })), maxDeltaE: TOL.lossy, route: 'wasm-webp', alphaInput: false },
    { name: 'webp-lossless-alpha', bytes: lossless, width: W, height: H, expected: rgbaExpected, maxDeltaE: TOL.lossless, route: 'wasm-webp', alphaInput: true },
    { name: 'webp-lossless-alpha-p3', bytes: withWebpProfile(lossless, p3), width: W, height: H, expected: pattern.rgba.map((c, i) => ({ ...centres(i), rgba: p3NumbersAsSrgb(c) })), maxDeltaE: TOL.lossless, route: 'wasm-webp', alphaInput: true },
    { name: 'webp-lossless-rot6', bytes: fixture('webp-lossless-rot6.webp'), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.lossless, route: 'wasm-webp', alphaInput: false },
    { name: 'png-cicp-p3-only', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: inSpace(SPACES['display-p3']), cicp: [12, 13, 0, 1] }), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.lossless, route: 'js-matrix' },
    { name: 'png-gama-1.8-only', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: gamma18, gamma: 55556 }), width: W, height: H, expected: opaqueExpected, maxDeltaE: TOL.lossless, route: 'js-matrix' },
  ];
}

interface Score { readonly maxDeltaE: number; readonly maxAlphaDelta: number }
function score(source: DecodedSource, cell: Cell): Score {
  let maxDeltaE = 0, maxAlphaDelta = 0;
  for (const e of cell.expected) {
    const got = samplePixels({ width: source.width, height: source.height, data: source.rgba }, e.x, e.y, 2);
    maxAlphaDelta = Math.max(maxAlphaDelta, Math.abs(got[3] - e.rgba[3]));
    if (e.rgba[3] < 64) continue;
    maxDeltaE = Math.max(maxDeltaE, deltaE2000Srgb8([e.rgba[0], e.rgba[1], e.rgba[2]], [got[0], got[1], got[2]]));
  }
  return { maxDeltaE, maxAlphaDelta };
}

function forbiddenBrowser() {
  const getter = vi.fn(async (): Promise<BrowserColorDecoder> => { throw new Error('Chromium was launched during a CLI decode'); });
  return getter;
}

const sha = (r: DecodeResult) => r.ok
  ? createHash('sha256').update(`${r.source.format} ${r.source.width}x${r.source.height} o${r.source.orientation} a${String(r.source.alphaInput)} ${r.source.colorProfile ?? '-'}\0`).update(r.source.rgba).digest('hex').slice(0, 16)
  : `refused:${r.reason}`;

afterEach(() => { vi.unstubAllEnvs(); });

describe('CLI colour decode without Chromium or Python', () => {
  const all = cells();

  it.each(all.map(cell => [cell.name, cell] as const))('%s converts to the analytic sRGB within the compat threshold', async (_name, cell) => {
    const browser = forbiddenBrowser();
    const before = { ...decode.colourDecodeRoutes };
    const result = await decode.decodeSourceSrgb(cell.bytes, browser);
    expect(browser).not.toHaveBeenCalled();
    if (!result.ok) throw new Error(`${cell.name} refused: ${result.reason}`);
    expect([result.source.width, result.source.height]).toEqual([cell.width, cell.height]);
    const s = score(result.source, cell);
    expect(s.maxDeltaE, `${cell.name} max dE`).toBeLessThanOrEqual(cell.maxDeltaE);
    expect(s.maxAlphaDelta, `${cell.name} alpha`).toBeLessThanOrEqual(cell.alphaInput ? 0 : 3);
    if (cell.alphaInput !== undefined) expect(result.source.alphaInput).toBe(cell.alphaInput);
    const moved = Object.entries(decode.colourDecodeRoutes).filter(([route, n]) => n !== before[route as keyof typeof before]).map(([route]) => route);
    expect(moved).toEqual([cell.route]);
  });

  it('runs the LUT and grey profiles through the WASM in the synchronous decodeSource too', () => {
    for (const cell of all.filter(c => c.route === 'wasm-transform')) {
      const result = decode.decodeSource(cell.bytes);
      if (!result.ok) throw new Error(`${cell.name} refused: ${result.reason}`);
      expect(score(result.source, cell).maxDeltaE).toBeLessThanOrEqual(cell.maxDeltaE);
    }
  });

  it('keeps untagged, sRGB-tagged and matrix-profile pixels byte-identical to the pre-WASM decoder', () => {
    vi.stubEnv('GIMPSHOP_JPEG_DECODER', 'js');
    const plain = chart(i => pattern.rgba[i]!);
    const srgbJpeg = encodeJpeg(plain, [iccSegment(buildIccProfile(SPACES.srgb))]);
    const set = {
      'jpeg-untagged': encodeJpeg(plain, []),
      'jpeg-srgb-icc': srgbJpeg,
      'jpeg-srgb-icc-rot6': insertJpegSegments(srgbJpeg, [exifOrientationSegment(6)]),
      'jpeg-adobe-rgb': encodeJpeg(inSpace(SPACES['adobe-rgb-1998']), [iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]),
      'jpeg-p3-v4': encodeJpeg(inSpace(SPACES['display-p3']), [iccSegment(buildIccProfile(SPACES['display-p3'], { version: 4 }))]),
      'png-untagged-rgba': writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: plain }),
      'png-prophoto': writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: inSpace(SPACES.prophoto), iccProfile: { name: 'ProPhoto', bytes: buildIccProfile(SPACES.prophoto) } }),
      'png-gama-2.2-only': writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: plain, gamma: 45455 }),
      'png-cicp-srgb-only': writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: plain, cicp: [1, 13, 0, 1] }),
    };
    const hashes = Object.fromEntries(Object.entries(set).map(([name, bytes]) => [name, sha(decode.decodeSource(bytes))]));
    expect(hashes).toEqual(BYTE_IDENTICAL_PINS);
  });

  it('restores the Chromium and Pillow routes with GIMPSHOP_COLOUR_DECODER=legacy', async () => {
    vi.stubEnv('GIMPSHOP_COLOUR_DECODER', 'legacy');
    const byName = new Map(all.map(cell => [cell.name, cell]));
    const lut = decode.decodeSource(byName.get('jpeg-lut-rgb-a2b0')!.bytes);
    expect(lut).toEqual({ ok: false, reason: expect.stringMatching(/^icc-lut-requires-browser: /) as unknown as string });
    expect(decode.decodeSource(byName.get('jpeg-cmyk-profiled')!.bytes)).toEqual({ ok: false, reason: expect.stringMatching(/^cmyk-icc-requires-managed-decode: /) as unknown as string });
    const gama = decode.decodeSource(byName.get('png-gama-1.8-only')!.bytes);
    expect(gama.ok && gama.source.colorProfile).toBe(undefined);
    const fake: BrowserColorDecoder = { decodeToSrgb: vi.fn(async () => ({ ok: false as const, reason: 'fake-browser' })), close: vi.fn(async () => {}) };
    const browser = vi.fn(async () => fake);
    expect(await decode.decodeSourceSrgb(byName.get('webp-lossy')!.bytes, browser)).toEqual({ ok: false, reason: 'fake-browser' });
    expect(await decode.decodeSourceSrgb(byName.get('jpeg-lut-rgb-a2b0')!.bytes, browser)).toEqual({ ok: false, reason: 'fake-browser' });
    expect(browser).toHaveBeenCalledTimes(2);
  });

  it('pins the WASM in decode.ts, which the decode-cache identity hashes', () => {
    const source = readFileSync(new URL('decode.ts', import.meta.url), 'utf8');
    expect(source).toContain(`'${decode.COLOUR_WASM_SHA256}'`);
    const local = readFileSync(new URL('../catalogue/localMethod.ts', import.meta.url), 'utf8');
    expect(local).toMatch(/\['\.\.\/marketplaceBatch\/decode\.ts', '\.\.\/marketplaceBatch\/iccConvert\.ts'(, '[^']+')*\]/);
    const identity = local.slice(local.indexOf('function colourDecoderIdentity'));
    expect(identity.slice(0, identity.indexOf('\n}'))).toMatch(/rawSource\.ts[\s\S]*RAW_WASM_SHA256|RAW_WASM_SHA256[\s\S]*rawSource\.ts/);
    const wasm = readFileSync(new URL('../../native/colour-wasm/colour.wasm', import.meta.url));
    expect(createHash('sha256').update(wasm).digest('hex')).toBe(decode.COLOUR_WASM_SHA256);
  });

  it('refuses a held-out fixture path', () => {
    // Built at runtime so a literal path is not read as a source pin to a missing file.
    expect(() => fixture(['..', 'held' + 'out', 'x.jpg'].join('/'))).toThrow(/held-out/i);
  });
});

const BYTE_IDENTICAL_PINS: Record<string, string> = {
  'jpeg-untagged': '938575f6e4d97762',
  'jpeg-srgb-icc': '938575f6e4d97762',
  'jpeg-srgb-icc-rot6': '2dc69a1033073062',
  'jpeg-adobe-rgb': '9ce85f0ccf495961',
  'jpeg-p3-v4': 'dfa53094822d6436',
  'png-untagged-rgba': '7ef1cbaf28d954ac',
  'png-prophoto': '0bee3626b8efdb73',
  'png-gama-2.2-only': '7ef1cbaf28d954ac',
  'png-cicp-srgb-only': '7ef1cbaf28d954ac',
};

describe.runIf(process.env.COLOUR_PARITY_REPORT === '1')('manual cross-check against the Chromium route (COLOUR_PARITY_REPORT=1)', () => {
  it('prints route and dE for the default and legacy decoders', { timeout: 120_000 }, async () => {
    const browser = await decode.startBrowserColorDecoder();
    const rows: string[] = ['cell | default route | default dE | legacy route | legacy dE | dE(default, legacy) max'];
    try {
      for (const cell of cells()) {
        let called = 0;
        const getter = async () => { called += 1; return browser; };
        const routeOf = (r: DecodeResult, chromium: boolean) => {
          if (!r.ok) return `refused (${r.reason.slice(0, 40)})`;
          if (chromium) return `chromium ${r.source.width}x${r.source.height}`;
          return (r.source.colorProfile ? `in-process (${r.source.colorProfile.slice(0, 24)})` : 'in-process, no profile');
        };
        const now = await decode.decodeSourceSrgb(cell.bytes, getter);
        const nowRoute = routeOf(now, called > 0);
        const dump = process.env.COLOUR_PARITY_DUMP;
        if (dump && now.ok) {
          refuseHeldOutPath(dump);
          writeFileSync(`${dump}/${cell.name}.in`, cell.bytes);
          writeFileSync(`${dump}/${cell.name}.${now.source.width}x${now.source.height}.rgba`, now.source.rgba);
        }
        called = 0;
        process.env.GIMPSHOP_COLOUR_DECODER = 'legacy';
        let old: DecodeResult;
        try { old = await decode.decodeSourceSrgb(cell.bytes, getter); } finally { delete process.env.GIMPSHOP_COLOUR_DECODER; }
        const oldRoute = routeOf(old, called > 0);
        const nowScore = now.ok ? score(now.source, cell).maxDeltaE.toFixed(2) : '-';
        const oldScore = old.ok ? score(old.source, cell).maxDeltaE.toFixed(2) : '-';
        let between = '-';
        if (now.ok && old.ok && now.source.width === old.source.width) {
          let max = 0;
          for (const e of cell.expected) {
            const a = samplePixels({ width: now.source.width, height: now.source.height, data: now.source.rgba }, e.x, e.y, 2);
            const b = samplePixels({ width: old.source.width, height: old.source.height, data: old.source.rgba }, e.x, e.y, 2);
            if (e.rgba[3] >= 64) max = Math.max(max, deltaE2000Srgb8([a[0], a[1], a[2]], [b[0], b[1], b[2]]));
          }
          between = max.toFixed(2);
        }
        rows.push(`${cell.name} | ${nowRoute} | ${nowScore} | ${oldRoute} | ${oldScore} | ${between}`);
      }
    } finally {
      await browser.close();
    }
    console.log(rows.join('\n'));
  });
});
