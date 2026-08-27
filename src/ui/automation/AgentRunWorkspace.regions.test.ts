import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * IMP59 lane R3 — the agent column's structure, held as file membership.
 *
 * IMP30 originally pinned every leaf to a byte interval inside one giant
 * workspace file. That failed loudly, but it also prevented a mechanical
 * extraction: moving a region without changing its DOM made the guard red.
 * Follow the production JSX instead. Each region owns one module, the matrix
 * below states which mounts belong there, and the workspace still pins the
 * three-region stack order. The narrow browser canary remains the runtime
 * proof that goal and primary action share the first screen.
 */
const AUTOMATION_ROOT = import.meta.dirname;
const WORKSPACE_PATH = join(AUTOMATION_ROOT, 'AgentRunWorkspace.tsx');
const REGION_ROOT = join(AUTOMATION_ROOT, 'runWorkspace');

// IMP61D: extractions from the workspace land as `.ts` hooks and pure modules,
// not only `.tsx` regions. Admit both so a marker moved into a `.ts` file
// cannot silently leave this scanner's universe.
function productionSourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...productionSourceFiles(path));
    else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name))
      files.push(path);
  }
  return files.sort();
}

const workspace = readFileSync(WORKSPACE_PATH, 'utf8');
const productionSources = new Map(
  productionSourceFiles(REGION_ROOT).map((path) => [
    relative(AUTOMATION_ROOT, path).split(sep).join('/'),
    readFileSync(path, 'utf8'),
  ]),
);
// Keep the now-thin parent in the ownership universe too: a marker moved
// directly above the extracted intake module must fail just as it did before.
productionSources.set('AgentRunWorkspace.tsx', workspace);

const REGION_MEMBERSHIP = {
  'runWorkspace/AgentRunIntakeRegion.tsx': [
    '<GoalComposer',
    '<PlanModeToggle',
    'data-agent-run-primary-action',
    '<AgentRunSourceSelector',
    '<GoalComposerHelpers',
  ],
  'runWorkspace/AgentRunStreamRegion.tsx': [
    '<AgentRunBudgetHud',
    'id="agent-run-connection-status"',
    '<AgentRunStatusPanel',
  ],
  'runWorkspace/AgentRunDecisionRegion.tsx': [
    '{pendingPlanReview ? (',
    '{pendingProposalReview ? (',
    '<AgentConversationThread',
    '<DeferredMilestoneReview',
    '<AgentRepairOfferCard',
    '<RunRollbackControl',
    '<RunCheckpointList',
    '<SaveRunAsProcedure',
  ],
  'runWorkspace/AgentRunReceiptRegion.tsx': ['<RunReceiptTail'],
  'runWorkspace/AgentRunHistoryRegion.tsx': ['<RunHistoryDisclosure'],
} as const;

const PRIMARY_ACTION_OWNERS = [
  'runWorkspace/AgentRunIntakeRegion.tsx',
  'runWorkspace/AgentRunStreamRegion.tsx',
  'runWorkspace/AgentWorkspaceShell.tsx',
] as const;

const sourceFor = (path: keyof typeof REGION_MEMBERSHIP): string => {
  const source = productionSources.get(path);
  expect(source, `expected production region module ${path}`).toBeDefined();
  return source!;
};

const expectOwnedMounts = (
  expectedPath: keyof typeof REGION_MEMBERSHIP,
): void => {
  const expectedSource = sourceFor(expectedPath);
  for (const needle of REGION_MEMBERSHIP[expectedPath]) {
    expect(expectedSource, `${needle} belongs in ${expectedPath}`).toContain(
      needle,
    );
    const containing = [...productionSources.entries()]
      .filter(([, source]) => source.includes(needle))
      .map(([path]) => path);
    // The marker deliberately appears on both phase actions and in the
    // shell's active-action focus selector. Pin all three owners so a new
    // pre-intake or auxiliary occurrence cannot become the first action.
    const expectedOwners =
      needle === 'data-agent-run-primary-action'
        ? PRIMARY_ACTION_OWNERS
        : [expectedPath];
    expect(containing, `${needle} has unexpected production owners`).toEqual(
      expectedOwners,
    );
  }
};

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

    expect(sourceFor('runWorkspace/AgentRunIntakeRegion.tsx')).toMatch(
      /<AgentRunRegion\s+region="intake"/u,
    );
    expect(sourceFor('runWorkspace/AgentRunStreamRegion.tsx')).toMatch(
      /<AgentRunRegion\s+region="stream"/u,
    );
    expect(sourceFor('runWorkspace/AgentRunDecisionRegion.tsx')).toMatch(
      /<AgentRunRegion\s+region="decision"/u,
    );
  });

  it('keeps asking and arming mounts in the intake module', () => {
    expectOwnedMounts('runWorkspace/AgentRunIntakeRegion.tsx');
  });

  it('keeps live run feedback and actions in the stream module', () => {
    expectOwnedMounts('runWorkspace/AgentRunStreamRegion.tsx');
  });

  it('keeps reviewed decisions and recovery in the decision module', () => {
    expectOwnedMounts('runWorkspace/AgentRunDecisionRegion.tsx');
  });

  it('keeps the current next action immediately ahead of optional run setup', () => {
    const intake = sourceFor('runWorkspace/AgentRunIntakeRegion.tsx');
    const goal = intake.indexOf('<GoalComposer');
    const primary = intake.indexOf('data-agent-run-primary-action');
    const planMode = intake.indexOf('<PlanModeToggle');
    const between = intake.slice(goal, primary);
    expect(goal).toBeGreaterThan(0);
    expect(goal).toBeLessThan(primary);
    expect(primary).toBeLessThan(planMode);
    expect(between).not.toContain('<AgentRunBudgetHud');
    expect(between).not.toContain('<PlanModeToggle');
    expect(between).not.toContain('{pendingPlanReview ? (');
    expect(between).not.toContain('{pendingProposalReview ? (');
    expect(between).not.toContain('<AgentConversationThread');
    expect(between).not.toContain('<DeferredMilestoneReview');
  });

  it('keeps both ledger surfaces inside the ledger portal boundary', () => {
    const ledgerMounts = [...productionSources.values()].flatMap(
      (source) => source.match(/<AgentRunLedgerRegion>/gu) ?? [],
    );
    expect(ledgerMounts).toHaveLength(2);
    for (const path of [
      'runWorkspace/AgentRunReceiptRegion.tsx',
      'runWorkspace/AgentRunHistoryRegion.tsx',
    ] as const) {
      expectOwnedMounts(path);
      const source = sourceFor(path);
      expect(source.match(/<AgentRunLedgerRegion>/gu)?.length).toBe(1);
    }
  });

  it('keeps the workspace root as an automation keymap boundary', () => {
    // `isAutomationWorkspaceTarget` (src/lib/keymap.ts) is what makes the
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
      'runWorkspace/AgentRunIntakeRegion.tsx',
      'runWorkspace/AgentRunStreamRegion.tsx',
      'runWorkspace/AgentRunDecisionRegion.tsx',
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
