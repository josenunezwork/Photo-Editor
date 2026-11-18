import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Download, Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { prepareProjectCliCommand, runProjectCliCommand, waitForProjectLookJob } from './automation-project';

describe('closed project CLI adapter', () => {
  it('starts the documented npm entry point and prints its usage', () => {
    const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'automation:project', '--', '--help'], { encoding: 'utf8', timeout: 20_000, shell: process.platform === 'win32' });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: npm run automation:project --');
  }, 25_000);


  it('keeps its browser tab alive while the durable look job is queued or running', async () => {
    const evaluate = vi.fn().mockResolvedValueOnce('queued').mockResolvedValueOnce('running').mockResolvedValueOnce('succeeded');
    await waitForProjectLookJob({ evaluate } as unknown as Page, { projectId: 'p', jobId: 'job' });
    expect(evaluate).toHaveBeenCalledTimes(3);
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
