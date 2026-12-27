import type { DesktopMenu } from '@/lib/platform/host/desktopBridgeContract';

/**
 * The order of the system menus and where their dividing lines fall, one group a line, as in the editor's own menus. The
 * command list carries neither. A name is a submenu's title or the last part of a command id. A command or submenu
 * missing here still shows, after the rest.
 */
export const SYSTEM_MENU_LAYOUT: Readonly<Record<DesktopMenu, readonly (readonly string[])[]>> = {
  File: [
    ['new-project', 'import-folder'],
    ['new', 'open', 'open-recent', 'Open Recent', 'open-folder', 'Make from Photos', 'Samples'],
    ['place-as-layer', 'replace-contents'],
    ['save-project', 'save-project-as', 'More Saving'],
    ['export-as', 'quick-export', 'quick-export-png', 'Export Layered File', 'print', 'share'],
    ['Photo & Brand', 'show-in-finder', 'close-document', 'close-all'],
  ],
  Edit: [
    ['Copy & Paste More', 'Copy & Paste Edits'],
    ['free-transform', 'transform-again', 'transform-again-on-copy', 'fill', 'Retouch & Fix'],
    ['Color Palette', 'Share Details'],
    ['clear-history'],
    ['command-palette'],
  ],
  Image: [
    ['make-shop-ready', 'screenshot'],
    ['image-size', 'canvas-size', 'same-in-another-size', 'update-sizes', 'content-aware-scale'],
    ['Rotate & Flip'],
    ['crop-to-selection', 'trim', 'reveal-all'],
    ['flatten-image'],
  ],
  Layer: [
    ['new-layer', 'add-text-layer', 'Add to Photo'],
    ['layer-via-copy', 'duplicate-layer', 'rename-layer', 'delete-layer'],
    ['Masks', 'create-clipping-mask', 'merge-down'],
    ['toggle-layer', 'toggle-layer-lock'],
    ['Transform & Arrange', 'Align & Snap', 'Align & Snap to Selection', 'Align & Snap to Canvas', 'Groups & Merge', 'Smart Objects & Text', 'Visibility & Label'],
  ],
  Select: [
    ['all', 'none', 'invert', 'reselect'],
    ['subject', 'background', 'sky', 'sam2'],
    ['color-range', 'luminosity', 'alpha-to-selection'],
    ['Refine Selection', 'Saved Selections', 'toggle-quick-mask'],
    ['replace-background'],
  ],
  Filter: [
    ['all-filters', 'choose-by-eye', 'repeat-last-filter'],
    ['Auto Fix'],
    ['Light', 'Color', 'Sharp and Soft', 'Clean Up', 'Make It Art', 'Texture & Pixels', 'Distort'],
  ],
  View: [
    ['zoom-in', 'zoom-out', 'fit-on-screen', 'actual-size', 'fit-selection', 'fit-active-layer'],
    ['toggle-before-after-compare', 'toggle-two-up', 'toggle-zen-mode'],
    ['toggle-rulers', 'toggle-pixel-grid', 'Guides', 'toggle-annotations', 'add-annotation'],
    ['Appearance', 'Diagnostics'],
  ],
  Window: [
    ['agent-run', 'project-hub', 'open-documents', 'next-photo', 'previous-photo', 'creative-studio'],
    ['Panels', 'Go to Panel'],
    ['toggle-panels', 'collapse-all-panels', 'expand-all-panels', 'copy-workspace-summary'],
    ['reset-workspace'],
  ],
  Help: [['whats-new', 'keyboard-shortcuts']],
};

/** Rows macOS keeps in the app's own menu, as Settings… and About. */
export const SYSTEM_MENU_OMITS: ReadonlySet<string> = new Set(['editor.edit.preferences', 'editor.help.about-gimpshop-web']);

/** Commands only a person has carry no word of whether they ask something first; these do, so their row ends in "…". */
export const SYSTEM_MENU_ASKS: ReadonlySet<string> = new Set([
  'editor.person.file.new-project', 'editor.person.file.import-folder', 'editor.file.brand-kits', 'editor.file.document-info',
  'editor.file.new-from-design', 'editor.file.new-from-photos', 'editor.file.new-photo-mosaic', 'editor.file.new-calendar', 'editor.layer.change-photo-layout', 'editor.file.review-recovery-checkpoints', 'editor.image.rotate-by-angle',
]);
