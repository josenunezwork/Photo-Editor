import { spawn } from 'node:child_process';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { JPEG_WASM_ENCODER_NAME } from './jpegWasmEncoder';
import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { isHelpRequest, parseBatchArgs, USAGE, UsageError } from './args';
import { main as cliMain } from './cli';
import { orderCells, renderContactSheets, type SheetCell } from './contactSheet';
import { applyOrientation, decodeSource, decodeSourceSrgb, jpegFrameInfo } from './decode';
import { encodeOutput, jpegSamplingFactors, redecode } from './exportImage';
import { CutoutChild, CutoutChildError } from './pythonChild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseSam31Request, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

import { borderDifferenceBbox, segmentSource, whiteBorderFraction } from './segmentation';

function solid(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = rgb[0]; data[i * 4 + 1] = rgb[1]; data[i * 4 + 2] = rgb[2]; data[i * 4 + 3] = 255; }
  return data;
}

describe('marketplace batch arguments', () => {
  it('admits only explicit subject and hole policies', () => {
    const base = ['--in', 'a', '--out', 'b', '--profile', 'shopify'];
    expect(parseBatchArgs([...base, '--subject-policy', 'reflective', '--hole-policy', 'preserve'])).toMatchObject({ subjectPolicy: 'reflective', holePolicy: 'preserve' });
    expect(() => parseBatchArgs([...base, '--subject-policy', 'guess'])).toThrow(UsageError);
    expect(() => parseBatchArgs([...base, '--hole-policy', 'fill-all'])).toThrow(UsageError);
  });
  it('parses the spec command line', () => {
    const args = parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'amazon-main,walmart', '--walmart-min', '1500', '--shadow', 'contact-soft', '--format', 'jpeg', '--concurrency', '3', '--limit', '5']);
    expect(args).toMatchObject({ inDir: 'a', outDir: 'b', profiles: ['amazon-main', 'walmart'], walmartMin: 1500, shadow: 'contact-soft', format: 'jpeg', sam: 'none', concurrency: 3, limit: 5, textPrompt: 'product' });
  });
  it('rejects walmart without --walmart-min, unknown flags, partial SAM groups and a SAM route without its runtime', () => {
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'walmart'])).toThrow(/walmart-min/);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--bogus', '1'])).toThrow(UsageError);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam31-python', 'p'])).toThrow(/together/);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam', 'sam31'])).toThrow(/sam31-python/);
    expect(() => parseBatchArgs(['--in', 'a', '--profile', 'ebay'])).toThrow(/--out/);
  });
  it('names the SAM 3.1 replacement for the removed SAM 2.1 route and flags', () => {
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam', 'sam2'])).toThrow(/--sam sam31/);
    for (const flag of ['--sam-python', '--sam-checkpoint', '--sam-code-root']) expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', flag, '/p'])).toThrow(/--sam31-python/);
    expect(parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam', 'sam31', '--sam31-python', '/p', '--sam31-checkpoint', '/c', '--sam31-code-root', '/r'])).toMatchObject({ sam: 'sam31', sam31: { python: '/p', checkpoint: '/c', codeRoot: '/r' } });
  });
  it('accepts --json and -h as additions while keeping --help as a usage error', async () => {
    const base = ['--in', 'a', '--out', 'b', '--profile', 'shopify'];
    expect(parseBatchArgs(base).json).toBeUndefined();
    expect(parseBatchArgs([...base, '--json'])).toMatchObject({ json: true });
    expect(() => parseBatchArgs([...base, '--json', '--json'])).toThrow(/twice/);
    expect(() => parseBatchArgs(['--help'])).toThrow(UsageError);

    expect(isHelpRequest(['-h'])).toBe(true);
    expect(isHelpRequest(['--', '-h'])).toBe(true);
    expect(isHelpRequest([...base, '-h'])).toBe(true);
    expect(isHelpRequest(['--help'])).toBe(false);
    expect(isHelpRequest([...base, '--text-prompt', '-h'])).toBe(false);

    let stdout = '';
    let stderr = '';
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { stdout += String(chunk); return true; });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { stderr += String(chunk); return true; });
    try {
      expect(await cliMain(['-h'])).toBe(0);
      expect(stdout).toBe(USAGE + '\n');
      expect(stderr).toBe('');

      stdout = ''; stderr = '';
      expect(await cliMain(['--help'])).toBe(2);
      expect(stdout).toBe('');
      expect(stderr).toContain('Unknown argument "--help".');
      expect(stderr).toContain(USAGE);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  });
});

