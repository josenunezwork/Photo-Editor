import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { GimpshopManifest } from '@/lib/project/gimpshop';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { localMethodFixture } from '@/test/localMethodFixture';
import { createMethodFile } from './methodCreate';
import { runMethodFiles, type MethodRunRow } from './methodRun';
import { executeMethodWork } from './methodWorker';

it('authors an installed look with a portable replacement logo using the CLI', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-'));
  try {
    const logo = join(root, 'logo.png');
    const file = join(root, 'shop.look.json');
    await writeFile(logo, encodeRgba8Png({ width: 8, height: 4, data: new Uint8Array(8 * 4 * 4).fill(255) }));
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [
      './node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
      'create', '--file', file, '--name', 'Shop', '--size', '1000x1000', '--margin', '0.12',
      '--shadow', 'remove', '--max-enlargement', '1.5', '--replace-logo', logo,
      '--when-too-small', 'keep-size', '--keep-size-min-fill', '0.65',
      '--logo-corner', 'top-left', '--logo-width', '0.16', '--logo-inset', '0.025',
    ]);
    const bytes = await readFile(file, 'utf8');
    expect(bytes).not.toContain(root);
    const invocation = await resolveLocalMethodInvocation(JSON.parse(bytes));
    expect(JSON.parse(stdout)).toEqual({ type: 'created-look', file, methodDigest: invocation.methodDigest });
    expect(invocation.parameters).toEqual({ margin: 0.12 });
    expect(invocation.method.artifact).toMatchObject({
      targetProfile: { width: 1000, height: 1000, background: '#ffffff', shadow: 'remove' },
      maxEnlargement: 1.5, whenTooSmall: 'keep-size', keepSizeMinFill: 0.65,
      logos: { policy: 'replace', mark: { width: 8, height: 4, corner: 'top-left', size: 0.16, inset: 0.025 } },
    });
    // A fully opaque logo keeps the earlier placement, so the Look is the one earlier versions wrote.
    const mark = invocation.method.artifact.logos?.policy === 'replace' ? invocation.method.artifact.logos.mark : null;
    expect(mark).not.toHaveProperty('placement');
    expect(mark).not.toHaveProperty('insetX');
    expect(stderr.trim().split('\n')).toEqual([expect.stringMatching(/no transparent pixels.*--logo-placement canvas-anchor/)]);
    await expect(createMethodFile({ file, name: 'Other', size: '1000x1000', removeLogo: false })).rejects.toThrow(/EEXIST/);
    expect(await readFile(file, 'utf8')).toBe(bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('fails before writing when the look would silently clamp settings or cannot place the logo', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-'));
  try {
    const file = join(root, 'shop.look.json');
    const logo = join(root, 'logo.png');
    await writeFile(logo, encodeRgba8Png({ width: 4, height: 80, data: new Uint8Array(4 * 80 * 4).fill(255) }));
    const options = { file, name: 'Shop', size: '1000x1000', removeLogo: false };
    await expect(createMethodFile({ ...options, margin: '0.49' })).rejects.toThrow('--margin');
    await expect(createMethodFile({ ...options, logoWidth: '0.15' })).rejects.toThrow('require --replace-logo');
    await expect(createMethodFile({ ...options, replacement: logo, removeLogo: true })).rejects.toThrow('Choose');
    await expect(createMethodFile({ ...options, replacement: logo, logoWidth: '0.22' })).rejects.toThrow('will not fit');
    await expect(createMethodFile({ ...options, logoPlacement: 'canvas-anchor' })).rejects.toThrow('require --replace-logo');
    await expect(createMethodFile({ ...options, replacement: logo, logoPlacement: 'bogus' })).rejects.toThrow('--logo-placement');
    expect(await readdir(root)).toEqual(['logo.png']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

type Rgba = readonly [number, number, number, number];
function paintedPng(width: number, height: number, paint: (x: number, y: number) => Rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return encodeRgba8Png({ width, height, data });
}

/** A logo file with transparent padding around its ink, as exported from most design tools. */
const paddedTransparentLogo = () => paintedPng(400, 100, (x, y) =>
  x >= 121 && x < 279 && y >= 30 && y < 70 ? [18, 40, 120, 255] : [0, 0, 0, 0]);
/** An opaque red badge whose red fill is part of the artwork. */
const opaqueRedBadge = () => paintedPng(100, 32, (x, y) =>
  y >= 10 && y < 22 && x >= 14 && x < 86 && (x - 14) % 12 < 8 ? [20, 30, 90, 255] : [210, 32, 32, 255]);
/** An opaque logo with no single background colour to key out. */
const unkeyableBadge = () => paintedPng(100, 32, x => x < 50 ? [210, 32, 32, 255] : [32, 32, 210, 255]);

/** Three products on white sharing one corner badge, so the run learns a mark to replace. */
async function badgedShopFolder(root: string) {
  const input = join(root, 'badged');
  await mkdir(input);
  const w = 600, h = 600;
  const products = [
    { name: 'locker-1.png', x: 160, y: 60, pw: 280, ph: 460, rgb: [64, 82, 108] },
    { name: 'locker-2.png', x: 110, y: 65, pw: 310, ph: 450, rgb: [128, 76, 62] },
    { name: 'locker-3.png', x: 190, y: 50, pw: 240, ph: 440, rgb: [54, 114, 78] },
  ] as const;
  for (const p of products) {
    await writeFile(join(input, p.name), paintedPng(w, h, (x, y) => {
      const rx = x - (w - 138), ry = y - (h - 54);
      if (rx >= 0 && rx < 124 && ry >= 0 && ry < 40) {
        const border = rx < 3 || rx >= 121 || ry < 3 || ry >= 37;
        const letter = ry >= 10 && ry < 30 && ((rx >= 14 && rx < 34) || (rx >= 46 && rx < 68) || (rx >= 80 && rx < 106));
        if (border || letter) return [36, 72, 132, 255];
      }
      if (x >= p.x && x < p.x + p.pw && y >= p.y && y < p.y + p.ph) return [p.rgb[0], p.rgb[1], p.rgb[2], 255];
      return [255, 255, 255, 255];
    }));
  }
  return input;
}

/** Applies the created Look's logo through the saved-look runner and returns the first 1000 × 1000 result. */
async function renderCreatedLogo(look: string, input: string, out: string, brandMarks: 'auto' | 'off' = 'auto') {
  const created = JSON.parse(await readFile(look, 'utf8')) as { artifact: { logos: unknown } };
  const base = await localMethodFixture();
  const method = { ...base, artifact: { ...base.artifact,
    targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
    logos: created.artifact.logos, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };
  const receipt = await runMethodFiles({ method, input, out, jobs: 1, execute: executeMethodWork, brandMarks });
  const first = receipt.rows[0]!.outputs.find(output => output.path.endsWith('-result.png'));
  return { receipt, png: first ? await decodeRgba8Png(await readFile(join(out, first.path))) : null };
}

/** Horizontal extent of pixels matching `ink` in the bottom-right logo zone of a 1000 × 1000 result. */
function inkSpan(png: { width: number; data: Uint8Array }, ink: (r: number, g: number, b: number) => boolean) {
  let minX = Infinity, maxX = -Infinity, count = 0;
  for (let y = 880; y < 1000; y++) for (let x = 640; x < 1000; x++) {
    const o = (y * png.width + x) * 4;
    if (!ink(png.data[o]!, png.data[o + 1]!, png.data[o + 2]!)) continue;
    count++; minX = Math.min(minX, x); maxX = Math.max(maxX, x);
  }
  return { width: count ? maxX - minX + 1 : 0, minX, maxX, count };
}
const isNavy = (r: number, g: number, b: number) => b > 70 && b - r > 40 && r < 90;
const isInk = (r: number, g: number, b: number) => 255 - Math.min(r, g, b) > 16;
const isRed = (r: number, g: number, b: number) => r > 180 && g < 60 && b < 60;

it('places a padded transparent logo by its ink, so the requested width is the logo width', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-anchor-'));
  roots.push(root);
  const logo = join(root, 'padded.png');
  await writeFile(logo, paddedTransparentLogo());
  const input = await badgedShopFolder(root);
  const base = { name: 'Shop', size: '1000x1000', removeLogo: false, replacement: logo,
    logoCorner: 'bottom-right', logoWidth: '0.15', logoInset: '0.02' };
  const anchored = join(root, 'anchored.look.json'), legacy = join(root, 'legacy.look.json');
  await createMethodFile({ ...base, file: anchored });
  await createMethodFile({ ...base, file: legacy, logoPlacement: 'legacy' });
  const anchoredMark = JSON.parse(await readFile(anchored, 'utf8')).artifact.logos.mark;
  expect(anchoredMark).toMatchObject({ placement: 'canvas-anchor', width: 400, height: 100, size: 0.15 });
  expect(JSON.parse(await readFile(legacy, 'utf8')).artifact.logos.mark).not.toHaveProperty('placement');

  const placed = await renderCreatedLogo(anchored, input, join(root, 'out-anchored'));
  expect(placed.receipt).toMatchObject({ written: 3, needsCheck: 0, providerRequests: 0, providerSpend: 0 });
  expect(inkSpan(placed.png!, isInk)).toMatchObject({ width: 150, minX: 830, maxX: 979 });
  const shrunk = await renderCreatedLogo(legacy, input, join(root, 'out-legacy'));
  expect(shrunk.receipt).toMatchObject({ written: 3, needsCheck: 0 });
  // Legacy placement scales the whole padded canvas to the width, so the visible ink is 158/400 of 150 px (59.25 px):
  // 58 px of solid ink plus one faint resampled column on each side.
  expect(inkSpan(shrunk.png!, isNavy).width).toBe(58);
  expect(inkSpan(shrunk.png!, isInk).width).toBe(60);
}, 90_000);

it('keeps an opaque badge fill by default and keys or refuses it only on an explicit placement', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-opaque-'));
  roots.push(root);
  const badge = join(root, 'badge.png'), unkeyable = join(root, 'split.png');
  await writeFile(badge, opaqueRedBadge());
  await writeFile(unkeyable, unkeyableBadge());
  const input = await badgedShopFolder(root);
  const base = { name: 'Shop', size: '1000x1000', removeLogo: false };

  const kept = join(root, 'kept.look.json');
  await createMethodFile({ ...base, file: kept, replacement: badge });
  expect(JSON.parse(await readFile(kept, 'utf8')).artifact.logos.mark).not.toHaveProperty('placement');
  const keptRender = await renderCreatedLogo(kept, input, join(root, 'out-kept'));
  expect(keptRender.receipt).toMatchObject({ written: 3, needsCheck: 0 });
  expect(inkSpan(keptRender.png!, isRed).count).toBeGreaterThan(5000);

  const keyed = join(root, 'keyed.look.json');
  await createMethodFile({ ...base, file: keyed, replacement: badge, logoPlacement: 'canvas-anchor' });
  expect(JSON.parse(await readFile(keyed, 'utf8')).artifact.logos.mark).toMatchObject({ placement: 'canvas-anchor' });
  const keyedRender = await renderCreatedLogo(keyed, input, join(root, 'out-keyed'));
  expect(keyedRender.receipt).toMatchObject({ written: 3, needsCheck: 0 });
  // Canvas-anchor keys out the uniform red border, which is the documented cost of asking for it on an opaque badge.
  expect(inkSpan(keyedRender.png!, isRed).count).toBe(0);
  expect(inkSpan(keyedRender.png!, isNavy).count).toBeGreaterThan(500);

  for (const logoPlacement of ['canvas-anchor', 'surface-quad']) {
    const file = join(root, `split-${logoPlacement}.look.json`);
    await expect(createMethodFile({ ...base, file, replacement: unkeyable, logoPlacement }))
      .rejects.toThrow(PROJECT_METHODS_COPY.logoMatteError);
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}, 120_000);

it('holds every photo with logo-uncertain and writes nothing when surface-quad has no verified mark to follow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-quad-'));
  roots.push(root);
  const logo = join(root, 'padded.png'), look = join(root, 'quad.look.json');
  await writeFile(logo, paddedTransparentLogo());
  await createMethodFile({ file: look, name: 'Shop', size: '1000x1000', removeLogo: false, replacement: logo, logoPlacement: 'surface-quad' });
  expect(JSON.parse(await readFile(look, 'utf8')).artifact.logos.mark).toMatchObject({ placement: 'surface-quad' });
  const input = join(root, 'plain'), out = join(root, 'out');
  await mkdir(input);
  const sourceBytes = paintedPng(600, 600, (x, y) => x >= 150 && x < 450 && y >= 80 && y < 520 ? [64, 82, 108, 255] : [255, 255, 255, 255]);
  await writeFile(join(input, 'plain.png'), sourceBytes);
  const { receipt } = await renderCreatedLogo(look, input, out, 'off');
  expect(receipt).toMatchObject({ count: 1, written: 0, needsCheck: 1, providerRequests: 0, providerSpend: 0 });
  expect(receipt.rows[0]).toMatchObject({ status: 'needs-check', outputs: [], originalUnchanged: true });
  expect(receipt.rows[0]!.failures.join(' ')).toContain('logo-uncertain');
  expect((await readdir(out, { recursive: true })).filter(path => /\.(png|gimpshop)$/.test(path))).toEqual([]);
  expect((await readFile(join(input, 'plain.png'))).equals(sourceBytes)).toBe(true);
}, 60_000);

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function options() {
  const root = await mkdtemp(join(tmpdir(), 'method-create-'));
  roots.push(root);
  return { file: join(root, 'studio.look.json'), name: 'Studio', size: '1000x1000', removeLogo: false };
}

it.each([
  { whenTooSmall: 'keep-size', keepSizeMinFill: '0.1', expected: 0.1 },
  { whenTooSmall: 'keep-size', keepSizeMinFill: '1', expected: 1 },
  { whenTooSmall: 'needs-check', keepSizeMinFill: '0.6', expected: 0.6 },
])('saves the $whenTooSmall policy with fill $keepSizeMinFill in a valid recipe', async ({ whenTooSmall, keepSizeMinFill, expected }) => {
  const input = await options();
  await createMethodFile({ ...input, whenTooSmall, keepSizeMinFill });
  const method = parseStoredGeneralImageMethodDefinition(JSON.parse(await readFile(input.file, 'utf8')));
  expect(method).toMatchObject({ schema: 'general-image-method-v6', artifact: { whenTooSmall, keepSizeMinFill: expected } });
});

it.each([
  { whenTooSmall: 'stretch', flag: '--when-too-small' },
  { whenTooSmall: 'keep-size', keepSizeMinFill: '0.099', flag: '--keep-size-min-fill' },
  { whenTooSmall: 'keep-size', keepSizeMinFill: '1.01', flag: '--keep-size-min-fill' },
])('rejects invalid $flag before writing the Look', async ({ flag, ...policy }) => {
  const input = await options();
  await expect(createMethodFile({ ...input, ...policy })).rejects.toThrow(flag);
  await expect(readFile(input.file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('omits both policy fields by default', async () => {
  const input = await options();
  await createMethodFile(input);
  const { artifact } = JSON.parse(await readFile(input.file, 'utf8'));
  expect(artifact).not.toHaveProperty('whenTooSmall');
  expect(artifact).not.toHaveProperty('keepSizeMinFill');
});

const execFileAsync = promisify(execFile);

function spawnMethodCli(args: readonly string[], settings?: string) {
  return execFileAsync(process.execPath, ['./node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args], {
    env: { PATH: process.env.PATH, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
    timeout: 30_000,
  });
}

/** Counts in-process CLI runs, so a test can show the fast path executed rather than a spawn. */
let inProcessCliRuns = 0;
let cliTurn: Promise<unknown> = Promise.resolve();

/**
 * Runs `create` and `--help` of scripts/method.ts in this process on a fresh module graph, reporting stdout, stderr and
 * the exit code the way a spawned CLI would. A spawned vite-node re-transforms the whole graph and cost seconds per call
 * on a loaded machine. Both paths end in exactly one console.log (success, help) or in a console.error followed by exitCode = 1 (failure), which is
 * the completion signal. `run` without --json, --proof-sheet or --escalate ends in a totals line, then its exit code. Other subcommands are spawned.
 * Calls are serialised because argv, env, console and exitCode are process-wide.
 */
function methodCli(args: readonly string[], settings?: string) {
  const plainRun = args[0] === 'run' && !args.some(arg => ['--json', '--proof-sheet', '--escalate'].includes(arg));
  if (args[0] !== 'create' && !plainRun && !args.some(arg => arg === '--help' || arg === '-h')) return spawnMethodCli(args, settings);
  const run = async () => {
    inProcessCliRuns += 1;
    const out: string[] = [];
    const err: string[] = [];
    const saved = { argv: process.argv, exitCode: process.exitCode, settings: process.env.GIMPSHOP_ENGINE_SETTINGS,
      objectModel: process.env.GIMPSHOP_LOCAL_OBJECT_MODEL };
    let finish = () => {};
    let exitCode = undefined as number | undefined;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    const log = vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
      out.push(parts.join(' '));
      // `run` prints one totals object last, then sets exitCode in the same tick; the other paths print one line.
      if (!plainRun || parts.join(' ').startsWith('{"methodDigest"')) finish();
    });
    const error = vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { err.push(parts.join(' '));
      // main()'s failure handler logs the message and sets exitCode = 1 in the same tick; the microtask runs after both.
      queueMicrotask(() => { if (process.exitCode === 1) finish(); });
    });
    process.exitCode = undefined;
    if (settings === undefined) delete process.env.GIMPSHOP_ENGINE_SETTINGS; else process.env.GIMPSHOP_ENGINE_SETTINGS = settings;
    process.env.GIMPSHOP_LOCAL_OBJECT_MODEL = 'off';
    process.argv = [process.execPath, 'scripts/method.ts', ...args];
    try {
      vi.resetModules();
      await import('../method');
      await finished;
    } finally {
      log.mockRestore();
      error.mockRestore();
      exitCode = typeof process.exitCode === 'number' ? process.exitCode : undefined;
      process.exitCode = saved.exitCode;
      process.argv = saved.argv;
      if (saved.settings === undefined) delete process.env.GIMPSHOP_ENGINE_SETTINGS; else process.env.GIMPSHOP_ENGINE_SETTINGS = saved.settings;
      if (saved.objectModel === undefined) delete process.env.GIMPSHOP_LOCAL_OBJECT_MODEL; else process.env.GIMPSHOP_LOCAL_OBJECT_MODEL = saved.objectModel;
    }
    const result = { stdout: out.map(line => `${line}\n`).join(''), stderr: err.map(line => `${line}\n`).join('') };
    if (exitCode !== undefined && exitCode !== 0) throw Object.assign(new Error('Command failed'), { code: exitCode, ...result });
    return result;
  };
  const next = cliTurn.then(run, run);
  cliTurn = next.catch(() => undefined);
  return next;
}

function createArgs(input: Awaited<ReturnType<typeof options>>) {
  return ['create', '--file', input.file, '--name', input.name, '--size', input.size];
}

function opaqueProductPng(level?: number) {
  const width = 1200;
  const height = 1000;
  const data = new Uint8Array(width * height * 4).fill(250);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (level !== undefined && x >= 200 && x < 1000 && y >= 100 && y < 900) {
        data.fill(level, offset, offset + 3);
      }
      data[offset + 3] = 255;
    }
  }
  return encodeRgba8Png({ width, height, data });
}

async function referenceFixture(level: number) {
  const input = await options();
  const root = dirname(input.file);
  const reference = join(root, 'private-reference-name.png');
  const sourceDir = join(root, 'in');
  const source = join(sourceDir, 'source.png');
  const out = join(root, 'out');
  const settings = join(root, 'engine.json');
  const referenceBytes = opaqueProductPng(170);
  const sourceBytes = opaqueProductPng(level);
  await mkdir(sourceDir);
  await Promise.all([writeFile(reference, referenceBytes), writeFile(source, sourceBytes), writeFile(settings, '{}\n')]);
  return {
    root, reference, referenceBytes, source, sourceDir, sourceBytes, out, look: input.file,
    create: () => methodCli([...createArgs(input), '--reference-photo', reference], settings),
    run: () => methodCli(['run', '--method', input.file, '--in', sourceDir, '--out', out, '--brand-marks', 'off', '--jobs', '1'], settings),
  };
}

async function executionReceipt(out: string) {
  return JSON.parse(await readFile(join(out, 'receipt.json'), 'utf8')) as {
    written: number; needsCheck: number; rows: MethodRunRow[];
  };
}

it('authors a Look with --shadow add that local invocation accepts', async () => {
  const input = await options();
  const { stdout, stderr } = await methodCli([...createArgs(input), '--shadow', 'add']);
  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(input.file, 'utf8')));
  expect(JSON.parse(stdout)).toEqual({ type: 'created-look', file: input.file, methodDigest: invocation.methodDigest });
  expect(stderr).toBe('');
  expect(invocation.method.artifact.targetProfile.shadow).toBe('add');
  expect(invocation.method.artifact.helpers).toContainEqual(expect.objectContaining({ op: 'shadow', preserve: false }));
}, 35_000);

