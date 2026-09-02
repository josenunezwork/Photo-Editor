import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_PROCEDURE_FILENAME,
  AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
  AGENT_RUN_PROCEDURE_RECORDER_VERSION,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES,
  MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS,
  describeAcceptedMutationTargetV1,
  recordAcceptedAgentMutationV1,
  recordAgentRunProcedureV1,
  type AgentAcceptedMutationLedgerEntryV1,
  type AgentAcceptedMutationLedgerV1,
} from './agentRunProcedureRecorder';
import { admitAgentProcedureVersionedWorkspacePolicy } from '@/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy';
import { compileAgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';

/** Local document stand-in with the flat positional layer list the run observes. */
function documentAt(revision: number) {
  return {
    id: 'doc-9f2c',
    revision,
    layers: [
      { id: 'local-layer-id-alpha', type: 'raster' },
      { id: 'local-layer-id-beta', type: 'group' },
      { id: 'local-layer-id-gamma', type: 'adjustment' },
      { id: 'local-layer-id-delta', type: 'raster' },
    ],
  };
}

function accepted(
  revisionBefore: number,
  handle: string,
  args: Record<string, unknown>,
  tool = 'gimpshop.set_layer_properties',
) {
  return {
    tool,
    args: { layer: handle, ...args },
    document: documentAt(revisionBefore),
    revisionBefore,
    revisionAfter: revisionBefore + 1,
  };
}

function ledgerOf(
  ...inputs: readonly ReturnType<typeof accepted>[]
): AgentAcceptedMutationLedgerV1 {
  let ledger = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
  for (const input of inputs)
    ledger = recordAcceptedAgentMutationV1(ledger, input);
  return ledger;
}

function entryOf(
  overrides: Partial<AgentAcceptedMutationLedgerEntryV1> = {},
): AgentAcceptedMutationLedgerEntryV1 {
  return {
    tool: 'gimpshop.set_layer_properties',
    args: { layer: 'layer-1', visible: false },
    target: { layerId: 'local-layer-id-alpha', layerType: 'raster' },
    revisionBefore: 3,
    revisionAfter: 4,
    ...overrides,
  };
}

function handBuiltLedger(
  entries: readonly AgentAcceptedMutationLedgerEntryV1[],
  overflowed = false,
): AgentAcceptedMutationLedgerV1 {
  return {
    version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
    entries,
    overflowed,
  };
}

describe('accepted-mutation ledger', () => {
  it('appends an accepted set_layer_properties mutation with its resolved local target', () => {
    const ledger = ledgerOf(accepted(7, 'layer-2', { opacityBps: 5_000 }));
    expect(ledger.overflowed).toBe(false);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toEqual({
      tool: 'gimpshop.set_layer_properties',
      args: { layer: 'layer-2', opacityBps: 5_000 },
      target: { layerId: 'local-layer-id-beta', layerType: 'group' },
      revisionBefore: 7,
      revisionAfter: 8,
    });
    expect(Object.isFrozen(ledger)).toBe(true);
    expect(Object.isFrozen(ledger.entries[0])).toBe(true);
    expect(Object.isFrozen(ledger.entries[0]!.args)).toBe(true);
  });

  it('records a detached copy of the accepted arguments', () => {
    const args: Record<string, unknown> = { layer: 'layer-1', visible: true };
    const ledger = recordAcceptedAgentMutationV1(
      EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
      {
        tool: 'gimpshop.set_layer_properties',
        args,
        document: documentAt(1),
        revisionBefore: 1,
        revisionAfter: 2,
      },
    );
    args.visible = false;
    expect(ledger.entries[0]!.args).toEqual({
      layer: 'layer-1',
      visible: true,
    });
  });

  it('keeps a null target for non-expressible tools and undescribable handles', () => {
    const otherTool = ledgerOf(
      accepted(1, 'layer-1', { visible: true }, 'gimpshop.manage_selection'),
    );
    expect(otherTool.entries[0]!.target).toBeNull();
    const badHandle = ledgerOf(accepted(1, 'layer-99', { visible: true }));
    expect(badHandle.entries[0]!.target).toBeNull();
  });

  it('refuses to mint a target from a stale or malformed document', () => {
    expect(
      describeAcceptedMutationTargetV1(documentAt(5), 'layer-1', 4),
    ).toBeNull();
    expect(describeAcceptedMutationTargetV1(null, 'layer-1', 4)).toBeNull();
    expect(
      describeAcceptedMutationTargetV1(
        { revision: 4, layers: [{ id: '', type: 'raster' }] },
        'layer-1',
        4,
      ),
    ).toBeNull();
    expect(
      describeAcceptedMutationTargetV1(
        { revision: 4, layers: [{ id: 'x', type: 'vector' }] },
        'layer-1',
        4,
      ),
    ).toBeNull();
    expect(
      describeAcceptedMutationTargetV1(documentAt(4), 'layer-1', 4),
    ).toEqual({ layerId: 'local-layer-id-alpha', layerType: 'raster' });
  });

  it('caps at the run mutation budget and poisons instead of truncating', () => {
    let ledger = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
    for (let index = 0; index < MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES; index += 1)
      ledger = recordAcceptedAgentMutationV1(
        ledger,
        accepted(index + 1, 'layer-1', { visible: index % 2 === 0 }),
      );
    expect(ledger.entries).toHaveLength(MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES);
    expect(ledger.overflowed).toBe(false);
    const overflowed = recordAcceptedAgentMutationV1(
      ledger,
      accepted(9, 'layer-1', { visible: true }),
    );
    expect(overflowed.overflowed).toBe(true);
    expect(overflowed.entries).toHaveLength(
      MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES,
    );
    // A poisoned ledger stays poisoned; later appends change nothing.
    expect(
      recordAcceptedAgentMutationV1(
        overflowed,
        accepted(10, 'layer-1', { visible: true }),
      ),
    ).toBe(overflowed);
  });

  it('poisons the ledger when an acceptance cannot be described', () => {
    const ledger = recordAcceptedAgentMutationV1(
      EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
      {
        tool: 'gimpshop.set_layer_properties',
        args: null as unknown as Record<string, unknown>,
        document: documentAt(1),
        revisionBefore: 1,
        revisionAfter: 2,
      },
    );
    expect(ledger.overflowed).toBe(true);
    expect(ledger.entries).toHaveLength(0);
  });
});

describe('run → procedure recorder', () => {
  it('has closed, exhaustive refusal copy', () => {
    const reasons = Object.keys(AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY);
    expect(reasons.sort()).toEqual(
      [
        'argument-not-expressible-in-v3',
        'exceeds-v3-limits',
        'ledger-malformed',
        'no-accepted-mutations',
        'spatial-or-authority-bearing-step',
        'target-not-symbolizable',
        'tool-not-expressible-in-v3',
        'unproven-mutation',
      ].sort(),
    );
    for (const copy of Object.values(
      AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
    )) {
      expect(copy.length).toBeGreaterThan(0);
      expect(copy.endsWith('.')).toBe(true);
    }
    expect(AGENT_RUN_PROCEDURE_FILENAME).toBe(
      'recorded-run.agent-procedure-v3.json',
    );
  });

  it('refuses an empty run before any other check', () => {
    expect(
      recordAgentRunProcedureV1(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1, {
        mutationsUsed: 0,
      }),
    ).toEqual({ status: 'refused', reason: 'no-accepted-mutations' });
    // A cleared ledger after a checked Undo reads as "nothing to save" even
    // when the run's authority counter is non-zero.
    expect(
      recordAgentRunProcedureV1(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1, {
        mutationsUsed: 2,
      }),
    ).toEqual({ status: 'refused', reason: 'no-accepted-mutations' });
  });

  it('refuses malformed ledgers fail-closed', () => {
    for (const bad of [
      null,
      undefined,
      'ledger',
      [],
      {},
      { version: 'wrong', entries: [], overflowed: false },
      { version: AGENT_RUN_PROCEDURE_RECORDER_VERSION, entries: null, overflowed: false },
      { version: AGENT_RUN_PROCEDURE_RECORDER_VERSION, entries: [], overflowed: 'no' },
    ])
      expect(recordAgentRunProcedureV1(bad, { mutationsUsed: 0 })).toEqual({
        status: 'refused',
        reason: 'ledger-malformed',
      });
  });

  it('refuses a poisoned (overflowed) ledger', () => {
    expect(
      recordAgentRunProcedureV1(handBuiltLedger([entryOf()], true), {
        mutationsUsed: 1,
      }),
    ).toEqual({ status: 'refused', reason: 'ledger-malformed' });
  });

  it('refuses when the ledger does not account for every mutation-authority unit', () => {
    const ledger = ledgerOf(accepted(1, 'layer-1', { visible: false }));
    for (const mutationsUsed of [0, 2, -1, Number.NaN, 1.5])
      expect(recordAgentRunProcedureV1(ledger, { mutationsUsed })).toEqual({
        status: 'refused',
        reason: 'ledger-malformed',
      });
  });

  it('refuses a run larger than the V3 review admission cap', () => {
    const entries: AgentAcceptedMutationLedgerEntryV1[] = [];
    for (
      let index = 0;
      index <= MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS;
      index += 1
    )
      entries.push(
        entryOf({ revisionBefore: index + 1, revisionAfter: index + 2 }),
      );
    expect(
      recordAgentRunProcedureV1(handBuiltLedger(entries), {
        mutationsUsed: entries.length,
      }),
    ).toEqual({ status: 'refused', reason: 'exceeds-v3-limits' });
  });

  it('refuses every spatial or authority-bearing accepted tool', () => {
    for (const tool of [
      'gimpshop.select_rect',
      'gimpshop.transform_layer',
      'gimpshop.transform_raster_layer',
      'gimpshop.resize_canvas',
      'gimpshop.revert_last_agent_change',
    ])
      expect(
        recordAgentRunProcedureV1(handBuiltLedger([entryOf({ tool })]), {
          mutationsUsed: 1,
        }),
      ).toEqual({
        status: 'refused',
        reason: 'spatial-or-authority-bearing-step',
      });
  });

  it('refuses every known mutation tool the V3 grammar cannot express', () => {
    for (const tool of [
      'gimpshop.apply_recipe',
      'gimpshop.add_adjustment',
      'gimpshop.apply_portable_look',
      'gimpshop.add_text_layer',
      'gimpshop.manage_effect',
      'gimpshop.manage_selection',
      'gimpshop.manage_layer_stack',
    ])
      expect(
        recordAgentRunProcedureV1(handBuiltLedger([entryOf({ tool })]), {
          mutationsUsed: 1,
        }),
      ).toEqual({ status: 'refused', reason: 'tool-not-expressible-in-v3' });
  });

  it('refuses an unknown tool as corruption, not as a grammar gap', () => {
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([entryOf({ tool: 'gimpshop.unknown_tool' })]),
        { mutationsUsed: 1 },
      ),
    ).toEqual({ status: 'refused', reason: 'ledger-malformed' });
  });

  it('refuses an accepted mutation without its exact one-revision proof', () => {
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([entryOf({ revisionBefore: 3, revisionAfter: 5 })]),
        { mutationsUsed: 1 },
      ),
    ).toEqual({ status: 'refused', reason: 'unproven-mutation' });
  });

  it('refuses a broken revision chain between accepted mutations', () => {
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([
          entryOf({ revisionBefore: 3, revisionAfter: 4 }),
          entryOf({ revisionBefore: 6, revisionAfter: 7 }),
        ]),
        { mutationsUsed: 2 },
      ),
    ).toEqual({ status: 'refused', reason: 'ledger-malformed' });
  });

  it('refuses arguments outside the closed grammar', () => {
    for (const args of [
      { layer: 'layer-1' },
      { layer: 'layer-1', visible: 'yes' },
      { layer: 'layer-1', opacityBps: 10_001 },
      { layer: 'layer-1', blendMode: 'not-a-mode' },
      { layer: 'layer-1', visible: true, intent: 'display text' },
      { visible: true },
    ])
      expect(
        recordAgentRunProcedureV1(handBuiltLedger([entryOf({ args })]), {
          mutationsUsed: 1,
        }),
      ).toEqual({
        status: 'refused',
        reason: 'argument-not-expressible-in-v3',
      });
  });

  it('refuses targets that cannot become one symbolic role', () => {
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([entryOf({ target: null })]),
        { mutationsUsed: 1 },
      ),
    ).toEqual({ status: 'refused', reason: 'target-not-symbolizable' });
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([
          entryOf({
            target: {
              layerId: 'local-layer-id-alpha',
              layerType: 'vector' as never,
            },
          }),
        ]),
        { mutationsUsed: 1 },
      ),
    ).toEqual({ status: 'refused', reason: 'target-not-symbolizable' });
    // One local identity observed with two types is not one bindable role.
    expect(
      recordAgentRunProcedureV1(
        handBuiltLedger([
          entryOf({ revisionBefore: 1, revisionAfter: 2 }),
          entryOf({
            revisionBefore: 2,
            revisionAfter: 3,
            target: { layerId: 'local-layer-id-alpha', layerType: 'group' },
          }),
        ]),
        { mutationsUsed: 2 },
      ),
    ).toEqual({ status: 'refused', reason: 'target-not-symbolizable' });
  });

  it('emits deterministic, byte-identical canonical JSON for the same ledger', () => {
    const build = () =>
      recordAgentRunProcedureV1(
        ledgerOf(
          accepted(4, 'layer-1', { visible: false }),
          accepted(5, 'layer-3', { opacityBps: 2_500, blendMode: 'multiply' }),
        ),
        { mutationsUsed: 2 },
      );
    const first = build();
    const second = build();
    expect(first.status).toBe('recorded');
    expect(second.status).toBe('recorded');
    if (first.status !== 'recorded' || second.status !== 'recorded') return;
    expect(first.canonicalJson).toBe(second.canonicalJson);
  });

  it('emits symbolic roles only — no layer id, handle, name, or goal text', () => {
    const recording = recordAgentRunProcedureV1(
      ledgerOf(
        accepted(1, 'layer-2', { visible: true }),
        accepted(2, 'layer-4', { opacityBps: 7_500 }),
        accepted(3, 'layer-2', { blendMode: 'screen' }),
      ),
      { mutationsUsed: 3 },
    );
    expect(recording.status).toBe('recorded');
    if (recording.status !== 'recorded') return;
    expect(recording.stepCount).toBe(3);
    expect(recording.roleCount).toBe(2);
    const json = recording.canonicalJson;
    expect(json.includes('local-layer-id')).toBe(false);
    expect(json.includes('layer-2')).toBe(false);
    expect(json.includes('layer-4')).toBe(false);
    expect(json.includes('"layer"')).toBe(false);
    expect(json.includes('doc-9f2c')).toBe(false);
    const parsed = JSON.parse(json) as {
      title: string;
      roles: readonly { key: string; label: string; accepts: string[] }[];
      body: readonly {
        id: string;
        target: { kind: string; role: string };
        args: Record<string, unknown>;
      }[];
    };
    expect(parsed.title).toBe(
      'Recorded Agent Run: 3 layer property steps on 2 layers',
    );
    expect(parsed.roles).toEqual([
      { key: 'role-1', label: 'Target layer 1', accepts: ['group'] },
      { key: 'role-2', label: 'Target layer 2', accepts: ['raster'] },
    ]);
    expect(parsed.body.map((node) => node.target.role)).toEqual([
      'role-1',
      'role-2',
      'role-1',
    ]);
    // Frozen scalar arguments are copied verbatim.
    expect(parsed.body.map((node) => node.args)).toEqual([
      { visible: true },
      { opacityBps: 7_500 },
      { blendMode: 'screen' },
    ]);
  });

  it('round-trips every expressible argument family through the real V3 importer', async () => {
    const families: readonly {
      readonly args: Record<string, unknown>;
      readonly title: string;
    }[] = [
      { args: { visible: false }, title: 'Step 1: Set visibility' },
      { args: { opacityBps: 0 }, title: 'Step 1: Set opacity' },
      { args: { opacityBps: 10_000 }, title: 'Step 1: Set opacity' },
      { args: { blendMode: 'multiply' }, title: 'Step 1: Set blend mode' },
      {
        args: { visible: true, opacityBps: 5_000, blendMode: 'normal' },
        title: 'Step 1: Set visibility and opacity and blend mode',
      },
    ];
    for (const family of families) {
      const recording = recordAgentRunProcedureV1(
        ledgerOf(accepted(10, 'layer-1', family.args)),
        { mutationsUsed: 1 },
      );
      expect(recording.status).toBe('recorded');
      if (recording.status !== 'recorded') continue;
      expect(recording.document.body[0]!.title).toBe(family.title);
      const admitted = await admitAgentProcedureVersionedWorkspacePolicy(
        recording.canonicalJson,
      );
      expect(admitted.status).toBe('admitted');
      if (admitted.status !== 'admitted') continue;
      expect(admitted.version).toBe('agent-procedure-v3');
      if (admitted.version !== 'agent-procedure-v3') continue;
      expect(admitted.audit.worstCaseMutations).toBe(1);
      expect(admitted.audit.expandedPrimitiveCount).toBe(1);
      expect(admitted.audit.roles).toHaveLength(1);
      expect(admitted.audit.reviewPolicy).toBe('after-every-mutation');
      expect(admitted.audit.worstCaseInspections).toBe(0);
      expect(admitted.audit.worstCaseAssertions).toBe(0);
    }
  });

  it('round-trips a maximum-size run at the exact admission cap', async () => {
    const recording = recordAgentRunProcedureV1(
      ledgerOf(
        accepted(1, 'layer-1', { visible: false }),
        accepted(2, 'layer-2', { opacityBps: 1 }),
        accepted(3, 'layer-3', { blendMode: 'multiply' }),
        accepted(4, 'layer-4', { visible: true, opacityBps: 9_999 }),
      ),
      { mutationsUsed: 4 },
    );
    expect(recording.status).toBe('recorded');
    if (recording.status !== 'recorded') return;
    expect(recording.stepCount).toBe(MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS);
    expect(recording.roleCount).toBe(4);
    const admitted = await admitAgentProcedureVersionedWorkspacePolicy(
      recording.canonicalJson,
    );
    expect(admitted.status).toBe('admitted');
    if (admitted.status !== 'admitted') return;
    if (admitted.version !== 'agent-procedure-v3') return;
    expect(admitted.audit.worstCaseMutations).toBe(4);
    // The admitted audit's arrays are intentionally null-prototype; use
    // indexed access rather than Array prototype methods.
    const roleKeys: string[] = [];
    for (let index = 0; index < admitted.audit.roles.length; index += 1)
      roleKeys.push(admitted.audit.roles[index]!.key);
    expect(roleKeys).toEqual(['role-1', 'role-2', 'role-3', 'role-4']);
    // The compiler agrees with the recorder's own counts.
    const compiled = await compileAgentProcedureV3(recording.document);
    expect(compiled?.budget.mutations).toBe(4);
    expect(compiled?.budget.primitiveTemplates).toBe(4);
  });

  it('keeps singular copy for a one-step, one-layer run', () => {
    const recording = recordAgentRunProcedureV1(
      ledgerOf(accepted(1, 'layer-1', { visible: false })),
      { mutationsUsed: 1 },
    );
    expect(recording.status).toBe('recorded');
    if (recording.status !== 'recorded') return;
    expect(recording.document.title).toBe(
      'Recorded Agent Run: 1 layer property step on 1 layer',
    );
  });
});
