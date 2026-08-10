import { describe, expect, it } from 'vitest';
import {
  INTERACTIVE_RUN_CHECKPOINT_VERSION,
  MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
  buildInteractiveRunCheckpointV1,
  buildInteractiveRunJournalProjectionV1,
  parseInteractiveRunCheckpointV1,
  serializeInteractiveRunCheckpointV1,
  type BuildInteractiveRunJournalProjectionV1Input,
  type InteractiveRunJournalProjectionV1,
} from './interactiveRunCheckpoint';

const digest = (digit: string): string => digit.repeat(64);

function receiptInput(overrides: Partial<BuildInteractiveRunJournalProjectionV1Input> = {}): BuildInteractiveRunJournalProjectionV1Input {
  return {
    sequence: 0,
    turn: 1,
    kind: 'execution',
    operationCode: 'gimpshop.inspect_image',
    outcome: 'ok',
    sideEffect: 'none',
    revisionBefore: 4,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    settlement: 'not-applicable',
    ...overrides,
  };
}

async function receipt(overrides: Partial<BuildInteractiveRunJournalProjectionV1Input> = {}): Promise<InteractiveRunJournalProjectionV1> {
  const value = await buildInteractiveRunJournalProjectionV1(receiptInput(overrides));
  expect(value).not.toBeNull();
  return value!;
}

async function checkpoint(
  journal: readonly InteractiveRunJournalProjectionV1[] = [],
  overrides: Record<string, unknown> = {},
) {
  return buildInteractiveRunCheckpointV1({
    digests: { plan: digest('1'), source: digest('2'), catalog: digest('3'), engine: digest('4') },
    cursor: { nextTurn: journal.length === 0 ? 1 : 2, nextPlanStep: 0 },
    counters: {
      turns: journal.length === 0 ? 0 : 1,
      mutationAuthorityConsumed: journal.filter((entry) => entry.sideEffect === 'mutation').length,
      visualObservations: journal.filter((entry) => entry.sideEffect === 'visual-observation' && entry.outcome === 'ok').length,
      externalEffectsInitiated: journal.filter((entry) => entry.sideEffect === 'external').length,
    },
    reloadPhase: journal.some((entry) => entry.outcome === 'uncertain') ? 'recovery-required' : 'needs-source-reopen',
    journal,
    ...overrides,
  });
}

