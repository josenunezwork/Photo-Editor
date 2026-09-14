import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * The 44px dialog-action floor for the dialogs a PANEL hosts.
 *
 * `src/ui/dialogs/dialogActionTargets.test.tsx` renders the exported dialogs and
 * reads the class off the button. These four actions belong to dialogs declared
 * inside their panel and never exported — Save Layer Styles Preset, Save Text
 * Style Preset and the adjustment-preset save in PropertiesPanel, and the
 * bookmark-name dialog in HistoryPanel — so reaching them through the DOM means
 * mounting a 3,700-line panel and driving several steps of UI to open a footer.
 * The invariant is structural, so it is pinned at the source instead: each site
 * takes the shared constant, and no hand-rolled action height survives beside it.
 */

const PROPERTIES_PANEL_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/panels/PropertiesPanel.tsx'),
  'utf8',
);
const HISTORY_PANEL_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/panels/HistoryPanel.tsx'),
  'utf8',
);

/** A hand-rolled dialog action: the literal every migrated site used to carry. */
const HAND_ROLLED_ACTION = /className="focus-ring h-8 rounded border border-(?:border bg-input|accent-muted|action-border) [^"]*px-3/gu;

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

describe('panel-hosted dialog actions', () => {
  it('gives the three PropertiesPanel preset dialogs the shared action classes', () => {
    expect(occurrences(PROPERTIES_PANEL_SOURCE, 'className={DIALOG_CANCEL_BUTTON_CLASS}')).toBe(3);
    expect(occurrences(PROPERTIES_PANEL_SOURCE, 'className={DIALOG_SUBMIT_BUTTON_CLASS}')).toBe(3);
    expect(PROPERTIES_PANEL_SOURCE.match(HAND_ROLLED_ACTION)).toBeNull();
  });

  it('gives the HistoryPanel bookmark dialog the shared action classes', () => {
    expect(occurrences(HISTORY_PANEL_SOURCE, 'className={DIALOG_CANCEL_BUTTON_CLASS}')).toBe(1);
    expect(occurrences(HISTORY_PANEL_SOURCE, 'className={DIALOG_SUBMIT_BUTTON_CLASS}')).toBe(1);
    expect(HISTORY_PANEL_SOURCE.match(HAND_ROLLED_ACTION)).toBeNull();
  });
});
