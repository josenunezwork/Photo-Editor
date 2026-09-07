import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.env.CP19_ARTIFACTS ?? '/private/tmp/cp19-rollback-artifacts';
const candidateRoot = '/private/tmp/cp19-rollback-candidate';
const candidateSha = '389e96d8';
const rollbackRoot = '/private/tmp/cp19-rollback-compatible';
const rollbackSha = '24a74ead';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: 'inherit' });
for (const [source, revision] of [[candidateRoot, candidateSha], [rollbackRoot, rollbackSha]]) {
  if (!existsSync(source)) {
    run('git', ['worktree', 'add', '--detach', source, revision], root);
    run('cp', ['-Rc', resolve(root, 'node_modules'), resolve(source, 'node_modules')], root);
  }
  const actual = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  const expected = execFileSync('git', ['rev-parse', revision], { cwd: root, encoding: 'utf8' }).trim();
  if (actual !== expected || execFileSync('git', ['status', '--porcelain'], { cwd: source, encoding: 'utf8' }).trim()) {
    throw new Error(`Fixture source must be clean at ${revision}: ${source}`);
  }
}
mkdirSync(output, { recursive: true });
const manifest = {};
for (const [name, source] of [['candidate', candidateRoot], ['rollback', rollbackRoot]]) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  const app = resolve(output, name, 'app');
  const probe = resolve(output, name, 'probe');
  if (process.env.CP19_SKIP_APP_BUILD !== '1') {
    run('npm', ['run', 'build'], source);
    mkdirSync(dirname(app), { recursive: true });
    rmSync(app, { recursive: true, force: true });
    run('cp', ['-R', resolve(source, 'dist'), app], root);
  }
  await build({ configFile: false, root: source, resolve: { alias: { '@': resolve(source, 'src') } },
    build: { outDir: probe, emptyOutDir: true, target: 'es2022',
      lib: { entry: resolve(root, 'experiments/cp19-rollback/fixtureProbe.ts'), formats: ['es'], fileName: () => 'probe.js' } },
  });
  manifest[name] = { sha, source, app, probe };
}
writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
