import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { repo } from './source';

const work = process.env.FEATURE_PROJECT_WORK, approval = process.env.FEATURE_PROJECT_APPROVAL, digest = process.env.FEATURE_PROJECT_DIGEST;
describe.skipIf(!work || !approval || !digest)('working-set cancellation ownership', () => {
  it('turns terminal SIGINT into checked cancellation and closes every owned profile/server after the first file', async () => {
    const temporary = await realpath(tmpdir()), root = await mkdtemp(join(temporary, 'working-set-cancel-test-'));
    const profiles = async () => (await readdir(temporary)).filter(n => n.startsWith('feature-working-set-')).sort();
    const caches = async () => (await readdir(join(repo, 'scripts/featureProjects/workingSet/.cache')).catch(() => [])).sort();
    const beforeProfiles = await profiles(), beforeCaches = await caches();
    const child = spawn('npm', ['run', 'studio:working-files', '--', 'prepare', '--work', work!,
      '--approval', approval!, '--digest', digest!, '--select', 'C01:landscape,C08:square', '--out', join(root, 'partial')],
    { cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR } });
    let stopped = false, output = '';
    child.stdout.on('data', bytes => { output += String(bytes); });
    child.stderr.on('data', bytes => {
      output += String(bytes);
      if (!stopped && output.includes('"target":"C01:landscape"')) { stopped = true; process.kill(-child.pid!, 'SIGINT'); }
    });
    try {
      const code = await new Promise<number | null>((done, reject) => { child.once('error', reject); child.once('close', done); });
      expect(stopped, output).toBe(true); expect(code).toBe(130); expect(output).toContain('interrupted');
      const files = await readdir(join(root, 'partial'));
      expect(files).toContain('HOLD.json'); expect(files).not.toContain('PREPARED.json');
      expect(await profiles()).toEqual(beforeProfiles); expect(await caches()).toEqual(beforeCaches);
    } finally { if (child.exitCode === null) process.kill(-child.pid!, 'SIGTERM'); await rm(root, { recursive: true, force: true }); }
  }, 90000);
});
