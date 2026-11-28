import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModel';
import { parseSam31Response, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import type { WorkerSceneModelSegmenter } from '../generalImageWorker/sceneModelWorkerAdapter';

function promptKey(request: Sam31Request): string {
  const { width, height, sha256 } = request.source;
  return JSON.stringify([request.version, width, height, sha256, request.mode,
    request.mode === 'text' ? request.text : request.prompts]);
}

export async function rehearsalSamFixture(directory: string, id: string, native?: WorkerSceneModelSegmenter) {
  if (!/^[a-z][a-z0-9-]+$/.test(id)) throw new Error(`Invalid rehearsal case id: ${id}`);
  const path = join(directory, `${id}.json.gz`);
  const bytes = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' || !native) throw error;
    return null;
  });
  const records = new Map<string, Sam31Response>(bytes ? JSON.parse(gunzipSync(bytes).toString('utf8')) : []);
  let failure: Error | undefined;
  let added = 0;
  const segmenter: WorkerSceneModelSegmenter = {
    async segment(request, signal) {
      signal.throwIfAborted();
      const key = promptKey(request);
      const saved = records.get(key);
      if (saved) {
        if (!parseSam31Response(saved) || saved.sourceSha256 !== request.source.sha256
            || saved.width !== request.source.width || saved.height !== request.source.height || saved.mode !== request.mode) {
          failure = new Error(`Invalid SAM fixture record for ${id}: ${key}`);
          throw failure;
        }
        return { ...saved, requestId: request.requestId };
      }
      if (!native) {
        failure = new Error(`Missing SAM fixture response for ${id}: ${key}`);
        throw failure;
      }
      try {
        const response = await native.segment(request, signal);
        records.set(key, { ...response, requestId: 'fixture', elapsedMs: { encode: 0, decode: 0 } });
        added++;
        return response;
      } catch (error) {
        failure = new Error(`Local SAM inference failed for ${id}: ${key}`, { cause: error });
        throw failure;
      }
    },
  };
  return {
    segmenter,
    async finish() {
      // Grounding normally falls back when the worker fails. A replay must distinguish a recorded
      // empty detection from a missing or failed response instead of silently scoring that fallback.
      if (failure) throw failure;
      if (!added) return;
      await mkdir(directory, { recursive: true });
      await writeFile(`${path}.tmp`, gzipSync(JSON.stringify([...records])));
      await rename(`${path}.tmp`, path);
    },
  };
}

export function maskUnion(masks: readonly SceneRawSegmentMask[] | null, width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (const mask of masks ?? []) {
    if (mask.width !== width || mask.height !== height || mask.alpha.length !== alpha.length) {
      throw new Error('Scene tool returned a mask on the wrong grid.');
    }
    for (let i = 0; i < alpha.length; i++) alpha[i] = Math.max(alpha[i]!, mask.alpha[i]!);
  }
  return alpha;
}

export function measureSamMask(alpha: Uint8Array, ink: Raster, footprint: Raster) {
  const counts = { mask: 0, ink: 0, companion: 0, inkHit: 0, companionHit: 0, footprintHit: 0 };
  for (let i = 0; i < alpha.length; i++) {
    const marked = alpha[i]! >= 128;
    const onInk = ink.data[i * 4]! > 4;
    const onFootprint = footprint.data[i * 4]! > 4;
    counts.mask += Number(marked);
    counts.ink += Number(onInk);
    counts.companion += Number(onFootprint && !onInk);
    counts.inkHit += Number(marked && onInk);
    counts.companionHit += Number(marked && onFootprint && !onInk);
    counts.footprintHit += Number(marked && onFootprint);
  }
  return counts;
}

export const rehearsalSourceSha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
