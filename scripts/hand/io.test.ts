import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readCameraData } from '@/lib/export/convertPhotos/cameraData';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';
import { parseCaptureMetadata } from '@/lib/library/captureMetadata';
import { crc32 } from '@/lib/platform/archiveLimits';
import { runHandCli } from './cli';
import { CLI_HAND_GUIDE } from './guide';
import { loadHandImage, saveHandImage } from './io';

const temps: string[] = [];
const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'hand-io-')); temps.push(dir); return dir; };

/** Minimal valid little-endian TIFF EXIF block carrying Make = "TestCam" and Orientation = 6. */
function makeExifBlock(): Uint8Array {
  const buf = new Uint8Array(64);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49; buf[1] = 0x49; view.setUint16(2, 42, true); view.setUint32(4, 8, true);
  view.setUint16(8, 2, true);
  // Entry 1: Make (0x010f), ASCII (2), count 8, offset 38
  view.setUint16(10, 0x010f, true); view.setUint16(12, 2, true); view.setUint32(14, 8, true); view.setUint32(18, 38, true);
  // Entry 2: Orientation (0x0112), SHORT (3), count 1, value 6
  view.setUint16(22, 0x0112, true); view.setUint16(24, 3, true); view.setUint32(26, 1, true); view.setUint16(30, 6, true);
  view.setUint32(34, 0, true);
  buf.set(new TextEncoder().encode('TestCam\0'), 38);
  return buf;
}

/** Patches the on-disk EXIF Orientation tag from 1 to `orientation` (updating PNG eXIf CRC when needed). */
function patchOnDiskOrientation(bytes: Uint8Array, ext: 'jpg' | 'png' | 'webp', orientation: number): Uint8Array {
  const out = bytes.slice();
  // Little-endian IFD entry: tag 0x0112, type SHORT (3), count 1, value 1.
  const needle = [0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00];
  let at = -1;
  for (let i = 0; i <= out.length - needle.length; i += 1) {
    if (needle.every((b, j) => out[i + j] === b)) { at = i; break; }
  }
  expect(at).toBeGreaterThan(0);
  out[at + 8] = orientation;
  if (ext === 'png') {
    const view = new DataView(out.buffer);
    for (let pos = 8; pos + 12 <= out.length;) {
      const len = view.getUint32(pos, false);
      const type = String.fromCharCode(out[pos + 4]!, out[pos + 5]!, out[pos + 6]!, out[pos + 7]!);
      if (type === 'eXIf') {
        view.setUint32(pos + 8 + len, crc32(out.subarray(pos + 4, pos + 8 + len)), false);
        break;
      }
      pos += 12 + len;
    }
  }
  return out;
}

afterEach(() => { while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true }); });

