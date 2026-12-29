// End-to-end batch tests over three generated images (white JPEG, cluttered JPEG, PNG with alpha)
// with `--sam none`, using the real host `python3 -I` cutout child.
import { spawn } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { validateMarketplaceReport } from '@/lib/marketplace';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';

import { parseBatchArgs } from './args';
import { main } from './cli';
import { CSV_COLUMNS } from './csv';
import { clutteredProductRgba, writeFixtureFolder } from './fixtures';
import { encodeOutput, redecode } from './exportImage';
import { assertEncodedFaithfully } from './outputSize';
import { runMarketplaceBatch, type BatchResult } from './pipeline';
import { encodeMaskPng } from './segmentation';
import { chooseMasks } from './suppliedMask';

/** The fixture product's rounded box, one pixel inside its edge. */
function productMask(width: number, height: number): Uint8Array {
  const scale = width / 320, mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = Math.abs((x + 0.5) / scale - 160.5) - 70, dy = Math.abs((y + 0.5) / scale - 125.5) - 60;
    if (Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) <= 9) mask[y * width + x] = 255;
  }
  return mask;
}

const RANK = { error: 0, held: 1, fail: 2, warn: 3, pass: 4 } as const;
let root = '';
let inDir = '';
let stems: string[] = [];
let png: BatchResult;
let jpegRun: BatchResult;
// Independent runs (own output dir, read-only input) start together in beforeAll and are awaited by
// the test that reads them, so the file's wall time is the slowest chain, not the sum of the runs.
let again: Promise<BatchResult>;
let codec: Promise<{ triage: { rows: unknown[] }; original: BatchResult; resumed: BatchResult; out: string; first: string; inode: number }>;
let exitCodes: Promise<number[]>;
let jsonCli: Promise<{ code: number; failCode: number; failStdout: string; stdout: string; stderr: string; defaultStdout: string; defaultStderr: string }>;
let coreEdit: Promise<BatchResult>;
let supplied: Promise<BatchResult>;
let unavailable: Promise<BatchResult>;
let disappearing: Promise<BatchResult>;
let texture: Promise<BatchResult>;
let walmart: Promise<BatchResult>;
let oldShadow: Promise<BatchResult>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mkt-batch-'));
  inDir = join(root, 'in');
  await (await import('node:fs/promises')).mkdir(inDir);
  stems = await writeFixtureFolder(inDir);
  // At most three pipeline runs at once: each spawns python cutout children with a 60 s timeout, and
  // an unbounded fan-out starves them on a loaded machine (observed: "cutout child timed out").
  let active = 0; const waiting: (() => void)[] = [];
  const q = async (args: string[], deps?: Parameters<typeof runMarketplaceBatch>[1]) => {
    while (active >= 3) await new Promise<void>(resolve => waiting.push(resolve));
    active += 1;
    try { return await runMarketplaceBatch(parseBatchArgs(args), deps); } finally { active -= 1; waiting.shift()?.(); }
  };
  const pngRun = q(['--in', inDir, '--out', join(root, 'png'), '--profile', 'amazon-main,ebay', '--sam', 'none', '--concurrency', '3']);
  const jpegPromise = q(['--in', inDir, '--out', join(root, 'jpeg'), '--profile', 'amazon-main,ebay', '--format', 'jpeg', '--sam', 'none', '--concurrency', '3']);
  again = q(['--in', inDir, '--out', join(root, 'png-again'), '--profile', 'amazon-main', '--sam', 'none', '--limit', '1']);
  walmart = q(['--in', inDir, '--out', join(root, 'walmart'), '--profile', 'walmart', '--walmart-min', '2200', '--shadow', 'contact-soft', '--sam', 'none', '--limit', '1']);
  oldShadow = (async () => {
    const dir = join(root, 'old-shadow-in'), side = 960, data = Buffer.alloc(side * side * 4);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const inside = x >= 300 && x < 660 && y >= 260 && y < 700;
      const shade = Math.max(0, Math.min(1, (1 - Math.hypot((x - 480) / 220, (y - 700) / 35)) * 220 / 40)) * 45;
      data.set(inside ? Math.abs(y - 400) < 40 ? [150, 110, 80, 255] : [205, 195, 180, 255] : [242 - shade, 242 - shade, 239 - shade, 255], (y * side + x) * 4);
    }
    await mkdir(dir);
    await writeFile(join(dir, 'box.jpg'), jpeg.encode({ width: side, height: side, data }, 95).data);
    return q(['--in', dir, '--out', join(root, 'old-shadow'), '--profile', 'amazon-main', '--sam', 'none', '--shadow', 'contact-soft']);
  })();
  unavailable = q(['--in', inDir, '--out', join(root, 'unavailable-model'), '--profile', 'shopify', '--limit', '1', '--sam', 'sam31', '--sam31-python', join(root, 'missing-python'), '--sam31-checkpoint', join(root, 'missing-model'), '--sam31-code-root', join(root, 'missing-code')]);
  codec = (async () => {
    const dir = join(root, 'codec-input'), out = join(root, 'codec-output');
    await mkdir(dir);
    await copyFile(join(inDir, 'a-white.jpg'), join(dir, 'a.jpg'));
    await copyFile(join(inDir, 'a-white.jpg'), join(dir, 'b.webp'));
    await writeFile(join(dir, 'phone.HEIC'), 'not read');
    await mkdir(join(dir, 'more'));
    const args = ['--in', dir, '--out', out, '--profile', 'shopify'];
    const original = await q(args);
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8')) as { rows: unknown[] };
    const first = join(out, original.report.images[0]!.outputs[0]!.path);
    const inode = (await stat(first)).ino;
    const resumed = await q([...args, '--resume', '--include-webp']);
    return { triage, original, resumed, out, first, inode };
  })();
  disappearing = (async () => {
    const dir = join(root, 'disappearing-input');
    await mkdir(dir);
    await cp(inDir, dir, { recursive: true });
    return q(['--in', dir, '--out', join(root, 'disappearing-output'), '--profile', 'shopify'], {
      log: line => { if (line.startsWith('separation preflight:')) unlinkSync(join(dir, 'a-white.jpg')); },
    });
  })();
  texture = (async () => {
    // A blocky texture with no product: the border flood and the border-difference mask both keep the frame.
    const dir = join(root, 'texture-in');
    await mkdir(dir);
    const width = 480; const height = 360; const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = Math.floor(x / 12) * 7919 + Math.floor(y / 12) * 104_729;
      rgba.set([60 + (k % 151), 50 + ((k >> 3) % 163), 40 + ((k >> 5) % 171), 255], (y * width + x) * 4);
    }
    await writeFile(join(dir, 'texture.jpg'), jpeg.encode({ width, height, data: rgba }, 95).data);
    const masks = join(root, 'texture-masks');
    await mkdir(masks);
    const mask = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) mask.data.fill(i % width > 100 && i % width < 380 && i > 60 * width && i < 300 * width ? 255 : 0, i * 4, i * 4 + 3).fill(255, i * 4 + 3, i * 4 + 4);
    await writeFile(join(masks, 'texture.png'), PNG.sync.write(mask));
    // Delivered with a supplied mask first, then made again without one, into the same folder.
    const args = ['--in', dir, '--out', join(root, 'texture-out'), '--profile', 'amazon-main', '--sam', 'none'];
    const delivered = await q([...args, '--mask-dir', masks]);
    if (!delivered.report.images[0]!.outputs[0]?.path.startsWith('images/')) throw new Error('the masked run delivered no picture');
    return q([...args, '--resume']);
  })();
  exitCodes = (async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      return [
        await main(['--in', inDir, '--out', join(root, 'exit0'), '--profile', 'amazon-main', '--format', 'jpeg', '--limit', '1']),
        await main(['--in', inDir, '--profile', 'amazon-main']),
        await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'walmart']),
        await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'nope']),
        await main(['--in', inDir, '--out', join(root, 'x'), '--profile', 'ebay', '--shadow', 'spotlight']),
        await main(['--in', join(root, 'missing'), '--out', join(root, 'x'), '--profile', 'ebay']),
        await main(['-h']),
        await main(['--help']),
      ];
    } finally {
      out.mockRestore(); err.mockRestore();
    }
  })();
  jsonCli = exitCodes.then(async () => {
    let stdout = '';
    let stderr = '';
    let defaultStdout = '';
    let defaultStderr = '';
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { stdout += String(chunk); return true; });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { stderr += String(chunk); return true; });
    try {
      const code = await main(['--in', inDir, '--out', join(root, 'json-out'), '--profile', 'amazon-main', '--format', 'jpeg', '--limit', '1', '--json']);
      const capturedStdout = stdout;
      const capturedStderr = stderr;
      stdout = ''; stderr = '';
      const failCode = await main(['--in', inDir, '--out', join(root, 'json-fail'), '--profile', 'amazon-main', '--format', 'jpeg', '--limit', '2', '--on-error', 'fail', '--json']);
      const failStdout = stdout;
      stdout = ''; stderr = '';
      await main(['--in', inDir, '--out', join(root, 'default-out'), '--profile', 'amazon-main', '--format', 'jpeg', '--limit', '1']);
      defaultStdout = stdout;
      defaultStderr = stderr;
      return { code, failCode, failStdout, stdout: capturedStdout, stderr: capturedStderr, defaultStdout, defaultStderr };
    } finally {
      out.mockRestore(); err.mockRestore();
    }
  });
  // The Python child is the only cutout that can be tampered with from outside, and a model's mask is what reaches it.
  const cluttered = join(root, 'cluttered');
  await mkdir(cluttered);
  await copyFile(join(inDir, 'b-cluttered.jpg'), join(cluttered, 'b-cluttered.jpg'));
  coreEdit = q(['--in', cluttered, '--out', join(root, 'core-edit'), '--profile', 'amazon-main', '--sam', 'sam31', '--sam31-python', '/none', '--sam31-checkpoint', '/none', '--sam31-code-root', '/none'], {
    samPorts: { sam31: { segment: request => Promise.resolve({ version: request.version, requestId: request.requestId, sourceSha256: request.source.sha256,
      width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: request.mode,
      masks: [{ alpha8Base64: Buffer.from(productMask(request.source.width, request.source.height)).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }],
      detectedCount: 1, hasMore: false, elapsedMs: { encode: 0, decode: 0 } }) } },
    spawnChild: (command, args) => spawn(process.execPath, ['-e', CORE_EDIT_PROXY, command, ...args], { stdio: ['pipe', 'pipe', 'pipe'] }),
  });
  const maskDir = join(root, 'supplied-mask');
  await mkdir(maskDir);
  await writeFile(join(maskDir, 'b-cluttered.png'), encodeMaskPng(productMask(960, 720), 960, 720));
  // A picture saved under the mask's name must not be read as a mask.
  await writeFile(join(maskDir, 'c-alpha.png'), encodeRgba8Png({ width: 960, height: 720, data: clutteredProductRgba() }));
  supplied = q(['--in', inDir, '--out', join(root, 'supplied'), '--profile', 'shopify', '--format', 'png', '--mask-dir', maskDir]);
  [png, jpegRun] = await Promise.all([pngRun, jpegPromise]);
  await Promise.allSettled([again, walmart, unavailable, codec, disappearing, texture, exitCodes, jsonCli, coreEdit, supplied]);
}, 300_000);

afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

describe('marketplace batch over generated images (--sam none)', () => {
  it('writes every output image, report.json, report.csv and a contact sheet', async () => {
    // The product on clutter cannot be cut out, so it is held without a picture.
    const cutStems = stems.filter(stem => stem !== 'b-cluttered');
    for (const stem of cutStems) for (const profile of ['amazon-main', 'ebay']) expect((await stat(join(root, 'png', 'images', profile, stem + '.png'))).size).toBeGreaterThan(0);
    for (const stem of cutStems) expect((await stat(join(root, 'jpeg', 'images', 'amazon-main', stem + '.jpg'))).size).toBeGreaterThan(0);
    expect(png.contactSheets).toHaveLength(1);
    const sheet = PNG.sync.read(await readFile(png.contactSheets[0]!));
    expect(sheet.width).toBeGreaterThan(0);
    expect(png.report.images.map(image => image.error)).toEqual([null, null, null]);
    expect(png.report.images.map(image => (image.segmentation as { method?: string } | null)?.method)).toEqual(['plain-background', 'source-retained', 'alpha-input']);
  });

  it('writes a report.json that lane A\'s validator accepts, with one preset hash for every output', async () => {
    for (const run of [png, jpegRun]) {
      const onDisk: unknown = JSON.parse(await readFile(run.reportPath, 'utf8'));
      expect(validateMarketplaceReport(onDisk)).toEqual({ ok: true });
      const hashes = new Set(run.report.images.flatMap(image => image.outputs.map(output => output.presetHash)));
      expect([...hashes]).toEqual([run.report.preset.sha256]);
      expect(run.report.summary.checked).toBe((stems.length - 1) * 2);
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
    // Since the canvas adapts to the source size, each of these runs is uniform (PNG warns on the
    // reduced canvas size, JPEG fails drift), so mixed ordering is pinned by the orderCells unit test.
    expect(new Set([...png.sheetOrder, ...jpegRun.sheetOrder].map(cell => cell.verdict)).size).toBeGreaterThan(1);
    expect(jpegRun.sheetOrder[0]!.verdict).toBe('held');
  });

  it('does not read JPEG rounding as product damage, and refuses a file whose product patch is spoiled', async () => {
    for (const image of jpegRun.report.images) for (const output of image.outputs) {
      expect(output.verdict.rules.find(rule => rule.rule === 'drift')?.verdict).not.toBe('fail');
    }
    const picture = PNG.sync.read(await readFile(join(root, 'png', 'images', 'amazon-main', 'a-white.png')));
    const rgba = new Uint8Array(picture.data), { width, height } = picture;
    const decoded = redecode(encodeOutput(rgba, width, height, 'jpeg', 90)).rgba;
    expect(() => assertEncodedFaithfully(rgba, decoded, width)).not.toThrow();
    // A 40 px patch in the middle of the product: far too small to move the whole picture's mean.
    const spoiled = decoded.slice();
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
      const p = ((height / 2 + y | 0) * width + (width / 2 + x | 0)) * 4;
      for (let c = 0; c < 3; c++) spoiled[p + c] = spoiled[p + c]! ^ 0x80;
    }
    expect(() => assertEncodedFaithfully(rgba, spoiled, width)).toThrow('encode-failed');
  });

  it('is byte-deterministic for the same input and options', async () => {
    expect((await again).report.images).toHaveLength(1);
    const first = await readFile(join(root, 'png', 'images', 'amazon-main', 'a-white.png'));
    const second = await readFile(join(root, 'png-again', 'images', 'amazon-main', 'a-white.png'));
    expect(second.equals(first)).toBe(true);
  });

  it('names what it did not take from the folder, in its answer, its record and its list for a person', async () => {
    const { triage, original, resumed, out } = await codec;
    const phone = { path: 'phone.HEIC', why: 'unsupported-format' }, more = { path: 'more', why: 'subfolder-not-read' };
    expect(original.leftOut).toEqual([{ path: 'b.webp', why: 'unsupported-format' }, more, phone]);
    expect(resumed.leftOut).toEqual([more, phone]);
    expect(JSON.parse(await readFile(join(out, 'run-v1', 'run.json'), 'utf8'))).toMatchObject({ inputs: { photos: 2 }, leftOut: [more, phone] });
    expect(triage.rows).toEqual(expect.arrayContaining([expect.objectContaining({ photo: 'phone.HEIC', status: 'abstained' })]));
  });

  it('reports the default WebP exclusion and reuses finished candidates when admission is requested', async () => {
    const { triage, original, resumed, out, first, inode } = await codec;
    expect(original.report.images.map(image => image.stem)).toEqual(['a']);
    expect(triage.rows).toEqual(expect.arrayContaining([expect.objectContaining({ photo: 'b.webp', status: 'abstained' })]));
    expect(resumed.report.images.map(image => image.stem)).toEqual(['a', 'b']);
    expect((await stat(first)).ino).toBe(inode);
    expect(await readFile(join(out, resumed.report.images[1]!.outputs[0]!.path))).toEqual(await readFile(first));
  });
});

