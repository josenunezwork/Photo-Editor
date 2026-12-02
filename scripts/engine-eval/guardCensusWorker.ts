/** Run the local measured-removal and donor census on resolved real replay crops. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import type { PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

interface WorkerProbeRow {
  readonly id: string;
  readonly method?: 'measured' | 'donor';
  readonly route: string;
  readonly counts: Record<string, number>;
  readonly predicates: Record<string, { evaluated: number; fired: number }>;
}

export function replayWorkerInput(id: string, working: Raster, atlas: PartAtlas) {
  const matte = adaptResolveMatteForRunner()({ part: 'planted-mark' }, undefined, atlas, 'working');
  if (!matte.reliable || !matte.roi.width || !matte.roi.height || !matte.alpha.some(Boolean)) return null;
  const { roi } = matte;
  const x = Math.max(0, roi.x - 48), y = Math.max(0, roi.y - 48);
  const width = Math.min(working.width, roi.x + roi.width + 48) - x;
  const height = Math.min(working.height, roi.y + roi.height + 48) - y;
  const crop = { x, y, width, height };
  const { width: workingWidth, height: workingHeight } = working;
  const size = { width: workingWidth, height: workingHeight };
  const full = new Uint8Array(workingWidth * workingHeight);
  for (let row = 0; row < roi.height; row++) {
    full.set(matte.alpha.subarray(row * roi.width, (row + 1) * roi.width), (roi.y + row) * workingWidth + roi.x);
  }
  const projected = projectWriteScope(full, size, size, crop);
  const permission = matte.writeScope?.('working', crop, size);
  if (permission) for (let i = 0; i < projected.length; i++) projected[i] = Math.min(projected[i]!, permission[i]!);
  return {
    id, width, height, data: Buffer.from(sliceDestinationRoi(working, crop)).toString('base64'),
    alpha: Buffer.from(projected).toString('base64'),
  };
}

export function censusWorkerRows(inputs?: readonly NonNullable<ReturnType<typeof replayWorkerInput>>[]): WorkerProbeRow[] {
  const workerScript = fileURLToPath(new URL('./neighbour_attack_harness.py', import.meta.url));
  const args = inputs ? ['--replay-stdin'] : ['--only-reviews', '--json'];
  const worker = spawnSync(resolveIsolatedPython(), ['-I', workerScript, ...args], {
    input: inputs ? JSON.stringify(inputs) : undefined, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
  });
  if (worker.error || (worker.status !== 0 && worker.status !== 1) || !worker.stdout.trim()) {
    throw new Error('Python worker census did not return a receipt.', { cause: worker.error ?? worker.stderr });
  }
  return JSON.parse(worker.stdout) as WorkerProbeRow[];
}
