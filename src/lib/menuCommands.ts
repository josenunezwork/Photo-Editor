// Pure helpers for the MenuBar command layer. Kept out of the React component so
// the node-environment vitest suite can cover the command-title, hub-scope, and
// requires-input rules directly.

/**
 * Strip the optional checkmark prefix and a trailing ellipsis (Unicode '…' or the
 * legacy ASCII '...') from a menu-item label, recovering the canonical command
 * title shared by the command palette and the automation bridge. The ellipsis is
 * now purely cosmetic — command identity lives in the stripped title and the
 * item's explicit `opensDialog` flag, never in the punctuation.
 */
export function stripMenuCommandTitle(label: string): string {
  return label.replace(/^✓\s*/u, '').replace(/(?:\.{3}|…)$/u, '');
}

/**
 * File-menu command titles that stay available while the Project Hub is open.
 * Everything else in File is document-scoped and would re-assert editor framing
 * on the PM-first landing surface, so only the rendered menu is filtered — every
 * command stays registered in the palette/bridge.
 */
export const HUB_FILE_MENU_COMMAND_TITLES: readonly string[] = ['New', 'Open', 'Open Recent', 'Open Folder'];

export function isHubFileMenuCommandTitle(title: string): boolean {
  return HUB_FILE_MENU_COMMAND_TITLES.includes(title);
}

/**
 * A menu command opens an input surface when it carries the explicit `opensDialog`
 * flag or its title is in the confirm-dialog allow-list. This replaces the former
 * '...'-suffix heuristic so the ellipsis can be styled freely without changing
 * automation semantics.
 */
export function menuItemRequiresInput(
  opensDialog: boolean | undefined,
  title: string,
  visibleDialogCommandTitles: ReadonlySet<string>,
): boolean {
  return Boolean(opensDialog) || visibleDialogCommandTitles.has(title);
}
