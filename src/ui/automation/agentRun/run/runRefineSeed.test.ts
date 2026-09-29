import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_PROCEDURE_RECORDER_VERSION,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import { buildRunRefineSeedV1 } from './runRefineSeed';

function ledger(
  entries: readonly {
    readonly tool: string;
    readonly args: Readonly<Record<string, unknown>>;
  }[],
  overflowed = false,
): AgentAcceptedMutationLedgerV1 {
  return Object.freeze({
    version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
    entries: Object.freeze(
      entries.map((entry, index) =>
        Object.freeze({
          tool: entry.tool,
          args: Object.freeze({ ...entry.args }),
          target: null,
          revisionBefore: index + 1,
          revisionAfter: index + 2,
        }),
      ),
    ),
    overflowed,
  });
}

describe('buildRunRefineSeedV1 gates', () => {
  it('returns null for an empty ledger', () => {
    expect(
      buildRunRefineSeedV1('warm it up', EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1),
    ).toBeNull();
  });

  it('returns null for an overflowed ledger even with entries', () => {
    expect(
      buildRunRefineSeedV1(
        'warm it up',
        ledger([{ tool: 'set_layer_properties', args: { opacityBps: 8000 } }], true),
      ),
    ).toBeNull();
  });
});

describe('buildRunRefineSeedV1 goal fidelity', () => {
  it('carries the goal byte-identically, whitespace and newline included', () => {
    const goal = '  make the sky warmer\nand keep the grass  ';
    const seed = buildRunRefineSeedV1(
      goal,
      ledger([{ tool: 'set_layer_properties', args: { opacityBps: 8000 } }]),
    );
    expect(seed).not.toBeNull();
    expect(seed!.goal).toBe(goal);
    expect(seed!.version).toBe('run-refine-seed-v1');
    expect(seed!.advisoryOnly).toBe(true);
  });
});

describe('buildRunRefineSeedV1 kept values', () => {
  it('lists one kept row per ledger entry, in commit order', () => {
    const seed = buildRunRefineSeedV1(
      'goal',
      ledger([
        { tool: 'add_adjustment_layer', args: { kind: 'curves' } },
        { tool: 'set_layer_properties', args: { opacityBps: 8000 } },
      ]),
    );
    expect(seed!.kept.map((kept) => kept.tool)).toEqual([
      'add_adjustment_layer',
      'set_layer_properties',
    ]);
    expect(seed!.kept.map((kept) => kept.label)).toEqual([
      'Add adjustment layer',
      'Set layer properties',
    ]);
  });

  it('renders bounded scalars through the shared humanization rules', () => {
    const seed = buildRunRefineSeedV1(
      'goal',
      ledger([
        {
          tool: 'set_layer_properties',
          args: { opacityBps: 8000, visible: true, name: 'Sky' },
        },
      ]),
    );
    expect(seed!.kept[0]!.values).toEqual([
      { label: 'Opacity', value: '80%' },
      { label: 'Visibility', value: 'Visible' },
      { label: 'name', value: 'Sky' },
    ]);
  });

  it('omits targeting keys and non-scalar arguments from the value list', () => {
    const seed = buildRunRefineSeedV1(
      'goal',
      ledger([
        {
          tool: 'apply_adjustment',
          args: {
            layer: 'Background',
            target: 'layer-1',
            points: [1, 2, 3],
            nested: { a: 1 },
            radius: 4,
          },
        },
      ]),
    );
    expect(seed!.kept[0]!.values).toEqual([{ label: 'radius', value: '4 px' }]);
  });
});
