import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const arm = process.env.ROLE_REPLAY_ARM;
if (arm !== 'baseline' && arm !== 'strict' && arm !== 'revised') throw new Error('Choose a replay arm.');
const originalStrictCommit = '663828de97b2d6d6edb9c577aa5a7c2f0e8dee1e';
const strictPaths = ['catalogueLayerRunner.ts', 'projectMethodSynthesis.ts', 'roleProgramTypes.ts']
  .map(name => 'src/lib/automation/generalImage/' + name);
const gitShow = (revision: string, path: string) =>
  execFileSync('git', ['show', `${revision}:${path}`], { encoding: 'utf8' });

const baseline = new Map(arm === 'baseline' ? strictPaths.map(path => {
  if (gitShow('HEAD', path) !== gitShow(originalStrictCommit, path)) {
    throw new Error(`Merged main or another commit changed a strict-check file: ${path}`);
  }
  return [resolve(path), gitShow(originalStrictCommit + '^', path)] as const;
}) : []);

export default defineConfig({
  cacheDir: resolve('.tmp/g2learnq/vite-cache', arm),
  resolve: { alias: { '@': resolve('src') } },
  plugins: [{
    name: 'replay-without-strict-subject-admission',
    enforce: 'pre',
    load(id) {
      const path = id.split('?')[0]!;
      if (!baseline.has(path)) return null;
      console.log('Baseline source from ' + originalStrictCommit.slice(0, 9) + '^: ' + path.split('/').at(-1));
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
