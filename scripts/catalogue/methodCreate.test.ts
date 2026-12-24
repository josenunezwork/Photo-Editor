import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { localMethodFixture } from '@/test/localMethodFixture';
import { SOURCE_WORKERS } from '../batchBuild/sourceWorkers';
import { createMethodFile } from './methodCreate';
import { runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';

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
    env: { ...SOURCE_WORKERS, PATH: process.env.PATH, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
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

it('authors a Look with --shadow add that local invocation accepts', async () => {
  const input = await options();
  const { stdout, stderr } = await methodCli([...createArgs(input), '--shadow', 'add']);
  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(input.file, 'utf8')));
  expect(JSON.parse(stdout)).toEqual({ type: 'created-look', file: input.file, methodDigest: invocation.methodDigest });
  expect(stderr).toBe('');
  expect(invocation.method.artifact.targetProfile.shadow).toBe('add');
  expect(invocation.method.artifact.helpers).toContainEqual(expect.objectContaining({ op: 'shadow', preserve: false }));
}, 35_000);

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