describe('marketplace batch exit codes', () => {
  it('exits 0 on a completed run with failing verdicts or -h, and 2 on usage (including --help) or runtime errors', async () => {
    expect(await exitCodes).toEqual([0, 2, 2, 2, 2, 2, 0, 2]);
  });

  it('routes progress to stderr and emits one JSON summary on stdout with --json while preserving default stdout', async () => {
    const { code, failCode, failStdout, stdout, stderr, defaultStdout, defaultStderr } = await jsonCli;
    expect(code).toBe(0);
    expect(failCode).toBe(2);
    const lines = stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!) as {
      schema: string;
      reportPath: string;
      summary: { images: number; checked: number };
      summaryLine: string;
      contactSheets: string[];
      exitCode: number;
    };
    expect(payload).toMatchObject({
      schema: 'marketplace-batch-report-v1',
      reportPath: await realpath(join(root, 'json-out', 'report.json')),
      summary: expect.objectContaining({ images: 1, checked: 1 }),
      summaryLine: expect.stringContaining('1 images, 1 checked'),
      exitCode: 0,
    });
    expect(payload.contactSheets).toHaveLength(1);
    expect(stderr).toContain('separation preflight:');
    expect(stdout).not.toContain('separation preflight:');
    expect(JSON.parse(failStdout.trim())).toMatchObject({ exitCode: 2 });
    expect(defaultStdout).toContain('marketplace:batch wrote ');
    expect(defaultStdout).toContain('separation preflight:');
    expect(defaultStderr).not.toContain('separation preflight:');
  });
});

