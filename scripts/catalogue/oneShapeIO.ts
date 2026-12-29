import { join } from 'node:path';

import { encodeOutput } from '../marketplaceBatch/exportImage';
import { oneShapeAnswer } from '../run/answers';
import { photoDigests, withRunRecord } from '../run/record';
import { replaceOutput, type MadeFor } from '../run/replaced';
import { batchArtifact, batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, type BatchArtifact, type BatchJournal } from './batchJournal';
import { withContinuedBatch, type BatchContinueOptions } from './batchContinue';
import { PersistentPhotoWorker, superviseBatch, WorkerLosses } from './batchSupervisor';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
import { validatePolicy, type ConsistencyPolicy } from './consistency';
import { scanConsistencySources } from './consistencyIO';
import { hash } from './identity';
import { oneShape, type OneShapeResult } from './oneShape';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { directory, environmentError, message } from './storage';
import { withdrawPictures } from './withdrawPictures';

/** Raise when a change to the picture or the verdict makes earlier results stale. */
const ONE_SHAPE_VERSION = 'one-shape-v2';
const JPEG_QUALITY = 95;
/** What a "pass" stands for: other commands hold some of these photos for things this one does not look at. */
const CHECKED = 'Where the product is, its size and the backdrop. The margin is kept on the side the product fills first, so a wide product is not as high as a tall one. '
  + 'Not looked at: light, color, sharpness, logos or people.';

export interface OneShapeOptions {
  readonly policy: ConsistencyPolicy;
  readonly format: 'png' | 'jpeg';
  readonly concurrency: number;
  readonly continuing?: BatchContinueOptions;
}
export interface OneShapeWork { source: string; expectedHash: string; policy: ConsistencyPolicy; format: 'png' | 'jpeg' }
type Row = Omit<OneShapeResult, 'image'> & { readonly id: string; readonly output: string | null };

/** A photo keeps its number when others are added to the folder, so no finished picture is made again or overwritten. */
function photoIds(journal: BatchJournal<Row>, paths: readonly string[]): Map<string, string> {
  const ids = new Map([...journal.rows()].flatMap(row => row.result ? [[row.key, row.result.id] as const] : []));
  const used = new Set(ids.values());
  let next = 0;
  for (const path of paths) {
    if (ids.has(path)) continue;
    let id: string;
    do { id = String(next++).padStart(6, '0'); } while (used.has(id));
    ids.set(path, id);
    used.add(id);
  }
  return ids;
}

export async function oneShapePhoto(work: OneShapeWork): Promise<{ result: Omit<OneShapeResult, 'image'>; bytes: Uint8Array | null }> {
  const input = await batchRead(work.source);
  if (hash(input) !== work.expectedHash) throw new Error('The photo changed while the batch was running');
  const decoded = await decodeSourceSrgbOrRaw(input);
  if (!decoded.ok) throw new Error(decoded.reason);
  const { image, ...result } = oneShape(decoded.source, work.policy);
  return { result, bytes: image && encodeOutput(image.rgba, image.width, image.height, work.format, JPEG_QUALITY).bytes };
}

