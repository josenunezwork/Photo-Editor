import { spawn } from 'node:child_process';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { parseBatchArgs, UsageError } from './args';
import { orderCells, renderContactSheets, type SheetCell } from './contactSheet';
import { applyOrientation, decodeSource, jpegFrameInfo } from './decode';
import { encodeOutput, jpegSamplingFactors, redecode } from './exportImage';
import { CutoutChild, CutoutChildError } from './pythonChild';
import { borderDifferenceBbox, nearWhiteBorderFraction } from './segmentation';

function solid(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = rgb[0]; data[i * 4 + 1] = rgb[1]; data[i * 4 + 2] = rgb[2]; data[i * 4 + 3] = 255; }
  return data;
}

describe('marketplace batch arguments', () => {
  it('parses the spec command line', () => {
    const args = parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'amazon-main,walmart', '--walmart-min', '1500', '--shadow', 'contact-soft', '--format', 'jpeg', '--concurrency', '3', '--limit', '5']);
    expect(args).toMatchObject({ inDir: 'a', outDir: 'b', profiles: ['amazon-main', 'walmart'], walmartMin: 1500, shadow: 'contact-soft', format: 'jpeg', sam: 'none', concurrency: 3, limit: 5, textPrompt: 'product' });
  });
  it('rejects walmart without --walmart-min, unknown flags, partial SAM groups and a SAM route without its runtime', () => {
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'walmart'])).toThrow(/walmart-min/);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--bogus', '1'])).toThrow(UsageError);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam-python', 'p'])).toThrow(/together/);
    expect(() => parseBatchArgs(['--in', 'a', '--out', 'b', '--profile', 'ebay', '--sam', 'sam31'])).toThrow(/sam31-python/);
    expect(() => parseBatchArgs(['--in', 'a', '--profile', 'ebay'])).toThrow(/--out/);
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
    const sixteen = encodeRgba8Png({ width: 4, height: 4, data: solid(4, 4, [1, 2, 3]) }).slice(); sixteen[24] = 16;
    expect(decodeSource(sixteen)).toEqual({ ok: false, reason: expect.stringMatching(/^16-bit-unsupported/) });
    const jpg = new Uint8Array(jpeg.encode({ width: 8, height: 8, data: solid(8, 8, [200, 100, 50]) }, 90).data);
    const frame = jpegFrameInfo(jpg)!;
    expect(frame).toEqual({ precision: 8, components: 3 });
    // Turn the SOF component count to 4: the frame header alone decides the rejection.
    const sof = jpg.findIndex((value, index) => value === 0xff && jpg[index + 1] === 0xc0);
    const cmyk = jpg.slice(); cmyk[sof + 9] = 4;
    expect(decodeSource(cmyk)).toEqual({ ok: false, reason: expect.stringMatching(/^cmyk-unsupported/) });
    expect(decodeSource(new Uint8Array([1, 2, 3, 4]))).toEqual({ ok: false, reason: expect.stringMatching(/^unsupported-format/) });
  });
});

describe('marketplace batch export', () => {
  it('writes 4:4:4 JPEG and re-decodes what was written', () => {
    const image = encodeOutput(solid(16, 16, [255, 255, 255]), 16, 16, 'jpeg', 92);
    expect(jpegSamplingFactors(image.bytes)).toEqual([0x11, 0x11, 0x11]);
    expect(image.encoder).toEqual({ name: 'jpeg-js', quality: 92, subsampling: '4:4:4' });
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
    expect(nearWhiteBorderFraction({ width: 100, height: 80, rgba })).toBe(1);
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
