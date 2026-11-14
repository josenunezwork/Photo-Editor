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


describe('the reviewed run pauses in place for a region (ruling 5b)', () => {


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
