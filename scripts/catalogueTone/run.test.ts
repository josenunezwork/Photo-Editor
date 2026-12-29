import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseTonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { ToneRenderer } from './browser';
import { dryRunCatalogueTone, preflightCatalogueTone, runCatalogueTone } from './run';

const policy = parseTonePolicy({
  allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
  caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
  target: { exposure: 0.2, whiteBalance: 'keep-cast' },
  holdIfUncertain: true,
})!;

function solidPng(gray: number): Uint8Array {
  const data = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([gray, gray, gray, 255], i);
  return encodeRgba8Png({ width: 32, height: 32, data });
}

function fakeRenderer(): ToneRenderer {
  return {
    async render(source, _operations, returnPixels) {
      const statistics = analysePhotoStatistics(source.rgba)!;
      return {
        statistics,
        backdropStatistics: null,
        rgba: returnPixels ? source.rgba.slice() : null,
      };
    },
    async close() {},
  };
}

const exec = promisify(execFile);
async function runToneCli(args: string[]) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogueTone/cli.ts', ...args], { timeout: 30_000 });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { stdout: failure.stdout, stderr: failure.stderr, code: failure.code };
  }
}

/** A square product on plain paper, `light` times as bright and with a cast. */
function shot(product: readonly number[], light = 1, cast: readonly number[] = [1, 1, 1]): Uint8Array {
  const data = new Uint8Array(240 * 240 * 4);
  for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
    const color = Math.abs(x - 120) < 52 && Math.abs(y - 120) < 68 ? product : [244, 244, 244];
    data.set([...color.map((value, c) => Math.round(value * light * cast[c]!)), 255], (y * 240 + x) * 4);
  }
  return encodeRgba8Png({ width: 240, height: 240, data });
}

it('evens out a folder without a rules file: corrects the photo that is off and copies the right one byte for byte', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-folder-')), input = join(root, 'input'), out = join(root, 'out');
  const right = shot([40, 60, 110]);
  try {
    await mkdir(input);
    for (const [name, bytes] of Object.entries({ bag: right, candle: shot([60, 90, 150]), dark: shot([170, 90, 60], 0.55), mug: shot([90, 140, 80]), shoe: shot([210, 90, 80], 1, [1, 0.9, 0.72]) })) await writeFile(join(input, `${name}.png`), bytes);
    const summary = await runCatalogueTone({ input, out, cohere: true, assumeSrgb: true }, fakeRenderer());
    expect(summary.photos).toEqual([
      { source: 'bag.png', status: 'ok', change: 'copied', file: 'bag.png' }, { source: 'candle.png', status: 'ok', change: 'copied', file: 'candle.png' },
      { source: 'dark.png', status: 'look', change: 'corrected', file: 'dark.png.png', look: 'far-from-the-set' }, { source: 'mug.png', status: 'ok', change: 'copied', file: 'mug.png' },
      { source: 'shoe.png', status: 'look', change: 'corrected', file: 'shoe.png.png', look: 'far-from-the-set' },
    ]);
    expect(new Uint8Array(await readFile(join(out, 'bag.png')))).toEqual(right);
    const held = await runCatalogueTone({ input, out: join(root, 'limited'), policy, cohere: true, assumeSrgb: true }, fakeRenderer());
    expect(held.photos!.filter(({ look }) => look === 'limited-by-policy').map(({ source }) => source)).toEqual(['dark.png', 'shoe.png']);
    await expect(preflightCatalogueTone({ input, out: join(root, 'x'), cohere: false, assumeSrgb: true })).rejects.toThrow('--policy');
    const emptyDir = join(root, 'empty'); await mkdir(emptyDir);
    await expect(preflightCatalogueTone({ input: emptyDir, out: join(root, 'empty-out'), cohere: true, assumeSrgb: true })).rejects.toThrow('No supported photos');
    await expect(dryRunCatalogueTone({ input: emptyDir, out: join(root, 'empty-out'), cohere: true, assumeSrgb: true })).rejects.toThrow('No supported photos');
    await expect(runCatalogueTone({ input: emptyDir, out: join(root, 'empty-out'), cohere: true, assumeSrgb: true }, fakeRenderer())).rejects.toThrow('No supported photos');
  } finally { await rm(root, { recursive: true, force: true }); }
});

/** Rows of small dark marks on white paper. */
function textPage(): Uint8Array {
  const data = new Uint8Array(240 * 240 * 4).fill(255);
  for (let row = 0; row < 8; row++) for (let letter = 0; letter < 16; letter++) for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) data.set([20, 20, 20, 255], ((20 + row * 25 + y) * 240 + 20 + letter * 12 + x) * 4);
  return encodeRgba8Png({ width: 240, height: 240, data });
}

