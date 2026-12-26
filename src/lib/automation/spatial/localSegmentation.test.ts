import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  LOCAL_SEGMENTATION_MODEL,
  consumeLocalSegmentationAcceptanceToken,
  consumeAcceptedLocalSegmentationBackgroundAuthority,
  createAspectFitPreprocess,
  createLocalSegmentationCandidate,
  createLocalSegmentationSelectionCandidate,
  mintLocalSegmentationAcceptanceToken,
  mintLocalSegmentationSelectionAcceptanceToken,
  preprocessRgba8ForLocalSegmentation,
  readLocalSegmentationCandidateAlpha8,
  readLocalSegmentationSelectionCandidateAlpha8,
  readAcceptedLocalSegmentationAlpha8,
  softmaxSix,
  type LocalSegmentationSourceBinding,
} from './localSegmentation';

function binding(): LocalSegmentationSourceBinding { return { source: {}, document: {}, documentId: 'document-1', revision: 4, generation: 3, sourceDigest: 'a'.repeat(64), width: 2, height: 1 }; }
function logitsForLeftSubject(): Float32Array {
  const logits = new Float32Array(256 * 256 * 6); for (let index = 0; index < logits.length; index += 6) logits[index] = 12;
  // 2x1 maps to x=64 and x=192, y=128 in the letterboxed 256 model.
  logits[(128 * 256 + 64) * 6] = 0; logits[(128 * 256 + 64) * 6 + 1] = 12; return logits;
}
async function candidate(kind: 'subject' | 'background' = 'subject') {
  const source = binding(); const rgba = new Uint8Array([100, 100, 220, 255, 90, 90, 90, 255]); const preprocess = createAspectFitPreprocess(2, 1);
  return { source, candidate: await createLocalSegmentationCandidate({ binding: source, kind, threshold: 0.55, backend: 'wasm', preprocess, logits: logitsForLeftSubject(), rgba }) };
}

