import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyLayerBlend } from '@/lib/automation/generalImage/layerProgramRunner';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { padPixelRect } from '@/lib/automation/generalImage/nativeRoiExecution';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { alphaBoundingBox } from '@/lib/marketplace/layout';

const catalogueDirectory = fileURLToPath(new URL('.', import.meta.url));
const hardwareProgram = `
import json, sys
import numpy as np
sys.path.insert(0, sys.argv[1])
from hardwareInventoryGuard import repair_hardware_inventory

w, h = map(int, sys.argv[2:4])
ink = tuple(map(float, sys.argv[4:7]))
opacity = float(sys.argv[7])
raw = sys.stdin.buffer.read()
count = w * h
if len(raw) != count * 9:
    raise ValueError("Hardware audit input dimensions differ.")
source = np.frombuffer(raw, np.uint8, count * 4).reshape(h, w, 4)
draft = np.frombuffer(raw, np.uint8, count * 4, count * 4).reshape(h, w, 4)
mask = np.frombuffer(raw, np.uint8, count, count * 8).reshape(h, w) == 255
result, before, after = repair_hardware_inventory(
    source, draft, mask, ink_rgb=ink, cohort_opacity=opacity, overlay_mask=mask,
)
sys.stdout.buffer.write(json.dumps({
    "admitted": after.admitted, "reached": before.stats["reached"],
    "triggered": before.stats["triggered"], "adversarialRejected": after.stats["adversarialRejected"],
}).encode() + b"\\n")
if after.admitted:
    sys.stdout.buffer.write(result.tobytes())
`;

interface HardwareReceipt {
  readonly admitted: boolean;
  readonly reached: number;
  readonly triggered: number;
  readonly adversarialRejected: number;
}

async function auditInventory(source: Raster, draft: Raster, mask: Uint8Array, ink: CohortInk, signal?: AbortSignal) {
  const input = Buffer.concat([source.data, draft.data, mask]);
  return new Promise<{ receipt: HardwareReceipt; data: Buffer | null }>((resolve, reject) => {
    const child = spawn('python3', ['-I', '-B', '-c', hardwareProgram, catalogueDirectory,
      String(source.width), String(source.height), ...ink.rgb.map(String), String(ink.opacity)], {
      signal, timeout: 30_000,
      env: { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    let stored = 0;
    let failure: Error | undefined;
    child.stdout.on('data', (chunk: Buffer) => {
      stored += chunk.length;
      if (stored <= draft.data.length + 512) chunks.push(chunk);
      else child.kill();
    });
    child.stdin.on('error', error => { failure ??= error; child.kill(); });
    child.on('error', error => { failure ??= error; });
    child.on('close', code => {
      if (failure || code !== 0) { reject(new Error('The local hardware check did not complete.', { cause: failure })); return; }
      const output = Buffer.concat(chunks);
      const newline = output.indexOf(10);
      try {
        if (newline <= 0 || newline > 512) throw new Error('Invalid hardware check receipt.');
        const receipt = JSON.parse(output.subarray(0, newline).toString()) as HardwareReceipt;
        const data = output.subarray(newline + 1);
        if (receipt.reached !== 1 || typeof receipt.admitted !== 'boolean' || data.length !== (receipt.admitted ? draft.data.length : 0)) {
          throw new Error('Invalid hardware check result.');
        }
        resolve({ receipt, data: receipt.admitted ? data : null });
      } catch (error) { reject(error); }
    });
    child.stdin.end(input);
  });
}

/** Finish an admitted cohort fill on its own grid. Refuse publication if the final inventory fails. */
export async function finishCohortFill(
  source: Raster, draft: Raster, permission: Uint8Array, ink: CohortInk,
  protectedPixels?: Uint8Array, signal?: AbortSignal,
) {
  if (permission.length !== source.width * source.height || protectedPixels && protectedPixels.length !== permission.length
    || source.width !== draft.width || source.height !== draft.height) throw new Error('Cohort fill grids differ.');
  const writable = permission.map((value, i) => value === 255 && !protectedPixels?.[i] ? 255 : 0);
  const bounds = alphaBoundingBox(writable, source);
  if (!bounds) return { raster: draft, hardware: null, ghost: null };
  const ghost = suppressCatalogueInkGhosts(source, draft, writable, ink, protectedPixels);
  const roi = padPixelRect(bounds, source, 96);
  if (roi.width * roi.height > 1_500_000) return { raster: null, hardware: null, ghost: ghost.stats };
  const local = { width: roi.width, height: roi.height };
  const observed = { ...local, data: sliceDestinationRoi(source, roi) };
  const candidate = { ...local, data: sliceDestinationRoi(ghost.raster, roi) };
  const mask = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * source.width + roi.x;
    mask.set(writable.subarray(start, start + roi.width), y * roi.width);
  }
  const blended = applyLayerBlend(observed, candidate, { x: 0, y: 0, ...local }, mask, { poissonSeam: true });
  const inventory = await auditInventory(observed, blended, mask, ink, signal);
  if (!inventory.data) return { raster: null, hardware: inventory.receipt, ghost: ghost.stats };
  const data = ghost.raster.data.slice();
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const p = y * roi.width + x, i = p * 4;
      const target = ((roi.y + y) * source.width + roi.x + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        if (inventory.data[i + channel] !== candidate.data[i + channel] && (!mask[p] || channel === 3)) {
          throw new Error('Cohort finishing exceeded the authorized write scope.');
        }
      }
      data.set(inventory.data.subarray(i, i + 4), target);
    }
  }
  return { raster: { ...draft, data }, hardware: inventory.receipt, ghost: ghost.stats };
}
