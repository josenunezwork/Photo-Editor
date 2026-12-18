import { describe, expect, it } from 'vitest';

import { assertDurableAutomationMetadataSafe } from '@/lib/automation/project/jobs/types';
import { lookEvidenceFrom, lookResultId, resolveLookParameters, type LookBasisFactsV1, type LookCheckLike, type LookEvidenceInput, type LookReceiptLike } from './lookEvidenceAdapter';
import { H, PROJECT } from './recordTestFixtures';
import { decodeResultEvidence } from './resultEvidence';
import { DEFECT_CLASSES, readinessOf } from './verifierResult';

const LOOK_CHECKS: readonly LookCheckLike[] = [
  { metric: 'subject-fill', revision: 'subject-fill-v1', digest: H('5'), tolerance: { parameter: 'fillTolerance' } },
  { metric: 'background-residual', revision: 'background-residual-v1', digest: H('6'), maximum: 12 },
  { metric: 'tone-clipping', revision: 'tone-clipping-v1', digest: H('7'), maximum: 0.02 },
];

const BASIS_FACTS: LookBasisFactsV1 = {
  source: {
    head: { headTileDocumentId: 'tile-1', revisionAtAdd: 3, versionCount: 2 },
    decoder: 'library-snapshot-composite-v1', sourceRasterDigest: H('1'), fileDigest: null, fileByteLength: null, width: 1200, height: 800,
  },
  look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
  override: null,
  setInputs: { photoSetDigest: null, markSetDigest: null, setSummaryDigest: null },
  code: { implementationDigest: H('9'), catalogDigest: H('a') },
};

/** A draft whose two size-dependent checks wait for the full-size pass. `source` carries a file name the row must not copy. */
const draftReceipt = (): LookReceiptLike & { source: unknown } => ({
  source: { identity: 'shelf-photo.jpg', revision: 'file:1:20' },
  failures: [],
  checks: [
    { metric: 'subject-fill', required: true, status: 'unavailable', value: null, reason: 'full-size-check-at-keep' },
    { metric: 'background-residual', required: true, status: 'unavailable', value: null, reason: 'full-size-check-at-keep' },
    { metric: 'tone-clipping', required: true, status: 'pass', value: 0.01, reason: null },
  ],
  outputPixelDigest: H('d'), maskDigest: H('e'), subject: { route: 'plain-background' },
});

const fullSizeReceipt = (): LookReceiptLike => ({
  failures: [],
  checks: [
    { metric: 'subject-fill', required: true, status: 'pass', value: 0.03, reason: null },
    { metric: 'background-residual', required: true, status: 'pass', value: 4, reason: null },
    { metric: 'tone-clipping', required: true, status: 'pass', value: 0.01, reason: null },
  ],
  outputPixelDigest: H('f'),
});

const input = (receipt: LookReceiptLike, overrides: Partial<LookEvidenceInput> = {}): LookEvidenceInput => ({
  project: PROJECT, refId: 'ref-1', jobId: 'job-1', ordinal: 0, stage: 'draft', receipt, checks: LOOK_CHECKS,
  parameters: { fillTolerance: 0.05 }, basis: BASIS_FACTS, replacementEpoch: 0, writtenAt: 50, ...overrides,
});

function keysOf(value: unknown, out: string[] = []): string[] {
  if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) { out.push(key); keysOf(inner, out); }
  return out;
}

