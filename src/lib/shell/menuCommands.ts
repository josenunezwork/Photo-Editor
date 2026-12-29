// Pure helpers for the MenuBar command layer. Kept out of the React component so
// the node-environment vitest suite can cover the command-title, hub-scope, and
// requires-input rules directly.

import { isProjectPageActive, isSwitchedProjectCommandTwin } from '@/lib/command/projectCommandTwins';
import { menuCommandsCopy } from './menuCommandsCopy';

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
export const HUB_FILE_MENU_COMMAND_TITLES: readonly string[] = ['New Project', 'Import Folder', 'New', 'New from a Design', 'New Collage from Photos', 'New Photo Mosaic', 'New Calendar', 'Join into a Panorama', 'Make a Film', 'Open', 'Open Recent', 'Review Recovery Copies', 'Open Folder in Tabs', 'Convert Photos', 'Print', 'Prepare Image Sizes', 'Make Marketplace-Ready Images', 'Brand Kits'];
/** The hub's own two actions, which open File on the Hub and are set apart from the rows below by one rule. */
export const HUB_FILE_ENTRY_COMMAND_TITLES: readonly string[] = ['New Project', 'Import Folder'];
/** The open project page's own two actions, which open Edit on the Hub. Their rows print the change they act on. */
export const HUB_EDIT_ENTRY_COMMAND_TITLES: readonly string[] = ['Undo Project Change', 'Redo Project Change'];
const HUB_FILE_PALETTE_COMMAND_TITLES: readonly string[] = ['Try Sample', 'Try Sample: Editable Type', 'Try Sample: Live Stack', 'Try Sample: Handoff'];
const HUB_EDIT_PALETTE_COMMAND_TITLES: readonly string[] = ['Paste Photo', 'Combine Group Photos'];
export const HUB_VIEW_MENU_COMMAND_TITLES: readonly string[] = ['Use Essentials Workspace', 'Use Pro Workspace', 'Switch to Dark Theme', 'Switch to Light Theme', 'System', 'Light', 'Dark'];
export const HUB_WINDOW_MENU_COMMAND_TITLES: readonly string[] = ['Project Hub', 'Open Documents', 'Next Photo', 'Previous Photo', 'Ask'];

export function isHubMenuCommandTitle(group: string, title: string): boolean {
  return group === 'Help'
    || (group === 'File' && HUB_FILE_MENU_COMMAND_TITLES.includes(title))
    || (group === 'Edit' && (title === 'Preferences' || HUB_EDIT_ENTRY_COMMAND_TITLES.includes(title)))
    || (group === 'View' && title === 'Appearance');
}

/**
 * The rows one menu shows on the Hub: its allowlisted rows (Help keeps its separators; elsewhere a separator
 * is not allowlisted and drops), then in File and Edit one separator after the hub's own actions. Submenus keep only
 * their allowlisted children and unwrap when only one child remains (e.g. Brand Kits on the Hub).
 */
export function hubMenuRows<T extends { readonly label: string; readonly children?: readonly T[] }>(
  group: string,
  items: readonly T[],
  titleOf: (item: T) => string,
  separator: T,
): T[] {
  const rows: T[] = [];
  for (const item of items) {
    if (isHubMenuCommandTitle(group, titleOf(item))) {
      rows.push(item);
      continue;
    }
    if (item.children?.length) {
      const kept = item.children.filter((child) => isHubMenuCommandTitle(group, titleOf(child)));
      if (kept.length === 1) rows.push(kept[0]!);
      else if (kept.length > 1) rows.push({ ...item, children: kept });
    }
  }
  const entries = group === 'File' ? HUB_FILE_ENTRY_COMMAND_TITLES : group === 'Edit' ? HUB_EDIT_ENTRY_COMMAND_TITLES : null;
  if (!entries) return rows;
  const entryCount = rows.findIndex(item => !entries.includes(titleOf(item)));
  return entryCount > 0 ? [...rows.slice(0, entryCount), separator, ...rows.slice(entryCount)] : rows;
}

export interface HubPaletteCommandAvailabilityInput {
  readonly alreadySatisfied?: boolean;
  readonly disabledReason?: string;
  readonly enabled: boolean;
  readonly group: string;
  readonly id?: string;
  readonly title: string;
}

export interface HubPaletteCommandAvailability {
  readonly disabledReason?: string;
  readonly enabled: boolean;
}

/**
 * Share the menu's Hub allowlist and keep the workspace switch and navigation
 * commands available in search. Editor commands stay discoverable while the Hub
 * covers the editor, without targeting an obscured document. Commands with an
 * active project twin (currently export) stay available on an open project page
 * instead of refusing with "Return to the editor first".
 */
export function hubPaletteCommandAvailability(
  command: HubPaletteCommandAvailabilityInput,
  hubOpen: boolean,
  hasDocument = true,
  onProjectPage = isProjectPageActive(),
): HubPaletteCommandAvailability {
  if (hubOpen && onProjectPage && isSwitchedProjectCommandTwin(command)) {
    return { enabled: true };
  }

  const isHubSafe = isHubMenuCommandTitle(command.group, command.title)
    || (command.group === 'File' && HUB_FILE_PALETTE_COMMAND_TITLES.includes(command.title))
    || (command.group === 'Edit' && HUB_EDIT_PALETTE_COMMAND_TITLES.includes(command.title))
    || (command.group === 'View' && HUB_VIEW_MENU_COMMAND_TITLES.includes(command.title))
    || (command.group === 'Window' && HUB_WINDOW_MENU_COMMAND_TITLES.includes(command.title));

  // A satisfied command still resolves for automation, so the Hub has to block it like an enabled one.
  if (!hubOpen || isHubSafe || (!command.enabled && !command.alreadySatisfied)) {
    return {
      enabled: command.enabled,
      ...(command.disabledReason ? { disabledReason: command.disabledReason } : {}),
    };
  }

  return {
    enabled: false,
    disabledReason: hasDocument ? menuCommandsCopy.returnToEditor : menuCommandsCopy.openOrCreateDocument,
  };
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
