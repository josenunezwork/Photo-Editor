import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const arm = process.env.ROLE_REPLAY_ARM;
if (arm !== 'baseline' && arm !== 'strict' && arm !== 'revised') throw new Error('Choose a replay arm.');
const originalStrictCommit = '663828de97b2d6d6edb9c577aa5a7c2f0e8dee1e';
const strictPaths = ['catalogueLayerRunner.ts', 'projectMethodSynthesis.ts', 'roleProgramTypes.ts']
  .map(name => 'src/lib/automation/generalImage/' + name);
function controlSources(): Map<string, string> {
  const directory = mkdtempSync(resolve('.tmp/g2learnq/control-index-'));
  const env = { ...process.env, GIT_INDEX_FILE: resolve(directory, 'index') };
  try {
    execFileSync('git', ['read-tree', 'HEAD'], { env });
    const patch = execFileSync('git', ['diff', '--binary', originalStrictCommit + '^', originalStrictCommit, '--', ...strictPaths]);
    execFileSync('git', ['apply', '--cached', '--reverse'], { env, input: patch });
    return new Map(strictPaths.map(path => [
      resolve(path), execFileSync('git', ['show', ':' + path], { env, encoding: 'utf8' }),
    ]));
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const baseline = arm === 'baseline' ? controlSources() : new Map<string, string>();

export default defineConfig({
  cacheDir: resolve('.tmp/g2learnq/vite-cache', arm),
  resolve: { alias: { '@': resolve('src') } },
  plugins: [{
    name: 'replay-without-strict-subject-admission',
    enforce: 'pre',
    load(id) {
      const path = id.split('?')[0]!;
      if (!baseline.has(path)) return null;
      console.log('Reversed strict patch on current source: ' + path.split('/').at(-1));
      return baseline.get(path);
    },
  }],
  test: {
    include: ['.tmp/g2learnq/replay.test.ts'],
    exclude: [],
    environment: 'node',
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 360_000,
  },
});
