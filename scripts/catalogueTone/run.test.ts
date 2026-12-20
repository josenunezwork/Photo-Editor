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
