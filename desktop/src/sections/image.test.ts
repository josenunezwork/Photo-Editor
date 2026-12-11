import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { DESKTOP_MAX_TRANSFER_BYTES, parseResponse } from '../../../src/lib/platform/host/desktopBridgeContract';
import type { SectionContext } from '../ipcRouter';
import {
  createSection,
  heifDisplayTransform,
  isHeifBytes,
  MAX_IN_FLIGHT,
  SIPS_PATH,
  sipsTransformArgs,
  stripPngMetadata,
  type ImageDeps,
} from './image';

const context = {} as SectionContext;
const fixture = (name: string) => new Uint8Array(readFileSync(nodePath.resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));
const HEIC = fixture('heic.heic');

/** A 3×2 PNG with an eXIf and an iTXt chunk (CRCs are not checked by the strip). */
function pngWithMetadata(width = 3, height = 2): Uint8Array {
  const chunk = (type: string, data: number[]) => {
    const length = [24, 16, 8, 0].map(shift => (data.length >>> shift) & 0xff);
    return [...length, ...Array.from(type, c => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
  };
  const be = (value: number) => [24, 16, 8, 0].map(shift => (value >>> shift) & 0xff);
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be(width), ...be(height), 8, 2, 0, 0, 0]),
    ...chunk('sRGB', [0]),
    ...chunk('eXIf', [0x4d, 0x4d, 0, 42]),
    ...chunk('IDAT', [1, 2, 3]),
    ...chunk('iTXt', [0x41]),
    ...chunk('IEND', []),
  ]);
}

function fakeDeps(overrides: Partial<ImageDeps> = {}) {
  const made: string[] = [];
  const removed: string[] = [];
  const written: string[] = [];
  const run = vi.fn<ImageDeps['run']>(async () => undefined);
  const deps: ImageDeps = {
    platform: 'darwin',
    run,
    makeTempDir: async () => { const dir = `/private/tmp/gimpshop-heic-${made.length}`; made.push(dir); return dir; },
    writeFile: async (path) => { written.push(path); },
    fileSize: async () => 100,
    readFile: async () => pngWithMetadata(),
    removeDir: async (path) => { removed.push(path); },
    ...overrides,
  };
  const section = createSection(context, deps);
  const decode = (bytes: Uint8Array) => (section.handlers['image.decodeHeic'] as unknown as (r: { bytes: Uint8Array }) => Promise<{ png: Uint8Array; width: number; height: number }>)({ bytes });
  return { deps, section, decode, run, made, removed, written };
}

const codeOf = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => 'resolved', (error: { desktopCode?: unknown; message?: unknown }) => {
  // Code-only: the error carries the code and nothing else a renderer could read.
  expect(error.message).toBe(error.desktopCode);
  return error.desktopCode;
});