/**
 * A cutout child that changes one core (alpha = 1) foreground pixel on the way out: the product
 * pixel the checker must catch. It proxies the real python child line by line.
 */
const CORE_EDIT_PROXY = `
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const [command, ...args] = process.argv.slice(1);
const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
process.stdin.pipe(child.stdin);
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  const r = JSON.parse(line);
  if (r.ok && typeof r.foregroundRgbBase64 === 'string' && typeof r.alphaF32Base64 === 'string') {
    const a = Buffer.from(r.alphaF32Base64, 'base64'); const alpha = new Float32Array(a.buffer, a.byteOffset, a.byteLength / 4);
    let n = 0, sx = 0;
    for (let i = 0; i < alpha.length; i++) if (alpha[i] === 1) { n += 1; sx += i; }
    let k = Math.round(sx / n); while (alpha[k] !== 1) k += 1;
    const fg = Buffer.from(r.foregroundRgbBase64, 'base64');
    fg[k * 3] = 255 - fg[k * 3]; fg[k * 3 + 1] = 255 - fg[k * 3 + 1];
    r.foregroundRgbBase64 = fg.toString('base64');
  }
  process.stdout.write(JSON.stringify(r) + '\\n');
});
child.on('close', (code) => process.exit(code ?? 1));
`;

