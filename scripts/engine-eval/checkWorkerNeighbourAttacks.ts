/** Run the shared matrix against the offline Python worker with npm run engine:guards -- worker. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { matrixRecipes } from './neighbourAttackCases';

const python = resolveIsolatedPython();
const script = fileURLToPath(new URL('./neighbour_attack_harness.py', import.meta.url));
const result = spawnSync(python, ['-I', script, ...process.argv.slice(2)], {
  input: JSON.stringify(matrixRecipes), stdio: ['pipe', 'inherit', 'inherit'],
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