it('measures --reference-photo without embedding paths and delivers an editable exposure with zero clipping', async () => {
  const fixture = await referenceFixture(140);
  const { stdout, stderr } = await fixture.create();
  const bytes = await readFile(fixture.look, 'utf8');
  expect(bytes).not.toContain(fixture.root);
  expect(bytes).not.toContain('private-reference-name');
  const invocation = await resolveLocalMethodInvocation(JSON.parse(bytes));
  const { targetProfile, referenceProfileDigest, helpers, checks } = invocation.method.artifact;
  expect(targetProfile.tone).toMatchObject({ mode: 'reference', evidence: 'project-photo', photoId: 'reference' });
  if (targetProfile.tone.mode !== 'reference' || targetProfile.tone.evidence !== 'project-photo') {
    throw new Error('Expected measured project-photo tone.');
  }
  expect(targetProfile.tone.luminance).toBeGreaterThan(0.35);
  expect(targetProfile.tone.luminance).toBeLessThan(0.45);
  expect(targetProfile.tone.linearRgb).toEqual([1, 1, 1]);
  expect(JSON.parse(stdout)).toEqual({
    type: 'created-look', file: fixture.look, methodDigest: invocation.methodDigest,
    referenceTone: { luminance: targetProfile.tone.luminance, whiteBalance: 'measured' },
  });
  expect(stderr.trim().split('\n')).toEqual([expect.stringMatching(/equalises product brightness.*same product or colourway/i)]);
  expect(helpers).toContainEqual(expect.objectContaining({ op: 'reference-tone', evidence: 'project-photo',
    maximumEv: 1, profileDigest: referenceProfileDigest }));
  expect(checks).toContainEqual(expect.objectContaining({ metric: 'tone-clipping', required: true, maximum: 0 }));

  await fixture.run();
  const receipt = await executionReceipt(fixture.out);
  expect(receipt).toMatchObject({ written: 1, needsCheck: 0, providerRequests: 0, providerSpend: 0 });
  expect(receipt.rows).toMatchObject([{
    status: 'written', originalUnchanged: true,
    execution: { checks: expect.arrayContaining([
      expect.objectContaining({ metric: 'tone-clipping', status: 'pass', value: 0 }),
      expect.objectContaining({ metric: 'source-preservation', status: 'pass', value: 0 }),
    ]) },
  }]);
  const archive = unzipSync(await readFile(join(fixture.out, '0001-source.png-result.gimpshop')));
  const manifest = JSON.parse(new TextDecoder().decode(archive['manifest.json']!)) as GimpshopManifest;
  const original = manifest.layers.find(layer => layer.id === 'source');
  expect(original).toMatchObject({ visible: false, rasterAsset: 'layers/source.png' });
  const exposure = original?.effects.find(effect => effect.type === 'exposure');
  expect(exposure).toMatchObject({ enabled: true, params: { blackLevel: 0 } });
  expect(exposure?.params.exposure).toBeGreaterThan(0);
  expect(exposure?.params.exposure).toBeLessThanOrEqual(1);
  // The archive re-encodes the hidden source layer (deflate level 1), so compare decoded pixels, not bytes.
  const archived = await decodeRgba8Png(archive['layers/source.png']!), expected = await decodeRgba8Png(fixture.sourceBytes);
  expect([archived.width, archived.height]).toEqual([expected.width, expected.height]);
  expect(Buffer.from(archived.data).equals(Buffer.from(expected.data))).toBe(true);
  expect((await readFile(fixture.source)).equals(fixture.sourceBytes)).toBe(true);
  expect((await readFile(fixture.reference)).equals(fixture.referenceBytes)).toBe(true);
  expect(await readdir(fixture.sourceDir)).toEqual(['source.png']);
  expect((await readdir(fixture.root)).sort()).toEqual([
    'engine.json', 'in', 'out', 'private-reference-name.png', 'studio.look.json',
  ]);
}, 65_000);

