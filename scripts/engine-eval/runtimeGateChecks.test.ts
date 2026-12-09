import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listTouchedEngineEvalReceipts } from './runtimeGateChecks';

describe('listTouchedEngineEvalReceipts', () => {
  let repo = '';
  let head = '';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), 'runtime-gate-receipts-'));
    git('init', '-q');
    git('config', 'user.email', 'lane@example.invalid');
    git('config', 'user.name', 'lane');
    await mkdir(join(repo, 'scripts/engine-eval'), { recursive: true });
    await writeFile(join(repo, 'README'), 'base\n');
    git('add', 'README');
    git('commit', '-q', '-m', 'base');
    await writeFile(join(repo, 'scripts/engine-eval/receipt.json'), '{"verdict":"blocked"}\n');
    git('add', 'scripts/engine-eval/receipt.json');
    git('commit', '-q', '-m', 'receipt');
    head = git('rev-parse', 'HEAD');
  });

  afterAll(async () => {
    if (repo) await rm(repo, { recursive: true, force: true });
  });

  it('lists receipts of a resolvable --check-commit', async () => {
    expect(await listTouchedEngineEvalReceipts(repo, { baseRef: 'HEAD', checkCommit: head })).toEqual({
      files: ['scripts/engine-eval/receipt.json'],
    });
  });

  it('refuses a --check-commit that does not resolve instead of reading it as no receipts', async () => {
    const result = await listTouchedEngineEvalReceipts(repo, { baseRef: 'HEAD', checkCommit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' });
    expect(result).toEqual({ reason: expect.stringContaining('is not a commit in this repository') });
  });

  it('keeps reading an unresolvable baseRef as no receipts', async () => {
    expect(await listTouchedEngineEvalReceipts(repo, { baseRef: 'no-such-ref' })).toEqual({ files: [] });
  });
});
