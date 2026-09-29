import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { expect } from 'vitest';

/*
 * AX2 — the shared scanner behind the Agent Run region-membership suites.
 *
 * The invariant this module owns: region membership is declared beside the
 * region it describes, while the scanned universe stays whole. Each
 * `agentRun/<topic>/<Region>.membership.test.ts` file declares only its own
 * marker strings and calls `expectOwnedMounts` here; the walker, the source
 * map, and the ownership assertion live in exactly one place, so two lanes
 * adding mounts to different regions edit different files without either one
 * shrinking what the other's guard can see.
 *
 * This module is test-only and must never be imported by production code —
 * and it deliberately contains no region marker string, because every
 * extracted workspace/topic module is inside its own walked universe.
 */

const AUTOMATION_ROOT = join(import.meta.dirname, '..', 'ui', 'automation');
const WORKSPACE_PATH = join(
  AUTOMATION_ROOT,
  'agentRun',
  'AgentRunWorkspace.tsx',
);
const AGENT_RUN_ROOT = join(AUTOMATION_ROOT, 'agentRun');
const REGION_ROOTS = [
  'workspace',
  'ghost',
  'hooks',
  'plan',
  'proposal',
  'provider',
  'repair',
  'run',
].map((directory) => join(AGENT_RUN_ROOT, directory));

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

/** The raw text of `AgentRunWorkspace.tsx`, for parent-locality assertions. */
export const workspaceSource = readFileSync(WORKSPACE_PATH, 'utf8');

/**
 * Every production source in the extracted workspace/topic membership
 * universe, keyed by path relative to `src/ui/automation/`. Keep the now-thin
 * parent in the ownership universe too: a marker moved directly above the
 * extracted intake module must fail just as it did before. The other stable
 * root surfaces are outside this region-mount invariant.
 */
export const productionSources = new Map(
  REGION_ROOTS.flatMap((root) => productionSourceFiles(root)).map((path) => [
    relative(AUTOMATION_ROOT, path).split(sep).join('/'),
    readFileSync(path, 'utf8'),
  ]),
);
productionSources.set('agentRun/AgentRunWorkspace.tsx', workspaceSource);

/**
 * Blank comment prose before the ownership scan, preserving both line
 * structure and byte offsets: block-comment interiors and whole-line `//`
 * comments become spaces; code — string literals included — is untouched.
 *
 * The written precedent is `scripts/check-ui-contract.ts`'s
 * `blankBlockComments`: the place a banned pattern is most likely to appear
 * in prose is a comment explaining why it is banned, and a guard that fires
 * on its own documentation teaches people to delete the explanation. Before
 * this strip, a new module that merely *quoted* a region marker in a comment
 * became a "production owner" of that mount (the IMP61D AC-14 landmine).
 * Reimplemented locally because `src/test/` must not import from `scripts/`.
 */
const blankComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));

const blankedSources = new Map(
  [...productionSources.entries()].map(([path, source]) => [
    path,
    blankComments(source),
  ]),
);

/**
 * The one marker with several legitimate owners: the primary-action
 * attribute deliberately appears on both phase actions and in the shell's
 * active-action focus selector. The exact owner set has one home so a new
 * pre-intake or auxiliary occurrence cannot become the first action.
 */
export const PRIMARY_ACTION_OWNERS = [
  'agentRun/workspace/AgentWorkspaceShell.tsx',
  'agentRun/run/AgentRunIntakeRegion.tsx',
  'agentRun/run/AgentRunStreamRegion.tsx',
  'agentRun/run/RunContinuationCard.tsx',
] as const;

/** Raw production source for `path`, failing loudly when the module is gone. */
export const sourceFor = (path: string): string => {
  const source = productionSources.get(path);
  expect(source, `expected production region module ${path}`).toBeDefined();
  return source!;
};

/**
 * One membership marker: a needle owned exclusively by the declaring region
 * file, or — where a mount legitimately appears in several modules — a
 * needle with its exact owner list spelled out.
 */
export type RegionMembershipMarker =
  | string
  | { readonly needle: string; readonly owners: readonly string[] };

/**
 * Assert that every marker appears in `expectedPath` and that the set of
 * production sources containing it is exactly the declared owner list. The
 * scan runs over comment-blanked sources, so ownership is asserted over
 * code (string literals included), never over prose.
 */
export const expectOwnedMounts = (
  expectedPath: string,
  markers: readonly RegionMembershipMarker[],
): void => {
  const expectedSource = blankedSources.get(expectedPath);
  expect(
    expectedSource,
    `expected production region module ${expectedPath}`,
  ).toBeDefined();
  for (const marker of markers) {
    const needle = typeof marker === 'string' ? marker : marker.needle;
    const expectedOwners =
      typeof marker === 'string' ? [expectedPath] : marker.owners;
    expect(expectedSource!, `${needle} belongs in ${expectedPath}`).toContain(
      needle,
    );
    const containing = [...blankedSources.entries()]
      .filter(([, source]) => source.includes(needle))
      .map(([path]) => path);
    expect(containing, `${needle} has unexpected production owners`).toEqual(
      expectedOwners,
    );
  }
};