it('holds a source more than 1 EV from the reference without writing a PNG or touching the original', async () => {
  const fixture = await referenceFixture(90);
  await fixture.create();
  await expect(fixture.run()).rejects.toMatchObject({ code: 2 });
  const receipt = await executionReceipt(fixture.out);
  expect(receipt).toMatchObject({ written: 0, needsCheck: 1 });
  expect(receipt.rows).toMatchObject([{
    status: 'needs-check', failures: ['reference-tone-cap-exceeded'], outputs: [], originalUnchanged: true,
  }]);
  expect((await readdir(fixture.out, { recursive: true })).filter(path => path.endsWith('.png'))).toEqual([]);
  expect((await readFile(fixture.source)).equals(fixture.sourceBytes)).toBe(true);
}, 65_000);

it('rejects a subjectless --reference-photo before writing the Look', async () => {
  const input = await options();
  const root = dirname(input.file);
  const reference = join(root, 'blank.png');
  await writeFile(reference, opaqueProductPng());
  await expect(methodCli([...createArgs(input), '--reference-photo', reference])).rejects.toMatchObject({
    code: 1, stderr: expect.stringContaining('--reference-photo needs one whole product on a plain background'),
  });
  expect(await readdir(root)).toEqual(['blank.png']);
}, 35_000);