describe('image section', () => {
  it('decodes in its own temp folder with /usr/bin/sips, no shell, and strips orientation metadata', async () => {
    const { decode, run, made, removed, written } = fakeDeps();
    const reply = await decode(HEIC);
    expect(run).toHaveBeenCalledTimes(1);
    const [file, args, options] = run.mock.calls[0]!;
    expect(file).toBe(SIPS_PATH);
    expect(args).toEqual(['-s', 'format', 'png', '--matchTo', '/System/Library/ColorSync/Profiles/sRGB Profile.icc', `${made[0]}/in.heic`, '--out', `${made[0]}/out.png`]);
    expect(options.timeout).toBeGreaterThan(0);
    expect(written).toEqual([`${made[0]}/in.heic`]);
    expect(removed).toEqual(made);
    expect(reply.width).toBe(3);
    expect(reply.height).toBe(2);
    const types = new Set<string>();
    for (let at = 8; at < reply.png.length;) {
      const length = new DataView(reply.png.buffer, reply.png.byteOffset).getUint32(at);
      types.add(String.fromCharCode(...reply.png.subarray(at + 4, at + 8)));
      at += 12 + length;
    }
    expect([...types]).toEqual(['IHDR', 'sRGB', 'IDAT', 'IEND']);
    expect(parseResponse('image.decodeHeic', { ok: true, value: reply }).ok).toBe(true);
  });

  it('refuses a non-HEIF payload and an over-cap one before touching disk', async () => {
    const { decode, made, run } = fakeDeps();
    expect(await codeOf(decode(fixture('png-8bit.png')))).toBe('bad-request');
    expect(await codeOf(decode(fixture('avif.avif')))).toBe('bad-request');
    const huge = { byteLength: DESKTOP_MAX_TRANSFER_BYTES + 1 } as Uint8Array;
    expect(await codeOf(decode(huge))).toBe('too-large');
    expect(made).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('answers unavailable off macOS', async () => {
    const { decode, made } = fakeDeps({ platform: 'win32' });
    expect(await codeOf(decode(HEIC))).toBe('unavailable');
    expect(made).toEqual([]);
  });

  it('answers a code and removes its folder on a sips failure, a timeout, a missing or over-cap output', async () => {
    const cases: Partial<ImageDeps>[] = [
      { run: async () => { throw new Error('/secret/path: stderr text'); } },
      { run: () => new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('ETIMEDOUT')), 1); }) },
      { fileSize: async () => { throw new Error('ENOENT /private/tmp/x'); } },
      { readFile: async () => Uint8Array.from([1, 2, 3]) },
    ];
    for (const overrides of cases) {
      const { decode, made, removed } = fakeDeps(overrides);
      expect(await codeOf(decode(HEIC))).toBe('failed');
      expect(removed).toEqual(made);
    }
    const big = fakeDeps({ fileSize: async () => DESKTOP_MAX_TRANSFER_BYTES + 1 });
    expect(await codeOf(big.decode(HEIC))).toBe('too-large');
    expect(big.removed).toEqual(big.made);
  });

  it('runs at most MAX_IN_FLIGHT decodes at once and answers unavailable beyond', async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { decode } = fakeDeps({ run: () => gate });
    const running = Array.from({ length: MAX_IN_FLIGHT }, () => decode(HEIC));
    expect(await codeOf(decode(HEIC))).toBe('unavailable');
    release();
    await Promise.all(running);
    await expect(decode(HEIC)).resolves.toMatchObject({ width: 3 });
  });

  it('sniffs HEIF brands only', () => {
    expect(isHeifBytes(HEIC)).toBe(true);
    expect(isHeifBytes(fixture('heic-display-p3.heic'))).toBe(true);
    expect(isHeifBytes(fixture('jpeg-srgb.jpg'))).toBe(false);
    expect(isHeifBytes(new Uint8Array(4))).toBe(false);
  });

  it('maps the eight orientations to sips turns and flips', () => {
    const turn: [number, number, number, number] = [0, -1, 1, 0];
    const mul = (a: readonly number[], b: readonly number[]) => [a[0]! * b[0]! + a[1]! * b[2]!, a[0]! * b[1]! + a[1]! * b[3]!, a[2]! * b[0]! + a[3]! * b[2]!, a[2]! * b[1]! + a[3]! * b[3]!] as const;
    expect(sipsTransformArgs([1, 0, 0, 1])).toEqual([]);
    expect(sipsTransformArgs(turn)).toEqual(['-r', '90']);
    expect(sipsTransformArgs(mul(turn, turn))).toEqual(['-r', '180']);
    expect(sipsTransformArgs([-1, 0, 0, 1])).toEqual(['-f', 'horizontal']);
    expect(sipsTransformArgs([1, 0, 0, -1])).toEqual(['-r', '180', '-f', 'horizontal']);
    expect(heifDisplayTransform(HEIC)).toEqual([1, 0, 0, 1]);
    expect(heifDisplayTransform(new Uint8Array(3))).toEqual([1, 0, 0, 1]);
  });

  it('strips metadata chunks and refuses a truncated PNG', () => {
    expect(stripPngMetadata(pngWithMetadata())?.png.byteLength).toBeLessThan(pngWithMetadata().byteLength);
    expect(stripPngMetadata(pngWithMetadata().subarray(0, 40))).toBeNull();
  });
});

// One real round trip through ImageIO: a synthetic PNG made into a rotated HEIC by sips, decoded back.
describe.skipIf(process.platform !== 'darwin' || !existsSync(SIPS_PATH))('image section with the real sips', () => {
  it('decodes a synthetic HEIC to an upright sRGB PNG and cleans up', async () => {
    const work = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-heic-test-'));
    try {
      const png = nodePath.join(work, 'source.png');
      writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAGElEQVR42mM4oaGhscVGw+3Ohzs2DMgcAIdgCwWBKYIEAAAAAElFTkSuQmCC', 'base64'));
      execFileSync(SIPS_PATH, ['-s', 'format', 'heic', png, '--out', nodePath.join(work, 'source.heic')], { stdio: 'ignore' });
      const section = createSection(context);
      const decode = section.handlers['image.decodeHeic'] as unknown as (r: { bytes: Uint8Array }) => Promise<{ png: Uint8Array; width: number; height: number }>;
      const reply = await decode({ bytes: new Uint8Array(readFileSync(nodePath.join(work, 'source.heic'))) });
      expect([reply.width, reply.height]).toEqual([4, 2]);
      expect(parseResponse('image.decodeHeic', { ok: true, value: reply }).ok).toBe(true);
      expect(await section.smoke?.()).toEqual({ decodeHeic: true });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
