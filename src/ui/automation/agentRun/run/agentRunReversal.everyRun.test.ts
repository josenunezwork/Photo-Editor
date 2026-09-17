import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * ── OAS M4 (ADR 0088) — REVERSAL ON EVERY RUN ────────────────────────────────
 *
 * A one-prompt run used to settle with nothing a person could undo. Not
 * because its edits were unrecoverable — they were journalled by the same
 * runner, against the same editor history, as every other run — but because
 * the three controls that offer that recovery live in the decision region, and
 * the decision region sat on the far side of a posture ternary the one-prompt
 * run never crossed.
 *
 * M4 removed the ternary. What has to stay true afterwards is narrower and
 * more durable than "the ternary is gone": the reversal controls must have ONE
 * mount each, in the region that renders for every run, gated on whether the
 * run left something to reverse — never on which rung it declared, which
 * grant it holds, or which posture opened it.
 *
 * This file is that invariant, read off the source as code (comments blanked,
 * so prose naming a forbidden token is documentation rather than a violation).
 * It is deliberately not a render test: a render proves one arrangement, and
 * the thing that regressed here was which arrangements are reachable at all.
 */

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const DECISION_REGION = 'ui/automation/agentRun/run/AgentRunDecisionRegion.tsx';
const WORKSPACE = 'ui/automation/agentRun/AgentRunWorkspace.tsx';

/**
 * Comment prose blanked, byte offsets and line structure preserved. The place
 * a banned token is most likely to appear in prose is the comment explaining
 * why it is banned, and a guard that fires on its own documentation teaches
 * people to delete the explanation (`src/test/agentRunRegionMembership.ts`
 * learned this as the IMP61D AC-14 landmine).
 */
const blankComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name))
      files.push(path);
  }
  return files;
}

const code = (path: string) =>
  blankComments(readFileSync(join(ROOT, path), 'utf8'));

/** The three controls ADR 0088 requires a settled run to offer. */
const REVERSAL_MOUNTS = [
  '<RunRollbackControl',
  '<RunCheckpointList',
  '<DeferredMilestoneReview',
] as const;

describe('reversal is offered on every run (OAS M4, ADR 0088)', () => {
  it('mounts each reversal control exactly once, in the region every run renders', () => {
    const owners = new Map<string, string[]>();
    for (const path of sourceFiles('ui'))
      for (const mount of REVERSAL_MOUNTS)
        if (code(path).includes(mount))
          owners.set(mount, [...(owners.get(mount) ?? []), path.split(sep).join('/')]);
    for (const mount of REVERSAL_MOUNTS)
      expect(owners.get(mount), `${mount} must have one production mount`).toEqual([
        DECISION_REGION,
      ]);
  });

  it('gates them on what the run left behind, never on the rung it declared', () => {
    const region = code(DECISION_REGION);
    // The one gate: a receipt, or a proven rollback context. Both are facts
    // about the run's journal and the editor's history — neither can be
    // reached by asking which rung minted the grant.
    expect(region).toContain('{hasRunReceipt || rollbackContext !== null ? (');
    for (const rung of [
      'proofRule',
      'autopilotPosture',
      'autopilotRun',
      'autopilotActive',
      'agentRunPosture',
      'initialPosture',
      'AgentAutopilotTaskGrant',
      'each-mutation',
      'marked-region',
      'checked-local',
    ])
      expect(region, `${rung} must not decide whether a run can be undone`).not.toContain(
        rung,
      );
  });

  it('leaves no posture between a run and its own decision region', () => {
    /*
     * The exact shape that hid reversal from a one-prompt run: the region was
     * inside `{autopilotPosture ? <AutopilotPanel …/> : <>…</>}`. One surface
     * now, so the word itself is the thing to keep out of the workspace.
     */
    const workspace = code(WORKSPACE);
    expect(workspace).not.toContain('autopilotPosture');
    expect(workspace).not.toContain('initialPosture');
    expect(workspace).toContain('<AgentRunDecisionRegion');
    expect(
      workspace.match(/<AgentRunDecisionRegion/gu)?.length,
      'one decision region, mounted once',
    ).toBe(1);
  });

  it('adds no second execution path for a rollback a one-prompt run presses', () => {
    /*
     * ADR 0088 § Decision: "no fifth workspace… no new door". The decision
     * region receives `onRollback`/`onRewind` as explicit props from the
     * workspace's single `executeRunRewind` port, and M4 changed only WHERE
     * that region renders. `agentRunRollback.test.ts`'s human-gesture
     * allowlist is the population guard; this is the one occurrence that
     * milestone could plausibly have doubled.
     */
    const workspace = code(WORKSPACE);
    expect(workspace.match(/onRollback=\{/gu)?.length).toBe(1);
    expect(workspace.match(/onRewind=\{/gu)?.length).toBe(1);
    expect(workspace).toContain('onRollback={executeRunRollback}');
    expect(workspace).toContain('onRewind={executeRunRewind}');
  });

  it('keeps the ledger — the run receipt — out of every rung-shaped predicate', () => {
    const shell = code('ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx');
    const ledger = shell.slice(shell.indexOf('const ledger = ('));
    expect(ledger).not.toBe('');
    expect(ledger).not.toContain('agentRunPosture');
  });
});
