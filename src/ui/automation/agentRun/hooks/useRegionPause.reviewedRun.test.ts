import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * OAS M4c (ADR 0088, root's ruling 5b) — the REVIEWED run's spatial path
 * pauses in place, exactly as M2 made the task run's do.
 *
 * Before this ruling a reviewed run that met a spatial goal settled at
 * `paused` behind a "Continue in Local Region Review" affordance that left
 * the run for the Automate Project takeover. Now every reviewed site that
 * recognises a spatial goal — the pre-dispatch gate in `run()` and the three
 * proposal-time sites in `executeProposal` — opens the same region pause the
 * task run opens, through the one opener, and returns the same
 * `region-pause` outcome the settlement rule answers `null` for.
 *
 * Read as source on purpose: the sites live inside a 13,000-line closure, and
 * what regressed here was WHICH sites reach the pause, not what the pause
 * does once open (`useRegionPause.test.tsx` covers that).
 */

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');

function codeOnly(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = join(dir, entry);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry))
      out.push(path);
  }
  return out;
}

const workspace = codeOnly('ui/automation/agentRun/AgentRunWorkspace.tsx');

describe('the reviewed run pauses in place for a region (ruling 5b)', () => {
  it('routes every reviewed spatial site through the one pause opener', () => {
    // The three proposal-time sites return the shared helper, which opens the
    // pause as the run's host and answers `region-pause` when it opened.
    expect(
      workspace.match(/return pauseReviewedRunForLocalRegionReview\(\);/gu)
        ?.length,
    ).toBe(3);
    const helper = workspace.slice(
      workspace.indexOf('const pauseReviewedRunForLocalRegionReview = async'),
      workspace.indexOf('if (agentGoalRequiresLocalRegionReview(runGoal)) {'),
    );
    expect(helper).toContain("openRegionPauseRef.current?.('run', regionPauseCurrent)");
    expect(helper).toContain(
      "return opened ? AGENT_RUN_REGION_PAUSE_OUTCOME_V1 : 'pause';",
    );
    // The pre-dispatch gate in `run()` opens the pause as the run's host too;
    // every live-run opening names the host `'run'` and only the Mark names
    // `'pre-run'`.
    expect(workspace.match(/openRegionPauseRef\.current\?\.\('run'(?:, regionPauseCurrent)?\)/gu)?.length).toBe(4);
    expect(workspace.match(/openRegionPauseRef\.current\?\.\('run', regionPauseCurrent\)/gu)?.length).toBe(4);
    expect(workspace.match(/openRegionPauseRef\.current\?\.\('pre-run'\)/gu)?.length).toBe(1);
    expect(workspace.match(/openRegionPauseRef\.current\?\.\(\)/gu)).toBeNull();
  });

  it('marks a region only for the pre-run Mark, never for a paused reviewed run', () => {
    const settled = workspace.slice(
      workspace.indexOf('onSettled: () => {'),
      workspace.indexOf('const [regionPauseProject, setRegionPauseProject]'),
    );
    // A reviewed run has no task grant either, so the no-grant branch must
    // tell the two apart by who opened the pause.
    expect(settled).toContain(
      "if (regionPauseHostRef.current === 'pre-run') setRegionMarked(true);",
    );
    const cancelled = workspace.slice(
      workspace.indexOf('onCancelled: () => {'),
      workspace.indexOf('onSettled: () => {'),
    );
    // Cancelling puts a LIVE run back to paused and leaves a pre-run intake
    // exactly where it was — no stage for a run that does not exist.
    expect(cancelled).toContain(
      "if (regionPauseHostRef.current === 'run') setStage('paused');",
    );
  });

  it('has no producer of the retired affordance left in src', () => {
    const producers = sourceFiles('ui').filter((path) => {
      const text = codeOnly(path);
      return (
        text.includes('Continue in Local Region Review') ||
        text.includes('LocalRegionReviewIntroduction') ||
        text.includes('LocalRegionReviewCaptureControls') ||
        text.includes('Capture & Open Local Review')
      );
    });
    expect(producers).toEqual([]);
  });
});