describe('lookEvidenceFrom', () => {
  it('gives draft for deferred size-dependent checks, ready at full size, needs-you for a failure', async () => {
    const draft = await lookEvidenceFrom(input(draftReceipt()));
    expect(readinessOf(draft.verifiers)).toBe('draft');
    expect(draft.resultId).toBe(lookResultId('job-1', 0));
    expect(draft.resultId).toBe('method:job-1:0');

    const full = await lookEvidenceFrom(input(fullSizeReceipt(), { stage: 'full-size' }));
    expect(readinessOf(full.verifiers)).toBe('ready');
    expect(full.verifiers.find(v => v.id === 'subject-fill')).toMatchObject({ status: 'pass', limit: { min: null, max: 0.05 }, measuredAt: 'full-size' });
    expect(full.basisDigest).toBe(draft.basisDigest);

    const failing = await lookEvidenceFrom(input({
      failures: ['background-residual:outside-method-threshold'],
      checks: [{ metric: 'background-residual', required: true, status: 'fail', value: 30, reason: 'outside-method-threshold' }],
    }));
    expect(readinessOf(failing.verifiers)).toBe('needs-you');
  });

  it('writes a row that decodes, lists all nineteen classes as not checked, and holds no picture, name or path', async () => {
    const row = await lookEvidenceFrom(input(draftReceipt()));
    expect(decodeResultEvidence(row)).toEqual(row);
    expect(row.notChecked).toEqual([...DEFECT_CLASSES]);
    expect(row.notChecked).toHaveLength(19);
    expect(row.verifiers.find(v => v.id === 'subject-fill')).toMatchObject({ revision: 'subject-fill-v1', digest: H('5'), status: 'deferred' });
    expect(row).toMatchObject({ resultClass: 'computed', madeBy: 'device', outputDigest: H('d'), maskDigest: H('e'), subjectRoute: 'plain-background' });
    expect(() => assertDurableAutomationMetadataSafe(row)).not.toThrow();
    for (const key of keysOf(row)) expect(key).not.toMatch(/pixel|image|thumbnail|path|name|title|rgba/i);
    expect(JSON.stringify(row)).not.toContain('shelf-photo');
  });

  it('leaves a guard the receipt does not carry out of the row, never as a pass', async () => {
    const bare = await lookEvidenceFrom(input(fullSizeReceipt(), { stage: 'full-size' }));
    expect(bare.verifiers.map(v => v.id)).not.toEqual(expect.arrayContaining(['logo-residual']));
    expect(bare.verifiers.some(v => v.role === 'guard')).toBe(false);

    const carried = await lookEvidenceFrom(input({
      ...fullSizeReceipt(), failures: ['source-enlargement-required'], logoRemoval: { cornerResidual: 0.2 }, requiredEnlargement: 2.5, enlargementLimit: 2, specksDropped: 3,
    }, { stage: 'full-size' }));
    const guards = Object.fromEntries(carried.verifiers.filter(v => v.role === 'guard').map(v => [v.id, v]));
    expect(guards['logo-residual']).toMatchObject({ status: 'noted', value: 0.2, limit: null });
    expect(guards.enlargement).toMatchObject({ status: 'fail', value: 2.5, limit: { min: null, max: 2 }, required: true });
    expect(guards['specks-dropped']).toMatchObject({ status: 'noted', value: 3 });
    expect(readinessOf(carried.verifiers)).toBe('needs-you');
    expect(decodeResultEvidence(carried)).not.toBeNull();
  });

  it('notes a number whose limit it cannot resolve, and keeps a failure whose number fell inside the declared limit', async () => {
    const unresolved = await lookEvidenceFrom(input(fullSizeReceipt(), { stage: 'full-size', parameters: null }));
    expect(unresolved.verifiers.find(v => v.id === 'subject-fill')).toMatchObject({ status: 'noted', limit: null });
    const tighter = await lookEvidenceFrom(input({
      failures: ['background-residual:outside-method-threshold'],
      checks: [{ metric: 'background-residual', required: true, status: 'fail', value: 10, reason: 'outside-method-threshold' }],
    }, { stage: 'full-size' }));
    expect(tighter.verifiers[0]).toMatchObject({ status: 'fail', value: null, limit: null });
    expect(decodeResultEvidence(tighter)).not.toBeNull();
  });

  it('marks a result with an applied taught step and never writes a deferred check at full size', async () => {
    const row = await lookEvidenceFrom(input({ ...draftReceipt(), appliedCapabilities: [{ capabilityId: 'cap-1' }, { capabilityId: 'cap-1' }] }, { stage: 'full-size' }));
    expect(row.resultClass).toBe('computed-with-taught-step');
    expect(row.actedSteps).toEqual([{ stepId: 'cap-1', stepDigest: null }]);
    expect(row.verifiers.some(v => v.status === 'deferred')).toBe(false);
    expect(decodeResultEvidence(row)).not.toBeNull();
  });

  it('fills unset parameters from their defaults', () => {
    expect(resolveLookParameters([{ name: 'a', default: 1 }, { name: 'b', default: 2 }], { b: 3, c: 4 })).toEqual({ a: 1, b: 3 });
  });
});
