import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyCodexExecutable, type VerifiedClaudeExecutable } from './codexCliProcess';
const observed = vi.hoisted(() => ({ children: [] as { closed: boolean }[], delayClose: 0 }));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: (...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args), entry = { closed: false }; observed.children.push(entry);
    if (observed.delayClose) {
      const emit = child.emit.bind(child);
      const delay = observed.delayClose;
      child.emit = ((event: string, ...values: unknown[]) => { if (event === 'close') { setTimeout(() => emit(event, ...values), delay); return true; } return emit(event, ...values); }) as typeof child.emit;
    }
    child.once('close', () => { entry.closed = true; }); return child;
  } };
});
const roots: string[] = [];
async function fixture(body: string): Promise<VerifiedClaudeExecutable> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
  const path = join(root, 'fake'); await writeFile(path, `#!${process.execPath}\n${body}`); await chmod(path, 0o700);
  const s = await stat(path); return { path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') };
}
afterEach(async () => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
describe('Codex process owner', () => {
  it('caps version collection at five seconds even with a long caller deadline', async () => {
    const executable = await fixture("console.log('fixture')"), bytes = await readFile(executable.path);
    const profile = { version: '1', versionLine: 'fixture', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    observed.delayClose = 6000;
    const operation = verifyCodexExecutable(executable.path, new AbortController().signal, performance.now() + 15_000, profile).then(() => 'accepted', error => error.name as string);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([operation, new Promise<string>(resolve => { timer = setTimeout(() => resolve('late'), 5600); })]);
      expect(result).toBe('CodexCliCleanupUncertainError');
    } finally { if (timer) clearTimeout(timer); await operation; observed.delayClose = 0; }
  }, 8000);
});
