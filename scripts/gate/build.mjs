// @ts-check
// The gate's production build: `vite build` alone, because the gate's typecheck and typecheck:scripts steps already
// cover everything the package `build` script's `tsc -b` (tsconfig.json: src + vite.config.ts) checks. A build whose
// inputs did not move while it ran is stamped so the post-gate pin refresh can reuse its dist.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_STAMP, buildEnvironment, buildInputDigest, writeBuildStamp } from './buildStamp.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
rmSync(resolve(root, BUILD_STAMP), { force: true });
const before = buildInputDigest(root);
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(npx, ['vite', 'build'], { cwd: root, stdio: 'inherit', env: process.env });
const status = result.status ?? 1;
if (status === 0) {
  const after = buildInputDigest(root);
  const env = buildEnvironment(process.env);
  if (after === before) writeBuildStamp(root, { inputs: after, dist: env.GIMPSHOP_BUILD_OUT_DIR, env });
  else console.log('build inputs changed during the build; the dist is not stamped for reuse');
}
process.exitCode = status;