export async function oneShapeCatalogue(inputPath: string, outPath: string, { policy, format, concurrency, continuing = {} }: OneShapeOptions) {
  validatePolicy(policy, false);
  const input = await batchInput(inputPath);
  const { files, skipped } = await scanConsistencySources(input, undefined, 'webp');
  if (!files.length) throw new Error('No PNG, JPEG or WebP photos found in the input folder');
  const out = await batchOutputRoot(outPath, input);
  const settings = { '--width': policy.width, '--height': policy.height, '--margin': policy.margin, '--format': format };
  return withContinuedBatch<Row, { images: number; pass: number; look: number; held: number; skippedFiles: number; out: string; checked: string }>(
    out, { stage: 'catalogue-one-shape', input }, settings, continuing, async (journal, run) => withRunRecord(out, {
      tool: 'catalogue:one-shape', version: ONE_SHAPE_VERSION, kind: 'make', settings, details: ['manifest.json', 'triage.html'],
      photos: await photoDigests(files.map(({ path }) => ({ key: path, path: join(input, path) }))),
    }, async recorder => {
      const ids = photoIds(journal, files.map(file => file.path));
      await directory(join(out, 'images'));
      const losses = new WorkerLosses();
      const workers = Array.from({ length: Math.min(concurrency, files.length) }, () =>
        new PersistentPhotoWorker<OneShapeWork, Awaited<ReturnType<typeof oneShapePhoto>>>('one-shape', undefined, undefined, losses));
      try {
        const rows = await superviseBatch(files, concurrency, async ({ path, product }, _, slot) => {
          const source = join(input, path), sha256 = await batchRead(source).then(hash, () => null);
          const id = ids.get(path)!, name = `images/${id}.${format === 'png' ? 'png' : 'jpg'}`, worker = workers[slot]!, retriesBefore = worker.retryCount;
          const earlier = [...journal.rows()].find(row => row.key === path)?.outputs ?? [];
          const madeFor: MadeFor = (file, digest) => journal.maker(file, digest) ?? path;
          let reused = true;
          const receipt = await journal.run(path, sha256, batchDigest({ version: ONE_SHAPE_VERSION, policy, format, id }), 'one-shape', async () => {
            reused = false;
            const settled = async (outputs: BatchArtifact[]) => [...outputs, ...await withdrawPictures(out, madeFor, earlier, outputs.map(output => output.path), !outputs.length)];
            try {
              if (!sha256) throw new Error('The photo could not be read');
              const { result, bytes } = await worker.request({ source, expectedHash: sha256, policy, format }, path);
              if (bytes) await replaceOutput(out, name, bytes, madeFor);
              return { status: result.verdict === 'held' ? 'abstained' : 'completed', reason: result.reason,
                outputs: await settled(bytes ? [await batchArtifact(out, name)] : []), result: { ...result, id, output: bytes ? name : null } };
            } catch (error) {
              if (environmentError(error) || (error as Error | null)?.name === 'AbortError') throw error;
              return { status: 'failed', reason: message(error), outputs: await settled([]), result: null };
            }
          }, !continuing.fresh);
          run.record(path, { reused, retries: worker.retryCount - retriesBefore, failed: receipt.status === 'failed' ? receipt.reason : null });
          const { output = null, verdict = 'held', reason = 'The photo could not be used: ' + receipt.reason, id: _id, ...facts } = receipt.result ?? {};
          await recorder.photo({ key: path, sha256, answer: oneShapeAnswer(verdict, reason, receipt.status === 'failed'), ms: receipt.durationMs,
            outputs: output ? [{ path: output, sha256: receipt.outputs[0]!.sha256, width: policy.width, height: policy.height }] : [],
            earlier: receipt.outputs.filter(file => file.path !== output) });
          return { path, product, sourceSha256: sha256, output, outputSha256: output ? receipt.outputs[0]!.sha256 : null, verdict, reason, ...facts };
        });
        await batchJson(out, 'manifest.json', { schema: 'catalogue-one-shape-v1', policy, format, localOnly: true, providerRequests: 0, rows, skipped });
        const triage = rows.map((row): TriagePhoto => ({
          photo: row.path, before: join(input, row.path), after: row.output ? join(out, row.output) : undefined,
          status: row.verdict === 'pass' ? 'completed' : row.verdict === 'look' ? 'review' : 'abstained',
          stage: 'one-shape', action: row.output ? 'Placed in one shape, own backdrop kept' : 'Held',
          reasons: row.reason ? [row.reason] : [], severity: [],
        }));
        run.judge(triage);
        await writeBatchTriage(out, 'One Shape', triage, { providerRequests: 0, providerSpend: 0, omitHostPeakRss: true });
        const count = (verdict: string) => rows.filter(row => row.verdict === verdict).length;
        return { images: rows.length, pass: count('pass'), look: count('look'), held: count('held'), skippedFiles: skipped.length, out, checked: CHECKED };
      } finally {
        await Promise.all(workers.map(worker => worker.close()));
      }
    }));
}
