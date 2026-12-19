import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * The 44px dialog-action floor for the dialogs a PANEL hosts.
 *
 * `src/ui/dialogs/dialogActionTargets.test.tsx` renders exported dialogs. The
 * panel-hosted Save Look and style-preset dialogs are owned by workspace
 * components, while History owns its create/rename bookmark dialog. Reading
 * those bounded source sites keeps this structural invariant independent of a
 * large panel render and catches hand-rolled action heights beside the shared
 * classes.
 */

const PROPERTIES_PANEL_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/panels/properties/SaveLookWorkspace.tsx'),
  'utf8',
);
const STYLE_PRESET_WORKSPACE_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/panels/properties/LayerStylePresetWorkspace.tsx'),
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

function submitClassOccurrences(source: string): number {
  return source.match(/className=\{`\$\{DIALOG_SUBMIT_BUTTON_CLASS\}/gu)?.length ?? 0;
}

describe('panel-hosted dialog actions', () => {
  it('gives the Save Look dialog the shared action classes', () => {
    // Cancel/Done and Refresh are quiet; Save and the saved-state Show are the (never simultaneous) filled primary.
    expect(occurrences(PROPERTIES_PANEL_SOURCE, 'className={DIALOG_CANCEL_BUTTON_CLASS}')).toBe(2);
    // The disabled suffix moved into `.btn`, so both filled actions use the bare constant.
    expect(submitClassOccurrences(PROPERTIES_PANEL_SOURCE)).toBe(0);
    expect(occurrences(PROPERTIES_PANEL_SOURCE, 'className={DIALOG_SUBMIT_BUTTON_CLASS}')).toBe(2);
    expect(PROPERTIES_PANEL_SOURCE.match(HAND_ROLLED_ACTION)).toBeNull();
  });

  it('gives both type and layer style preset dialogs the shared action classes', () => {
    expect(occurrences(STYLE_PRESET_WORKSPACE_SOURCE, 'className={DIALOG_CANCEL_BUTTON_CLASS}')).toBe(2);
    expect(submitClassOccurrences(STYLE_PRESET_WORKSPACE_SOURCE)).toBe(0);
    expect(occurrences(STYLE_PRESET_WORKSPACE_SOURCE, 'className={DIALOG_SUBMIT_BUTTON_CLASS}')).toBe(2);
    expect(STYLE_PRESET_WORKSPACE_SOURCE.match(HAND_ROLLED_ACTION)).toBeNull();
  });

  it('gives the HistoryPanel bookmark dialog both create and rename actions the shared classes', () => {
    expect(occurrences(HISTORY_PANEL_SOURCE, 'className={DIALOG_CANCEL_BUTTON_CLASS}')).toBe(2);
    expect(occurrences(HISTORY_PANEL_SOURCE, 'className={DIALOG_SUBMIT_BUTTON_CLASS}')).toBe(1);
    expect(HISTORY_PANEL_SOURCE.match(HAND_ROLLED_ACTION)).toBeNull();
  });
});