describe('marketplace batch decoding', () => {
  it('applies EXIF orientation 6 (rotate 90° clockwise) and 3', () => {
    // 2×1 source: red, green. Orientation 6 → 1×2 upright: red on top, green below.
    const source = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
    const six = applyOrientation(source, 2, 1, 6);
    expect([six.width, six.height]).toEqual([1, 2]);
    expect(Array.from(six.rgba)).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    const three = applyOrientation(source, 2, 1, 3);
    expect(Array.from(three.rgba)).toEqual([0, 255, 0, 255, 255, 0, 0, 255]);
    const eight = applyOrientation(source, 2, 1, 8);
    expect(Array.from(eight.rgba)).toEqual([0, 255, 0, 255, 255, 0, 0, 255]);
  });
  it('reads PNG alpha as an alpha input and rejects 16-bit PNG and CMYK JPEG with a reason', () => {
    const rgba = solid(4, 4, [10, 20, 30]); rgba[3] = 0;
    const png = decodeSource(encodeRgba8Png({ width: 4, height: 4, data: rgba }));
    expect(png.ok && png.source.alphaInput).toBe(true);
    const opaque = decodeSource(encodeRgba8Png({ width: 4, height: 4, data: solid(4, 4, [1, 2, 3]) }));
    expect(opaque.ok && opaque.source.alphaInput).toBe(false);
    const sixteen = PNG.sync.write({ width: 4, height: 4, data: Buffer.alloc(4 * 4 * 8, 1) } as PNG, { bitDepth: 16 });
    expect(decodeSource(sixteen)).toEqual({ ok: false, reason: expect.stringMatching(/^16-bit-unsupported/) });
    const jpg = new Uint8Array(jpeg.encode({ width: 8, height: 8, data: solid(8, 8, [200, 100, 50]) }, 90).data);
    const frame = jpegFrameInfo(jpg)!;
    expect(frame).toEqual({ precision: 8, components: 3 });
    // Turn the SOF component count to 4: the frame header alone decides the rejection when no ICC profile is present.
    const sof = jpg.findIndex((value, index) => value === 0xff && jpg[index + 1] === 0xc0);
    const cmyk = jpg.slice(); cmyk[sof + 9] = 4;
    expect(decodeSource(cmyk)).toEqual({ ok: false, reason: expect.stringMatching(/^cmyk-unsupported/) });
    expect(decodeSource(new Uint8Array([1, 2, 3, 4]))).toEqual({ ok: false, reason: expect.stringMatching(/^unsupported-format/) });
  });
  it('converts embedded wide-gamut RGB ICC profiles to sRGB without the browser decoder', async () => {
    const tag = (sig: string, body: Buffer): { sig: string; buf: Buffer } => ({ sig, buf: body });
    const xyzTag = (x: number, y: number, z: number): Buffer => {
      const b = Buffer.alloc(20); b.write('XYZ ', 0, 'ascii');
      b.writeInt32BE(Math.round(x * 65536), 8); b.writeInt32BE(Math.round(y * 65536), 12); b.writeInt32BE(Math.round(z * 65536), 16);
      return b;
    };
    const gammaTag = (g: number): Buffer => {
      const b = Buffer.alloc(16); b.write('curv', 0, 'ascii'); b.writeUInt32BE(1, 8); b.writeUInt16BE(Math.round(g * 256), 12);
      return b;
    };
    const descTag = (name: string): Buffer => {
      const n = name.length + 1;
      const b = Buffer.alloc((12 + n + 78 + 3) & ~3);
      b.write('desc', 0, 'ascii'); b.writeUInt32BE(n, 8); b.write(name + '\0', 12, 'ascii');
      return b;
    };
    const buildIcc = (entries: { sig: string; buf: Buffer }[]): Buffer => {
      let offset = 132 + entries.length * 12;
      const placed = entries.map(e => { const at = offset; offset += (e.buf.length + 3) & ~3; return { ...e, at }; });
      const out = Buffer.alloc(offset);
      out.writeUInt32BE(offset, 0); out[8] = 2; out.write('mntr', 12, 'ascii');
      out.write('RGB XYZ ', 16, 'ascii'); out.write('acsp', 36, 'ascii');
      out.writeInt32BE(Math.round(0.9642 * 65536), 68); out.writeInt32BE(65536, 72); out.writeInt32BE(Math.round(0.8249 * 65536), 76);
      out.writeUInt32BE(placed.length, 128);
      placed.forEach((p, idx) => {
        out.write(p.sig, 132 + idx * 12, 'ascii');
        out.writeUInt32BE(p.at, 136 + idx * 12);
        out.writeUInt32BE(p.buf.length, 140 + idx * 12);
        p.buf.copy(out, p.at);
      });
      return out;
    };
    const app2 = (icc: Buffer): Buffer => {
      const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'binary'), icc]);
      const seg = Buffer.alloc(4 + payload.length);
      seg[0] = 0xff; seg[1] = 0xe2; seg.writeUInt16BE(2 + payload.length, 2); payload.copy(seg, 4);
      return seg;
    };
    // Adobe RGB (1998) primaries in D50 PCS.
    const adobeIcc = buildIcc([
      tag('desc', descTag('Adobe RGB (1998)')),
      tag('wtpt', xyzTag(0.9642, 1.0, 0.8249)),
      tag('rXYZ', xyzTag(0.60974, 0.31111, 0.01947)),
      tag('gXYZ', xyzTag(0.20528, 0.62567, 0.06087)),
      tag('bXYZ', xyzTag(0.14919, 0.06322, 0.74457)),
      tag('rTRC', gammaTag(2.1992)),
      tag('gTRC', gammaTag(2.1992)),
      tag('bTRC', gammaTag(2.1992)),
    ]);
    const rawJpg = Buffer.from(jpeg.encode({ width: 8, height: 8, data: solid(8, 8, [180, 60, 60]) }, 100).data);
    const taggedAdobeJpg = new Uint8Array(Buffer.concat([rawJpg.subarray(0, 2), app2(adobeIcc), rawJpg.subarray(2)]));
    const untaggedDecoded = decodeSource(rawJpg);
    const adobeDecoded = decodeSource(taggedAdobeJpg);
    expect(untaggedDecoded.ok && adobeDecoded.ok).toBe(true);
    if (untaggedDecoded.ok && adobeDecoded.ok) {
      expect(adobeDecoded.source.colorProfile).toBe('Adobe RGB (1998)');
      // Adobe RGB [180, 60, 60] expands to a higher red channel in sRGB than untagged [180, 60, 60].
      expect(adobeDecoded.source.rgba[0]!).toBeGreaterThan(untaggedDecoded.source.rgba[0]! + 12);
    }

    await expect(decodeSourceSrgb(taggedAdobeJpg, async () => { throw new Error('Browser launch forbidden'); }))
      .resolves.toEqual(adobeDecoded);
  });
});

