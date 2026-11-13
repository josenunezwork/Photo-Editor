import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { isDirectMountedEvidenceEntry, parseMountedEvidenceArguments, runMountedEvidence, snapshotDigest } from './run-agent-ladder-mounted-evidence';

describe('mounted evidence fixed launcher', () => {
  it('accepts no injected arguments and rejects every override', () => { expect(parseMountedEvidenceArguments([])).toBe(true); expect(parseMountedEvidenceArguments(['--grep', '.*'])).toBe(false); });
  it('recognizes the vite-node direct entry seam', () => expect(isDirectMountedEvidenceEntry('node_modules/vite-node/vite-node.mjs', new URL('./run-agent-ladder-mounted-evidence.ts', import.meta.url).href)).toBe(true));
  it('launches exactly the allowlisted spec with a per-run correlation environment', async () => { const child = { once: vi.fn((event: string, listener: (code?: number) => void) => { if (event === 'exit') listener(0); return child; }) }; const launch = vi.fn(() => child); await expect(runMountedEvidence([], { SAFE: 'yes' }, launch as never, async () => '{}')).resolves.toBe(1); expect(launch).toHaveBeenCalledWith(process.execPath, expect.arrayContaining(['--config=playwright.agent.config.ts', 'tests/e2e/agent-run-evidence-ladder.browser.spec.ts']), expect.objectContaining({ shell: false, env: expect.objectContaining({ GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SOURCE_DIGEST: expect.stringMatching(/^[a-f0-9]{64}$/u), GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SPEC_DIGEST: expect.stringMatching(/^[a-f0-9]{64}$/u) }) })); });

  it('ignores only a pending-deleted index path and still reaches the injected launcher', async () => {
    const missing = Object.assign(new Error('renamed away'), { code: 'ENOENT' });
    const files = ['src/old-name.ts', 'src/new-name.ts', 'tests/e2e/agent-run-evidence-ladder.browser.spec.ts'];
    const readSource = vi.fn(async (path: string): Promise<Uint8Array> => {
      if (path === 'src/old-name.ts') throw missing;
      if (path === 'src/new-name.ts') return Buffer.from('new contents');
      return Buffer.from('spec contents');
    });
    const digest = await snapshotDigest(async () => files, readSource);
    const expected = createHash('sha256')
      .update('gimpshop-mounted-source-v1\0')
      .update('src/new-name.ts\0').update('new contents').update('\0')
      .update('tests/e2e/agent-run-evidence-ladder.browser.spec.ts\0').update('spec contents').update('\0')
      .digest('hex');
    expect(digest.sourceDigest).toBe(expected);

    const child = { once: vi.fn((event: string, listener: (code?: number) => void) => { if (event === 'exit') listener(1); return child; }) };
    const launch = vi.fn(() => child);
    const snapshot = vi.fn(async () => digest);
    await expect(runMountedEvidence([], {}, launch as never, async () => '{}', snapshot)).resolves.toBe(1);
    expect(launch).toHaveBeenCalledOnce();
    expect(snapshot).toHaveBeenCalledOnce();
  });

  it('skips a directory entry git lists for an untracked nested repository, and hashes the files around it', async () => {
    const read = vi.fn(async (path: string) => { if (path.endsWith('/')) throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' }); return new TextEncoder().encode(path); });
    const withDirectory = await snapshotDigest(async () => ['a.ts', 'retained/workspace/', 'b.ts'], read);
    const without = await snapshotDigest(async () => ['a.ts', 'b.ts'], read);
    expect(withDirectory).toEqual(without);
    expect(read).not.toHaveBeenCalledWith('retained/workspace/');
  });

  it('does not hide a non-ENOENT source read failure', async () => {
    await expect(snapshotDigest(async () => ['src/unreadable.ts'], async () => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    })).rejects.toMatchObject({ code: 'EACCES' });
  });
});
