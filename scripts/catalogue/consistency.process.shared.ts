import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

// Shared fixtures for the consistency.process*.test.ts siblings (split so gate shards run them side by side).
export async function fixture(background = [255, 255, 255]) {
  const root = await mkdtemp(join(tmpdir(), 'consistency-')), input = join(root, 'input');
  await mkdir(join(input, 'product-a'), { recursive: true });
  await mkdir(join(input, 'product-b'));
  for (const [path, colour] of [['product-a/1.png', 80], ['product-a/2.png', 120], ['product-b/1.png', 140]] as const) {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...background, 255], i * 4);
    for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) data.set([colour, 40, 60, 255], (y * 64 + x) * 4);
    await writeFile(join(input, path), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  return { root, input };
}
export const policy = { width: 80, height: 100, margin: 0.1 };
export const inCapSize = ['--width', '50', '--height', '60'];

export async function consistencyCli(args: string[], code = 0) {
  const result = await promisify(execFile)(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts', ...args], { timeout: 75_000 })
    .then(result => ({ ...result, code: 0 }), (error: { code: number; stdout: string; stderr: string }) => error);
  expect(result.code, result.stderr || result.stdout).toBe(code);
  return result;
}