describe('marketplace batch export', () => {
  it('writes 4:4:4 JPEG and re-decodes what was written', () => {
    const image = encodeOutput(solid(16, 16, [255, 255, 255]), 16, 16, 'jpeg', 92);
    expect(jpegSamplingFactors(image.bytes)).toEqual([0x11, 0x11, 0x11]);
    expect(image.encoder).toEqual({ name: JPEG_WASM_ENCODER_NAME, quality: 92, subsampling: '4:4:4' });
    const back = redecode(image);
    expect([back.width, back.height]).toEqual([16, 16]);
    const png = encodeOutput(solid(3, 2, [7, 8, 9]), 3, 2, 'png', 0);
    expect(Array.from(redecode(png).rgba.slice(0, 4))).toEqual([7, 8, 9, 255]);
  });
});

describe('marketplace batch segmentation helpers', () => {
  it('measures a white border and finds the bbox of a dark square on a flat background', () => {
    const rgba = solid(100, 80, [250, 250, 250]);
    for (let y = 30; y < 50; y++) for (let x = 40; x < 70; x++) rgba.set([20, 30, 40, 255], (y * 100 + x) * 4);
    expect(whiteBorderFraction({ width: 100, height: 80, rgba })).toBe(1);
    expect(borderDifferenceBbox({ width: 100, height: 80, rgba })).toEqual({ x: 38, y: 28, width: 34, height: 24 });
  });
});