describe('hand CLI image I/O', () => {
  it('round-trips JPEG, PNG, WebP, and TIFF without a browser while keeping size, ICC profile, and EXIF camera data', async () => {
    const dir = tempDir();
    const width = 48, height = 32;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = 190; pixels[i + 1] = 85; pixels[i + 2] = 60; pixels[i + 3] = 255; }
    const meta = { colorProfile: srgbIccProfile(), cameraData: makeExifBlock() };

    for (const ext of ['jpg', 'png', 'webp', 'tif'] as const) {
      const path = join(dir, `sample.${ext}`);
      await saveHandImage(path, width, height, pixels, { quality: 94, meta });
      const raw = new Uint8Array(readFileSync(path));
      expect(extractColorProfileFromBytes(raw).data?.length).toBeGreaterThan(100);
      if (ext !== 'tif') {
        const exif = readCameraData(raw);
        expect(exif).toBeInstanceOf(Uint8Array);
        expect(new TextDecoder().decode(exif as Uint8Array)).toContain('TestCam');
      }
      const loaded = loadHandImage(path);
      expect(loaded.photo.width).toBe(width);
      expect(loaded.photo.height).toBe(height);
      expect(loaded.meta.colorProfile?.length).toBeGreaterThan(100);
    }
  });

  it('bakes EXIF Orientation = 6 upright on JPEG, PNG, and WebP and resets Orientation to 1 on save', async () => {
    const dir = tempDir();
    const width = 64, height = 32;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = 40; pixels[i + 1] = 50; pixels[i + 2] = 60; pixels[i + 3] = 255; }
    // Paint a solid bright marker block in raw top-left (0..7, 0..7); Orientation = 6 rotates it to upright top-right (24..31, 0..7).
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
      const p = (y * width + x) * 4;
      pixels[p] = 240; pixels[p + 1] = 230; pixels[p + 2] = 20; pixels[p + 3] = 255;
    }
    const meta = { colorProfile: srgbIccProfile(), cameraData: makeExifBlock() };

    for (const ext of ['jpg', 'png', 'webp'] as const) {
      const srcPath = join(dir, `orient6.${ext}`);
      await saveHandImage(srcPath, width, height, pixels, { quality: 98, meta });
      const patched = patchOnDiskOrientation(new Uint8Array(readFileSync(srcPath)), ext, 6);
      writeFileSync(srcPath, patched);
      const rawExif = readCameraData(patched) as Uint8Array;
      expect(parseCaptureMetadata(rawExif)?.orientation).toBe(6);

      const loaded = loadHandImage(srcPath);
      expect([loaded.photo.width, loaded.photo.height]).toEqual([32, 64]);
      const topRight = (2 * 32 + 29) * 4;
      const topLeft = (2 * 32 + 2) * 4;
      expect(loaded.photo.data[topRight]!).toBeGreaterThan(200);
      expect(loaded.photo.data[topLeft]!).toBeLessThan(80);

      const outPath = join(dir, `upright.${ext}`);
      await saveHandImage(outPath, loaded.photo.width, loaded.photo.height, loaded.photo.data, { quality: 95, meta: loaded.meta });
      const savedExif = readCameraData(new Uint8Array(readFileSync(outPath))) as Uint8Array;
      expect(parseCaptureMetadata(savedExif)?.orientation).toBe(1);
    }
  });

  it('converts wide-gamut Display P3 JPEG, PNG, and WebP to sRGB and tags output as sRGB', async () => {
    const dir = tempDir();
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const width = 32, height = 32;
    const pixels = new Uint8ClampedArray(width * height * 4);
    // In Display P3, (60, 210, 60) converts to a noticeably different sRGB green/red mix.
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = 60; pixels[i + 1] = 210; pixels[i + 2] = 60; pixels[i + 3] = 255; }

    for (const ext of ['jpg', 'png', 'webp'] as const) {
      const path = join(dir, `p3.${ext}`);
      await saveHandImage(path, width, height, pixels, { quality: 98, meta: { colorProfile: p3, cameraData: null } });
      expect(extractColorProfileFromBytes(new Uint8Array(readFileSync(path))).summary.name).toContain('Display P3');
      const loaded = loadHandImage(path);
      const mid = (16 * width + 16) * 4;
      // Display P3 green has lower R after mapping to sRGB than raw 60.
      expect(loaded.photo.data[mid]!).toBeLessThan(35);
      expect(loaded.meta.colorProfile).toEqual(srgbIccProfile());
    }
  });

  it('refuses directories, unprofiled CMYK JPEGs, and 12-bit JPEGs with plain sentences', () => {
    const dir = tempDir();
    expect(() => loadHandImage(dir)).toThrow(/not a folder/i);

    const cmykPath = join(dir, 'cmyk.jpg');
    writeFileSync(cmykPath, new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x14, 0x08, 0x00, 0x10, 0x00, 0x10, 0x04,
      1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0, 0xff, 0xd9,
    ]));
    expect(() => loadHandImage(cmykPath)).toThrow(/CMYK/i);

    const bit12Path = join(dir, 'bit12.jpg');
    writeFileSync(bit12Path, new Uint8Array([
      0xff, 0xd8, 0xff, 0xc1, 0x00, 0x11, 0x0c, 0x00, 0x10, 0x00, 0x10, 0x03,
      1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9,
    ]));
    expect(() => loadHandImage(bit12Path)).toThrow(/8-bit/i);
  });

  it('keeps the CLI guide under 800 words', () => {
    expect(CLI_HAND_GUIDE.trim().split(/\s+/).length).toBeLessThan(800);
  });

  it('refuses to overwrite existing files not made by hand for --out, --sheet, --paint, and look --out', async () => {
    const dir = tempDir();
    const width = 48, height = 32;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels[i] = 120; pixels[i + 1] = 130; pixels[i + 2] = 140; pixels[i + 3] = 255; }
    const photoPath = join(dir, 'photo.png');
    await saveHandImage(photoPath, width, height, pixels);
    const planPath = join(dir, 'plan.json');
    writeFileSync(planPath, JSON.stringify({
      strokes: [{ tool: 'paint', color: '#ff3322', size: 6, path: [[8, 16], [40, 16]] }],
    }));

    const existingOut = join(dir, 'other.png');
    const existingSheet = join(dir, 'keep-sheet.jpg');
    const existingPaint = join(dir, 'keep-paint.png');
    const existingLook = join(dir, 'keep-look.jpg');
    const sentinel = Buffer.from('untouched-person-photo');
    for (const p of [existingOut, existingSheet, existingPaint, existingLook]) writeFileSync(p, sentinel);

    const silent = { log: () => undefined };
    await expect(runHandCli(['play', photoPath, planPath, '--out', existingOut], silent))
      .rejects.toThrow(`${existingOut} is already there and was not made by this command: choose another name.`);
    expect(readFileSync(existingOut)).toEqual(sentinel);

    const freshOut = join(dir, 'result.png');
    await expect(runHandCli(['play', photoPath, planPath, '--out', freshOut, `--sheet=${existingSheet}`], silent))
      .rejects.toThrow(`${existingSheet} is already there and was not made by this command: choose another name.`);
    expect(readFileSync(existingSheet)).toEqual(sentinel);

    await expect(runHandCli(['play', photoPath, planPath, '--out', freshOut, '--paint', existingPaint], silent))
      .rejects.toThrow(`${existingPaint} is already there and was not made by this command: choose another name.`);
    expect(readFileSync(existingPaint)).toEqual(sentinel);

    await expect(runHandCli(['look', photoPath, '--out', existingLook], silent))
      .rejects.toThrow(`${existingLook} is already there and was not made by this command: choose another name.`);
    expect(readFileSync(existingLook)).toEqual(sentinel);

    // Owned results and their recorded --sheet / --paint files update cleanly on adjust, while foreign files stay refused.
    const ownPaint = join(dir, 'paint.png');
    await runHandCli(['play', photoPath, planPath, '--out', freshOut, '--sheet', '--paint', ownPaint], silent);
    await runHandCli(['adjust', freshOut, '--stroke', '1', '--strength', '0.5', '--sheet', '--paint', ownPaint], silent);
    await expect(runHandCli(['adjust', freshOut, '--stroke', '1', '--strength', '0.4', `--sheet=${existingSheet}`], silent))
      .rejects.toThrow(`${existingSheet} is already there and was not made by this command: choose another name.`);
    expect(readFileSync(existingSheet)).toEqual(sentinel);
  });

  it('measures the light at "like", keeps it as a plain number, and takes a sheet named with a space', async () => {
    const dir = tempDir(), at = (name: string) => join(dir, name), silent = { log: () => undefined }, data = new Uint8ClampedArray(320 * 240 * 4);
    // Gray 188 is half of the light of white, 137 a quarter: one stop apart.
    for (let i = 0; i < data.length; i += 4) data.set([...new Array<number>(3).fill(i / 4 % 320 < 160 ? 137 : 188), 255], i);
    await saveHandImage(at('photo.png'), 320, 240, data);
    const stroke = { tool: 'lighten', area: true, corners: true, like: [250, 120], path: [[20, 40], [120, 40], [120, 200], [20, 200]] };
    writeFileSync(at('plan.json'), JSON.stringify({ strokes: [stroke] }));
    await runHandCli(['play', at('photo.png'), at('plan.json'), '--out', at('out.png'), '--sheet', at('close.jpg')], silent);
    const [entry] = (JSON.parse(readFileSync(at('out.png.hand.json'), 'utf8')) as { entries: { stroke: Record<string, unknown> }[] }).entries;
    expect(entry!.stroke.amount).toBeCloseTo(1, 1);
    expect(entry!.stroke).not.toHaveProperty('like');
    expect(loadHandImage(at('out.png')).photo.data[(120 * 320 + 70) * 4]).toBeGreaterThan(184);
    expect(readFileSync(at('close.jpg')).length).toBeGreaterThan(0);
    // A number given beside it counts for nothing, and a wall without a line is not taken for one.
    writeFileSync(at('both.json'), JSON.stringify({ strokes: [{ ...stroke, amount: 0.2 }] }));
    await runHandCli(['play', at('photo.png'), at('both.json'), '--out', at('two.png')], silent);
    expect(readFileSync(at('two.png'))).toEqual(readFileSync(at('out.png')));
    // A color the person named does count: a mug "about #544e34" does not turn gray for the gray wall beside it.
    writeFileSync(at('tint.json'), JSON.stringify({ strokes: [{ ...stroke, tool: 'tint', color: '#544e34' }] }));
    await runHandCli(['play', at('photo.png'), at('tint.json'), '--out', at('tint.png')], silent);
    expect((JSON.parse(readFileSync(at('tint.png.hand.json'), 'utf8')) as { entries: { stroke: Record<string, unknown> }[] }).entries[0]!.stroke.color).toBe('#544e34');
    writeFileSync(at('line.json'), JSON.stringify({ strokes: [{ tool: 'paint', like: [250, 120], path: [[260, 120], [300, 120]] }] }));
    await expect(runHandCli(['play', at('photo.png'), at('line.json'), '--out', at('three.png')], silent)).rejects.toThrow('No line was found');
  });
});
