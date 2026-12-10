import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { readReviewLedger, reviewLedgerKey } from '@/lib/automation/project/context/reviewLedgerStore';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { reviewLedgerEntryFor } from './projectMethodStorage';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import type { ProjectMethodCandidateRecord, ProjectMethodReviewOverride } from './projectMethodTypes';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

/** A held row, then a product-click draft promoted against it through the real database. */
async function promoteProductClick(refusalReason: string) {
  const s = await methodJobTestSetup();
  const source = s.sources[0]!;
  const pixelDigest = await sha256Bytes(source.rgba);
  s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: {
    width: source.width, height: source.height, pixelDigest, refusalReason,
  } });
  await s.coordinator.runNext();
  const initial = (await s.database.listItems('method-job')).items[0]!;
  const result = await runLocalMethod(s.version.definition, source, s.proof.parameters);
  if (result.status !== 'checks-passed' || !result.receipt.subject) throw new Error('Expected a fixture candidate');
  const candidate = await createMethodCandidateRecord('method-job', 0, {
    ...result, receipt: { ...result.receipt, subject: { ...result.receipt.subject, route: 'product-click' } },
  });
  const staged = await s.database.stageReviewedMethodCandidate('method-job', initial.methodFailureJson!, candidate);
  const after = (await s.database.listItems('method-job')).items[0]!;
  return { s, staged, initial, after };
}

describe('review ledger write on promotion', () => {
  it('records a committed product click with the held reason, at the item end time', async () => {
    const local = memoryStorage();
    vi.stubGlobal('localStorage', local);
    const { staged, after } = await promoteProductClick('person-or-animal');
    expect(staged.status).toBe('updated');
    expect(after.status).toBe('succeeded');
    const ledger = readReviewLedger('project', 'method-job', () => local);
    expect([...ledger.values()]).toEqual([{ ordinal: 0, kind: 'product-click', holdReason: 'person-or-animal', at: after.endedAt }]);
  });

  it('a refused promotion writes nothing', async () => {
    const local = memoryStorage();
    vi.stubGlobal('localStorage', local);
    const { staged, initial, after } = await promoteProductClick('incomplete-pair');
    expect(staged.status).toBe('invalid-transition');
    expect(after).toEqual(initial);
    expect(local.map.size).toBe(0);
    expect(local.getItem(reviewLedgerKey('project', 'method-job'))).toBeNull();
  });

  it('a throwing or missing ledger never changes the promotion', async () => {
    vi.stubGlobal('localStorage', { ...memoryStorage(), setItem: () => { throw new Error('QuotaExceededError'); } });
    const thrown = await promoteProductClick('person-or-animal');
    expect(thrown.staged.status).toBe('updated');
    expect(thrown.after.status).toBe('succeeded');
    vi.stubGlobal('localStorage', undefined);
    const missing = await promoteProductClick('person-or-animal');
    expect(missing.staged.status).toBe('updated');
  });

  it('maps each override kind to its closed reason', () => {
    const record = (reviewOverride?: ProjectMethodReviewOverride, route?: string) => ({
      ordinal: 4, ...(reviewOverride ? { reviewOverride } : {}), receipt: route ? { subject: { route } } : {},
    }) as unknown as ProjectMethodCandidateRecord;
    const margin = { kind: 'margin-text-leave-out', marginText: {} } as unknown as ProjectMethodReviewOverride;
    const failure = (failures: string[]) => JSON.stringify({ failures });
    expect(reviewLedgerEntryFor(record('keep-size'), failure(['source-enlargement-required']), 9))
      .toEqual({ ordinal: 4, kind: 'keep-size', holdReason: 'source-enlargement-required', at: 9 });
    expect(reviewLedgerEntryFor(record('smaller-result'), failure(['source-enlargement-required']), 9))
      .toEqual({ ordinal: 4, kind: 'smaller-result', holdReason: 'source-enlargement-required', at: 9 });
    expect(reviewLedgerEntryFor(record(margin), failure(['margin-text']), 9))
      .toEqual({ ordinal: 4, kind: 'margin-text-leave-out', holdReason: 'margin-text', at: 9 });
    expect(reviewLedgerEntryFor(record(undefined, 'product-click'), failure(['not-separated; local-object-model-unavailable']), 9))
      .toEqual({ ordinal: 4, kind: 'product-click', holdReason: 'not-separated', at: 9 });
    // Never the raw failure text: an unrecognised or unreadable failure is 'unknown'.
    expect(reviewLedgerEntryFor(record(undefined, 'product-click'), failure(['some raw sentence']), 9)?.holdReason).toBe('unknown');
    expect(reviewLedgerEntryFor(record(undefined, 'product-click'), '{', 9)?.holdReason).toBe('unknown');
    expect(reviewLedgerEntryFor(record(undefined, 'product-click'), JSON.stringify({ failures: [], failedCapability: { code: 'capability-verdict' } }), 9)
      ?.holdReason).toBe('capability-verdict');
    expect(reviewLedgerEntryFor(record(), failure(['x']), 9)).toBeNull();
  });
});
