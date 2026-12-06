import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { runMethodAuthoringCli } from './methodAuthoringCli';

it('requires visible sample sharing and the matching cap before any provider dispatch', async () => {
  const dispatch = vi.fn();
  await expect(runMethodAuthoringCli([], {}, { recipient: 'openai', model: 'test', reserveMicros: 500000, dispatch })).rejects.toThrow(/share-samples/);
  expect(dispatch).not.toHaveBeenCalled();
});

describe('durable authoring CLI', () => {
  it('records uncertain work before a restart and refuses duplicate output or an automatic retry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'method-author-cli-'));
    try {
      const digest = 'a'.repeat(64);
      const png = Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');
      const admission = { runId: 'cli-test', request: 'Inspect product size', references: '', recipient: 'openai', capMicros: 2000000, expiresAt: Date.now() + 1000000,
        samples: [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample', width: 1, height: 1, dataUrl: `data:image/png;base64,${png}` })),
        catalog: { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source', revision: 'v1', digest }], checks: [{ metric: 'output-size', revision: 'v1', digest }], requiredChecks: ['output-size'], recipeSteps: [{ type: 'fit-to-window' }], limits: { steps: 8, pixels: 1000000, bytes: 4000000, memoryBytes: 8000000, checks: 8, milliseconds: 120000 } } };
      const input = join(root, 'admission.json'), out = join(root, 'result');
      await writeFile(input, JSON.stringify(admission));
      const args = ['--admission', input, '--out', out, '--share-samples', '--cap-micros', '2000000'];
      const dispatch = vi.fn(async () => {
        expect(JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8')).calls[0].status).toBe('reserved');
        throw new Error('uncertain network');
      });
      const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 500000, dispatch };
      await expect(runMethodAuthoringCli(args, {}, author)).rejects.toThrow('uncertain network');
      const ledger = JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8'));
      expect(ledger).toMatchObject({ halted: true, calls: [{ chargedMicros: 500000, status: 'uncertain' }] });
      await expect(runMethodAuthoringCli(args, {}, author)).rejects.toThrow();
      await expect(runMethodAuthoringCli([...args, '--resume'], {}, author)).rejects.toThrow(/call cap/);
      expect(dispatch).toHaveBeenCalledOnce();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('authoring CLI recipients', () => {
  const digest = 'a'.repeat(64);
  const png = Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');
  const admission = (recipient: string) => ({ runId: 'cli-recipient', request: 'Inspect product size', references: '', recipient, capMicros: 2000000, expiresAt: Date.now() + 1000000,
    samples: [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample', width: 1, height: 1, dataUrl: `data:image/png;base64,${png}` })),
    catalog: { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source', revision: 'v1', digest }], checks: [{ metric: 'output-size', revision: 'v1', digest }], requiredChecks: ['output-size'], recipeSteps: [{ type: 'fit-to-window' }], limits: { steps: 8, pixels: 1000000, bytes: 4000000, memoryBytes: 8000000, checks: 8, milliseconds: 120000 } } });
  async function run(recipient: string, author: Parameters<typeof runMethodAuthoringCli>[2], environment: { OPENAI_API_KEY?: string } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'method-author-cli-'));
    try {
      const input = join(root, 'admission.json'), out = join(root, 'result');
      await writeFile(input, JSON.stringify(admission(recipient)));
      await runMethodAuthoringCli(['--admission', input, '--out', out, '--share-samples', '--cap-micros', '2000000'], environment, author);
      return JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8')) as { calls: Array<Record<string, unknown>> };
    } finally { await rm(root, { recursive: true, force: true }); }
  }

  it('keeps OpenAI as the only default transport', async () => {
    await expect(run('agy-cli', undefined, { OPENAI_API_KEY: 'test' })).rejects.toThrow(/only the OpenAI authoring transport/);
    await expect(run('codex-cli', undefined, { OPENAI_API_KEY: 'test' })).rejects.toThrow(/only the OpenAI authoring transport/);
  });

  it('refuses an injected transport whose recipient differs from the admission before any dispatch', async () => {
    const dispatch = vi.fn();
    await expect(run('openai', { recipient: 'agy-cli', model: 'test', reserveMicros: 1000, dispatch })).rejects.toThrow(/different recipient/);
    await expect(run('agy-cli', { recipient: 'openai', model: 'test', reserveMicros: 500000, dispatch })).rejects.toThrow(/different recipient/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('dispatches once through an injected transport for the admitted recipient', async () => {
    const dispatch = vi.fn(async () => ({ method: null, actualMicros: 0 }));
    await expect(run('agy-cli', { recipient: 'agy-cli', model: 'test', reserveMicros: 1000, dispatch })).rejects.toThrow(/Invalid authored recipe method/);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

