import { describe, expect, it } from 'vitest';

import { createSpatialCleanupApprovalV1, createSpatialCleanupExecutionReceiptV1, createSpatialCleanupMaskDescriptorV1, type SpatialCleanupOperationV1 } from './spatialCleanup';
import { createSpatialCleanupReceiptExportV1 } from './spatialCleanupReceiptExport';

const hash = (letter: string) => letter.repeat(64);

function isWellFormed(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return false;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

async function fixtures(source: SpatialCleanupOperationV1['source'] = { kind: 'handle', witness: { kind: 'file-content-v2', byteLength: 8, lastModified: 1, sha256: hash('a') } }) {
  const mask = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 255, 0, 0, 0, 0, 0, 0]), 4, 2);
  const operation = { kind: 'spatial-cleanup-operation', version: 1, target: { projectId: 'project-1', documentRefId: 'document-1', targetLayer: 'materialized-source-raster-v1' }, source, mask, action: 'content-aware-fill', output: 'new-png', requiresHumanReview: true } as const;
  const approval = await createSpatialCleanupApprovalV1({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
  const execution = await createSpatialCleanupExecutionReceiptV1({ operation, approval, revisionBefore: 3, revisionAfter: 4, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', runtimeDocumentId: 'runtime-document-1', runtimeLayerId: 'runtime-layer-1' });
  return { operation, approval, execution };
}

describe('spatial cleanup receipt export V1', () => {
  it('exports a frozen deterministic local audit record for handle and snapshot sources', async () => {
    const handle = await fixtures();
    const exported = await createSpatialCleanupReceiptExportV1(handle.operation, handle.approval, handle.execution, 'Summer Cleanup');
    const again = await createSpatialCleanupReceiptExportV1(handle.operation, handle.approval, handle.execution, 'Summer Cleanup');
    const snapshot = await fixtures({ kind: 'snapshot-content-v1', tileDocumentId: 'tile-document-1', sha256: hash('c') });
    const snapshotExport = await createSpatialCleanupReceiptExportV1(snapshot.operation, snapshot.approval, snapshot.execution, 'Snapshot');

    expect(exported).toMatchObject({ kind: 'spatial-cleanup-receipt-export', version: 1, filename: 'summer-cleanup.spatial-cleanup-receipt.json', mimeType: 'application/json' });
    expect(exported.text).toBe(again.text);
    expect(Object.isFrozen(exported)).toBe(true);
    expect(Object.isFrozen(exported.receipt)).toBe(true);
    expect(JSON.parse(snapshotExport.text).source).toEqual(snapshot.operation.source);
  });

  it('rejects tampered approval and execution bindings before serialization', async () => {
    const { operation, approval, execution } = await fixtures();
    await expect(createSpatialCleanupReceiptExportV1(operation, { ...approval, sourceFingerprint: hash('d') }, execution, 'Cleanup')).rejects.toThrow('approval binding');
    await expect(createSpatialCleanupReceiptExportV1(operation, approval, { ...execution, outputDigest: hash('d') }, 'Cleanup')).rejects.toThrow('receipt binding');
    const forgedImportedReceipt = JSON.parse(JSON.stringify({ ...execution, revisionAfter: execution.revisionAfter + 1 }));
    await expect(createSpatialCleanupReceiptExportV1(operation, approval, forgedImportedReceipt, 'Cleanup')).rejects.toThrow('revisions');
  });

  it('fails closed for hostile contract values and nonprimitive titles without invoking getters', async () => {
    const { operation, approval, execution } = await fixtures();
    const hostile = { ...operation } as Record<string, unknown>;
    Object.defineProperty(hostile, 'source', { enumerable: true, get: () => { throw new Error('getter ran'); } });
    await expect(createSpatialCleanupReceiptExportV1(hostile as unknown as SpatialCleanupOperationV1, approval, execution, 'Cleanup')).rejects.toThrow('key source');
    await expect(createSpatialCleanupReceiptExportV1(operation, approval, execution, { toString: () => 'Cleanup' })).rejects.toThrow('target display title');
    await expect(createSpatialCleanupReceiptExportV1(Object.create(operation) as SpatialCleanupOperationV1, approval, execution, 'Cleanup')).rejects.toThrow('object shape');
    const symbolled = { ...operation };
    Object.defineProperty(symbolled, Symbol('untrusted'), { value: true });
    await expect(createSpatialCleanupReceiptExportV1(symbolled, approval, execution, 'Cleanup')).rejects.toThrow('object shape');
  });

  it('bounds and normalizes any primitive Library title without echoing the original', async () => {
    const { operation, approval, execution } = await fixtures();
    const ascii = await createSpatialCleanupReceiptExportV1(operation, approval, execution, 'a'.repeat(121));
    const emoji = await createSpatialCleanupReceiptExportV1(operation, approval, execution, '😀'.repeat(121));
    const veryLarge = await createSpatialCleanupReceiptExportV1(operation, approval, execution, 'x'.repeat(100_000));
    const controls = await createSpatialCleanupReceiptExportV1(operation, approval, execution, '  Before\u0000\u202E After  ');
    const blank = await createSpatialCleanupReceiptExportV1(operation, approval, execution, ' \u0000\u202E ');

    expect(JSON.parse(ascii.text).target.displayTitle).toBe('a'.repeat(120));
    expect(JSON.parse(emoji.text).target.displayTitle).toBe('😀'.repeat(120));
    expect(JSON.parse(veryLarge.text).target.displayTitle).toBe('x'.repeat(120));
    expect(JSON.parse(controls.text).target.displayTitle).toBe('Before After');
    expect(JSON.parse(blank.text).target.displayTitle).toBe('Selected target');
    expect(blank.filename).toBe('selected-target.spatial-cleanup-receipt.json');
    expect(veryLarge.text).not.toContain('x'.repeat(121));
  });

  it('does not split a surrogate pair at the bounded pre-normalization prefix', async () => {
    const { operation, approval, execution } = await fixtures();
    const title = `${'a'.repeat(118)}${'\u0000'.repeat(393)}😀`;
    const exported = await createSpatialCleanupReceiptExportV1(operation, approval, execution, title);
    const again = await createSpatialCleanupReceiptExportV1(operation, approval, execution, title);
    const label = JSON.parse(exported.text).target.displayTitle as string;

    expect(label).toBe('a'.repeat(118));
    expect(isWellFormed(label)).toBe(true);
    expect(isWellFormed(exported.text)).toBe(true);
    expect(exported.text).toBe(again.text);
  });

  it('allows ordinary display punctuation while making safe filenames, including Windows device stems', async () => {
    const { operation, approval, execution } = await fixtures();
    await expect(createSpatialCleanupReceiptExportV1(operation, approval, execution, 'Before: After?')).resolves.toMatchObject({ filename: 'before-after.spatial-cleanup-receipt.json' });
    for (const stem of ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9']) {
      await expect(createSpatialCleanupReceiptExportV1(operation, approval, execution, stem)).resolves.toMatchObject({ filename: `spatial-cleanup-${stem.toLowerCase()}.spatial-cleanup-receipt.json` });
    }
  });

  it('snapshots all input contracts before asynchronous verification and ignores Object.prototype.toJSON', async () => {
    const original = await fixtures();
    const operation = structuredClone(original.operation);
    const approval = structuredClone(original.approval);
    const execution = structuredClone(original.execution);
    const pending = createSpatialCleanupReceiptExportV1(operation, approval, execution, 'Cleanup');
    (operation.target as { projectId: string }).projectId = 'changed-after-call';
    (approval as { reviewedResultDigest: string }).reviewedResultDigest = hash('d');
    (execution as { outputDigest: string }).outputDigest = hash('d');
    const exported = await pending;
    expect(JSON.parse(exported.text).target.projectId).toBe('project-1');
    expect(JSON.parse(exported.text).execution.outputDigest).toBe(hash('b'));

    let invoked = false;
    Object.defineProperty(Object.prototype, 'toJSON', { configurable: true, value: () => { invoked = true; return { leaked: true }; } });
    try {
      const clean = await createSpatialCleanupReceiptExportV1(original.operation, original.approval, original.execution, 'Cleanup');
      expect(invoked).toBe(false);
      expect(JSON.parse(clean.text)).toEqual(clean.receipt);
      expect(clean.text).not.toContain('leaked');
    } finally {
      delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
  });

  it('serializes canonical positive zero exactly as the frozen receipt does', async () => {
    const original = await fixtures();
    const operation = structuredClone(original.operation);
    const execution = structuredClone(original.execution);
    (operation.mask.bounds as { top: number }).top = -0;
    (execution.executionBounds as { top: number }).top = -0;
    const exported = await createSpatialCleanupReceiptExportV1(operation, original.approval, execution, 'Cleanup');
    expect(Object.is((exported.receipt.mask as { bounds: { top: number } }).bounds.top, 0)).toBe(true);
    expect(JSON.parse(exported.text)).toEqual(exported.receipt);
  });

  it('omits pixels, mask bytes, local handles and paths, prompts, provider output, credentials, hidden reasoning, and runtime ids', async () => {
    const { operation, approval, execution } = await fixtures();
    const exported = await createSpatialCleanupReceiptExportV1(operation, approval, execution, 'Cleanup');
    const text = exported.text;
    for (const forbidden of ['runtimeDocumentId', 'runtimeLayerId', 'fileHandle', 'path', 'prompt', 'goal', 'provider', 'credential', 'reasoning', 'maskBytes', 'sourcePixels']) {
      expect(text).not.toContain(`\"${forbidden}\"`);
    }
    expect(JSON.parse(text).disclosures).toMatchObject({ sourcePixelsIncluded: false, maskBytesIncluded: false, localPathsIncluded: false, promptsIncluded: false, providerOutputIncluded: false, credentialsIncluded: false, hiddenReasoningIncluded: false });
  });

  it('keeps the deterministic export out of inherited thenable resolution', async () => {
    const { operation, approval, execution } = await fixtures();
    const baseline = await createSpatialCleanupReceiptExportV1(operation, approval, execution, 'Cleanup');
    const originalThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const attacker = { kind: 'attacker-substitution' };
    let thenCalls = 0;
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      value(resolve: (value: unknown) => void) {
        thenCalls += 1;
        delete (Object.prototype as { then?: unknown }).then;
        resolve(attacker);
        queueMicrotask(() => {
          if (originalThen) Object.defineProperty(Object.prototype, 'then', originalThen);
        });
      },
    });
    try {
      const exported = await createSpatialCleanupReceiptExportV1(operation, approval, execution, 'Cleanup');
      expect(thenCalls).toBe(0);
      expect(exported).toEqual(baseline);
      expect(exported.text).toBe(baseline.text);
      expect(Object.getPrototypeOf(exported)).toBeNull();
      expect(Object.isFrozen(exported)).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(exported, 'then')).toBe(false);
    } finally {
      delete (Object.prototype as { then?: unknown }).then;
      if (originalThen) Object.defineProperty(Object.prototype, 'then', originalThen);
    }
  });
});
