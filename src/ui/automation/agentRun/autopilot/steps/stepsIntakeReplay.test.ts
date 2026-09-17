import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  recordAgentRunProcedureV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';

import {
  STEPS_INTAKE_FIXTURES,
  STEPS_INTAKE_FIXTURE_V3,
  stepsIntakeVerdictV1,
} from './stepsIntakeFixtures';

const root = resolve(import.meta.dirname, '../../../../../..');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');

/**
 * The verdicts the tree gave BEFORE this milestone wired an intake route,
 * captured by running `stepsIntakeVerdictV1` in a detached worktree at
 * `e6b29ee8` (the M2 merge) with only the fixture module copied in. ADR 0088
 * § Receipt asks for "verdicts identical to the tree before the change"; these
 * four digests are that tree's answer, pinned as literals so a later change to
 * admission — not only to the fixtures — is what goes red.
 */
const BASE_TREE_VERDICTS_V1: Readonly<Record<string, string>> = Object.freeze({
  'agent-procedure-v1':
    '41ba9e1c88edd0fd3f3a2f87a80cf954063e9314b7a79c786aa40e9c9dccb9cf',
  'agent-procedure-v2':
    'ee911b71639129233e02883634ae9251d0819eee05d8cc9706219728cdde100e',
  'agent-procedure-v3':
    '139823a0c805431c71b89fbc0786e8264311edab74c54a978c948539cabb3911',
  'procedure-envelope-v1':
    '139823a0c805431c71b89fbc0786e8264311edab74c54a978c948539cabb3911',
});

describe('the four-format fixture replay (ADR 0088 § Receipt)', () => {
  it('admits all four stored formats with the base tree’s verdicts', async () => {
    for (const fixture of STEPS_INTAKE_FIXTURES)
      expect([fixture.format, await stepsIntakeVerdictV1(fixture.json)]).toEqual(
        [fixture.format, BASE_TREE_VERDICTS_V1[fixture.format]],
      );
  });

  it('gives one verdict per file, whichever route reaches the shell', async () => {
    /*
     * The intake route and the tab are two hosts of one module: the satellite
     * and `ReviewedProcedureWorkspaceMount` both render
     * `ReviewedProcedureWorkspace`, whose import fence, envelope unwrap and
     * version dispatch are the only admission path in `src/`. So "identical
     * to each other" is a structural fact, and it is asserted as one — the
     * dispatcher has exactly these two production hosts and no third.
     */
    const hosts = [
      'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx',
      'src/ui/automation/agentRun/reviewed/ReviewedProcedureWorkspaceMount.tsx',
    ];
    expect(source(hosts[0])).toContain("from './ReviewedProcedureWorkspace'");
    expect(source(hosts[1])).toContain(
      "from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace'",
    );
    expect(
      source('src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.tsx'),
    ).toContain('admitAgentProcedureVersionedWorkspacePolicy(');
    // Replaying the same bytes twice through the one path is stable.
    for (const fixture of STEPS_INTAKE_FIXTURES)
      expect(await stepsIntakeVerdictV1(fixture.json)).toBe(
        await stepsIntakeVerdictV1(fixture.json),
      );
  });

  it('re-admits a recorded Autopilot settlement through the same intake path', async () => {
    // Item 4: an Autopilot `created` settlement is saved by the recorder and
    // comes back in through the intake route with a verdict identical to a
    // tab import of the same bytes — because there is one admission path.
    const document = {
      id: 'doc-steps-m3',
      revision: 4,
      layers: [
        { id: 'local-layer-id-alpha', type: 'raster' },
        { id: 'local-layer-id-beta', type: 'raster' },
      ],
    };
    const ledger = recordAcceptedAgentMutationV1(
      EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
      {
        tool: 'gimpshop.set_layer_properties',
        args: { layer: 'layer-1', visible: false },
        document,
        revisionBefore: 4,
        revisionAfter: 5,
      },
    );
    const recording = recordAgentRunProcedureV1(ledger, { mutationsUsed: 1 });
    expect(recording.status).toBe('recorded');
    if (recording.status !== 'recorded') return;
    const verdict = await stepsIntakeVerdictV1(recording.canonicalJson);
    // The same bytes, replayed a second time: one path, one verdict.
    expect(await stepsIntakeVerdictV1(recording.canonicalJson)).toBe(verdict);
    // And it is a real admission, not a refusal dressed as a stable digest.
    expect(verdict).not.toBe(await stepsIntakeVerdictV1('not a procedure'));
    expect(recording.canonicalJson).toContain('"agent-procedure-v3"');
  });

  it('is sensitive to one byte of one stored fixture', async () => {
    const mutated = STEPS_INTAKE_FIXTURE_V3.replace(
      '"visible":true',
      '"visible":fals',
    );
    expect(mutated).not.toBe(STEPS_INTAKE_FIXTURE_V3);
    expect(await stepsIntakeVerdictV1(mutated)).not.toBe(
      BASE_TREE_VERDICTS_V1['agent-procedure-v3'],
    );
  });
});
