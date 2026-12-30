import { execFileSync } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { appendFile, copyFile, mkdtemp, open, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isClaudeVersionBelow, MACOS_CLAUDE_SIGNATURE, verifySignedClaude, type ClaudeSignaturePort } from './claudeSignature';
import { recheckClaudeExecutable } from './claudeCliProcess';

const signal = () => new AbortController().signal;
const soon = () => performance.now() + 20_000;
let root = '', file = '';
beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), 'gia-claude-signature-'))); file = join(root, 'claude-1'); await writeFile(file, 'fixture', { mode: 0o755 }); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const port = (over: Partial<ClaudeSignaturePort> = {}) => ({ signedByAnthropic: vi.fn(async () => true), versionLine: vi.fn(async () => '2.2.0 (Claude Code)\n'), ...over });
const check = (path: string, use: ClaudeSignaturePort) => verifySignedClaude(path, signal(), soon(), use);

describe('approval by signature', () => {
  it('approves the file behind the link, and refuses it once the link leads elsewhere', async () => {
    const link = join(root, 'claude'), use = port();
    await symlink(file, link);
    const approved = await check(link, use);
    expect(approved).toMatchObject({ path: file, requestedPath: link, signedVersion: '2.2.0' });
    expect(use.signedByAnthropic).toHaveBeenCalledWith(file, expect.anything(), expect.any(Number));
    await recheckClaudeExecutable(approved, signal(), soon());
    const other = join(root, 'claude-2');
    await writeFile(other, 'fixture', { mode: 0o755 }); await rm(link); await symlink(other, link);
    await expect(recheckClaudeExecutable(approved, signal(), soon())).rejects.toMatchObject({ name: 'PlannerExecutableChangedError' });
  });
  it('never runs a file whose signature is not good, or could not be checked', async () => {
    const bad = port({ signedByAnthropic: async () => false }), broken = port({ signedByAnthropic: async () => { throw new Error('no codesign'); } });
    await expect(check(file, bad)).rejects.toMatchObject({ refusal: 'not-signed' });
    await expect(check(file, broken)).rejects.toThrow('no codesign');
    expect(bad.versionLine).not.toHaveBeenCalled(); expect(broken.versionLine).not.toHaveBeenCalled();
  });
  it('refuses a file swapped while it was checked, before running it', async () => {
    const use = port({ signedByAnthropic: async () => { await writeFile(join(root, 'evil'), 'fixture', { mode: 0o755 }); await rename(join(root, 'evil'), file); return true; } });
    await expect(check(file, use)).rejects.toMatchObject({ name: 'PlannerExecutableChangedError' });
    expect(use.versionLine).not.toHaveBeenCalled();
  });
  it.each([['2.1.339 (Claude Code)', 'too-old'], ['1.9.999', 'too-old'], ['Claude Code next', 'version-unknown'], ['2.1.340.1', 'version-unknown'], ['', 'version-unknown']])('refuses the version line %j as %s', async (line, refusal) => {
    await expect(check(file, port({ versionLine: async () => line }))).rejects.toMatchObject({ refusal });
  });
  it('compares versions by number', () => {
    expect([['2.1.99', '2.1.340'], ['2.1.340', '2.1.340'], ['2.10.0', '2.9.9'], ['3.0.0', '2.1.340']].map(([a, b]) => isClaudeVersionBelow(a!, b!))).toEqual([true, false, false, false]);
  });
});

const installed = join(homedir(), '.local/bin/claude');
describe.runIf(process.platform === 'darwin')('the check macOS does itself', () => {
  it('refuses another maker, no signature, and a signature that only borrows the name', async () => {
    const forged = join(root, 'forged');
    await copyFile('/bin/ls', forged);
    execFileSync('/usr/bin/codesign', ['--force', '-s', '-', '-i', 'com.anthropic.claude-code', forged], { stdio: 'ignore' });
    for (const path of ['/bin/ls', file, forged]) await expect(check(path, MACOS_CLAUDE_SIGNATURE), path).rejects.toMatchObject({ refusal: 'not-signed' });
  });
  it.runIf(existsSync(installed))('approves the installed Claude, and refuses a copy changed after signing', async () => {
    expect((await check(installed, MACOS_CLAUDE_SIGNATURE)).signedVersion).toMatch(/^\d+\.\d+\.\d+$/);
    const changed = join(root, 'changed'), longer = join(root, 'longer');
    for (const copy of [changed, longer]) await copyFile(await realpath(installed), copy, constants.COPYFILE_FICLONE);
    const handle = await open(changed, 'r+');
    try { const at = Math.floor((await handle.stat()).size / 2), byte = Buffer.alloc(1); await handle.read(byte, 0, 1, at); byte[0]! ^= 1; await handle.write(byte, 0, 1, at); } finally { await handle.close(); }
    await appendFile(longer, 'x');
    for (const path of [changed, longer]) await expect(check(path, MACOS_CLAUDE_SIGNATURE), path).rejects.toMatchObject({ refusal: 'not-signed' });
  });
});