describe('marketplace batch with supplied masks', () => {
  it('never gives a photo the mask of a photo with a similar name', () => {
    const photos = new Map([['Pot.jpg', 'Pot'], ['pot.png', 'pot-png'], ['a b.jpg', 'a_b'], ['a_b.jpg', 'a_b-jpg'], ['cup.jpg', 'cup'], ['cup.png', 'cup-png'], ['Mug.jpg', 'Mug']]);
    const chosen = Object.fromEntries(chooseMasks(photos, ['pot.png', 'a_b.png', 'cup.png', 'mug.png']));
    expect(chosen).toMatchObject({ 'Pot.jpg': { name: null }, 'pot.png': { name: 'pot.png' }, 'a b.jpg': { name: null }, 'a_b.jpg': { name: 'a_b.png' }, 'Mug.jpg': { name: 'mug.png' } });
    expect(chosen['cup.jpg']!.conflict).toBeTruthy();
    expect(chosen['cup.png']!.conflict).toBeTruthy();
  });

  it('copies the masked product without enlarging it and never answers pass where no mask was used', async () => {
    const { report, verdicts } = await supplied;
    const images = report.images as (typeof report.images[number] & { verdict?: string; reason?: string })[];
    const masked = images.find(image => image.stem === 'b-cluttered')!, output = masked.outputs[0]!;
    expect(masked.verdict, masked.reason).not.toBe('held');
    const picture = PNG.sync.read(await readFile(join(root, 'supplied', output.path)));
    const source = jpeg.decode(await readFile(join(inDir, 'b-cluttered.jpg')), { useTArray: true });
    // The product sits in the middle of the canvas at its own size, so a whole-pixel shift lines the two up.
    const mask = productMask(960, 720), inside = [...mask.keys()].filter(i => mask[i]), columns = inside.map(i => i % 960);
    const left = columns.reduce((a, b) => Math.min(a, b)), right = columns.reduce((a, b) => Math.max(a, b)) + 1;
    const top = Math.floor(inside[0]! / 960), bottom = Math.floor(inside.at(-1)! / 960) + 1;
    const shiftX = Math.floor((picture.width - right - left) / 2), shiftY = Math.floor((picture.height - bottom - top) / 2);
    const worst = (dx: number, dy: number) => {
      let most = 0;
      for (let y = 200; y < 550; y++) for (let x = 260; x < 700; x++) for (let c = 0; c < 3; c++) {
        most = Math.max(most, Math.abs(picture.data[((y + dy) * picture.width + x + dx) * 4 + c]! - source.data[(y * source.width + x) * 4 + c]!));
      }
      return most;
    };
    // An odd remainder may fall on either side; jpeg-js and the batch decoder may round a step or two apart.
    expect(Math.min(...[0, 1].flatMap(dx => [0, 1].map(dy => worst(shiftX + dx, shiftY + dy))))).toBeLessThanOrEqual(3);
    for (const stem of ['a-white', 'c-alpha']) expect(images.find(image => image.stem === stem)!.verdict).not.toBe('pass');
    expect(verdicts!.pass + verdicts!.look + verdicts!.held).toBe(3);
  });
});

