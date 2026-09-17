import { readFileSync } from 'node:fs';
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ReviewedProcedureWorkspace } from './ReviewedProcedureWorkspace';

const root = resolve(import.meta.dirname, '../../../../../..');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');
/**
 * Comments removed. A prose mention of a minting function is documentation,
 * not a call — M1 learned the opposite mistake (a `toBe` on a number that
 * could not tell an import from a re-typed literal), so both scans below read
 * code alone.
 */
const codeOnly = (path: string) =>
  source(path)
    .replace(/\/\*[\s\S]*?\*\//gu, ' ')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1');

function sourceFiles(directory: string): string[] {
  const absolute = resolve(root, directory);
  const files: string[] = [];
  for (const entry of readdirSync(absolute)) {
    const full = join(absolute, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(join(directory, entry)));
      continue;
    }
    if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry))
      files.push(join(directory, entry));
  }
  return files;
}

describe('the steps pause reaches the shipped runner, not a fork (ADR 0088)', () => {
  it('renders the same shell module the tab mount renders', async () => {
    const satellite = source(
      'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx',
    );
    const mount = source(
      'src/ui/automation/agentRun/reviewed/ReviewedProcedureWorkspaceMount.tsx',
    );
    // Both hosts import the shell module by name (the satellite as a sibling,
    // the mount by alias), so the component identity below is the identity
    // both render.
    expect(satellite).toContain("from './ReviewedProcedureWorkspace'");
    expect(mount).toContain(
      "from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace'",
    );
    const satelliteModule = await import('./StepsPauseWorkspace');
    const mountModule = await import(
      '@/ui/automation/agentRun/reviewed/ReviewedProcedureWorkspaceMount'
    );
    expect(typeof satelliteModule.StepsPauseWorkspace).toBe('function');
    expect(typeof mountModule.ReviewedProcedureWorkspaceMount).toBe('function');
    // One module instance of the shell for both hosts: a second copy of the
    // admission shell (and therefore of the V3 runner it dispatches into)
    // would make these two imports different objects.
    const shellAgain = await import('./ReviewedProcedureWorkspace');
    expect(shellAgain.ReviewedProcedureWorkspace).toBe(
      ReviewedProcedureWorkspace,
    );
  });

  it('adds no minting site for the one-use reviewed-preview activation', () => {
    const callers = sourceFiles('src')
      .filter((path) =>
        /\bmintAgentProcedureReviewActivationV3\s*\(/u.test(codeOnly(path)),
      )
      .sort();
    // ADR 0088 invariant 1: the activation is minted by a human gesture on an
    // exact preview inside the V3 runner, and the grant is neither a
    // prerequisite for it nor a substitute. This milestone opened a second
    // door onto that runner; it added no second door onto the mint.
    expect(callers).toEqual([
      'src/lib/automation/procedure/agentProcedureExecutionContractV3.ts',
      'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.tsx',
    ]);
  });

  it('keeps the steps satellite a host: no runner, no interpreter, no compiler', () => {
    const satellite = codeOnly(
      'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx',
    );
    for (const forbidden of [
      'agentProcedureInterpreterV3',
      'compileAgentProcedureV3',
      'mintAgentProcedureReviewActivationV3',
      'consumeAgentProcedureMilestoneExecutionPermitV3',
      'admitAgentProcedureVersionedWorkspacePolicy',
    ])
      expect(satellite).not.toContain(forbidden);
  });

  it('offers the settlement control on the one-prompt run too', () => {
    const workspace = codeOnly(
      'src/ui/automation/agentRun/AgentRunWorkspace.tsx',
    );
    /*
     * What gated it until M3: the whole reviewed chrome — the pre-run chrome,
     * every `AgentRunRegion`, and with them `AgentRunDecisionRegion`, which is
     * the only thing that renders `SaveRunAsProcedure` — sat in the ELSE arm
     * of one ternary, `{autopilotPosture ? <AutopilotPanel …/> : <>…</>}`. A
     * one-prompt run therefore reached no settlement control at all, however
     * it ended. M3 answered that by rendering a SECOND mount in the THEN arm.
     *
     * M4 answered it properly: there is no ternary and no second mount. The
     * decision region renders for every run, so the one recorder the reviewed
     * posture always had is the one a one-prompt run reaches too. This case
     * now pins the fact that made M3's duplicate necessary — and pins that the
     * duplicate is gone, so nobody re-adds a second settlement control beside
     * the one that is always there.
     */
    expect(workspace).not.toContain('autopilotPosture');
    expect(workspace).not.toContain('LazyAutopilotSaveRunAsProcedure');
    // One recorder, in the region that renders for every run.
    expect(
      source('src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx'),
    ).toContain('<SaveRunAsProcedure');
    const decisionMounts = sourceFiles('src').filter((path) =>
      codeOnly(path).includes('<SaveRunAsProcedure'),
    );
    expect(decisionMounts).toEqual([
      'src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx',
    ]);
  });

});
