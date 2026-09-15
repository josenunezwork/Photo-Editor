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