it.each([
  { flags: ['--reference-photos', 'unused.png'], error: 'Unknown option --reference-photos.' },
  { flags: ['--reference-photo', 'unused.png', '--reference-photo', 'unused.png'], error: 'Duplicate option --reference-photo.' },
  { flags: ['--reference-photo'], error: 'Missing value for --reference-photo.' },
])('rejects invalid reference arguments with $error', async ({ flags, error }) => {
  const input = await options();
  await expect(methodCli([...createArgs(input), ...flags])).rejects.toMatchObject({
    code: 1, stderr: expect.stringContaining(error + ' See npm --silent run method -- --help.'),
  });
  expect(await readdir(dirname(input.file))).toEqual([]);
}, 35_000);

it('describes both authoring flags and the colourway scope in help', async () => {
  const { stdout } = await methodCli(['create', '--help']);
  expect(stdout).toContain('--shadow keep|remove|add');
  expect(stdout).toMatch(/--reference-photo FILE .*same product or colourway; different colourways change product colour/);
  expect(stdout).toContain('--logo-placement legacy|canvas-anchor|surface-quad');
  expect(stdout).toMatch(/--logo-width FRACTION .*shorter edge\s+applied to the trimmed ink under canvas-anchor/);
}, 35_000);

it('preserves the default Look and receipt when the new flags are absent', async () => {
  const input = await options();
  const { stdout, stderr } = await methodCli(createArgs(input));
  const { definition, contentDigest } = await handBuiltMethodVersion({
    name: 'Studio', request: '', size: { width: 1000, height: 1000 }, margin: 0.075, background: '#ffffff',
    shadow: 'keep', logos: { policy: 'keep' },
  });
  expect(await readFile(input.file, 'utf8')).toBe(JSON.stringify(definition, null, 2) + '\n');
  expect(stdout).toBe(JSON.stringify({ type: 'created-look', file: input.file, methodDigest: contentDigest }) + '\n');
  expect(stderr).toBe('');
}, 35_000);