describe('durable interactive Agent Run checkpoint', () => {
  it('builds and parses a frozen, identity-free checkpoint with four binding digests', async () => {
    const inspect = await receipt();
    const mutate = await receipt({
      sequence: 1,
      operationCode: 'gimpshop.set_layer_properties',
      sideEffect: 'mutation',
      revisionAfter: 5,
      settlement: 'proven-settled',
    });
    const value = await checkpoint([inspect, mutate], {
      cursor: { nextTurn: 2, nextPlanStep: 1 },
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-role-rebind',
    });
    expect(value).toMatchObject({
      version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
      digests: { plan: digest('1'), source: digest('2'), catalog: digest('3'), engine: digest('4') },
      cursor: { nextTurn: 2, nextPlanStep: 1, nextJournalSequence: 2 },
      counters: { provenMutations: 1, mutationAuthorityConsumed: 1 },
      mutationSettlement: { proofClass: 'revision-chain-proven', settledMutations: 1, lastKnownRevision: 5 },
      reload: { phase: 'needs-role-rebind', executionAuthority: 'none', uncertainQuarantine: false },
    });
    expect(value?.mutationSettlement.proofDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value?.journal)).toBe(true);
    await expect(parseInteractiveRunCheckpointV1(JSON.parse(serializeInteractiveRunCheckpointV1(value!)))).resolves.toEqual(value);
  });

  it('forces uncertain mutation and external-effect attempts into terminal recovery quarantine', async () => {
    const uncertainMutation = await receipt({
      sideEffect: 'mutation',
      outcome: 'uncertain',
      errorCode: 'commit-state-uncertain',
      settlement: 'outcome-uncertain',
    });
    const quarantined = await checkpoint([uncertainMutation], {
      reloadPhase: 'recovery-required',
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
    });
    expect(quarantined).toMatchObject({
      mutationSettlement: { proofClass: 'mutation-outcome-uncertain', settledMutations: 0 },
      reload: { phase: 'recovery-required', executionAuthority: 'none', uncertainQuarantine: true },
    });
    await expect(checkpoint([uncertainMutation], {
      reloadPhase: 'needs-source-reopen',
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();

    const external = await receipt({
      operationCode: 'gimpshop.export',
      sideEffect: 'external',
      outcome: 'uncertain',
      errorCode: 'download-state-uncertain',
      settlement: 'outcome-uncertain',
    });
    await expect(checkpoint([external], {
      reloadPhase: 'recovery-required',
      counters: { turns: 1, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 1 },
    })).resolves.toMatchObject({ reload: { uncertainQuarantine: true } });
  });

  it('rejects uncertainty anywhere except the final receipt and rejects incoherent settlements', async () => {
    const uncertain = await receipt({
      sideEffect: 'mutation', outcome: 'uncertain', errorCode: 'unknown', settlement: 'outcome-uncertain',
    });
    const later = await receipt({ sequence: 1 });
    await expect(checkpoint([uncertain, later], {
      reloadPhase: 'recovery-required',
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();
    await expect(buildInteractiveRunJournalProjectionV1(receiptInput({ sideEffect: 'none', settlement: 'proven-settled' }))).resolves.toBeNull();
    await expect(buildInteractiveRunJournalProjectionV1(receiptInput({ sideEffect: 'mutation', settlement: 'not-applicable' }))).resolves.toBeNull();
    await expect(buildInteractiveRunJournalProjectionV1(receiptInput({ sideEffect: 'none', outcome: 'uncertain', errorCode: 'unknown' }))).resolves.toBeNull();
  });

  it('rejects forged receipt/checkpoint digests and non-contiguous mutation revisions', async () => {
    const first = await receipt({ sideEffect: 'mutation', revisionAfter: 5, settlement: 'proven-settled' });
    const second = await receipt({ sequence: 1, sideEffect: 'mutation', revisionBefore: 9, revisionAfter: 10, settlement: 'proven-settled' });
    await expect(checkpoint([first, second], {
      counters: { turns: 1, mutationAuthorityConsumed: 2, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();
    const valid = await checkpoint([first]);
    const forgedReceipt = structuredClone(valid!) as unknown as { journal: Array<Record<string, unknown>> };
    forgedReceipt.journal[0]!.summaryCode = 'validated';
    await expect(parseInteractiveRunCheckpointV1(forgedReceipt)).resolves.toBeNull();
    const forgedCheckpoint = structuredClone(valid!) as unknown as Record<string, unknown>;
    forgedCheckpoint.checkpointDigest = digest('f');
    await expect(parseInteractiveRunCheckpointV1(forgedCheckpoint)).resolves.toBeNull();
  });

  it('fails closed on authority, identity, provider, path, binary, and secret-shaped additions', async () => {
    const clean = await checkpoint();
    for (const extra of [
      { document: { revision: 1 } },
      { history: { undo: [] } },
      { actionId: 'provider-call-1' },
      { runId: 'run-1' },
      { roleId: 'base' },
      { layerId: 'layer-1' },
      { path: '/private/source.psd' },
      { fileHandle: {} },
      { exportGrant: 'approved' },
      { goal: 'private goal' },
      { prompt: 'private prompt' },
      { rawProviderOutput: 'private output' },
      { reasoning: 'private reasoning' },
      { credentials: 'Bearer abc' },
      { preview: 'data:image/png;base64,AAAA' },
      { pixels: new Uint8Array([1]) },
      { blob: new Blob(['x']) },
    ]) {
      await expect(parseInteractiveRunCheckpointV1({ ...clean, ...extra })).resolves.toBeNull();
    }
    const json = serializeInteractiveRunCheckpointV1(clean!);
    for (const forbidden of ['private goal', 'provider-call', 'roleId', 'layerId', '/private', 'base64', 'Bearer']) expect(json).not.toContain(forbidden);
  });

  it('rejects getters, custom prototypes, sparse arrays, unknown reload phases, and authority markers', async () => {
    let invoked = false;
    const accessor = Object.defineProperty({}, 'digests', { enumerable: true, get: () => { invoked = true; return {}; } });
    await expect(buildInteractiveRunCheckpointV1(accessor)).resolves.toBeNull();
    expect(invoked).toBe(false);
    await expect(buildInteractiveRunCheckpointV1(Object.assign(Object.create({}), {
      digests: {}, cursor: {}, counters: {}, reloadPhase: 'needs-source-reopen', journal: [],
    }))).resolves.toBeNull();
    const sparse = Array(2); sparse[0] = await receipt();
    await expect(checkpoint(sparse)).resolves.toBeNull();
    const valid = await checkpoint();
    await expect(parseInteractiveRunCheckpointV1({ ...valid, reload: { ...valid!.reload, phase: 'ready-to-execute' } })).resolves.toBeNull();
    await expect(parseInteractiveRunCheckpointV1({ ...valid, reload: { ...valid!.reload, executionAuthority: 'granted' } })).resolves.toBeNull();
  });

  it('enforces receipt, turn, mutation, observation, external-effect, and byte budgets', async () => {
    // ADR 0022 raised the journal ceiling to 48 entries; 48 is the first out-of-range sequence.
    await expect(buildInteractiveRunJournalProjectionV1(receiptInput({ sequence: 48 }))).resolves.toBeNull();
    await expect(buildInteractiveRunJournalProjectionV1(receiptInput({ turn: 17 }))).resolves.toBeNull();
    const valid = await checkpoint();
    await expect(buildInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 9, visualObservations: 0, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    await expect(buildInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 0, visualObservations: 10, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    await expect(buildInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 9 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    expect(new TextEncoder().encode(serializeInteractiveRunCheckpointV1(valid!)).byteLength).toBeLessThan(MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES);
  });
});
