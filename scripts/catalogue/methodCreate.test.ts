import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { createMethodFile } from './methodCreate';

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
