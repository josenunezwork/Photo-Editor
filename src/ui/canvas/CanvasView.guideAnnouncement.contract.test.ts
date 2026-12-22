import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
/**
 * The five merge actions moved to their own hook on 2026-09-16 (ADR 0068 §4,
 * SHAPE2 lane A). The retained-buffer accounting below is single-file locality
 * for whichever file declares them, so it follows them; the guide-announcement
 * and autosave-protection assertions above stay pointed at CanvasView.
 */
const LAYER_MERGE_ACTIONS = readFileSync(fileURLToPath(new URL('./hooks/useLayerMergeActions.ts', import.meta.url)), 'utf8');

function sourceSlice(source: string, label: string, startAnchor: string, endAnchor: string): string {
  const start = source.indexOf(startAnchor);
  expect(start, `${label} declares ${startAnchor}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(end, `${label} bounds ${startAnchor} with ${endAnchor}`).toBeGreaterThan(start);

  return source.slice(start, end);
}

describe('guide announcement channel', () => {
  it('carries the move in the live region and the identity on the button', () => {
    const region = sourceSlice(
      CANVAS_VIEW,
      'selected-guide live region',
      '<div aria-live="polite" className="sr-only">',
      '</div>',
    );

    // A region keyed off the selection replays the button's own name, because
    // focusing the strip is what selects the guide.
    expect(region).toContain('{guideMoveAnnouncement}');
    expect(region).not.toContain('guideAccessibleLabel');
    // Mounted at rest and empty, per the round's live-region rule.
    expect(region).toContain('aria-live="polite"');
  });

  it('keeps the full identity-plus-instructions sentence as the guide button name', () => {
    const guideButton = sourceSlice(
      CANVAS_VIEW,
      'guide strip button',
      "aria-keyshortcuts={vertical ? 'ArrowLeft ArrowRight",
      'type="button"',
    );

    expect(guideButton).toContain('aria-label={guideAccessibleLabel({ ...guide, position })}');
  });

  it('announces a guide only when its rounded position changed under the same id', () => {
    const effect = sourceSlice(
      CANVAS_VIEW,
      'guide move announcement effect',
      'const announcedGuideRef = useRef<{ id: string; position: number } | null>(null);',
      '}, [selectedGuide]);',
    );

    expect(effect).toContain('const [guideMoveAnnouncement, setGuideMoveAnnouncement] = useState(\'\');');
    expect(effect).toContain('announcedGuideRef.current');
    // Arrival is not movement: the button's name is being read at that moment.
    expect(effect).toMatch(/announced\.id !== selectedGuide\.id[\s\S]*?setGuideMoveAnnouncement\(''\);/u);
    // The sentence prints a rounded pixel, so the comparison must round too, or
    // two sub-pixel commits re-announce an identical string.
    expect(effect).toContain('Math.round(selectedGuide.position)');
    expect(effect).toContain('announced.position !== position');
    expect(effect).toContain('setGuideMoveAnnouncement(guidePositionAnnouncement(selectedGuide));');
  });
});

describe('lost crash protection reaches the user', () => {
  it('raises one condition notification per unprotected document and withdraws it when protection returns', () => {
    const effect = sourceSlice(
      CANVAS_VIEW,
      'autosave protection toast effect',
      'const autosaveProtectionToastedRef = useRef(new Map<string, { readonly code: UnprotectedAutosaveCode; readonly documentId: string }>());',
      '}, [activeDocumentTabId, autosaveUnprotectedTabs, document?.id, documentTabsRef, showToast]);',
    );

    expect(effect).toContain('autosaveProtectionToastedRef.current');
    // The explicit ending keeps the warning until its own document is protected,
    // and files it under that document so another tab's photo is not warned over.
    expect(effect).toContain("conditionNotificationPolicy(documentId, 'autosave-protection')");
    expect(effect).toContain('showToast(autosaveDocumentProtectionMessage(entry.code, entry.documentName, entry.requiredBytes), \'error\', action');
    expect(effect).toContain('label: RECOVERY_STORAGE_FULL_ACTION');
    expect(effect).toContain('reviewRecoveryCopiesRef.current()');
    expect(effect).toContain('label: AUTOSAVE_SAVE_PROJECT_ACTION_LABEL');
    expect(effect).toContain('autosaveSaveProjectActionRef.current(entry.tabId)');

    // The 'protected' branch forgets the tab and withdraws its card before any
    // toast: the chip disappearing is the signal, and the store records the
    // diagnostic.
    const protectedBranch = sourceSlice(
      effect,
      "autosave protection 'protected' branch",
      'if (!unprotectedTabIds.has(tabId)) {',
      '      }',
    );
    expect(protectedBranch).toContain('toasted.delete(tabId);');
    expect(protectedBranch).toContain('retire(shown.documentId);');
    expect(protectedBranch).not.toContain('showToast');
    expect(effect).toContain("retireNotificationCondition(current, 'autosave-protection', { kind: 'document', documentId })");
  });
});

describe('retained pixel-buffer accounting', () => {
  it('charges history for the full-document buffer each composite command retains', () => {
    for (const [startAnchor, endAnchor] of [
      ['const flattenImage = useCallback', 'const stampVisible = useCallback'],
      ['const stampVisible = useCallback', 'const mergeDown = useCallback'],
      ['const mergeDown = useCallback', 'const mergeLayers = useCallback'],
      ['const mergeLayers = useCallback', 'Exposure Fusion / Focus Stacking'],
    ] as const) {
      const body = sourceSlice(LAYER_MERGE_ACTIONS, startAnchor, startAnchor, endAnchor);

      // `memoryBytes` is the 7th positional parameter of
      // `commitCompletedDocumentResourceCommand`; an omitted one is charged as
      // zero, so the Memory stat, the `Mem:` readout and the per-tab capacity
      // check all counted a full-document readback as nothing.
      expect(body, startAnchor).toContain('pixels.data.byteLength');
      // A commit that ends on the undo closure passed no 7th argument at all.
      expect(body, startAnchor).not.toMatch(/\.invalidate\(\),\s*\n\s*\);/u);
    }
  });
});

it('clears the live queue with notification history, both keeping only conditions that still hold', () => {
  const clear = sourceSlice(CANVAS_VIEW, 'notification history clearing', 'const clearNotificationHistory = useCallback', 'const openNewDocumentSetup');
  expect(clear).toContain('setNotificationHistory((current) => notificationsAfterClear(current, toasts))');
  expect(clear).toContain('setToasts((current) => notificationsAfterClear(current, toasts))');
});
