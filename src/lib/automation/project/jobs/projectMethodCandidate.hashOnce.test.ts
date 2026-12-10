import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  createMethodCandidateRecord, methodCandidatePayloadDigest, validateMethodCandidate,
} from './projectMethodCandidate';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource, type ProjectMethodCandidateRecord } from './projectMethodTypes';

vi.mock('@/lib/automation/core/digest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return { ...actual, sha256Bytes: vi.fn(actual.sha256Bytes) };
});
vi.mock('./projectMethodPlan', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodPlan')>();
  return { ...actual, readProjectMethodPlan: vi.fn(actual.readProjectMethodPlan) };
});

const hash = vi.mocked(sha256Bytes);
const readPlan = vi.mocked(readProjectMethodPlan);
beforeEach(() => { hash.mockClear(); readPlan.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); });

/** How many times each plane of `record` (by identity) went through `sha256Bytes` since the last clear. */
function passes(record: ProjectMethodCandidateRecord) {
  const c = record.candidate;
  const count = (plane: Uint8Array) => hash.mock.calls.filter(([bytes]) => bytes === plane).length;
  return { source: count(c.source.rgba), mask: count(c.mask), preview: count(c.preview.rgba) };
}

async function fixture(dimensions?: { readonly targetEdge: number; readonly sourceScale: number }) {
  const s = await methodJobTestSetup(undefined, false, [], dimensions);
  const plan = s.submission.plan;
  const target = plan.projectMethod!.targets[0]!;
  const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
    definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined,
    reviewDraft: plan.projectMethod!.reviewDrafts });
  if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
  const pack = async () => ({ record: await createMethodCandidateRecord('method-job', 0, structuredClone(prepared.result), undefined, projectMethodTargetHead(target), true) });
  return { s, plan, pack };
}

describe('method candidate hashing', () => {
  it('a worker-style create + check hashes each plane once per step (the check re-reads mutable bytes) and never re-reads the plan', async () => {
    const { plan, pack } = await fixture();
    const parsedPlan = await readProjectMethodPlan(plan);
    hash.mockClear(); readPlan.mockClear();
    const { record } = await pack();
    expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(true);
    expect(passes(record)).toEqual({ source: 2, mask: 2, preview: 2 });
    expect(readPlan).not.toHaveBeenCalled();
  });

  it('a stand-alone check hashes the source once and reads the plan when none is given', async () => {
    const { plan, pack } = await fixture();
    const { record } = await pack();
    hash.mockClear(); readPlan.mockClear();
    expect(await validateMethodCandidate(plan, record)).toBe(true);
    expect(passes(record)).toEqual({ source: 1, mask: 1, preview: 1 });
    expect(readPlan).toHaveBeenCalledTimes(1);
  });

  it('packing records the same payload digest as hashing every plane from scratch', async () => {
    const { pack } = await fixture();
    const { record } = await pack();
    expect(record.payloadDigest).toBe(await methodCandidatePayloadDigest(record.candidate, record.receipt, record.nativePixels,
      record.reviewOverride, record.sourceHead));
    const plain = await createMethodCandidateRecord('method-job', 0, { candidate: record.candidate, receipt: record.receipt } as never,
      undefined, record.sourceHead);
    expect(plain.payloadDigest).toBe(record.payloadDigest);
  });

  describe('every refusal still refuses (break and restore)', () => {
    const planes = {
      source: (r: ProjectMethodCandidateRecord) => r.candidate.source.rgba,
      mask: (r: ProjectMethodCandidateRecord) => r.candidate.mask,
      preview: (r: ProjectMethodCandidateRecord) => r.candidate.preview.rgba,
    };
    for (const [name, plane] of Object.entries(planes)) {
      it(`a flipped ${name} byte`, async () => {
        const { plan, pack } = await fixture();
        const parsedPlan = await readProjectMethodPlan(plan);
        const { record } = await pack();
        const bytes = plane(record);
        const at = bytes.length >> 1;
        bytes[at] ^= 0x10;
        expect(await validateMethodCandidate(plan, record)).toBe(false);
        expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(false);
        bytes[at] ^= 0x10;
        expect(await validateMethodCandidate(plan, record)).toBe(true);
        expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(true);
      });
    }

    it('a flipped source byte or a changed source field even with a payload digest recomputed to match (the witness)', async () => {
      const { plan, pack } = await fixture();
      const parsedPlan = await readProjectMethodPlan(plan);
      const { record } = await pack();
      const good = record.payloadDigest;
      const resign = async () => {
        (record as { payloadDigest: string }).payloadDigest = await methodCandidatePayloadDigest(record.candidate, record.receipt,
          record.nativePixels, record.reviewOverride, record.sourceHead);
      };
      const bytes = record.candidate.source.rgba;
      bytes[3] ^= 0x01;
      await resign();
      expect(await validateMethodCandidate(plan, record)).toBe(false);
      expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(false);
      bytes[3] ^= 0x01;
      const source = record.candidate.source as { revision: string };
      const revision = source.revision;
      source.revision = `${revision}-other`;
      await resign();
      expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(false);
      source.revision = revision;
      await resign();
      expect(record.payloadDigest).toBe(good);
      expect(await validateMethodCandidate(plan, record, { parsedPlan })).toBe(true);
    });

    it('a wrong payload digest', async () => {
      const { plan, pack } = await fixture();
      const { record } = await pack();
      const good = record.payloadDigest;
      const broken = { ...record, payloadDigest: good.replace(/^./, c => (c === '0' ? '1' : '0')) };
      expect(await validateMethodCandidate(plan, broken)).toBe(false);
      (record as { payloadDigest: string }).payloadDigest = broken.payloadDigest;
      expect(await validateMethodCandidate(plan, record)).toBe(false);
      (record as { payloadDigest: string }).payloadDigest = good;
      expect(await validateMethodCandidate(plan, record)).toBe(true);
    });

    it('a record checked against another plan', async () => {
      const { plan, pack } = await fixture();
      const other = await fixture({ targetEdge: 40, sourceScale: 1 });
      const { record } = await pack();
      expect(await validateMethodCandidate(other.plan, record)).toBe(false);
      expect(await validateMethodCandidate(other.plan, record, { parsedPlan: await readProjectMethodPlan(other.plan) })).toBe(false);
      expect(await validateMethodCandidate(plan, record)).toBe(true);
    });
  });
});
