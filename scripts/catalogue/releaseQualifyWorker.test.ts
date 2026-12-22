import { expect, it } from 'vitest';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { inProcessQualifier, startQualifyWorker } from './releaseQualifyWorkerPool';
import type { QualifyOutputJob } from './releaseQualifyWorkerJob';
import { StageFailure } from './stages';

// Synthetic 96×96 product: a grey square centred on white, with its matte on the output grid.
function syntheticJob(overrides: Partial<QualifyOutputJob> = {}): QualifyOutputJob {
  const size = 96;
  const rgba = new Uint8Array(size * size * 4).fill(255);
  const canvasAlpha = new Float32Array(size * size);
  for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
    const i = y * size + x;
    rgba.set([90, 100, 110, 255], i * 4);
    canvasAlpha[i] = 1;
  }
  const encoded = encodeOutput(rgba, size, size, 'jpeg', 95);
  return {
    size: 'square', encodedFormat: encoded.format, marked: null, checksOnly: false,
    input: {
      encodedBytes: encoded.bytes, expectedFormat: 'jpeg', expectedSize: { width: size, height: size },
      backgroundRgb: [255, 255, 255], targetFill: 0.5, canvasAlpha, shadowFootprint: null,
      segmentationStatus: 'ok', segmentationReason: null, sourceBorderContact: 0,
      sourceSize: { width: size, height: size },
    },
    ...overrides,
  };
}

it('qualifies in the child exactly as in-process, and carries StageFailure across', async () => {
  const fallbacks: string[] = [];
  const worker = startQualifyWorker(reason => fallbacks.push(reason));
  try {
    await worker.warm();
    const job = syntheticJob();
    const expected = await inProcessQualifier.qualify(job);
    expect(expected?.checks.length).toBeGreaterThan(0);
    expect(await worker.qualify(job)).toEqual(expected);
    const mismatch = syntheticJob({ marked: { width: 95, height: 96, pixelSha256: '' } });
    const failure = await worker.qualify(mismatch).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StageFailure);
    expect(failure).toMatchObject({ stage: 'format', reason: 'encoded-dimensions-mismatch', evidence: { size: 'square' } });
    expect(await worker.qualify(syntheticJob({ checksOnly: true }))).toBeNull();
    expect(fallbacks).toEqual([]);
  } finally { await worker.close(); }
}, 60_000);

it('falls back to in-process qualification when the child cannot answer', async () => {
  const fallbacks: string[] = [];
  const worker = startQualifyWorker(reason => fallbacks.push(reason), 1);
  try {
    const job = syntheticJob();
    expect(await worker.qualify(job)).toEqual(await inProcessQualifier.qualify(job));
    expect(fallbacks).toEqual([expect.stringContaining('timed out')]);
    expect(await worker.qualify(job)).toEqual(await inProcessQualifier.qualify(job));
    expect(fallbacks).toHaveLength(1);
  } finally { await worker.close(); }
}, 60_000);
