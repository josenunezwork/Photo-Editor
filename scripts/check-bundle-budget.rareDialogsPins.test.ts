import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import { BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES, NON_AGENT_ON_DEMAND_JS_ROOTS, PRECACHE_ON_DEMAND_PATH_SEGMENTS } from './check-bundle-budget';

// u-raredialogs (2026-12-13). Install precache JS sat 12 kB under its 2500 kB ceiling, and the idle-warmed MenuBar
// dialog group carried dialogs no offline path needs. These leave the group for one first-use chunk outside `assets/`.
const MOVED = [
  'src/ui/dialogs/AboutDialog.tsx',
  'src/ui/dialogs/PreferencesDialog.tsx',
  'src/ui/dialogs/preferencesCopy.ts',
  'src/ui/dialogs/EditorHandoffFallbackDialog.tsx',
] as const;

// Recent Files reopens photos offline and Keyboard Shortcuts is also Quick Look's help, so both stay precached.
const KEPT = ['src/ui/dialogs/RecentFilesDialog.tsx', 'src/ui/dialogs/ShortcutsDialog.tsx'] as const;

describe('u-raredialogs pins', () => {
  for (const path of MOVED) {
    it(`moves ${path} out of install precache into menu-rare-lazy`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBe('menu-rare-dialogs');
    });
  }

  it('emits the rare dialogs under a registered first-use root, never assets/', () => {
    const emitted = emittedChunkFileName('menu-rare-dialogs');
    expect(emitted).toBe('menu-rare-lazy/[name]-[hash].js');
    expect(emitted.startsWith('assets/')).toBe(false);
    expect(PRECACHE_ON_DEMAND_PATH_SEGMENTS).toContain('menu-rare-lazy/');
    expect(NON_AGENT_ON_DEMAND_JS_ROOTS).toContain('menu-rare-lazy');
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('menu-rare-');
  });

  it('keeps the info sheets on demand, with the shared sheet apart from the project models', () => {
    const chunk = (file: string) => manualChunkForPinnedSource(`/repo/src/ui/dialogs/info/${file}`);
    expect([chunk('InfoSheet.tsx'), chunk('PhotoInfoDialog.tsx'), chunk('DocumentInfoDialog.tsx')])
      .toEqual(['menu-rare-info-sheet', 'menu-rare-photo-info', 'menu-rare-document-info']);
    for (const name of ['menu-rare-info-sheet', 'menu-rare-photo-info', 'menu-rare-document-info']) {
      expect(emittedChunkFileName(name)).toBe('menu-rare-lazy/[name]-[hash].js');
    }
  });

  it('keeps Revert to Saved and the desktop-only run panels on demand', () => {
    expect(manualChunkForPinnedSource('/repo/src/ui/canvas/hooks/revertToSaved.ts')).toBe('menu-rare-revert');
    for (const file of ['HotFolderPanel.tsx', 'ScheduleRunDialog.tsx']) {
      expect(manualChunkForPinnedSource(`/repo/src/ui/projects/${file}`)).toBe('menu-rare-desktop-runs');
    }
    expect(emittedChunkFileName('menu-rare-desktop-runs')).toBe('menu-rare-lazy/[name]-[hash].js');
  });

  for (const path of KEPT) {
    it(`keeps ${path} in the precached dialog group`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBeUndefined();
    });
  }
});