describe('marketplace batch drift reference', () => {
  it('measures drift against the independently resampled source, so a changed core pixel fails', async () => {
    const run = await coreEdit;
    const output = run.report.images[0]!.outputs[0]!;
    expect(output.metrics.drift.changedPixels).toBeGreaterThan(0);
    expect(output.verdict).toMatchObject({ overall: 'fail', driftOverride: true });
    expect(run.report.summary.driftFailures).toBeGreaterThanOrEqual(1);
    // The unedited run of the same image does not drift. Under the mozjpeg WASM decode one core pixel of 796,601 rounds
    // differently (dE2000 0.19, max limit 2); jpeg-js gave 0. The edited run above changes a core pixel by far more.
    const clean = png.report.images.find(image => image.stem === 'a-white')!.outputs.find(entry => entry.profileId === 'amazon-main')!;
    expect(clean.metrics.drift.changedPixels).toBeLessThanOrEqual(1);
    expect(clean.metrics.drift.max).toBeLessThan(0.5);
    expect(clean.verdict.driftOverride).toBe(false);
  });
});

describe('marketplace batch subject evidence', () => {
  it('reports unavailable native inference and continues with a local matte without downloading a model', async () => {
    const outDir = join(root, 'unavailable-model');
    const run = await unavailable;
    expect(JSON.parse(await readFile(join(outDir, 'preflight.json'), 'utf8'))).toMatchObject({ model: expect.stringContaining('unavailable'), providerRequests: 0, providerSpend: 0 });
    expect(run.report.images[0]!.segmentation!.route).toBe('plain-background');
    expect(run.report.images[0]!.outputs).toHaveLength(1);
  });
  it('continues when one source disappears after inventory and retains its unreadable error row', async () => {
    const run = await disappearing;
    expect(run.report.images[0]).toMatchObject({ source: { sha256: '' }, error: expect.stringContaining('source-unreadable'), outputs: [] });
    expect(run.report.images.slice(1).map(image => image.outputs.length)).toEqual([0, 1]);
  });
  it('holds a photo it cannot cut out, writes no framed picture of it and withdraws the one an earlier run delivered', async () => {
    const run = await texture;
    const image = run.report.images[0]!;
    expect(image.segmentation).toMatchObject({ route: 'source-retained', status: 'uncertain', reason: expect.stringMatching(/source retained without cropping/) as unknown });
    expect(image).toMatchObject({ verdict: 'held', reason: expect.any(String) as unknown, outputs: [], error: null });
    expect(run.verdicts).toEqual({ pass: 0, look: 0, held: 1 });
    expect(await readdir(join(root, 'texture-out', 'images', 'amazon-main'))).toEqual([]);
  });

  it('reports source evidence for confident mattes, and no frame contact for an alpha input', () => {
    const white = png.report.images.find(image => image.stem === 'a-white')!;
    expect(white.segmentation).toMatchObject({ status: 'ok', reason: null });
    for (const output of white.outputs) {
      expect(output.metrics.source).toMatchObject({ borderContact: 0, segmentation: { status: 'ok' } });
      expect(output.metrics.source!.enlargement).toBeGreaterThan(1);
      // The ~480 px product would need ~3.6x on the full canvas; the adaptive canvas keeps it at <= 2x.
      expect(output.canvasChoice).toMatchObject({ reason: 'reduced', width: output.metrics.width, height: output.metrics.height });
      expect(output.canvasChoice!.fullScale).toBeGreaterThan(2);
      expect(output.metrics.source!.enlargement).toBeLessThanOrEqual(2);
      expect(output.verdict.rules.find(rule => rule.rule === 'enlargement')!.verdict).toBe('pass');
      expect(output.verdict.rules.find(rule => rule.rule === 'segmentation')!.verdict).toBe('pass');
    }
    // An alpha input's frame is not a photograph edge: border contact is not applicable.
    for (const output of png.report.images.find(image => image.stem === 'c-alpha')!.outputs) expect(output.metrics.source!.borderContact).toBeNull();
  });
});

describe('marketplace batch damage under a drawn shadow', () => {
  it('holds a cut-out that kept a torn piece of the old shadow, also when the new shadow lies over it', async () => {
    const image = (await oldShadow).report.images[0]!;
    expect(image).toMatchObject({ verdict: 'held', damage: [expect.objectContaining({ kind: 'backdrop-left' })] });
    expect(image.outputs[0]!.path).toBe(join('held', 'amazon-main', 'box.png'));
  });
});

describe('marketplace batch Walmart with a shadow', () => {
  it('shadows a 2200 px Walmart canvas on the reduced grid instead of refusing it', async () => {
    // --walmart-min 2200: the marketplace minimum binds the adaptive canvas at 2200 px.
    const run = await walmart;
    const output = run.report.images[0]!.outputs[0]!;
    expect(run.report.images[0]!.error).toBeNull();
    expect([output.metrics.width, output.metrics.height]).toEqual([2200, 2200]);
    expect(output.canvasChoice?.reason).toBe('minimum');
    expect(output.metrics.shadow.footprintPixels).toBeGreaterThan(0);
    expect(output.verdict.rules.find(rule => rule.rule === 'shadow')!.verdict).toBe('pass');
  });
});
