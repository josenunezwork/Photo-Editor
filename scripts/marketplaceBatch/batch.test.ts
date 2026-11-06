// End-to-end batch tests over three generated images (white JPEG, cluttered JPEG, PNG with alpha)
// with `--sam none`, using the real host `python3 -I` cutout child.
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { validateMarketplaceReport } from '@/lib/marketplace';

import { parseBatchArgs } from './args';
import { main } from './cli';
import { CSV_COLUMNS } from './csv';
import { writeFixtureFolder } from './fixtures';
import { runMarketplaceBatch, type BatchResult } from './pipeline';

const RANK = { error: 0, fail: 1, warn: 2, pass: 3 } as const;
let root = '';
let inDir = '';
let stems: string[] = [];
let png: BatchResult;
let jpegRun: BatchResult;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mkt-batch-'));
  inDir = join(root, 'in');
  await (await import('node:fs/promises')).mkdir(inDir);
  stems = await writeFixtureFolder(inDir);
  png = await runMarketplaceBatch(parseBatchArgs(['--in', inDir, '--out', join(root, 'png'), '--profile', 'amazon-main,ebay', '--sam', 'none', '--concurrency', '3']));
  jpegRun = await runMarketplaceBatch(parseBatchArgs(['--in', inDir, '--out', join(root, 'jpeg'), '--profile', 'amazon-main,ebay', '--format', 'jpeg', '--sam', 'none', '--concurrency', '3']));
}, 180_000);

afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

describe('marketplace batch over generated images (--sam none)', () => {
  it('writes every output image, report.json, report.csv and a contact sheet', async () => {
    for (const stem of stems) for (const profile of ['amazon-main', 'ebay']) expect((await stat(join(root, 'png', 'images', profile, stem + '.png'))).size).toBeGreaterThan(0);
    for (const stem of stems) expect((await stat(join(root, 'jpeg', 'images', 'amazon-main', stem + '.jpg'))).size).toBeGreaterThan(0);
    expect(png.contactSheets).toHaveLength(1);
    const sheet = PNG.sync.read(await readFile(png.contactSheets[0]!));
    expect(sheet.width).toBeGreaterThan(0);
    expect(png.report.images.map(image => image.error)).toEqual([null, null, null]);
    expect(png.report.images.map(image => (image.segmentation as { method?: string } | null)?.method)).toEqual(['white-fast-path', 'border-difference', 'alpha-input']);
  });

  it('writes a report.json that lane A\'s validator accepts, with one preset hash for every output', async () => {
    for (const run of [png, jpegRun]) {
      const onDisk: unknown = JSON.parse(await readFile(run.reportPath, 'utf8'));
      expect(validateMarketplaceReport(onDisk)).toEqual({ ok: true });
      const hashes = new Set(run.report.images.flatMap(image => image.outputs.map(output => output.presetHash)));
      expect([...hashes]).toEqual([run.report.preset.sha256]);
      expect(run.report.summary.checked).toBe(stems.length * 2);
    }
  });

  it('writes report.csv with one row per image × profile', async () => {
    const lines = (await readFile(join(root, 'png', 'report.csv'), 'utf8')).trimEnd().split('\n');
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines.length - 1).toBe(stems.length * 2);
    expect(lines.slice(1).map(line => line.split(',').slice(0, 2).join(':'))).toEqual(stems.flatMap(stem => [stem + ':amazon-main', stem + ':ebay']));
  });

  it('orders the contact sheet failures first, then warnings, then passes', () => {
    for (const run of [png, jpegRun]) {
      const ranks = run.sheetOrder.map(cell => RANK[cell.verdict]);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
    // The JPEG run mixes failures and passes, so the ordering is exercised, not vacuous.
    expect(new Set(jpegRun.sheetOrder.map(cell => cell.verdict)).size).toBeGreaterThan(1);
    expect(jpegRun.sheetOrder[0]!.verdict).toBe('fail');
  });

  it('checks the re-decoded export: JPEG damage reaches the exact-255 metric, PNG stays exact', () => {
    // With no shadow the composite background is exactly 255, so any non-255 checked background
    // pixel in the JPEG run can only come from reading back the encoded file.
    const white = (run: BatchResult) => run.report.images.find(image => image.stem === 'a-white')!.outputs;
    for (const output of white(png)) expect(output.metrics.bgNon255Count).toBe(0);
    for (const image of jpegRun.report.images) for (const output of image.outputs) expect(output.metrics.bgNon255Count).toBeGreaterThan(0);
  });

  it('is byte-deterministic for the same input and options', async () => {
    const again = await runMarketplaceBatch(parseBatchArgs(['--in', inDir, '--out', join(root, 'png-again'), '--profile', 'amazon-main', '--sam', 'none', '--limit', '1']));
    expect(again.report.images).toHaveLength(1);
    const first = await readFile(join(root, 'png', 'images', 'amazon-main', 'a-white.png'));
    const second = await readFile(join(root, 'png-again', 'images', 'amazon-main', 'a-white.png'));
    expect(second.equals(first)).toBe(true);
  }, 60_000);
});

describe('marketplace batch exit codes', () => {
  it('exits 0 on a completed run with failing verdicts and 2 on usage or runtime errors', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await main(['--in', inDir, '--out', join(root, 'exit0'), '--profile', 'amazon-main', '--format', 'jpeg', '--limit', '1'])).toBe(0);
      expect(await main(['--in', inDir, '--profile', 'amazon-main'])).toBe(2);
      expect(await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'walmart'])).toBe(2);
      expect(await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'nope'])).toBe(2);
      expect(await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'ebay', '--shadow', 'spotlight'])).toBe(2);
      expect(await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'walmart', '--walmart-min', '1500', '--shadow', 'contact-soft'])).toBe(2);
      expect(await main(['--in', join(root, 'missing'), '--out', join(root, 'x'), '--profile', 'ebay'])).toBe(2);
    } finally {
      out.mockRestore(); err.mockRestore();
    }
  }, 60_000);
});
