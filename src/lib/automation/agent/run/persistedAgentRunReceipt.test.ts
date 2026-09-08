import { describe, expect, it } from 'vitest';
import { decodePersistedAgentRunReceiptV1 } from './persistedAgentRunReceipt';
import {
  currentSixGoldenReceipt,
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from './persistedAgentRunReceipt.testFixtures';

describe('decodePersistedAgentRunReceiptV1', () => {
  it('accepts the provenance-labelled historical four-count golden without rewriting it', () => {
    const receipt = legacyFourReceipt();
    const before = JSON.stringify(receipt);
    const decoded = decodePersistedAgentRunReceiptV1(receipt);
    expect(decoded).toMatchObject({ kind: 'decoded', receipt: { era: 'legacy-four' } });
    expect(JSON.stringify(receipt)).toBe(before);
    expect(Object.keys((receipt.counts as Record<string, unknown>)).sort()).toEqual([
      'mutationAuthorityConsumed', 'provenMutations', 'turns', 'visualObservations',
    ]);
  });

  it.each(currentSixReceiptCorpus())('accepts builder-current $name', ({ receipt }) => {
    expect(decodePersistedAgentRunReceiptV1(receipt)).toMatchObject({
      kind: 'decoded',
      receipt: { era: 'current-six' },
    });
  });

  it('accepts the literal current-six golden independently of the builder call', () => {
    expect(decodePersistedAgentRunReceiptV1(currentSixGoldenReceipt())).toMatchObject({
      kind: 'decoded',
      receipt: { era: 'current-six' },
    });
  });

  it('retains the historical mutation-tool and seven-key metric grammar', () => {
    const exportMutation = legacyFourReceipt();
    ((exportMutation.journal as Record<string, unknown>[])[1]!).tool =
      'gimpshop.request_export';
    expect(decodePersistedAgentRunReceiptV1(exportMutation)).toMatchObject({
      kind: 'decoded',
      receipt: { era: 'legacy-four' },
    });

    const wideMetrics = legacyFourReceipt();
    ((wideMetrics.inspections as Record<string, unknown>[])[0]!).metrics =
      Object.fromEntries(
        Array.from({ length: 8 }, (_unused, index) => [`metric${index.toString()}`, index]),
      );
    expect(decodePersistedAgentRunReceiptV1(wideMetrics)).toEqual({
      kind: 'malformed-v1',
      reason: 'inspections-invalid',
    });
  });

  it.each([
    ['turn zero', (value: Record<string, unknown>) => ((value.journal as Array<Record<string, unknown>>)[0]!.turn = 0)],
    ['repair marker', (value: Record<string, unknown>) => ((value.journal as Array<Record<string, unknown>>)[1]!.summaryCode = 'repair-attempt-reverted')],
    ['unserved clauses', (value: Record<string, unknown>) => { value.unservedClauses = [{ text: 'Later field', reason: 'unmatched' }]; }],
    ['five count hybrid', (value: Record<string, unknown>) => { (value.counts as Record<string, unknown>).attemptsReverted = 0; }],
  ])('refuses legacy %s', (_label, mutate) => {
    const receipt = legacyFourReceipt();
    mutate(receipt);
    expect(decodePersistedAgentRunReceiptV1(receipt)).toMatchObject({ kind: 'malformed-v1' });
  });

  it('classifies a future version before applying V1 shape validation', () => {
    expect(decodePersistedAgentRunReceiptV1({ version: 'agent-run-receipt-v2', future: true })).toEqual({ kind: 'unsupported-version', version: 'agent-run-receipt-v2' });
    expect(decodePersistedAgentRunReceiptV1({
      ...currentSixGoldenReceipt(),
      version: 'agent-run-receipt-v2',
    })).toEqual({ kind: 'unsupported-version', version: 'agent-run-receipt-v2' });
  });

  it('refuses getter, descriptor, symbol, sparse, and revoked-proxy inputs', () => {
    const getter = Object.defineProperty({}, 'version', { enumerable: true, get: () => 'agent-run-receipt-v1' });
    const hidden = Object.defineProperty(currentSixGoldenReceipt(), 'hidden', {
      enumerable: false,
      value: true,
    });
    const sparse = currentSixGoldenReceipt();
    (sparse.journal as unknown[]).length = 3;
    const revocable = Proxy.revocable(currentSixGoldenReceipt(), {});
    revocable.revoke();
    expect(decodePersistedAgentRunReceiptV1(getter)).toMatchObject({ kind: 'malformed-v1' });
    expect(decodePersistedAgentRunReceiptV1(hidden)).toMatchObject({ kind: 'malformed-v1' });
    expect(decodePersistedAgentRunReceiptV1({ ...legacyFourReceipt(), [Symbol('hidden')]: true })).toMatchObject({ kind: 'malformed-v1' });
    expect(decodePersistedAgentRunReceiptV1(sparse)).toMatchObject({ kind: 'malformed-v1' });
    expect(decodePersistedAgentRunReceiptV1(revocable.proxy)).toMatchObject({ kind: 'malformed-v1' });
  });

  it.each([
    ['missing counts', (value: Record<string, unknown>) => { delete value.counts; }],
    ['five-count hybrid', (value: Record<string, unknown>) => {
      delete (value.counts as Record<string, unknown>).mutationAuthorityRefunded;
    }],
    ['count mismatch', (value: Record<string, unknown>) => {
      (value.counts as Record<string, unknown>).provenMutations = 0;
    }],
    ['unknown journal code', (value: Record<string, unknown>) => {
      ((value.journal as Record<string, unknown>[])[0]!).summaryCode = 'invented';
    }],
    ['nonmutating revision change', (value: Record<string, unknown>) => {
      const first = (value.journal as Record<string, unknown>[])[0]!;
      first.tool = 'gimpshop.get_status';
      first.revisionAfter = 4;
    }],
    ['repeated mutation revision', (value: Record<string, unknown>) => {
      const rows = value.journal as Record<string, unknown>[];
      rows.push({ ...rows[1] });
      Object.assign(value.counts as Record<string, unknown>, {
        provenMutations: 2,
        mutationAuthorityConsumed: 2,
      });
    }],
    ['invalid turn-zero marker', (value: Record<string, unknown>) => {
      const first = (value.journal as Record<string, unknown>[])[0]!;
      first.turn = 0;
    }],
    ['incoherent terminal', (value: Record<string, unknown>) => {
      value.terminal = { stage: 'active', status: 'agent-completed' };
    }],
  ])('refuses current-six %s', (_label, mutate) => {
    const receipt = currentSixGoldenReceipt();
    mutate(receipt);
    expect(decodePersistedAgentRunReceiptV1(receipt)).toMatchObject({ kind: 'malformed-v1' });
  });

  it('accepts the current inspection sample and metric-record bounds', () => {
    const receipt = currentSixGoldenReceipt();
    const inspection = (receipt.inspections as Record<string, unknown>[])[0]!;
    inspection.sampleCount = 65_536;
    inspection.metrics = Object.fromEntries(
      Array.from({ length: 16 }, (_unused, index) => [`metric${index.toString()}`, index]),
    );
    expect(decodePersistedAgentRunReceiptV1(receipt)).toMatchObject({ kind: 'decoded' });
  });

  it.each([
    ['legacy-four', legacyFourReceipt],
    ['current-six', currentSixGoldenReceipt],
  ])('refuses a zero-sample inspection in the literal %s golden', (_era, fixture) => {
    const receipt = fixture();
    ((receipt.inspections as Record<string, unknown>[])[0]!).sampleCount = 0;
    expect(decodePersistedAgentRunReceiptV1(receipt)).toEqual({
      kind: 'malformed-v1',
      reason: 'inspections-invalid',
    });
  });
});
