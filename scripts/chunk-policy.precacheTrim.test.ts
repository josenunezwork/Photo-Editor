// w-precachetrim (2026-12-11): the install precache was 2500.59 kB gzip against the ADR 0162 2500 kB ceiling once
// gzip became pako level 6 on every Node. Decided: evict, keep the ceiling. Each module below sat in an unpinned
// `assets/` chunk whose ONLY importer in the built manifest was one first-use chunk, so it was install-precached but
// unusable offline without that first-use chunk. Each is now pinned into the first-use chunk that reads it.

import { describe, expect, it } from 'vitest';

import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import { buildPrecacheManifest } from './sw-build';

/** Moved module -> the only first-use chunk that read its old `assets/` chunk on main (manifest importers, 4a60fc8e8d). */
const PRECACHE_TRIM_PINS: Readonly<Record<string, string>> = Object.freeze({
  // assets/useCatalogueCheckDraft-*.js (3.27 kB gz), imported only by project-methods.
  'src/ui/projects/catalogue-flow/useCatalogueCheckDraft.ts': 'project-methods',
  'src/lib/automation/project/context/contextForgetStore.ts': 'project-methods',
  'src/lib/automation/project/context/contextPreselect.ts': 'project-methods',
  'src/lib/automation/project/context/contextPreselectSetting.ts': 'project-methods',
  'src/lib/automation/project/context/shadowNoteScore.ts': 'project-methods',
  // assets/folderConflictWriter-*.js (1.96 kB gz), imported only by batch-export-review.
  'src/lib/export/folderConflictWriter.ts': 'batch-export-review',
  'src/lib/library/batchExportNameTemplate.ts': 'batch-export-review',
  // assets/selectionRefinementPreview-*.js (1.47 kB gz), imported only by selection-refinement.
  'src/engine/gl/selectionRefinementPreview.ts': 'selection-refinement',
  // assets/creativeStudioCopy-*.js (0.39 kB gz), imported only by creative-studio-root.
  'src/ui/creativeStudio/creativeStudioCopy.ts': 'creative-studio-root',
});

describe('w-precachetrim placements', () => {
  it('pins each moved module into the first-use chunk that reads it, outside the install precache', () => {
    let classified = 0;
    for (const [path, chunk] of Object.entries(PRECACHE_TRIM_PINS)) {
      for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} in ${mode}`).toBe(chunk);
      }
      const emitted = emittedChunkFileName(chunk).replace('[name]-[hash]', `${chunk}-AbCd1234`);
      expect(emitted.startsWith('assets/'), `${chunk} emits to ${emitted}`).toBe(false);
      // The pure manifest builder the build's standalonePrecachePaths calls: the chunk must be filtered out.
      const manifest = JSON.parse(buildPrecacheManifest([emitted])) as unknown;
      classified += 1;
      expect(JSON.stringify(manifest), `${emitted} must not be install-precached`).not.toContain(emitted);
    }
    expect(classified).toBe(Object.keys(PRECACHE_TRIM_PINS).length);
  });

  it('control: an unpinned `assets/` chunk is still install-precached by the same builder', () => {
    expect(buildPrecacheManifest(['assets/control-AbCd1234.js'])).toContain('assets/control-AbCd1234.js');
  });
});
