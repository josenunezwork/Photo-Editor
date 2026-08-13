import { describe, expect, it } from 'vitest';

import { AgentCheckpointDiffBaselineStoreV1 } from './agentCheckpointDiff';
import { deltaE2000Srgb8 } from './agentColorDifference';

const digest = (value: string) => value.repeat(64).slice(0, 64);
function capture(document: object, revision: number, data: number[], overrides: Record<string, unknown> = {}) {
  return {
    document, documentId: 'local-document', revision, previewDigest: digest('a'),
    samplerVersion: 'canvas-sample-v1', scope: 'document' as const,
    documentWidth: 2, documentHeight: 1,
    pixels: { width: 2, height: 1, data: new Uint8Array(data) }, ...overrides,
  };
}

describe('agent checkpoint diff baseline', () => {
  it('uses absolute RGBA bytes, including alpha, and only returns numeric receipts', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const document = {};
    const request = store.capture(capture(document, 4, [0, 2, 4, 255, 9, 8, 7, 6]));
    const result = store.diff(capture(document, 5, [1, 2, 4, 0, 9, 8, 7, 6]));
    expect(request?.algorithm).toBe('srgb8-rgba-absolute-v1');
    // A sampler-free store keeps the pre-ADR-0031 metric shape byte for byte.
    expect(result?.metrics).toEqual({ 'changed-pixel-coverage': 5000, 'mean-absolute-rgba-delta': 1255, 'max-absolute-rgba-delta': 10000 });
    expect(JSON.stringify(result)).not.toContain('local-document');
  });

  // ADR 0031: with the CIEDE2000 sampler injected (kept out of the eager
  // entry chunk on purpose), the diff also reports the perceptual pair in bp
  // of ΔE00 = 100. Pixel 0's RGB moves (0,2,4)→(1,2,4) ≈ 0.397 ΔE00 (40 bp);
  // pixel 1 is unchanged (0 bp), so mean = 20 bp and p95 = 40 bp.
  it('reports the CIEDE2000 pair when a delta-e sampler is injected', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(deltaE2000Srgb8); const document = {};
    store.capture(capture(document, 4, [0, 2, 4, 255, 9, 8, 7, 6]));
    const result = store.diff(capture(document, 5, [1, 2, 4, 0, 9, 8, 7, 6]));
    expect(result?.metrics).toEqual({ 'changed-pixel-coverage': 5000, 'mean-absolute-rgba-delta': 1255, 'max-absolute-rgba-delta': 10000, 'mean-delta-e': 20, 'p95-delta-e': 40 });
    // The optional pair still parses through the strict contract reader.
    expect(result?.metrics['mean-delta-e']).toBeLessThanOrEqual(10_000);
  });

  it('rejects ABA objects and every identity, dimension, scope, and sample-shape drift', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const original = {}; const replacement = {};
    expect(store.capture(capture(original, 4, [0, 0, 0, 0, 0, 0, 0, 0]))).not.toBeNull();
    expect(store.diff(capture(replacement, 5, [0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(store.diff(capture(original, 5, [0, 0, 0, 0, 0, 0, 0, 0], { documentId: 'other' }))).toBeNull();
    expect(store.diff(capture(original, 5, [0, 0, 0, 0], { documentWidth: 1, rect: { x: 0, y: 0, width: 1, height: 1 }, pixels: { width: 1, height: 1, data: new Uint8Array(4) } }))).toBeNull();
    expect(store.diff(capture(original, 5, [0, 0, 0, 0, 0, 0, 0, 0], { scope: 'selection' }))).toBeNull();
  });

  it('copies at most 65,536 pixels and refuses oversized or malformed input', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const document = {};
    expect(store.capture(capture(document, 1, new Array(65_537 * 4).fill(0), { pixels: { width: 65_537, height: 1, data: new Uint8Array(65_537 * 4) } }))).toBeNull();
    expect(store.capture(capture(document, 1, [0, 0, 0, 0, 0, 0, 0, 0], { pixels: { width: 2, height: 1, data: new Uint8Array(7) } }))).toBeNull();
  });

  it('permits only a capability-bound newer immutable document, rejecting equal-revision ABA replacement', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const before = {}; const after = {}; const replacement = {};
    const captured = store.captureWithCapability(capture(before, 4, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(captured).not.toBeNull();
    expect(store.diffWithCapability(captured!.capability, capture(after, 5, [1, 0, 0, 255, 0, 0, 0, 255]))?.metrics['changed-pixel-coverage']).toBe(5000);
    expect(store.diffWithCapability(captured!.capability, capture(replacement, 4, [1, 0, 0, 255, 0, 0, 0, 255]))).toBeNull();
  });

  it('consumes a capability once and rejects replay after reset or ABA replacement', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1();
    const before = {};
    const after = {};
    const reset = {};
    const captured = store.captureWithCapability(capture(before, 7, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(captured).not.toBeNull();

    const first = store.diffWithCapability(captured!.capability, capture(after, 8, [1, 0, 0, 255, 0, 0, 0, 255]));
    expect(first).not.toBeNull();
    // A provider retry/replay cannot reuse the one-use post-commit authority.
    expect(store.diffWithCapability(captured!.capability, capture(after, 8, [1, 0, 0, 255, 0, 0, 0, 255]))).toBeNull();
    // Resetting the same document's baseline must revoke any not-yet-consumed
    // capability rather than allowing a stale post-commit proof to leak into a
    // later run.
    const resetCapability = store.captureWithCapability(capture(reset, 9, [2, 0, 0, 255, 2, 0, 0, 255]));
    expect(resetCapability).not.toBeNull();
    store.capture(capture(reset, 10, [3, 0, 0, 255, 3, 0, 0, 255]));
    expect(store.diffWithCapability(resetCapability!.capability, capture(after, 11, [4, 0, 0, 255, 4, 0, 0, 255]))).toBeNull();
    // Equal-revision replacement remains an ABA failure even after reset.
    const replacement = {};
    const replacementCapture = store.captureWithCapability(capture(reset, 11, [2, 0, 0, 255, 2, 0, 0, 255]));
    expect(replacementCapture).not.toBeNull();
    expect(store.diffWithCapability(replacementCapture!.capability, capture(replacement, 11, [3, 0, 0, 255, 3, 0, 0, 255]))).toBeNull();
  });

  it('derives one-use diff rasters through the capability, registering an alpha-only change', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const before = {}; const after = {};
    const captured = store.captureWithCapability(capture(before, 4, [10, 20, 30, 255, 9, 8, 7, 6]));
    expect(captured).not.toBeNull();
    // Only alpha differs on pixel 0; RGB is byte-identical.
    const rasters = store.diffImageWithCapability(captured!.capability, capture(after, 5, [10, 20, 30, 128, 9, 8, 7, 6]), { rasters: 'both' });
    expect(rasters?.changedPixelCount).toBe(1);
    expect(rasters?.changedPixelCoverageBp).toBe(5000);
    expect(rasters?.maxChannelDelta).toBe(127);
    expect(Array.from(rasters!.mask!.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(Array.from(rasters!.mask!.slice(4, 8))).toEqual([0, 0, 0, 0]);
    expect(rasters!.heatmap[3]).toBe(255);
    expect(Array.from(rasters!.heatmap.slice(4, 8))).toEqual([0, 0, 0, 0]);
    // The capability is consumed by the raster diff exactly like the metrics diff.
    expect(store.diffImageWithCapability(captured!.capability, capture(after, 5, [10, 20, 30, 128, 9, 8, 7, 6]))).toBeNull();
  });

  it('applies the full capability fence to raster diffs: ABA, identity, and shape drift reject', () => {
    const store = new AgentCheckpointDiffBaselineStoreV1(); const before = {}; const replacement = {};
    const equalRevision = store.captureWithCapability(capture(before, 4, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(store.diffImageWithCapability(equalRevision!.capability, capture(replacement, 4, [1, 0, 0, 255, 0, 0, 0, 255]))).toBeNull();
    const otherId = store.captureWithCapability(capture(before, 4, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(store.diffImageWithCapability(otherId!.capability, capture({}, 5, [1, 0, 0, 255, 0, 0, 0, 255], { documentId: 'other' }))).toBeNull();
    const shapeDrift = store.captureWithCapability(capture(before, 4, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(store.diffImageWithCapability(shapeDrift!.capability, capture({}, 5, [1, 0, 0, 255], { pixels: { width: 1, height: 1, data: new Uint8Array([1, 0, 0, 255]) } }))).toBeNull();
    // A later capture on the same store revokes any unconsumed raster capability.
    const revoked = store.captureWithCapability(capture(before, 6, [0, 0, 0, 255, 0, 0, 0, 255]));
    store.capture(capture(before, 7, [0, 0, 0, 255, 0, 0, 0, 255]));
    expect(store.diffImageWithCapability(revoked!.capability, capture({}, 8, [1, 0, 0, 255, 0, 0, 0, 255]))).toBeNull();
  });
});
