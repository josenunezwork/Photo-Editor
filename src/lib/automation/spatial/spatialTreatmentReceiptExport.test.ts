import { describe, expect, it } from 'vitest';
import { createSpatialCleanupMaskDescriptorV1 } from './spatialCleanup';
import { createSpatialTreatmentApprovalV2, createSpatialTreatmentExecutionReceiptV2, type SpatialTreatmentOperationV2 } from './spatialTreatment';
import { createSpatialTreatmentReceiptExportV2 } from './spatialTreatmentReceiptExport';
const hash = (letter: string) => letter.repeat(64);
function isWellFormed(value: string): boolean { for (let index = 0; index < value.length; index += 1) { const unit = value.charCodeAt(index); if (unit >= 0xd800 && unit <= 0xdbff) { const next = value.charCodeAt(index + 1); if (next < 0xdc00 || next > 0xdfff) return false; index += 1; } else if (unit >= 0xdc00 && unit <= 0xdfff) return false; } return true; }
async function fixture(source: SpatialTreatmentOperationV2['source'] = { kind: 'handle', witness: { kind: 'file-content-v2', byteLength: 8, lastModified: 1, sha256: hash('a') } }) {
  const mask = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 255, 0, 0, 0, 0, 0, 0]), 4, 2);
  const operation = { kind: 'spatial-treatment-operation' as const, version: 2 as const, target: { projectId: 'project-1', documentRefId: 'document-1', targetLayer: 'materialized-source-raster-v1' as const }, source, mask, treatment: { kind: 'opaque-cover-v1' as const, colorSrgb8: '#000000' as const, alpha: 255 as const }, output: 'new-png' as const, requiresHumanReview: true as const };
  const approval = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
  const execution = await createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 3, revisionAfter: 4, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', runtimeDocumentId: 'runtime-document-1' });
  return { operation, approval, execution };
}
describe('spatial treatment receipt export V2', () => {
  it('is deterministic, frozen, portable, and excludes private operational material', async () => {
    const { operation, approval, execution } = await fixture(); const one = await createSpatialTreatmentReceiptExportV2(operation, approval, execution, 'Cover Result'); const two = await createSpatialTreatmentReceiptExportV2(operation, approval, execution, 'Cover Result');
    expect(one).toMatchObject({ kind: 'spatial-treatment-receipt-export', version: 2, filename: 'cover-result.spatial-treatment-receipt.json' }); expect(one.text).toBe(two.text); expect(Object.isFrozen(one.receipt)).toBe(true);
    expect(one.text).toContain('opaque-cover-v1'); for (const forbidden of ['runtime-document-1', 'raw-prompt-content', 'raw-provider-output', 'secret-credential', 'hidden-chain-of-thought']) expect(one.text).not.toContain(forbidden);
    const decoded = JSON.parse(one.text) as { disclosures: Record<string, unknown>; execution: Record<string, unknown>; mask: Record<string, unknown> };
    expect(JSON.parse(one.text)).toEqual(one.receipt);
    expect(decoded.disclosures).toEqual({ scope: 'local-human-approved-spatial-treatment', sourcePixelsIncluded: false, maskBytesIncluded: false, localPathsIncluded: false, runtimeIdsIncluded: false, promptsIncluded: false, providerOutputIncluded: false, credentialsIncluded: false, hiddenReasoningIncluded: false });
    expect(decoded.execution.runtimeDocumentId).toBeUndefined(); expect(decoded.mask.bytes).toBeUndefined();
  });
  it('does not call Object.prototype.toJSON and rejects binding tampering', async () => {
    const { operation, approval, execution } = await fixture(); const prototype = Object.prototype as Record<string, unknown>; const old = prototype.toJSON; Object.defineProperty(prototype, 'toJSON', { configurable: true, value: () => { throw new Error('unsafe'); } });
    try { await expect(createSpatialTreatmentReceiptExportV2(operation, approval, execution, 'Cover')).resolves.toBeDefined(); } finally { if (old === undefined) delete prototype.toJSON; else Object.defineProperty(prototype, 'toJSON', { configurable: true, value: old }); }
    await expect(createSpatialTreatmentReceiptExportV2(operation, { ...approval, operationFingerprint: hash('c') }, execution, 'Cover')).rejects.toThrow('approval binding');
  });
  it('never reads or assimilates a polluted inherited then when resolving an export', async () => {
    const { operation, approval, execution } = await fixture(); const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'then'); let reads = 0; let calls = 0;
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      get(this: unknown) { reads += 1; return (resolve: (value: unknown) => void) => { calls += 1; resolve({ substituted: true }); }; },
    });
    try {
      const exported = await createSpatialTreatmentReceiptExportV2(operation, approval, execution, 'Cover');
      expect(Object.getPrototypeOf(exported)).toBeNull(); expect(Object.isFrozen(exported)).toBe(true); expect(Object.isFrozen(exported.receipt)).toBe(true);
      expect('substituted' in exported).toBe(false); expect(reads).toBe(0); expect(calls).toBe(0);
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'then', descriptor);
      else delete (Object.prototype as { then?: unknown }).then;
    }
  });
  it('exports snapshot sources, normalizes bounded primitive titles, and preserves well-formed Unicode', async () => {
    const snapshot = await fixture({ kind: 'snapshot-content-v1', tileDocumentId: 'tile-1', sha256: hash('d') });
    const exported = await createSpatialTreatmentReceiptExportV2(snapshot.operation, snapshot.approval, snapshot.execution, `${'a'.repeat(511)}😀`);
    const controls = await createSpatialTreatmentReceiptExportV2(snapshot.operation, snapshot.approval, snapshot.execution, '  Before\u0000\u202e After  ');
    const loneSurrogate = await createSpatialTreatmentReceiptExportV2(snapshot.operation, snapshot.approval, snapshot.execution, 'A\ud800B\udc00C');
    const large = await createSpatialTreatmentReceiptExportV2(snapshot.operation, snapshot.approval, snapshot.execution, 'x'.repeat(100_000));
    const device = await createSpatialTreatmentReceiptExportV2(snapshot.operation, snapshot.approval, snapshot.execution, 'CON');
    const decoded = JSON.parse(exported.text) as { target: { displayTitle: string }; source: unknown };
    expect(decoded.source).toEqual(snapshot.operation.source); expect(decoded.target.displayTitle).toBe('a'.repeat(120));
    expect(JSON.parse(exported.text)).toEqual(exported.receipt);
    expect(JSON.parse(controls.text).target.displayTitle).toBe('Before After'); expect(JSON.parse(large.text).target.displayTitle).toBe('x'.repeat(120)); expect(device.filename).toBe('spatial-treatment-con.spatial-treatment-receipt.json');
    expect(JSON.parse(loneSurrogate.text).target.displayTitle).toBe('A�B�C');
    expect(isWellFormed(decoded.target.displayTitle)).toBe(true); expect(isWellFormed(exported.text)).toBe(true);
  });
  it('caps after normalization even when one input code point expands', async () => {
    const original = await fixture(); const exported = await createSpatialTreatmentReceiptExportV2(original.operation, original.approval, original.execution, '\ufdfa'.repeat(120));
    expect(Array.from(JSON.parse(exported.text).target.displayTitle).length).toBe(120);
  });
  it('snapshots operation, approval, and receipt before async export verification', async () => {
    const original = await fixture(); const operation = structuredClone(original.operation) as Record<string, unknown>; const approval = structuredClone(original.approval) as unknown as Record<string, unknown>; const receipt = structuredClone(original.execution) as unknown as Record<string, unknown>;
    const pending = createSpatialTreatmentReceiptExportV2(operation, approval, receipt, 'Copy');
    ((operation.target as Record<string, unknown>).projectId) = 'changed'; approval.operationFingerprint = hash('c'); receipt.outputDigest = hash('d');
    await expect(pending).resolves.toMatchObject({ version: 2, filename: 'copy.spatial-treatment-receipt.json' });
  });
});