it('uses only reviewed margin marks, leaves touching captions held, and preserves the default Look bytes', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'method-create-margin-'));
  try {
    const { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng, proposeDetachedMarginMarks } =
      await import('@/lib/automation/generalImage/methodBrandMarks');
    const { paintRect } = await import('@/lib/automation/generalImage/methodLocalMarginTextTestFixtures');
    const clean = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(clean, 600, 290, 60, 240, 480, [68, 76, 88]);
    const captioned = clean.slice();
    for (let index = 0; index < 8; index++) {
      const x = 36 + index * 15;
      paintRect(captioned, 600, x, 200, 2, 18, [90, 90, 90]);
      paintRect(captioned, 600, x, 200 + (index % 3) * 8, 10, 2, [90, 90, 90]);
    }
    const proposal = proposeDetachedMarginMarks({ width: 600, height: 600, rgba: captioned });
    expect(proposal.marks).toHaveLength(1);
    const approved = await buildApprovedMarginTextSetting([await encodeApprovedMarginMarkPng(proposal.marks[0]!.crop)]);
    const marks = join(root, 'margin.json');
    await writeFile(marks, JSON.stringify({ schema: 'method-margin-marks-v1', approved: approved.marks, leaveOut: approved.leaveOut }));
    const options = { name: 'Studio', size: '600x600', removeLogo: false };
    const defaultFile = join(root, 'plain.look.json');
    await createMethodFile({ ...options, file: defaultFile });
    const prior = await handBuiltMethodVersion({
      name: options.name, request: '', size: { width: 600, height: 600 }, margin: 0.075, background: '#ffffff',
      shadow: 'keep', logos: { policy: 'keep' },
    });
    expect(await readFile(defaultFile, 'utf8')).toBe(JSON.stringify(prior.definition, null, 2) + '\n');
    const file = join(root, 'approved.look.json');
    await createMethodFile({ ...options, file, leaveOutMarginMarks: marks });
    const method = JSON.parse(await readFile(file, 'utf8'));
    expect(method.artifact.marginText).toEqual(approved);

    const touching = captioned.slice();
    paintRect(touching, 600, 144, 221, 160, 10, [90, 90, 90]);
    paintRect(touching, 600, 144, 200, 2, 22, [90, 90, 90]);
    const input = join(root, 'in'), out = join(root, 'out');
    await mkdir(input);
    for (const [name, data] of [['clean', clean], ['captioned', captioned], ['touching', touching]] as const) {
      await writeFile(join(input, name + '.png'), encodeRgba8Png({ width: 600, height: 600, data }));
    }
    const receipt = await runMethodFiles({ method, input, out, execute: executeMethodWork, jobs: 1, brandMarks: 'off' });
    const [edited, reference, neighbor] = receipt.rows;
    expect(edited).toMatchObject({ source: 'captioned.png', status: 'written', execution: { derived: { marginTextLeftOut: true } } });
    expect(reference).toMatchObject({ source: 'clean.png', status: 'written' });
    expect(edited!.outputs.find(output => output.path.endsWith('.png'))?.sha256)
      .toBe(reference!.outputs.find(output => output.path.endsWith('.png'))?.sha256);
    expect(neighbor).toMatchObject({ source: 'touching.png', status: 'needs-check', failures: ['margin-text'], outputs: [] });
    for (const invalid of [
      { schema: 'method-margin-marks-v1', approved: [], leaveOut: null },
      { schema: 'method-margin-marks-v1', approved: approved.marks, leaveOut: '0'.repeat(64) },
      { schema: 'other', approved: approved.marks, leaveOut: approved.leaveOut },
    ]) {
      await writeFile(marks, JSON.stringify(invalid));
      await expect(createMethodFile({ ...options, file: join(root, 'refused.look.json'), leaveOutMarginMarks: marks }))
        .rejects.toThrow(/margin marks/i);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  { flag: [] as string[], floor: 0.9, written: 0 },
  { flag: ['--keep-size-min-fill', '0.5'], floor: 0.5, written: 1 },
])('applies the CLI-authored keep-size floor $floor before publishing a photo', async ({ flag, floor, written }) => {
  const { file } = await options();
  const root = dirname(file), input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const source = paintedPng(1000, 1000, (x, y) => x >= 216 && x < 762 && y >= 226 && y < 754
    ? [70, 90, 110, 255] : [0, 0, 0, 0]);
  await writeFile(join(input, 'product.png'), source);
  await methodCli(['create', '--file', file, '--name', 'Shop', '--size', '1000x1000', '--when-too-small', 'keep-size', ...flag]);
  const method: unknown = JSON.parse(await readFile(file, 'utf8'));
  const result = await runMethodFiles({ input, out, method, sources: ['product.png'], brandMarks: 'off', execute: executeMethodWork });
  if (!written) expect((await readdir(out)).filter(path => /\.(png|gimpshop)$/.test(path))).toEqual([]);
  expect(result).toMatchObject({ written, keptOwnSize: written });
  expect(method).toMatchObject({ artifact: { whenTooSmall: 'keep-size', keepSizeMinFill: floor } });
  if (written) {
    expect(result.rows[0]).toMatchObject({ outputFill: expect.closeTo(0.546, 3), keptOwnSize: true,
      execution: { derived: { transform: { scale: 1 }, marginAdjusted: true } } });
    expect(result.rows[0]?.outputs).toHaveLength(2);
  } else {
    expect(result.rows[0]).toMatchObject({ status: 'needs-check', failures: ['source-enlargement-required'], outputs: [],
      execution: { keepSizeEligible: false } });
  }
}, 25_000);

