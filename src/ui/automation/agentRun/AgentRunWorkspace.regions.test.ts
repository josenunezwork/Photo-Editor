import { describe, expect, it } from 'vitest';

import {
  productionSources,
  sourceFor,
  workspaceSource as workspace,
} from '@/test/agentRunRegionMembership';

/*
 * IMP59 lane R3 — the agent column's structure, held as file membership.
 *
 * IMP30 originally pinned every leaf to a byte interval inside one giant
 * workspace file. That failed loudly, but it also prevented a mechanical
 * extraction: moving a region without changing its DOM made the guard red.
 * Follow the production JSX instead. Each region owns one module, and the
 * workspace still pins the three-region stack order. The narrow browser
 * canary remains the runtime proof that goal and primary action share the
 * first screen.
 *
 * AX2 split the per-region membership declarations out of this file: each
 * region's marker list now lives in its own
 * `agentRun/run/<Region>.membership.test.ts` beside the region it describes,
 * over the shared scanner in `src/test/agentRunRegionMembership.ts`. What
 * stays here is exactly the set of claims that span files or pin the parent:
 * the three-region stack and its order, the two-mount ledger total, the
 * parent-root keymap boundary and presentation pins, and the run-core
 * anti-redrill guard.
 */
describe('agent column regions', () => {
  it('stacks exactly three region modules in intake / stream / decision order', () => {
    const mounts = [
      '<AgentRunIntakeRegion',
      '<AgentRunStreamRegion',
      '<AgentRunDecisionRegion',
    ];
    const regionMounts = [...productionSources.values()].flatMap(
      (source) => source.match(/<AgentRunRegion\b/gu) ?? [],
    );
    expect(regionMounts).toHaveLength(3);
    for (const mount of mounts)
      expect(workspace.match(new RegExp(mount, 'gu'))?.length).toBe(1);
    expect(workspace.indexOf(mounts[0])).toBeLessThan(
      workspace.indexOf(mounts[1]),
    );
    expect(workspace.indexOf(mounts[1])).toBeLessThan(
      workspace.indexOf(mounts[2]),
    );

    // The intake mount carries `headingHidden` ahead of `region` (OAS M6), so
    // the pin allows props before the literal and still requires the literal.
    expect(sourceFor('agentRun/run/AgentRunIntakeRegion.tsx')).toMatch(
      /<AgentRunRegion\b[^>]*\bregion="intake"/u,
    );
    expect(sourceFor('agentRun/run/AgentRunStreamRegion.tsx')).toMatch(
      /<AgentRunRegion\s+region="stream"/u,
    );
    expect(sourceFor('agentRun/run/AgentRunDecisionRegion.tsx')).toMatch(
      /<AgentRunRegion\s+region="decision"/u,
    );
  });

  /*
   * OAS M6 (root's decision 18 review, finding 2) — the two reference
   * disclosures (the capability catalog, the operation policy) are mounted
   * AFTER the three regions, beside Run Settings & Privacy, never in the
   * header above the prompt; and the pre-run chrome hides itself when empty,
   * so no blank band stands between the header and the intake.
   */
  it('mounts the reference disclosures below the regions and keeps the header to its title', () => {
    const header = workspace.indexOf('<AgentRunWorkspaceHeader');
    const decision = workspace.indexOf('<AgentRunDecisionRegion');
    const disclosures = workspace.indexOf('<AgentRunReferenceDisclosures');
    const settings = workspace.indexOf('<AgentRunSettingsRegion');
    expect(header).toBeGreaterThan(0);
    expect(header).toBeLessThan(workspace.indexOf('<AgentRunIntakeRegion'));
    expect(decision).toBeLessThan(disclosures);
    expect(disclosures).toBeLessThan(settings);
    expect(workspace.match(/<AgentRunReferenceDisclosures/gu)).toHaveLength(1);
    const headerMount = workspace.slice(header, workspace.indexOf('/>', header));
    expect(headerMount).not.toContain('onOpenOperationPolicy');
    expect(headerMount).not.toContain('onExploreCapabilities');
    // The class literal, not the word: the comment beside it quotes the rule.
    expect(sourceFor('agentRun/run/AgentRunPreRunChrome.tsx')).toContain(
      "'flex flex-col gap-3 border-b border-border p-4 empty:hidden'",
    );
  });

  it('keeps exactly two ledger surfaces across the whole region universe', () => {
    const ledgerMounts = [...productionSources.values()].flatMap(
      (source) => source.match(/<AgentRunLedgerRegion>/gu) ?? [],
    );
    expect(ledgerMounts).toHaveLength(2);
  });

  it('keeps the workspace root as an automation keymap boundary', () => {
    // `isAutomationWorkspaceTarget` (src/lib/shell/keymap.ts) is what makes the
    // editor's global keymap yield the whole event to agent UI.
    expect(workspace).toContain('data-automation-workspace-host="true"');
  });

  it('frames itself flush inside the dedicated workspace and boxed everywhere else', () => {
    expect(workspace).toMatch(/presentation = ["']boxed["']/u);
    expect(workspace).toMatch(
      /presentation === ["']workspace["']\n {10}\? ["']min-w-0 w-full overflow-hidden bg-panel["']/u,
    );
    expect(workspace).toContain(
      'data-agent-run-presentation={presentation}',
    );
  });

  it('keeps the run core off the region props — a core fact rides the context, never a prop', () => {
    // AX2 anti-redrill guard. The ten run-core facts travel to the three
    // regions over AgentRunCoreContext; re-adding one as a prop re-splits the
    // seam five files wide, and tsc cannot catch it (an unused-but-supplied
    // prop is legal). Promotion of an eleventh field into the core is a
    // workspace-lane change; demotion of one of these ten back to a prop is
    // this assertion going red.
    const CORE_FIELDS = [
      'activeRunSource',
      'controllerRef',
      'focus',
      'pendingPlanReview',
      'pendingProposalReview',
      'rendererRecoveryRequired',
      'runIdRef',
      'spatialGoal',
      'stage',
      'statusCode',
    ] as const;
    const REGION_PATHS = [
      'agentRun/run/AgentRunIntakeRegion.tsx',
      'agentRun/run/AgentRunStreamRegion.tsx',
      'agentRun/run/AgentRunDecisionRegion.tsx',
    ] as const;
    const intakeMount = workspace.indexOf('<AgentRunIntakeRegion');
    const receiptMount = workspace.indexOf('<AgentRunReceiptRegion');
    expect(intakeMount).toBeGreaterThan(0);
    expect(receiptMount).toBeGreaterThan(intakeMount);
    const regionMounts = workspace.slice(intakeMount, receiptMount);
    for (const field of CORE_FIELDS) {
      for (const path of REGION_PATHS) {
        expect(
          sourceFor(path),
          `${field} must ride the run core, not ${path}'s props`,
        ).not.toContain(`readonly ${field}:`);
      }
      expect(
        regionMounts,
        `${field} must not be re-drilled at a region mount`,
      ).not.toContain(`${field}={${field}}`);
    }
  });
});
