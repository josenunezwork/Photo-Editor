import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// The dock tab, its title and the workspace summary all call the panel the
// "Inspector" (`src/lib/shell/panelDock.ts`). Three sentences on these two
// surfaces still sent the reader to "Properties", so the product named one
// panel two ways. The guard is scoped to exactly these two files on purpose:
// a repo-wide sweep would red on legitimate automation labels that are not this
// panel ("Layer Properties" in the trust dial, "Change Layer Properties" in a
// proposal, "Properties to Save" in the partner context).
const SOURCES: readonly { readonly label: string; readonly url: URL }[] = [
  { label: 'src/lib/shell/contextualCommands.ts', url: new URL('../../lib/shell/contextualCommands.ts', import.meta.url) },
  { label: 'src/ui/layout/ToolOptionsBar.tsx', url: new URL('./ToolOptionsBar.tsx', import.meta.url) },
];

// `editor.window.focus-properties-panel` is a command id, not prose, and must
// keep its spelling — the lookaround lets a hyphen-joined `properties` through
// and catches only the standalone word a reader would see.
const PANEL_NAMED_PROPERTIES = /(?<![-\w])[Pp]roperties(?![-\w])/;

function userFacingLiterals(source: string): string[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

  return withoutComments.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
}

describe('Inspector naming', () => {
  for (const { label, url } of SOURCES) {
    it(label + ' never calls the Inspector "Properties"', () => {
      const offenders = userFacingLiterals(readFileSync(url, 'utf8')).filter((literal) =>
        PANEL_NAMED_PROPERTIES.test(literal),
      );

      expect(offenders).toEqual([]);
    });
  }
});

// The panel with id `properties` is read as "Adjust" (dock-tab-adjust): a person looking for brightness
// or colour should not have to know the developer word "Inspector". Ids, stored layout keys and command
// ids keep `properties`; only what a person reads changed. The guard covers the files that name the panel
// to a reader (labels, tooltips, aria names, the drawer and its trigger) and is scoped on purpose: the
// Pixel Provenance Inspector and Review's inspector are different surfaces with their own names.
const ADJUST_PANEL_SOURCES: readonly string[] = [
  'src/lib/shell/panelDock.ts',
  'src/lib/shell/contextualCommands.ts',
  'src/lib/shell/emptyCanvas.ts',
  'src/lib/effect/effectDraftCopy.ts',
  'src/ui/canvas/overlay/InstantEffectPill.tsx',
  'src/ui/hub/StartSection.tsx',
  'src/ui/layout/AppShell.tsx',
  'src/ui/layout/MenuBar.tsx',
  'src/ui/layout/PanelDock.tsx',
  'src/ui/layout/ToolOptionsBar.tsx',
  'src/ui/layout/vectorAnchorGeometryCopy.ts',
  'src/ui/panels/layerStyleSelectionWorkflowCopy.ts',
  'src/ui/primitives/Panel.tsx',
];

const PANEL_NAMED_INSPECTOR = /(?<![-\w])Inspector(?![-\w])/;

function jsxTexts(source: string): string[] {
  return source.match(/>[^<>{}]*</g) ?? [];
}

describe('Adjust panel naming', () => {
  for (const label of ADJUST_PANEL_SOURCES) {
    it(label + ' never calls the Adjust panel "Inspector"', () => {
      const source = readFileSync(new URL('../../../' + label, import.meta.url), 'utf8');
      const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
      const offenders = [...userFacingLiterals(source), ...jsxTexts(withoutComments)].filter((text) =>
        PANEL_NAMED_INSPECTOR.test(text),
      );

      expect(offenders).toEqual([]);
    });
  }

  it('the panel label the dock, menus and Ask rail read is "Adjust"', async () => {
    const { PANEL_DOCK_PANEL_LABELS } = await import('@/lib/shell/panelDock');
    expect(PANEL_DOCK_PANEL_LABELS.properties).toBe('Adjust');
  });
});
