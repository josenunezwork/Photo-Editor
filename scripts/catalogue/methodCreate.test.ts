import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { GimpshopManifest } from '@/lib/project/gimpshop';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { createMethodFile } from './methodCreate';
import type { MethodRunRow } from './methodRun';

it('authors an installed look with a portable replacement logo using the CLI', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-create-'));
  try {
    const logo = join(root, 'logo.png');
    const file = join(root, 'shop.look.json');
    await writeFile(logo, encodeRgba8Png({ width: 8, height: 4, data: new Uint8Array(8 * 4 * 4).fill(255) }));
    const { stdout } = await promisify(execFile)(process.execPath, [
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
    expect(await readdir(root)).toEqual(['logo.png']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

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

function methodCli(args: readonly string[], settings?: string) {
  return execFileAsync(process.execPath, ['./node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args], {
    env: { PATH: process.env.PATH, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
    timeout: 30_000,
  });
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
  expect(Buffer.from(archive['layers/source.png']!).equals(fixture.sourceBytes)).toBe(true);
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
  { flags: ['--reference-photos', 'unused.png'], error: 'Unknown option.' },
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
