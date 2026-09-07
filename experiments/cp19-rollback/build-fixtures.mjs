import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.env.CP19_ARTIFACTS ?? '/private/tmp/cp19-rollback-artifacts';
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: 'inherit' });

// The candidate defaults to the tree this script runs in, so the matrix always
// qualifies the build under review rather than a revision frozen into a script.
// The rollback target stays the documented compatible build (ADR 0083's v5
// floor); it is a fixed fact about which release a rollback may land on.
const rootSha = git(['rev-parse', 'HEAD'], root);
const candidateSha = git(['rev-parse', process.env.CP19_CANDIDATE_SHA ?? 'HEAD'], root);
const rollbackSha = git(['rev-parse', process.env.CP19_ROLLBACK_SHA ?? '24a74ead'], root);
// Historical fixture worktrees, reused when they already sit on the wanted revision.
const known = { candidate: '/private/tmp/cp19-rollback-candidate', rollback: '/private/tmp/cp19-rollback-compatible' };

function sourceFor(name, sha) {
  // The running tree is already a clean checkout of its own HEAD.
  if (sha === rootSha && !git(['status', '--porcelain'], root)) return root;
  for (const path of [known[name], `/private/tmp/cp19-rollback-src-${sha.slice(0, 8)}`]) {
    if (!existsSync(path)) continue;
    if (git(['rev-parse', 'HEAD'], path) === sha && !git(['status', '--porcelain'], path)) return path;
  }
  const created = `/private/tmp/cp19-rollback-src-${sha.slice(0, 8)}`;
  if (existsSync(created)) throw new Error(`Fixture source exists but is not clean at ${sha}: ${created}`);
  run('git', ['worktree', 'add', '--detach', created, sha], root);
  run('cp', ['-Rc', resolve(root, 'node_modules'), resolve(created, 'node_modules')], root);
  return created;
}

mkdirSync(output, { recursive: true });
const manifest = {};
for (const [name, sha] of [['candidate', candidateSha], ['rollback', rollbackSha]]) {
  const source = sourceFor(name, sha);
  const app = resolve(output, name, 'app');
  const probe = resolve(output, name, 'probe');
  if (process.env.CP19_SKIP_APP_BUILD !== '1') {
    const dist = resolve(output, name, 'dist');
    // Never build into a worktree's own `dist`: the running tree is one of these
    // sources, and its `dist` belongs to whoever else is testing it.
    execFileSync('npm', ['run', 'build'], { cwd: source, stdio: 'inherit', env: { ...process.env, GIMPSHOP_BUILD_OUT_DIR: dist } });
    mkdirSync(dirname(app), { recursive: true });
    rmSync(app, { recursive: true, force: true });
    run('cp', ['-R', dist, app], root);
  }
  await build({ configFile: false, root: source, resolve: { alias: { '@': resolve(source, 'src') } },
    build: { outDir: probe, emptyOutDir: true, target: 'es2022',
      lib: { entry: resolve(root, 'experiments/cp19-rollback/fixtureProbe.ts'), formats: ['es'], fileName: () => 'probe.js' } },
  });
  // The candidate's own new context writers do not exist at the rollback
  // revision, so their entry is built for the candidate alone.
  if (name === 'candidate') {
    await build({ configFile: false, root: source, resolve: { alias: { '@': resolve(source, 'src') } },
      build: { outDir: probe, emptyOutDir: false, target: 'es2022',
        lib: { entry: resolve(root, 'experiments/cp19-rollback/candidateProbe.ts'), formats: ['es'], fileName: () => 'candidate.js' } },
    });
  }
  manifest[name] = { sha, source, app, probe };
}
writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
