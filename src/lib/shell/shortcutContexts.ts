// The shortcut sheet's per-screen registry. Screens whose handlers are hard-coded in components publish their keys
// here; the sheet and the screen's own hint text read the same rows. Adding a row here documents a key, it does not
// bind one: the handler stays in the screen.

export type ShortcutContext = 'editor' | 'project' | 'quicklook' | 'review' | 'ask';

export interface ShortcutHint {
  readonly action: string;
  readonly shortcut: string;
}

/** Keys on a photo tile in the project grid (`ProjectProductFamiliesGrid` `onTileKeyDown`, `ProjectGridTile`). */
export const PROJECT_GRID_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Move between photos', shortcut: 'Arrow keys' },
  { action: 'Jump to the first or last photo', shortcut: 'Home / End' },
  { action: 'Add photos to the selection while moving', shortcut: 'Shift+Arrows' },
  { action: 'Quick Look at the photo', shortcut: 'Space' },
  { action: 'Open the photo in the editor', shortcut: 'Enter' },
  { action: 'Rename the photo', shortcut: 'F2' },
  { action: 'Rate the photo', shortcut: '1–5' },
  { action: 'Flag the photo as a pick', shortcut: 'P' },
  { action: 'Flag the photo as a reject', shortcut: 'X' },
  { action: 'Undo the last project change', shortcut: 'Cmd+Z' },
];

/** Keys while Quick Look is open (`ProjectQuickLook`). */
export const QUICK_LOOK_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Previous or next photo', shortcut: 'Arrow keys' },
  { action: 'Switch between before and after', shortcut: 'B' },
  { action: 'Close Quick Look', shortcut: 'Space' },
  { action: 'Close Quick Look', shortcut: 'Esc' },
  { action: 'Keyboard shortcuts', shortcut: '?' },
];

/** Keys in Review's photo list (`ProjectMethodReview`, `ProjectMethodNeedCheckGroups`). */
export const REVIEW_PHOTO_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Next and previous photo', shortcut: 'J / K' },
  { action: 'Open the photo to inspect it', shortcut: 'Enter' },
  { action: 'Hold or release the photo', shortcut: 'H' },
  { action: 'Open the fix menu', shortcut: 'X' },
  { action: 'Tick a photo that needs a check', shortcut: 'Space' },
];

/** Keys in Review's inspector (`ProjectMethodInspector`). */
export const REVIEW_INSPECTOR_SHORTCUT_HINTS: readonly ShortcutHint[] = [
  { action: 'Keep the photo', shortcut: 'Enter' },
  { action: 'Fit or actual size', shortcut: 'F' },
  { action: 'Switch between before and after', shortcut: 'B' },
  { action: 'Split view', shortcut: 'S' },
  { action: 'Guides', shortcut: 'G' },
  { action: 'Move on after Keep', shortcut: 'A' },
  { action: 'Open in the editor', shortcut: 'E' },
];

export const SHORTCUT_CONTEXT_LABELS: Readonly<Record<ShortcutContext, string>> = {
  editor: 'Editor',
  project: 'Project photos',
  quicklook: 'Quick Look',
  review: 'Review',
  ask: 'Ask',
};

/**
 * Which screen the keyboard is in right now, read from the markers the screens already carry. Quick Look sits over
 * everything, Review over the project page, and Ask over the editor.
 */
export function detectShortcutContext(root: ParentNode, hubOpen: boolean): ShortcutContext {
  if (root.querySelector('[data-project-quick-look]')) return 'quicklook';
  if (root.querySelector('[data-project-method-review]')) return 'review';
  if (hubOpen) return 'project';
  if (root.querySelector('[data-ask-stage="true"]')) return 'ask';
  return 'editor';
}