describe('marketplace contact sheet', () => {
  it('orders errors and failures first, then warnings, then passes, and pages at 20 cells', () => {
    const cells: SheetCell[] = [
      { stem: 'b', verdict: 'pass', worst: '', image: null }, { stem: 'a', verdict: 'warn', worst: '', image: null },
      { stem: 'c', verdict: 'fail', worst: '', image: null }, { stem: 'a', verdict: 'fail', worst: '', image: null },
      { stem: 'z', verdict: 'error', worst: '', image: null },
    ];
    expect(orderCells(cells).map(cell => cell.verdict + ':' + cell.stem)).toEqual(['error:z', 'fail:a', 'fail:c', 'warn:a', 'pass:b']);
    const many = Array.from({ length: 21 }, (_, index): SheetCell => ({ stem: 's' + index, verdict: 'pass', worst: 'ok', image: { width: 2, height: 2, rgba: solid(2, 2, [0, 0, 0]) } }));
    expect(renderContactSheets(many)).toHaveLength(2);
  });
});

describe('marketplace cutout child client', () => {
  it('fails outstanding and later requests with a clear error when the child dies', async () => {
    const child = new CutoutChild({ spawn: () => spawn(process.execPath, ['-e', 'process.stdin.once("data", () => { process.stderr.write("boom: helper crashed\\n"); process.exit(3); });'], { stdio: ['pipe', 'pipe', 'pipe'] }) });
    const first = child.request({ op: 'hello' });
    await expect(first).rejects.toThrow(CutoutChildError);
    await expect(first).rejects.toThrow(/exited \(code 3\).*boom: helper crashed/);
    await expect(child.request({ op: 'hello' })).rejects.toThrow(/exited \(code 3\)/);
  });
  it('matches responses by id and fails on a non-JSON line', async () => {
    const echo = 'require("readline").createInterface({ input: process.stdin }).on("line", l => { const r = JSON.parse(l); if (r.op === "bad") { process.stdout.write("not json\\n"); return; } process.stdout.write(JSON.stringify({ id: r.id, ok: true, revision: "fake-v1", echo: r.value }) + "\\n"); });';
    const child = new CutoutChild({ spawn: () => spawn(process.execPath, ['-e', echo], { stdio: ['pipe', 'pipe', 'pipe'] }) });
    const [a, b] = await Promise.all([child.request({ value: 1 }), child.request({ value: 2 })]);
    expect([a.echo, b.echo, child.revision]).toEqual([1, 2, 'fake-v1']);
    await expect(child.request({ op: 'bad' })).rejects.toThrow(/non-JSON line/);
  });
});

describe('marketplace SAM routing', () => {
  it('sends protocol-valid SAM 3.1 text and box requests, falls back from an empty text result, and caches the mask', async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'mkt-sam-'));
    try {
      const width = 64; const height = 48;
      const rgba = solid(width, height, [90, 140, 60]);
      for (let y = 10; y < 30; y++) for (let x = 20; x < 44; x++) rgba.set([200, 30, 30, 255], (y * width + x) * 4);
      const seen: string[] = [];
      const sam31 = { segment: async (request: Sam31Request): Promise<Sam31Response> => {
        expect(parseSam31Request(request)).not.toBeNull();
        if (request.mode === 'text') {
          seen.push('sam31:' + request.text);
          return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width, height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text', masks: [], detectedCount: 0, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
        }
        seen.push('box:' + JSON.stringify(request.prompts.box));
        const alpha = new Uint8Array(width * height);
        for (let y = 10; y < 30; y++) for (let x = 20; x < 44; x++) alpha[y * width + x] = 255;
        return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width, height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: [{ alpha8Base64: Buffer.from(alpha).toString('base64'), score: 0.9, scoreKind: 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
      } };
      const input = { source: { width, height, rgba }, alphaMask: null, stem: 's', sourceDigest: 'a'.repeat(64), maskDir: null, cacheDir, sam: 'sam31' as const, textPrompt: 'product', ports: { sam31 }, samLock: <T>(work: () => Promise<T>) => work(), skipWhite: true };
      const first = await segmentSource(input);
      expect([first.route, first.status, first.candidate]).toEqual(['sam31-box', 'ok', 'sam31-box#0']);
      // The caller's prompt first, then the fixed nouns, then the SAM 3.1 box.
      expect(seen.slice(0, 3)).toEqual(['sam31:product', 'sam31:object', 'sam31:item']);
      expect(JSON.parse(seen[3]!.slice(4))).toEqual([[19 / 64, 9 / 48], [45 / 64, 31 / 48]]); // 1 px pad (2 % of 64) around x 20..43, y 10..29
      const second = await segmentSource(input);
      expect([second.route, second.cachedRoute]).toEqual(['mask-cache', 'sam31-box']);
      expect(Array.from(second.mask!)).toEqual(Array.from(first.mask!));
      expect(seen).toHaveLength(4);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });
});
