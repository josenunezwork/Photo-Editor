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

  for (const path of KEPT) {
    it(`keeps ${path} in the precached dialog group`, () => {
      expect(manualChunkForPinnedSource(`/repo/${path}`)).toBeUndefined();
    });
  }
});
