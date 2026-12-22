// The shortcut sheet's per-screen registry. Screens whose handlers are hard-coded in components publish their keys
// here; the sheet and the screen's own hint text read the same rows. Adding a row here documents a key, it does not
// bind one: the handler stays in the screen.

export type ShortcutContext = 'editor' | 'hub' | 'project' | 'quicklook' | 'checking' | 'review' | 'ask';

export interface ShortcutHint {
  readonly action: string;
  readonly shortcut: string;
}

/** Keys on a photo tile in the project grid (`ProjectProductFamiliesGrid` `onTileKeyDown`, `ProjectGridTile`,
 * `useProjectGridUndo`, `resultBeforeKey`). */
export const PROJECT_GRID_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Find a photo', shortcut: '/' },
  { action: 'Move between photos', shortcut: 'Arrow keys' },
  { action: 'Jump to the first or last photo', shortcut: 'Home / End' },
  { action: 'Add photos to the selection while moving', shortcut: 'Shift+Arrows' },
  { action: 'Quick Look at the photo; ticks it while selecting', shortcut: 'Space' },
  { action: 'Open the photo in the editor', shortcut: 'Enter' },
  { action: 'Rename the photo', shortcut: 'F2' },
  { action: 'Photo Info', shortcut: 'I' },
  { action: 'Rate the photo', shortcut: '1–5' },
  { action: 'Clear the rating', shortcut: '0' },
  { action: 'Flag the photo as a pick', shortcut: 'P' },
  { action: 'Flag the photo as a reject', shortcut: 'X' },
  { action: 'Clear the flag', shortcut: 'U' },
  { action: 'Select all photos shown', shortcut: 'Cmd+A' },
  { action: 'Invert the selection', shortcut: 'Shift+Cmd+I' },
  { action: 'Clear the selection', shortcut: 'Esc' },
  { action: 'Hold to see originals while results show', shortcut: 'B' },
  { action: 'Group the selected photos as a product, in By Product view', shortcut: 'G' },
  { action: 'Undo the last project change', shortcut: 'Cmd+Z' },
  { action: 'Redo the project change you undid', shortcut: 'Shift+Cmd+Z' },
];

/** Keys while Quick Look is open (`ProjectQuickLook`). */
export const QUICK_LOOK_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Previous or next photo', shortcut: 'Arrow keys' },
  { action: 'Rate the photo', shortcut: '1–5' },
  { action: 'Clear the rating', shortcut: '0' },
  { action: 'Flag the photo as a pick', shortcut: 'P' },
  { action: 'Flag the photo as a reject', shortcut: 'X' },
  { action: 'Clear the flag', shortcut: 'U' },
  { action: 'Fit or actual size', shortcut: 'Z' },
  { action: 'Switch between Before and After; hold to peek', shortcut: 'B' },
  { action: 'Photo Info', shortcut: 'I' },
  { action: 'Close Quick Look', shortcut: 'Space / Esc' },
  { action: 'Keyboard shortcuts', shortcut: '?' },
];

/** Keys while the project page's check strip has focus (`CatalogueCheckStrip`, `catalogueCheckKeys`). */
export const CHECK_STRIP_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Use the original for this photo', shortcut: 'O' },
  { action: 'Leave this photo out', shortcut: 'L' },
  { action: 'Use the original for every photo held for the same reason', shortcut: 'Shift+O' },
  { action: 'Leave out every photo held for the same reason', shortcut: 'Shift+L' },
  { action: 'Fix this photo with Ask', shortcut: 'A' },
  { action: 'Previous or next photo', shortcut: 'Arrow keys / J / K' },
  { action: 'Undo the last decision', shortcut: 'U' },
  { action: 'Close the checks', shortcut: 'Esc' },
];

/** Keys in Review's photo list (`ProjectMethodReview`, `ProjectMethodNeedCheckGroups`). */
export const REVIEW_PHOTO_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Previous or next photo', shortcut: 'J / K' },
  { action: 'Jump to the first or last photo', shortcut: 'Home / End' },
  { action: 'Open the photo to inspect it', shortcut: 'Enter' },
  { action: 'Set the photo aside or bring it back', shortcut: 'H' },
  { action: 'Open the fix menu', shortcut: 'X' },
  { action: 'Tick a photo that needs you', shortcut: 'Space' },
];

/** Keys in Review's inspector (`ProjectMethodInspector`). */
export const REVIEW_INSPECTOR_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Keep the photo', shortcut: 'Enter' },
  { action: 'Fit or actual size', shortcut: 'F' },
  { action: 'Move around the photo', shortcut: 'Arrow keys' },
  { action: 'Switch between Before and After; hold to peek', shortcut: 'B' },
  { action: 'Split into Before and After', shortcut: 'S' },
  { action: 'Guides', shortcut: 'G' },
  { action: 'Move on after each Set Aside', shortcut: 'A' },
  { action: 'Previous or next photo', shortcut: 'J / K' },
  { action: 'Set the photo aside or bring it back', shortcut: 'H' },
  { action: 'Swap sides with the pinned Reference', shortcut: 'R' },
  { action: 'Open in the editor', shortcut: 'E' },
  { action: 'Keyboard shortcuts', shortcut: '?' },
  { action: 'Close the inspector', shortcut: 'Esc' },
];

export const SHORTCUT_CONTEXT_LABELS: Readonly<Record<ShortcutContext, string>> = {
  editor: 'Editor',
  hub: 'Project Hub',
  project: 'Project photos',
  quicklook: 'Quick Look',
  checking: 'Checking photos',
  review: 'Review',
  ask: 'Ask',
};

function hasFocusedElement(root: ParentNode, selector: string): boolean {
  if (root.querySelector(`${selector}:focus-within`)) return true;
  if ('activeElement' in root && typeof Element !== 'undefined' && root.activeElement instanceof Element) {
    const match = root.activeElement.closest(selector);
    return match !== null && root.contains(match);
  }
  return false;
}

/**
 * Which screen the keyboard is in right now, read from the markers the screens already carry. Quick Look sits over
 * everything, Review over the project page, the check strip inside it, focused Ask over any open screen (including
 * Hub/Project pages), a project page over the rest of the Hub, and open Ask beside the editor.
 */
export function detectShortcutContext(root: ParentNode, hubOpen: boolean): ShortcutContext {
  if (root.querySelector('[data-project-quick-look]')) return 'quicklook';
  if (root.querySelector('[data-project-method-review]')) return 'review';
  // The strip's keys work only while focus is inside it, so that is when the sheet should list them.
  if (hasFocusedElement(root, '[data-catalogue-check-strip]')) return 'checking';
  if (hasFocusedElement(root, '[data-ask-open="true"]')) return 'ask';
  if (hubOpen) return root.querySelector('[data-project-detail]') !== null ? 'project' : 'hub';
  if (root.querySelector('[data-ask-stage="true"]')) return 'ask';
  return 'editor';
}
