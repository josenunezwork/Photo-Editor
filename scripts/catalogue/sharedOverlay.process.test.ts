import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';

const cli = promisify(execFile);
const width = 480, height = 300;
const origin = { x: 391, y: 276 };
const command = (input: string, out: string) => cli(process.execPath, [
  'node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts',
  '--input', input, '--out', out, '--remove-shared-overlay',
]);

function example(scene: number, background: number, dx = 0, opacity = 1, fault?: 'touch' | 'covered', mirrored = false) {
  const rgba = new Uint8Array(width * height * 4);
  const clean = new Uint8Array(rgba.length);
  const mask = new Uint8Array(width * height);
  for (let p = 0; p < mask.length; p++) {
    const px = p % width, py = Math.floor(p / width), y = py - origin.y;
    const unmirroredX = px - origin.x - dx, x = mirrored ? 39 - unmirroredX : unmirroredX;
    const product = px < 130 + scene * 3 && py >= 111 && py < 240;
    const touching = fault === 'touch' && x === 9 && y === 1;
    const covered = fault === 'covered' && x === 8 && y === 1;
    const substrate = covered ? 32 : product ? 25 + 13 * scene : background;
    const stroke = y >= 0 && y <= 12 && ((x >= 0 && x <= 8) || (x >= 13 && x <= 24) || (x >= 32 && x <= 39));
    const cut = (x === 1 || x === 19 || x === 33) && y > 3 && y < 8;
    const a = stroke && !cut ? opacity * (y === 0 || y === 12 ? .55 : 1) : 0;
    mask[p] = Number(a > 0);
    const ink = x < 10 ? [59, 41, 22] : x < 30 ? [43, 21, 90] : [20, 50, 34];
    const base = ink.map(c => touching ? Math.round((1 - opacity) * background + opacity * c) : substrate);
    clean.set([...base, 255], p * 4);
    rgba.set([...ink.map((c, k) => Math.round((1 - a) * base[k]! + a * c)), 255], p * 4);
  }
  const png = encodeRgba8Png({ width, height, data: rgba });
  return { png, rgba, clean, mask };
}

it('runs the catalogue opt-in on six distinct scenes, correcting offsets and leaving neighbours or outliers intact', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/shared-overlay-test-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input);
    const examples = Array.from({ length: 8 }, (_, i) => example(i, 135 + (i % 6) * 20,
      i === 1 ? 1 : i === 2 ? -2 : 0, i === 1 ? .62 : .60, i === 6 ? 'touch' : i === 7 ? 'covered' : undefined));
    for (const [i, photo] of examples.entries()) await writeFile(join(input, i + '.png'), photo.png);
    const result = await command(input, out);
    expect(JSON.parse(result.stdout)).toMatchObject({ removed: 6, abstained: 2, cohorts: 1 });
    const receipt = JSON.parse(await readFile(join(out, 'shared-overlay.json'), 'utf8'));
    expect(receipt.cohorts).toEqual([expect.objectContaining({
      mode: 'unmix', estimateSha256: expect.stringMatching(/^[a-f0-9]{64}$/u), distinctAcceptedScenes: 6,
    })]);
    expect(receipt.rows[6].reason).toBe('unsafe-surround');
    expect(receipt.rows[7].reason).toBe('residual');
    expect(receipt.rows[7].fit.residual.max).toBeGreaterThan(28);
    for (const [index, photo] of examples.entries()) {
      const bytes = await readFile(join(out, receipt.rows[index].output));
      if (index >= 6) {
        expect(bytes.equals(photo.png)).toBe(true);
        continue;
      }
      const decoded = decodeSource(bytes);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) throw new Error(decoded.reason);
      expect([decoded.source.width, decoded.source.height]).toEqual([width, height]);
      const after = decoded.source.rgba;
      let outside = 0, error = 0, beforeError = 0;
      for (let p = 0; p < photo.mask.length; p++) {
        for (let c = 0; c < 4; c++) {
          const i = p * 4 + c;
          if (!photo.mask[p]) outside += Number(after[i] !== photo.rgba[i]);
          else {
            error += Math.abs(after[i]! - photo.clean[i]!);
            beforeError += Math.abs(photo.rgba[i]! - photo.clean[i]!);
          }
        }
      }
      expect(outside).toBe(0);
      expect(error).toBeLessThan(beforeError * .10);
    }
    expect(receipt.rows[1].fit.dx - receipt.rows[2].fit.dx).toBe(3);
    expect(receipt.rows[1].fit.opacityScale).toBeGreaterThan(receipt.rows[2].fit.opacityScale);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('copies original bytes below six distinct scenes and refuses held-out paths before producing output', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/shared-overlay-min-test-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input);
    for (let i = 0; i < 5; i++) await writeFile(join(input, i + '.png'), example(i, 250).png);
    const duplicate = example(0, 250).png;
    await writeFile(join(input, 'extra.png'), duplicate);
    const result = await command(input, out);
    expect(JSON.parse(result.stdout)).toMatchObject({ removed: 0, abstained: 6, cohorts: 0 });
    expect((await readFile(join(out, 'images', 'extra.png'))).equals(duplicate)).toBe(true);
    const before = join(root, 'HeLdOuT-Photos');
    const alias = join(root, 'alias');
    await mkdir(before);
    await symlink(before, alias);
    await expect(command(before, join(root, 'reject'))).rejects.toThrow(/refuses held-out paths/u);
    await expect(command(alias, join(root, 'reject'))).rejects.toThrow(/refuses held-out paths/u);
    await expect(command(input, join(root, 'holdout-output'))).rejects.toThrow(/refuses held-out paths/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('separates opaque artwork cohorts and fills their disconnected strokes', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/shared-overlay-opaque-test-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input);
    const examples = Array.from({ length: 12 }, (_, i) => example(i, 249, 0, 1, undefined, i >= 6));
    for (const [i, photo] of examples.entries()) await writeFile(join(input, i + '.png'), photo.png);
    const result = await command(input, out);
    expect(JSON.parse(result.stdout)).toMatchObject({ removed: 12, abstained: 0, cohorts: 2 });
    for (const [i, photo] of examples.entries()) {
      const output = decodeSource(await readFile(join(out, 'images', i + '.png')));
      expect(output.ok && Buffer.from(output.source.rgba).equals(Buffer.from(photo.clean))).toBe(true);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('leaves artwork that crosses the search boundary intact even with six matches', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/shared-overlay-edge-test-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input);
    const examples = Array.from({ length: 6 }, (_, i) => example(i, 249, -46));
    for (const [i, photo] of examples.entries()) await writeFile(join(input, i + '.png'), photo.png);
    const result = await command(input, out);
    expect(JSON.parse(result.stdout)).toMatchObject({ removed: 0, abstained: 6, cohorts: 0 });
    const receipt = JSON.parse(await readFile(join(out, 'shared-overlay.json'), 'utf8'));
    for (const [i, photo] of examples.entries()) {
      expect(receipt.rows[i].reason).toBe('unreliable-cohort');
      expect((await readFile(join(out, 'images', i + '.png'))).equals(photo.png)).toBe(true);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
