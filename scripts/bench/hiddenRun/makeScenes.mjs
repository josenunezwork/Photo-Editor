// Hand-run (in no gate): node scripts/bench/hiddenRun/makeScenes.mjs <new-directory>
// Generates 3,600 synthetic scenes (15 scenes x 3 backdrops x 80 scales 1.000..2.975 step 0.025)
// using drawScene and saveJpeg from scripts/laneCheck/photoScenes.mjs.
// Refuses any existing directory and any path containing holdout or heldout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { BACKDROPS, drawScene, REFUSED, saveJpeg, SCENE_NAMES } from '../../laneCheck/photoScenes.mjs';

export const SCALE_COUNT = 80;
export const SCALE_START = 1.0;
export const SCALE_STEP = 0.025;

/** Refuses any raw or resolved path naming a held-out folder. */
export function refuseHeldoutPath(targetPath) {
  const resolved = path.resolve(targetPath);
  if (REFUSED.test(targetPath) || REFUSED.test(resolved)) {
    throw new Error(`makeScenes.mjs: refusing held-out path "${targetPath}"`);
  }
  return resolved;
}

/** Deterministic list of all 3,600 scene specs: 15 scenes x 3 backdrops x 80 scales (1.000..2.975). */
export function buildSceneSpecs() {
  const backdrops = Object.keys(BACKDROPS);
  const specs = [];
  let index = 0;
  for (let s = 0; s < SCALE_COUNT; s += 1) {
    const scale = Math.round((SCALE_START + s * SCALE_STEP) * 1000) / 1000;
    const scaleTag = String(Math.round(scale * 1000)).padStart(4, '0');
    for (const scene of SCENE_NAMES) {
      const slug = scene.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
      for (const backdrop of backdrops) {
        index += 1;
        const fileName = `${String(index).padStart(4, '0')}-${slug}-${backdrop}-s${scaleTag}.jpg`;
        specs.push({ index, scene, backdrop, scale, fileName });
      }
    }
  }
  return specs;
}

/** Writes the requested slice of synthetic scene JPEGs into a newly created directory. */
export async function generateHiddenRunScenes(targetDir, options = {}) {
  const outDir = refuseHeldoutPath(targetDir);
  if (fs.existsSync(outDir)) {
    throw new Error(`makeScenes.mjs: directory already exists: ${outDir}`);
  }
  const parent = path.dirname(outDir);
  fs.mkdirSync(parent, { recursive: true });
  // mkdirSync without recursive fails atomically with EEXIST if another process creates outDir first.
  fs.mkdirSync(outDir);

  const allSpecs = buildSceneSpecs();
  const limit = options.limit !== undefined ? Math.min(allSpecs.length, Math.max(1, options.limit)) : allSpecs.length;
  const specs = allSpecs.slice(0, limit);
  const workerCount = Math.max(1, Math.min(options.workers ?? Math.min(os.availableParallelism(), 8), specs.length));

  if (workerCount === 1) {
    for (const spec of specs) {
      const im = drawScene(spec.scene, spec.backdrop, spec.scale);
      saveJpeg(path.join(outDir, spec.fileName), im);
    }
    return { outDir, count: specs.length };
  }

  const buckets = Array.from({ length: workerCount }, () => []);
  specs.forEach((spec, i) => { buckets[i % workerCount].push(spec); });
  let done = 0;
  const started = Date.now();

  await Promise.all(buckets.map((bucket) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { outDir, bucket } });
    worker.on('message', (msg) => {
      if (msg?.done) {
        done += msg.done;
        if (!options.quiet && (done % 180 === 0 || done === specs.length)) {
          const sec = ((Date.now() - started) / 1000).toFixed(1);
          console.log(`makeScenes: ${done}/${specs.length} (${sec}s)`);
        }
      }
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error(`makeScenes worker exited with code ${code}`));
      else resolve();
    });
  })));

  return { outDir, count: specs.length };
}

if (!isMainThread && workerData?.bucket) {
  const { outDir, bucket } = workerData;
  let batch = 0;
  for (const spec of bucket) {
    const im = drawScene(spec.scene, spec.backdrop, spec.scale);
    saveJpeg(path.join(outDir, spec.fileName), im);
    batch += 1;
    if (batch === 15) {
      parentPort.postMessage({ done: batch });
      batch = 0;
    }
  }
  if (batch > 0) parentPort.postMessage({ done: batch });
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let targetDir = null;
  let limit;
  let workers;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--limit') {
      limit = Number(args[++i]);
      if (!Number.isSafeInteger(limit) || limit < 1) {
        console.error('makeScenes.mjs: --limit requires a positive integer');
        process.exit(2);
      }
    } else if (arg === '--workers') {
      workers = Number(args[++i]);
      if (!Number.isSafeInteger(workers) || workers < 1) {
        console.error('makeScenes.mjs: --workers requires a positive integer');
        process.exit(2);
      }
    } else if (arg.startsWith('-')) {
      console.error(`makeScenes.mjs: unknown option "${arg}"`);
      process.exit(2);
    } else if (!targetDir) {
      targetDir = arg;
    } else {
      console.error(`makeScenes.mjs: unexpected argument "${arg}"`);
      process.exit(2);
    }
  }
  if (!targetDir) {
    console.error('Usage: node scripts/bench/hiddenRun/makeScenes.mjs <new-directory>');
    process.exit(2);
  }
  try {
    const started = Date.now();
    const { outDir, count } = await generateHiddenRunScenes(targetDir, { limit, workers });
    const sec = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`wrote ${count} scenes to ${outDir} in ${sec}s`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
