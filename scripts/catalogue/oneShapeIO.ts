import { join } from 'node:path';

import { encodeOutput } from '../marketplaceBatch/exportImage';
import { batchArtifact, batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, withBatchJournal } from './batchJournal';
import { PersistentPhotoWorker, superviseBatch, WorkerLosses } from './batchSupervisor';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
import { validatePolicy, type ConsistencyPolicy } from './consistency';
import { scanConsistencySources } from './consistencyIO';
import { hash } from './identity';
import { oneShape, type OneShapeResult } from './oneShape';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { directory } from './storage';

/** Raise when a change to the picture or the verdict makes earlier results stale for --resume. */
const ONE_SHAPE_VERSION = 'one-shape-v1';
const JPEG_QUALITY = 95;

export interface OneShapeOptions {
  readonly policy: ConsistencyPolicy;
  readonly format: 'png' | 'jpeg';
  readonly concurrency: number;
  readonly resume: boolean;
}
export interface OneShapeWork { source: string; expectedHash: string; policy: ConsistencyPolicy; format: 'png' | 'jpeg' }
type Row = Omit<OneShapeResult, 'image'> & { readonly output: string | null };

export async function oneShapePhoto(work: OneShapeWork): Promise<{ result: Omit<OneShapeResult, 'image'>; bytes: Uint8Array | null }> {
  const input = await batchRead(work.source);
  if (hash(input) !== work.expectedHash) throw new Error('The photo changed while the batch was running');
  const decoded = await decodeSourceSrgbOrRaw(input);
  if (!decoded.ok) throw new Error(decoded.reason);
  const { image, ...result } = oneShape(decoded.source, work.policy);
  return { result, bytes: image && encodeOutput(image.rgba, image.width, image.height, work.format, JPEG_QUALITY).bytes };
}

export async function oneShapeCatalogue(inputPath: string, outPath: string, { policy, format, concurrency, resume }: OneShapeOptions) {
  validatePolicy(policy, false);
  const input = await batchInput(inputPath);
  const { files, skipped } = await scanConsistencySources(input, undefined, 'webp');
  if (!files.length) throw new Error('No PNG, JPEG or WebP photos found in the input folder');
  const out = await batchOutputRoot(outPath, input);
  return withBatchJournal<Row, { images: number; pass: number; look: number; held: number; skippedFiles: number; out: string }>(
    out, { stage: ONE_SHAPE_VERSION, input, policy, format }, resume, async journal => {
      await directory(join(out, 'images'));
      const losses = new WorkerLosses();
      const workers = Array.from({ length: Math.min(concurrency, files.length) }, () =>
        new PersistentPhotoWorker<OneShapeWork, Awaited<ReturnType<typeof oneShapePhoto>>>('one-shape', undefined, undefined, losses));
      try {
        const rows = await superviseBatch(files, concurrency, async ({ path, product }, index, slot) => {
          const source = join(input, path), sha256 = await batchRead(source).then(hash, () => null);
          const name = `images/${String(index).padStart(6, '0')}.${format === 'png' ? 'png' : 'jpg'}`;
          const receipt = await journal.run(path, sha256, batchDigest({ version: ONE_SHAPE_VERSION, policy, format, name }), 'one-shape', async () => {
            if (!sha256) throw new Error('The photo could not be read');
            const { result, bytes } = await workers[slot]!.request({ source, expectedHash: sha256, policy, format }, path);
            if (bytes) await batchWrite(out, name, bytes);
            return { status: result.verdict === 'held' ? 'abstained' : 'completed', reason: result.reason,
              outputs: bytes ? [await batchArtifact(out, name)] : [], result: { ...result, output: bytes ? name : null } };
          });
          const { output = null, verdict = 'held', reason = 'The photo could not be used: ' + receipt.reason, ...facts } = receipt.result ?? {};
          return { path, product, sourceSha256: sha256, output, outputSha256: receipt.outputs[0]?.sha256 ?? null, verdict, reason, ...facts };
        });
        await batchJson(out, 'manifest.json', { schema: 'catalogue-one-shape-v1', policy, format, localOnly: true, providerRequests: 0, rows, skipped });
        await writeBatchTriage(out, 'One Shape', rows.map((row): TriagePhoto => ({
          photo: row.path, before: join(input, row.path), after: row.output ? join(out, row.output) : undefined,
          status: row.verdict === 'pass' ? 'completed' : row.verdict === 'look' ? 'review' : 'abstained',
          stage: 'one-shape', action: row.output ? 'Placed in one shape, own backdrop kept' : 'Held',
          reasons: row.reason ? [row.reason] : [], severity: [],
        })), { providerRequests: 0, providerSpend: 0, omitHostPeakRss: true });
        const count = (verdict: string) => rows.filter(row => row.verdict === verdict).length;
        return { images: rows.length, pass: count('pass'), look: count('look'), held: count('held'), skippedFiles: skipped.length, out };
      } finally {
        await Promise.all(workers.map(worker => worker.close()));
      }
    });
}
