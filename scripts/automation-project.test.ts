import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Download, Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { prepareProjectCliCommand, runProjectCliCommand, runProjectCliWithReceipt, waitForProjectLookJob } from './automation-project-adapter';

const lookRequest = { projectId: 'p', jobId: 'job' };
const wait = () => ({ timeoutSeconds: 3, signal: new AbortController().signal });

describe('closed project CLI adapter', () => {
  it('starts the documented npm entry point and prints its usage', () => {
    const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'automation:project', '--', '--help'], { encoding: 'utf8', timeout: 20_000, shell: process.platform === 'win32' });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: npm run automation:project --');
  }, 25_000);

  it('prints look commands and exit codes when invoked directly with vite-node', () => {
    const result = spawnSync(process.execPath,
      [resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/automation-project.ts', '--help'],
      { encoding: 'utf8', timeout: 20_000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('default 900 seconds');
    expect(result.stdout).toContain('3    Run refused before it was queued');
    expect(result.stdout).toContain('130  Wait stopped by Ctrl+C');
    expect(result.stdout).toContain('list-project-photo-measurements');
  }, 25_000);

  it('keeps its browser tab alive while the durable look job is queued or running', async () => {
    const evaluate = vi.fn().mockResolvedValueOnce({ status: 'queued' }).mockResolvedValueOnce({ status: 'running' })
      .mockResolvedValueOnce({ status: 'succeeded', items: [{ status: 'succeeded' }, { status: 'skipped' }] });
    await waitForProjectLookJob({ evaluate } as unknown as Page, lookRequest, wait());
    expect(evaluate).toHaveBeenCalledTimes(3);
  });

  it.each(['paused', 'interrupted', 'failed', 'cancelled', 'succeeded'])('returns exit code 2 for %s without a prepared result', async status => {
    const evaluate = vi.fn().mockResolvedValue({ status, items: [{ status: 'skipped' }] });
    await expect(waitForProjectLookJob({ evaluate } as unknown as Page, lookRequest, wait())).rejects.toMatchObject({
      exitCode: 2, message: expect.stringContaining(status === 'succeeded' ? 'without any prepared results' : status),
    });
  });

  it.each(['queued', 'unresponsive'])('bounds the wait when the job is %s', async status => {
    const evaluate = status === 'queued' ? vi.fn().mockResolvedValue({ status }) : vi.fn(() => new Promise(() => {}));
    await expect(waitForProjectLookJob({ evaluate } as unknown as Page, lookRequest, { ...wait(), timeoutSeconds: 0.02 }))
      .rejects.toMatchObject({ exitCode: 124, message: expect.stringContaining('still in Jobs') });
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('stops an in-flight status read on Ctrl+C without sending a job command', async () => {
    const interrupt = new AbortController();
    const evaluate = vi.fn(() => new Promise(() => {}));
    const waiting = waitForProjectLookJob({ evaluate } as unknown as Page, lookRequest, { ...wait(), signal: interrupt.signal });
    interrupt.abort();
    await expect(waiting).rejects.toMatchObject({ exitCode: 130, message: expect.stringContaining('did not pause or cancel') });
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('keeps existing commands on their receipt-only success path', async () => {
    const output = await mkdtemp(join(tmpdir(), 'project-cli-existing-'));
    const evaluate = vi.fn().mockResolvedValue({ projectId: 'p', job: { id: 'job', status: 'failed' } });
    const page = { evaluate, waitForFunction: vi.fn(), off: vi.fn() } as unknown as Page;
    const input = { command: 'get-project-batch-status', payload: lookRequest };
    try {
      await expect(runProjectCliWithReceipt(page, input, output, wait(), vi.fn())).resolves.toBeUndefined();
      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(JSON.parse(await readFile(join(output, 'receipt.json'), 'utf8')).result.job.status).toBe('failed');
    } finally { await rm(output, { recursive: true, force: true }); }
  });

  it('returns exit code 3 for a refused look before printing a job receipt', async () => {
    const output = await mkdtemp(join(tmpdir(), 'project-cli-refused-'));
    const evaluate = vi.fn().mockResolvedValue({ lookRefusal: 'No readable photos.' });
    const page = { evaluate, waitForFunction: vi.fn(), off: vi.fn() } as unknown as Page;
    const print = vi.fn();
    try {
      await expect(runProjectCliWithReceipt(page, { command: 'run-project-look', payload: { projectId: 'p', methodId: 'm' } },
        output, wait(), print)).rejects.toMatchObject({ exitCode: 3, message: 'No readable photos.' });
      expect(print).not.toHaveBeenCalled();
      await expect(readFile(join(output, 'receipt.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { await rm(output, { recursive: true, force: true }); }
  });

  it('admits project operations and refuses general browser or editor authority', async () => {
    await expect(prepareProjectCliCommand({ command: 'create-project', payload: { name: 'Shoot' } })).resolves.toMatchObject({ command: 'create-project', name: 'Shoot' });
    await expect(prepareProjectCliCommand({ command: 'run-editor-command', payload: { id: 'anything' } })).rejects.toThrow(/only closed project commands/);
    await expect(prepareProjectCliCommand({ command: 'evaluate', payload: { script: 'anything' } })).rejects.toThrow(/Unsupported/);
  });
  it('refuses malformed path inputs before filesystem reads', async () => {
    await expect(prepareProjectCliCommand({ command: 'add-photos-to-project', payload: { projectId: 'p', paths: [] } })).rejects.toThrow(/paths/);
    await expect(prepareProjectCliCommand({ command: 'add-photos-to-project', payload: { projectId: 'p', paths: ['/not/read'], storage: 'remote' } })).rejects.toThrow(/storage/);
  });
});

describe('project CLI download receipts', () => {
  it('waits for asynchronous downloads and refuses overwriting existing files', async () => {
    const output = await mkdtemp(join(tmpdir(), 'pmagent-export-test-'));
    let receive: ((download: Download) => void) | null = null;
    const download = { suggestedFilename: () => 'Pick_1.jpg', saveAs: async (path: string) => writeFile(path, 'jpeg-bytes') } as unknown as Download;
    const page = {
      waitForFunction: async () => {},
      on: (_event: string, listener: (download: Download) => void) => { receive = listener; },
      off: () => { receive = null; },
      evaluate: async () => {
        setTimeout(() => receive?.(download), 0);
        return { projectId: 'p', files: [{ documentId: 'd', fileName: 'Pick_1.jpg', status: 'download-requested' }], failed: [] };
      },
    } as unknown as Page;
    const command = { command: 'export-documents', payload: { projectId: 'p', documentIds: ['d'], preset: { format: 'jpeg', longEdge: 2000 } } };
    try {
      const result = await runProjectCliCommand(page, command, output);
      expect(result.filesWritten).toEqual([join(output, 'Pick_1.jpg')]);
      expect(await readFile(result.filesWritten[0], 'utf8')).toBe('jpeg-bytes');
      await expect(runProjectCliCommand(page, command, output)).rejects.toThrow(/EEXIST/);
      expect(await readFile(result.filesWritten[0], 'utf8')).toBe('jpeg-bytes');
    } finally { await rm(output, { recursive: true, force: true }); }
  });
});
