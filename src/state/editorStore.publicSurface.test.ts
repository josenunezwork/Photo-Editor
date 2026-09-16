// A structural pin on the editor store's public surface: every key `useEditorStore.getState()`
// publishes, state and action alike, in sorted order.
//
// `editorStore.ts` is one of ADR 0068's deliberately large files. §4 admits an extraction from it
// only when the cost is measured first and the result is proven, not asserted. For a Zustand store
// whose closure both mints and consumes capability, the thing an extraction must not change is the
// surface: 31 Playwright specs import `/src/state/editorStore.ts` as a browser module and drive it
// by name (spec §G6), and every action moved into a slice has to arrive back on the same object
// under the same key.
//
// This pin makes "nothing changed" checkable rather than asserted. It was generated at the SHAPE2
// base commit, BEFORE any action moved, and is the acceptance bar for the layer-style and
// layer-placement slices: moving an action into a slice must leave this file byte-identical.
//
// Regenerate deliberately, and read the diff, with:
//   UPDATE_EDITOR_STORE_SURFACE=1 npx vitest run src/state/editorStore.publicSurface.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { useEditorStore } from './editorStore';

const PIN_PATH = resolve(process.cwd(), 'src/state/editorStore.publicSurface.json');
const REGENERATE_HINT = 'UPDATE_EDITOR_STORE_SURFACE=1 npx vitest run src/state/editorStore.publicSurface.test.ts';

function surface(): readonly string[] {
  return Object.keys(useEditorStore.getState()).sort();
}

describe('editorStore public surface', () => {
  it('matches the pinned surface', () => {
    const serialized = JSON.stringify(surface(), null, 2) + '\n';

    if (process.env.UPDATE_EDITOR_STORE_SURFACE === '1') {
      writeFileSync(PIN_PATH, serialized);
      expect(true).toBe(true);

      return;
    }

    let pinned: string;

    try {
      pinned = readFileSync(PIN_PATH, 'utf8');
    } catch {
      throw new Error('No editor store surface pin exists yet. Create it with:\n  ' + REGENERATE_HINT);
    }

    expect(
      serialized,
      'The surface `useEditorStore.getState()` publishes no longer matches editorStore.publicSurface.json.\n\n'
      + 'Every key here is public: browser specs, the automation runtime and the UI reach the store\n'
      + 'by these names. Moving an action into a slice must leave this file byte-identical — a key\n'
      + 'that disappears is a removed action, and a key that appears is new API.\n\n'
      + 'If the change is intended, regenerate and read the diff:\n  ' + REGENERATE_HINT,
    ).toBe(pinned);
  });

  it('pins a surface substantial enough to be worth pinning', () => {
    const live = surface();

    // Guards against the capture going quietly empty — a store that failed to initialize would
    // otherwise "pass" against a pin regenerated from the same emptiness.
    expect(live.length).toBeGreaterThan(200);
    expect(live).toContain('document');
    expect(live).toContain('undo');
  });
});
