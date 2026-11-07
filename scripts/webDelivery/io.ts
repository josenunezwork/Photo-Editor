import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileIdentity, readFile } from '../studioAssets/io';
import { inventory } from '../studioProof/io';
import { outputPath, snapshot, unchanged } from '../graphicsIntake/paths';
import { checkedOutput, createOutput, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { LIMIT, parseJson, json, need } from './contract';
export { readFile, fileIdentity, inventory, snapshot, unchanged, writeExclusive, checkedOutput, type OutputFolder };
let stopped = false;
const began = performance.now();
export function stop(): void { stopped = true; }
export async function running(roots: string[] = []): Promise<void> {
  need(!stopped && performance.now() - began <= LIMIT.commandMs, 'STOP-or-command-deadline');
  for (const root of roots) {
    const exists = await lstat(join(root, 'STOP')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    need(!exists, 'STOP-present');
  }
}
export async function readJson(path: string): Promise<unknown> {
  return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path, LIMIT.json)));
}
export async function fresh(path: string, sources: string[], reserve = 0): Promise<OutputFolder> {
  await running(sources.map(p => dirname(p)));
  for (const source of sources) await outputPath(path, source);
  return createOutput(path, reserve);
}
export async function child(root: OutputFolder, name: string): Promise<OutputFolder> { return createOutput(await checkedOutput(root, name), 0); }
export async function assertJson(path: string, expected: unknown): Promise<void> {
  need((await readFile(path, LIMIT.json)).equals(Buffer.from(json(expected))), 'record-content-mismatch: ' + path);
}
