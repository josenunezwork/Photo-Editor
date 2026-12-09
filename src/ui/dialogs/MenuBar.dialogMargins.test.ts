import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const readSource = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');

const menuBarSource = readSource('src/ui/layout/MenuBar.tsx');
const barrelSource = readSource('src/ui/dialogs/menuBarDialogs.ts');
const colorRangeHostSource = readSource('src/ui/dialogs/ColorRangeDialogHost.tsx');
const colorRangeStoreSource = readSource('src/ui/dialogs/colorRangeDialogStore.ts');
const shortcutsSource = readSource('src/ui/dialogs/ShortcutsDialog.tsx');
const menuDialogGate = menuBarSource.match(
  /const menuDialogOpenRequested = ([\s\S]*?);\n[ ]{2}const menuDialogsVisible/,
)?.[1] ?? '';

const TAIL_DIALOGS = [
  ['AboutDialog', 'AboutDialog', 'aboutDialogOpen'],
  ['EditorHandoffFallbackDialog', 'EditorHandoffFallbackDialog', 'handoffFallbackText !== null'],
  ['PreferencesDialog', 'PreferencesDialog', 'preferencesDialogOpen'],
  ['SaveProjectAsDialog', 'SaveProjectAsDialog', 'saveAsDialogOpen'],
  ['ShortcutsDialog', 'ShortcutsDialog', 'shortcutsDialogOpen'],
] as const;

describe('MenuBar dialog margins', () => {
  it('keeps all five tail dialogs behind the shared lazy barrel', () => {
    for (const [name, moduleName] of TAIL_DIALOGS) {
      expect(barrelSource).toContain(
        `export { ${name} } from '@/ui/dialogs/${moduleName}';`,
      );
      expect(menuBarSource).toContain(
        `const ${name} = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).${name} }), '`,
      );
      expect(menuBarSource).not.toContain(`function ${name}(`);
      expect(menuBarSource).not.toContain(`from '@/ui/dialogs/${moduleName}'`);
    }
  });

  it('renders every extracted dialog and includes every open request in the lazy-group gate', () => {
    for (const [name, , openRequest] of TAIL_DIALOGS) {
      expect(menuBarSource).toContain(`<${name}`);
      expect(menuDialogGate).toContain(openRequest);
    }
  });

  it('keeps shortcut-help data with the lazy dialog instead of MenuBar boot', () => {
    expect(menuBarSource).not.toContain('KEYBOARD_SHORTCUT_SECTIONS');
    expect(shortcutsSource).toContain('shortcutSectionsForContext');
  });

  it('mounts the store-owned Color Range host with only its load-retry props', () => {
    // Color Range loads on first use straight from its host, not through the shared dialog group.
    expect(menuBarSource).toContain("import('@/ui/dialogs/ColorRangeDialogHost')");
    expect(barrelSource).not.toContain('ColorRangeDialogHost');
    expect(menuBarSource).toContain('<ColorRangeDialog loadOpen={colorRangeDialogOpen} onLoadClose={() => useColorRangeDialogStore.getState().closeDialog()} />');
    expect(menuBarSource).not.toContain('const [colorRangeSettings');
    expect(menuBarSource).not.toContain('const colorRangePixelsRef');
    expect(colorRangeHostSource).toContain('useColorRangeDialogStore');
    expect(colorRangeStoreSource).toContain('openColorRangeDialog');
  });
});