describe('local segmentation candidate core', () => {
  it('ships the reviewed model bytes with the pinned size and checksum', async () => {
    const bytes = await readFile(new URL('../../../assets/models/selfie_multiclass_256x256.tflite', import.meta.url));
    const { createHash } = await import('node:crypto');
    expect(bytes.byteLength).toBe(LOCAL_SEGMENTATION_MODEL.byteLength);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(LOCAL_SEGMENTATION_MODEL.sha256);
  });

  it('uses deterministic aspect-fit preprocessing and a stable six-way softmax', () => {
    expect(createAspectFitPreprocess(400, 200)).toMatchObject({ resizedWidth: 256, resizedHeight: 128, padLeft: 0, padTop: 64 });
    const prepared = preprocessRgba8ForLocalSegmentation(new Uint8Array(4 * 2 * 4).fill(255), 4, 2);
    expect(prepared.input).toHaveLength(256 * 256 * 3); expect(prepared.input[0]).toBe(0); expect(prepared.input[(64 * 256) * 3]).toBe(1);
    const probabilities = softmaxSix([1000, 1001, 999, -1000, -1001, -999], 0);
    expect(probabilities).toHaveLength(6); expect(probabilities.reduce((total, value) => total + value, 0)).toBeCloseTo(1); expect(probabilities[1]).toBeGreaterThan(probabilities[0]!);
    const tiny = preprocessRgba8ForLocalSegmentation(Uint8Array.of(12, 34, 56, 255), 1, 1).input;
    // Scan every float without constructing two matcher objects per sample.
    // Negating the valid interval also rejects NaN, unlike < 0 || > 1.
    let invalidCount = 0;
    let firstInvalid: { index: number; value: number } | null = null;
    for (let index = 0; index < tiny.length; index += 1) {
      const value = tiny[index]!;
      if (!(value >= 0 && value <= 1)) {
        invalidCount += 1;
        firstInvalid ??= { index, value };
      }
    }
    expect({ invalidCount, firstInvalid }).toEqual({ invalidCount: 0, firstInvalid: null });
    expect(tiny[(128 * 256 + 128) * 3]).toBeCloseTo(12 / 255);
  });

  it('keeps candidate bytes ephemeral and requires an exact, one-use human acceptance token', async () => {
    const { source, candidate: value } = await candidate();
    expect(readLocalSegmentationCandidateAlpha8(value)).toEqual(new Uint8Array([255, 0]));
    // A DTO-like clone cannot recover the private candidate record or grant authority.
    expect(readLocalSegmentationCandidateAlpha8({ descriptor: value.descriptor })).toBeNull();
    const token = mintLocalSegmentationAcceptanceToken(value, source); expect(token).not.toBeNull();
    const accepted = await consumeLocalSegmentationAcceptanceToken(token!, value, source);
    expect(accepted && 'alpha8' in accepted).toBe(false);
    expect(accepted && readAcceptedLocalSegmentationAlpha8(accepted)).toEqual(new Uint8Array([255, 0]));
    expect(await consumeLocalSegmentationAcceptanceToken(token!, value, source)).toBeNull();
  });

  it('rejects stale and ABA source bindings before accepted bytes are exposed', async () => {
    const { source, candidate: value } = await candidate(); const token = mintLocalSegmentationAcceptanceToken(value, source)!;
    expect(await consumeLocalSegmentationAcceptanceToken(token, value, { ...source, revision: 5 })).toBeNull();
    const next = mintLocalSegmentationAcceptanceToken(value, source)!;
    expect(await consumeLocalSegmentationAcceptanceToken(next, value, { ...source, generation: 4 })).toBeNull();
  });

  it('rejects a Background candidate whose stored subject is exactly half, before GPU preview', async () => {
    const { source } = await candidate(); const rgba = new Uint8Array([100, 100, 220, 255, 90, 90, 90, 255]);
    await expect(createLocalSegmentationCandidate({ binding: source, kind: 'background', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(2, 1), logits: logitsForLeftSubject(), rgba })).rejects.toThrow('must leave more than half');
  });

  it('keeps a full-coverage reviewed selection structurally outside the treatment authority lane', async () => {
    const source = binding(); const rgba = new Uint8Array([100, 100, 220, 255, 90, 90, 90, 255]);
    const logits = new Float32Array(256 * 256 * 6);
    for (let index = 0; index < logits.length; index += 6) { logits[index] = 0; logits[index + 1] = 12; }
    const selection = await createLocalSegmentationSelectionCandidate({ binding: source, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(2, 1), logits, rgba });
    expect(mintLocalSegmentationAcceptanceToken(selection as unknown as Parameters<typeof mintLocalSegmentationAcceptanceToken>[0], source)).toBeNull();
    const selectionToken = mintLocalSegmentationSelectionAcceptanceToken(selection, source);
    expect(selectionToken).not.toBeNull();
    expect(await consumeLocalSegmentationAcceptanceToken(selectionToken!, selection as unknown as Parameters<typeof consumeLocalSegmentationAcceptanceToken>[1], source)).toBeNull();
    expect(await consumeAcceptedLocalSegmentationBackgroundAuthority({
      accepted: selection,
      phase: 'commit', source: source.source, document: source.document, documentId: source.documentId,
      sourceDigest: source.sourceDigest, candidateRevision: source.revision, candidateGeneration: source.generation,
      width: source.width, height: source.height, acceptedProvenanceDigest: 'a'.repeat(64), alpha8: new Uint8Array([255, 255]),
    })).toBe(false);
  });

  it('treats every non-background class as subject, not hair alone', async () => {
    const source = binding(); const rgba = new Uint8Array([100, 100, 220, 255, 90, 90, 90, 255]); const logits = new Float32Array(256 * 256 * 6);
    for (let index = 0; index < logits.length; index += 6) logits[index] = 12;
    // Clothes at the left output location must still contribute to 1-background.
    logits[(128 * 256 + 64) * 6] = 0; logits[(128 * 256 + 64) * 6 + 4] = 12;
    const value = await createLocalSegmentationCandidate({ binding: source, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(2, 1), logits, rgba });
    expect(readLocalSegmentationCandidateAlpha8(value)).toEqual(new Uint8Array([255, 0]));
    await expect(createLocalSegmentationCandidate({ binding: source, kind: 'background', threshold: 0.55, backend: 'wasm', preprocess: createAspectFitPreprocess(2, 1), logits, rgba })).rejects.toThrow('must leave more than half');
  });

  it('gives every photo pixel the class of its own model cell, and the background exactly the rest', async () => {
    const width = 700; const height = 450; const preprocess = createAspectFitPreprocess(width, height); const logits = new Float32Array(256 * 256 * 6);
    // Slanted stripes: neither the rows nor the columns of the model are all alike.
    const inSubject = (x: number, y: number) => (x + y * 2) % 90 < 40;
    for (let y = 0; y < 256; y += 1) for (let x = 0; x < 256; x += 1) logits[(y * 256 + x) * 6 + (inSubject(x, y) ? 1 : 0)] = 12;
    const read = async (kind: 'subject' | 'background') => readLocalSegmentationSelectionCandidateAlpha8(await createLocalSegmentationSelectionCandidate({
      binding: { ...binding(), width, height }, kind, threshold: 0.55, backend: 'wasm', preprocess, logits, rgba: new Uint8Array(width * height * 4),
    }))!;
    const subject = await read('subject'); const background = await read('background');
    let wrong = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const expected = inSubject(Math.floor(preprocess.padLeft + (x + 0.5) * preprocess.resizedWidth / width), Math.floor(preprocess.padTop + (y + 0.5) * preprocess.resizedHeight / height)) ? 255 : 0;
      if (subject[y * width + x] !== expected || background[y * width + x] !== 255 - expected) wrong += 1;
    }
    expect(wrong).toBe(0);
  });
});
