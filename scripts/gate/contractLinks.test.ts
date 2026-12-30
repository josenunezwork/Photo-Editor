import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { UNIT_GUARDS, selectUnitFiles } from '../gate.mjs';
import {
  CONTRACT_LINKS,
  NON_SCANNER_TREE_TESTS,
  findUnregisteredTreeWalkingTests,
  isTreeWalkingTestSource,
  matchingContractTests,
  trackedTestFiles,
} from './contractLinks.mjs';
import { listsOnlyOwnTemporaryFolders } from '../ready/ownTemporaryFolders.mjs';
// @ts-expect-error plain .mjs module without declarations
import * as testFast from './testFast.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

// Each reads every test or source in the repository, which can wait 20 s for the disk on a busy machine: read here, while
// the file loads, no case's limit runs.
const FAST_SELECTION = testFast.selectFastTests({ changed: ['scripts/check-segmentation-lazy-boundary.ts'] });
const UNREGISTERED = findUnregisteredTreeWalkingTests({ root: REPO_ROOT });

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempRepo(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'contract-links-')));
  temporary.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = resolve(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return root;
}

describe('contractLinks registry and matcher', () => {
  it('respects exclude patterns and refuses forbidden photo, .tmp and heldout paths', () => {
    expect(matchingContractTests(['scripts/featureProjects/workingSet/editor-source.json']))
      .not.toContain('src/ui/canvas/segmentation-lazy/desktopNativeSegmentation.test.ts');
    expect(matchingContractTests(['src/engine/Compositor.test.ts']))
      .not.toContain('src/engine/canvas2dBoundary.contract.test.ts');
    expect(matchingContractTests([
      'tests/fixtures/photos/smb/fake.tsx',
      '.tmp/scratch.tsx',
      'src/heldout/secret.tsx',
      'src/holdout/secret.tsx',
    ])).toEqual([]);
  });

  it('wires contract links into testFast for scanned files', () => {
    expect(FAST_SELECTION.selected).toContain('src/ui/canvas/segmentation-lazy/desktopNativeSegmentation.test.ts');
  });

  it('wires contract links into gate.mjs selectUnitFiles for scanned files including .test.tsx edits', () => {
    const extraScanner = 'src/test/devPhotos.test.ts';
    const all = [...UNIT_GUARDS.map(([file]) => file), extraScanner, 'src/unrelated.test.ts'];
    const selected = selectUnitFiles([], all, ['src/ui/dialogs/ExportDialog.test.tsx']);
    expect(selected).toContain(extraScanner);
    expect(selected).toContain('src/ui/dialogs/dialogTitles.contract.test.ts');
    expect(selected).not.toContain('src/unrelated.test.ts');
    // The gate's own tests run whatever changed: a landing of scripts alone turned this file red on main (2026-12-22).
    expect(selectUnitFiles([], [...all, 'scripts/gate/edges/new.test.ts'], ['docs/example.md'])).toEqual(expect.arrayContaining(['scripts/gate/contractLinks.test.ts', 'scripts/gate/edges/new.test.ts']));
  });
});

describe('tree-walking contract test registration meta-test', () => {
  it('has no unregistered tree-walking test anywhere in src/, scripts/ or tests/unit/', () => {
    expect(
      UNREGISTERED,
      'Every test that walks repository trees (readdirSync/globSync/git ls-files/git grep) must be registered '
        + 'in scripts/gate/contractLinks.json under "links" (or justified under "nonScanners" if it only reads temp dirs/spies).',
    ).toEqual([]);
  });

  it('keeps every registered entry unique, existing on disk, active and matching at least one tracked file', () => {
    const allRegistered = [
      ...CONTRACT_LINKS.map(entry => entry.test),
      ...NON_SCANNER_TREE_TESTS.map(entry => entry.test),
    ];
    expect(new Set(allRegistered).size).toBe(allRegistered.length);

    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter(Boolean);

    for (const entry of CONTRACT_LINKS) {
      const abs = resolve(REPO_ROOT, entry.test);
      expect(existsSync(abs), `stale link: ${entry.test}`).toBe(true);
      expect(entry.reason.length, entry.test).toBeGreaterThan(10);
      expect(entry.include.length, entry.test).toBeGreaterThan(0);
      expect(entry.scopes.length, entry.test).toBeGreaterThan(0);
      const matched = tracked.some(file =>
        entry.include.some(pattern => pattern.test(file))
        && !entry.exclude.some(pattern => pattern.test(file)),
      );
      expect(matched, `dead link pattern (matches 0 tracked files): ${entry.test}`).toBe(true);
    }

    for (const entry of NON_SCANNER_TREE_TESTS) {
      const abs = resolve(REPO_ROOT, entry.test);
      expect(existsSync(abs), `stale nonScanner: ${entry.test}`).toBe(true);
      expect(entry.reason.length, entry.test).toBeGreaterThan(10);
      const source = readFileSync(abs, 'utf8');
      expect(
        isTreeWalkingTestSource(source),
        `remove ${entry.test} from nonScanners: it no longer matches the tree-walk detector`,
      ).toBe(true);
      expect(
        listsOnlyOwnTemporaryFolders(source),
        `remove ${entry.test} from nonScanners: own-temp-folder tests are skipped automatically`,
      ).toBe(false);
    }
  });

  it('fails when a new unregistered test walks the tree and auto-skips own-temp-folder or comment-only tests', () => {
    const root = makeTempRepo({
      'src/walkReaddir.test.ts': "import { readdirSync } from 'node:fs';\nexport const f = readdirSync('src');\n",
      'src/walkGlob.test.ts': "import { globSync } from 'node:fs';\nexport const f = globSync('src/**/*.ts');\n",
      'src/walkGitGrep.test.ts': "import { execFileSync } from 'node:child_process';\nexecFileSync('git', ['grep', '-l', 'foo', '--', 'src']);\n",
      'src/walkGitLsFiles.test.ts': "import { execFileSync } from 'node:child_process';\nexecFileSync('git', ['ls-files', '-z', '--', 'src']);\n",
      'src/ownTemp.test.ts': "import { mkdtempSync, readdirSync } from 'node:fs';\nconst dir = mkdtempSync('x-');\nreaddirSync(dir);\n",
      'src/plain.test.ts': '// Mentioning readdirSync in a comment does not walk the tree.\nexport const ok = 1;\n',
    });
    const testFiles = [
      'src/walkReaddir.test.ts',
      'src/walkGlob.test.ts',
      'src/walkGitGrep.test.ts',
      'src/walkGitLsFiles.test.ts',
      'src/ownTemp.test.ts',
      'src/plain.test.ts',
    ];
    expect(findUnregisteredTreeWalkingTests({ root, testFiles, links: [], nonScanners: [] })).toEqual([
      'src/walkGitGrep.test.ts',
      'src/walkGitLsFiles.test.ts',
      'src/walkGlob.test.ts',
      'src/walkReaddir.test.ts',
    ]);
  });

  it('never lists photo fixtures, .tmp or heldout paths when enumerating tracked tests', () => {
    const files = trackedTestFiles(REPO_ROOT);
    expect(files.length).toBeGreaterThan(100);
    expect(files.some(file => /tests\/fixtures\/photos|^\.tmp\/|held?out/i.test(file))).toBe(false);
  });
});
