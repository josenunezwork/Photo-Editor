import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { admitAgentProcedureVersionedWorkspacePolicy } from '@/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy';
import { sha256Text } from '@/lib/automation/core/index';
import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  recordAgentRunProcedureV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';

import {
  STEPS_INTAKE_FIXTURES,
  STEPS_INTAKE_FIXTURE_V3,
  STEPS_INTAKE_MAX_IMPORT_BYTES_V1,
  stepsIntakeOverFenceFixtureV1,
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

  it('refuses a stored file the product would refuse, at the product’s bound', async () => {
    /*
     * OAS M4 item 8(b), from M3's audit carry-forward. The replay reproduced
     * the shell's admission order but began one step too late: the shell
     * refuses anything over its import fence BEFORE it unwraps or dispatches,
     * and the replay never asked. A receipt that exists to say what the
     * product does with stored files has to include the answer "it refuses
     * this one".
     *
     * The bound is pinned to the shell's own source, as code with its comments
     * blanked, so raising it there without raising it here goes red rather
     * than diverging in silence. `toContain` on a literal is deliberate: a
     * `toBe` on a number recomputed from the same constant could not tell an
     * import from a re-typed literal, which is the mistake M1 found with a
     * mutation that stayed green.
     */
    const shell = source(
      'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.tsx',
    )
      .replace(/\/\*[\s\S]*?\*\//gu, ' ')
      .replace(/(^|[^:])\/\/.*$/gmu, '$1');
    expect(shell).toContain(
      `const MAX_IMPORT_BYTES = ${STEPS_INTAKE_MAX_IMPORT_BYTES_V1.toLocaleString('en-US').replace(/,/gu, '_')};`,
    );
    const overFence = stepsIntakeOverFenceFixtureV1();
    const refused = await stepsIntakeVerdictV1(overFence);
    // A refusal, and not any admission: distinct from all four stored formats.
    for (const fixture of STEPS_INTAKE_FIXTURES)
      expect(refused).not.toBe(await stepsIntakeVerdictV1(fixture.json));
    /*
      The fence runs BEFORE the dispatcher, and says so. Handing the same bytes
      straight to `admitAgentProcedureVersionedWorkspacePolicy` gets a
      different answer — the dispatcher has its own reason for refusing a file
      this large, and it is not the product's reason. A replay that skipped the
      fence would return the dispatcher's verdict here, so this is the
      assertion that fails when the fence leaves the replay path.
    */
    const dispatcherOnly = await admitAgentProcedureVersionedWorkspacePolicy(
      overFence,
      undefined,
    );
    expect(dispatcherOnly.status).not.toBe('admitted');
    expect(refused).not.toBe(
      await sha256Text(
        JSON.stringify({
          status: dispatcherOnly.status,
          code: 'code' in dispatcherOnly ? dispatcherOnly.code : undefined,
        }),
      ),
    );
    // And the same file one byte under the fence is admitted, so the refusal
    // is the FENCE's doing and not the fixture's shape.
    const underFence = JSON.stringify({
      ...(JSON.parse(STEPS_INTAKE_FIXTURE_V3) as Record<string, unknown>),
      title: 'V',
    });
    expect(await stepsIntakeVerdictV1(underFence)).not.toBe(refused);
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