it('raises a pale thing only as far as its light parts allow, leaves a page of text alone, and names both', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-white-')), input = join(root, 'input'), page = textPage();
  try {
    await mkdir(input);
    // White china, 246 of 255, on paper that is darker than the others'.
    for (const [name, bytes] of Object.entries({ bag: shot([40, 60, 110]), candle: shot([60, 90, 150]), china: shot([296, 296, 295], 0.83), list: page, mug: shot([90, 140, 80]), shoe: shot([210, 90, 80]) })) await writeFile(join(input, `${name}.png`), bytes);
    const given: unknown[] = [], renderer = fakeRenderer();
    const summary = await runCatalogueTone({ input, out: join(root, 'out'), cohere: true, assumeSrgb: true }, { ...renderer, render: (source, operations, ...rest) => { given.push(...operations); return renderer.render(source, operations, ...rest); } });
    expect(summary.photos!.filter(({ look }) => look)).toEqual([
      { source: 'china.png', status: 'look', change: 'corrected', file: 'china.png.png', look: 'would-wash-out' }, { source: 'list.png', status: 'look', change: 'copied', file: 'list.png', look: 'text-page' },
    ]);
    expect(given).toMatchObject([{ kind: 'curves', blackPermille: 0, whitePermille: 0 }]);
    expect(new Uint8Array(await readFile(join(root, 'out', 'list.png')))).toEqual(page);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('names a page of text also where the photos are too few to compare, and where a file gives the rules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-page-')), input = join(root, 'input');
  try {
    await mkdir(input);
    await writeFile(join(input, 'list.png'), textPage()); await writeFile(join(input, 'mug.png'), shot([90, 140, 80]));
    for (const [name, rules] of Object.entries({ few: { cohere: true }, file: { cohere: false, policy } })) {
      const summary = await runCatalogueTone({ input, out: join(root, name), assumeSrgb: true, ...rules }, fakeRenderer());
      expect(summary).toMatchObject({ succeeded: 1, look: 1, photos: [{ source: 'list.png', status: 'look', look: 'text-page' }, { source: 'mug.png', status: 'ok' }] });
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

describe('catalogue:tone preflight and --dry-run', () => {
  it('lists the same files a run reads, reports unsupported formats clearly, and never creates --out during dry-run', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-dryrun-'));
    const input = join(root, 'input');
    const out = join(root, 'out');
    const dryOut = join(root, 'dry-out');
    try {
      await mkdir(input);
      await mkdir(join(input, 'nested'));
      await writeFile(join(input, 'good.png'), solidPng(100));
      await writeFile(join(input, 'shot.webp'), 'not-supported');
      await writeFile(join(input, 'raw.dng'), 'not-supported');
      await writeFile(join(input, 'notes.txt'), 'readme');
      await writeFile(join(input, '.DS_Store'), 'junk');
      await writeFile(join(input, '._good.jpg'), 'appledouble-not-a-jpeg');

      const plan = await dryRunCatalogueTone({ input, out: dryOut, policy, cohere: false, assumeSrgb: true });
      expect(plan).toMatchObject({
        dryRun: true,
        supportedFormats: ['.png', '.jpg', '.jpeg'],
        // A run reads the same names it always has: dotfiles with a photo extension included, .dng never listed.
        count: 2,
        files: ['._good.jpg', 'good.png'],
        unsupportedCount: 1,
        unsupported: [
          { file: 'shot.webp', extension: '.webp', reason: 'unsupported-format' },
        ],
        skippedCount: 3,
        skipped: [
          { file: 'nested/', reason: 'subfolder-not-read' },
          { file: 'notes.txt', reason: 'not-an-image' },
          { file: 'raw.dng', reason: 'photo-not-read' },
        ],
      });
      await expect(readFile(join(dryOut, 'summary.json'))).rejects.toMatchObject({ code: 'ENOENT' });

      const summary = await runCatalogueTone({ input, out, policy, cohere: false, assumeSrgb: true }, fakeRenderer());
      expect([summary.count, summary.succeeded, summary.failed]).toEqual([3, 1, 2]);
      const results = summary.results as Array<{ source: string; status: string; error?: string }>;
      expect(results.map(row => row.source)).toEqual(['._good.jpg', 'good.png', 'shot.webp']);
      expect(results.find(row => row.source === 'shot.webp')?.error).toContain('(.webp)');
      expect(results.find(row => row.source === 'shot.webp')?.error).toContain('only PNG and JPEG are supported');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses missing --assume-srgb, symlinks, and overlapping output in preflight', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-preflight-'));
    const input = join(root, 'input');
    const link = join(root, 'link-input');
    try {
      await mkdir(input);
      await symlink(input, link);
      await expect(preflightCatalogueTone({ input, out: join(root, 'out'), policy, cohere: false, assumeSrgb: false }))
        .rejects.toThrow('--assume-srgb');
      await expect(preflightCatalogueTone({ input: link, out: join(root, 'out'), policy, cohere: false, assumeSrgb: true }))
        .rejects.toThrow('symlink');
      await expect(preflightCatalogueTone({ input, out: join(input, 'nested-out'), policy, cohere: false, assumeSrgb: true }))
        .rejects.toThrow('separate');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('runs --dry-run and rejects missing --assume-srgb via CLI without starting Chromium', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-cli-dryrun-'));
    const input = join(root, 'input');
    const out = join(root, 'out');
    const policyPath = join(root, 'policy.json');
    try {
      await mkdir(input);
      await writeFile(join(input, 'good.png'), solidPng(100));
      await writeFile(join(input, 'extra.webp'), 'webp');
      await writeFile(join(input, '._hidden.jpg'), 'junk');
      await writeFile(policyPath, JSON.stringify({
        allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
        caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
        target: { exposure: 0.2, whiteBalance: 'keep-cast' },
        holdIfUncertain: true,
      }));

      const dry = await runToneCli(['--input', input, '--policy', policyPath, '--out', out, '--assume-srgb', '--dry-run']);
      expect(dry.code, dry.stderr).toBe(0);
      expect(JSON.parse(dry.stdout)).toMatchObject({
        dryRun: true,
        count: 2,
        files: ['._hidden.jpg', 'good.png'],
        unsupportedCount: 1,
        unsupported: [{ file: 'extra.webp', extension: '.webp', reason: 'unsupported-format' }],
      });
      expect(dry.stderr).toContain('.webp');
      await expect(readFile(join(out, 'summary.json'))).rejects.toMatchObject({ code: 'ENOENT' });

      const noFlag = await runToneCli(['--input', input, '--policy', policyPath, '--out', out]);
      expect(noFlag.code).toBe(1);
      expect(noFlag.stderr).toContain('--assume-srgb');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