it('leaves the floor unset when the CLI creates a needs-check Look without a floor', async () => {
  const input = await options();
  await createMethodFile({ ...input, whenTooSmall: 'needs-check' });
  const { artifact } = JSON.parse(await readFile(input.file, 'utf8'));
  expect(artifact).toMatchObject({ whenTooSmall: 'needs-check' });
  expect(artifact).not.toHaveProperty('keepSizeMinFill');
});

it('runs the create and help paths in process, with the exit code of a spawned CLI', async () => {
  const before = inProcessCliRuns;
  await expect(methodCli(['create', '--file', 'x.look.json'])).rejects.toMatchObject({ code: 1 });
  expect((await methodCli(['--help'])).stdout).toContain('--shadow keep|remove|add');
  expect(inProcessCliRuns - before).toBe(2);
});

it('sets edgeClipped anchor-flush when --anchor-clipped is passed and omits it by default', async () => {
  const plain = await options();
  await methodCli(createArgs(plain));
  const plainFrame = JSON.parse(await readFile(plain.file, 'utf8')).artifact.helpers.find((h: { op: string }) => h.op === 'frame-subject');
  expect(plainFrame).not.toHaveProperty('edgeClipped');

  const anchored = await options();
  const { stdout, stderr } = await methodCli([...createArgs(anchored), '--anchor-clipped']);
  expect(stderr).toBe('');
  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(anchored.file, 'utf8')));
  expect(JSON.parse(stdout)).toEqual({ type: 'created-look', file: anchored.file, methodDigest: invocation.methodDigest });
  expect(invocation.method.artifact.helpers.find(h => h.op === 'frame-subject')).toMatchObject({ edgeClipped: 'anchor-flush' });
  expect(invocation.method.appliesWhen).toMatch(/cut off by the frame/i);
  expect((await methodCli(['create', '--help'])).stdout).toContain('--anchor-clipped');
}, 35_000);
