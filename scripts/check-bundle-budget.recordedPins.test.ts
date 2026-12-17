import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';

// Recorded-automation modules are reached only through `import()`. One left unpinned is shared by two lazy
// chunks, so Rollup emits it as its own chunk under assets/, which is precached and statically imports the
// never-warmed history-recorder-lazy/ chunk: the bundle guard's precache fence goes red and a first offline use
// fails to load it (recordedReplayPlan.ts, 2026-12-12).
const RECORDED_DIR = 'src/lib/automation/recorded';
// Helpers only tests import; they never reach the production graph.
const TEST_ONLY_HELPERS = new Set(['recordedAutomationFixtures.ts', 'recordedCompileTestRecording.ts']);

describe('recorded automation chunk pins', () => {
  it('pins every production module under src/lib/automation/recorded to a lazy chunk', () => {
    const files = readdirSync(resolve(import.meta.dirname, '..', RECORDED_DIR))
      .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !TEST_ONLY_HELPERS.has(name));
    expect(files.length).toBeGreaterThan(10);
    const unpinned = files.filter(name => manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/${name}`) === undefined);
    expect(unpinned).toEqual([]);
  });

  it('keeps replay planning with the compiler it wraps', () => {
    expect(manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/recordedReplayPlan.ts`)).toBe('recorded-automation');
  });

  it('keeps the plain-backdrop detector in the chunk of its static importers', () => {
    // recordedRoleAtlas.ts and useRecordedReplayDraft.ts (recorded-run) import it; pinned elsewhere it would be a
    // static edge between lazy chunks, or a cycle with recordedRoleAtlas's import() back.
    for (const name of ['recordedBackdrop.ts', 'recordedRoleAtlas.ts', 'useRecordedReplayDraft.ts']) {
      expect(manualChunkForPinnedSource(`/repo/${RECORDED_DIR}/${name}`)).toBe('recorded-run');
    }
  });
});
