import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import { stripMenuCommandTitle } from '@/lib/shell/menuCommands';
import { plainRowOriginalLabel } from '@/ui/layout/menuBar/workspaceMenu';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

/**
 * On/off rows in View and Window read as a noun with a checkmark ("Rulers ✓"), the way desktop
 * menus show state. The palette, the automation catalog and saved recipes still need the verb the
 * row performs, so the title they register is the action: "Hide Rulers" while the check is on,
 * "Show Rulers" while it is off. Keyed by the declared command id, so only rows listed here (and
 * the per-panel Window rows) are rewritten.
 */
const CHECKED_TOGGLE_TITLES: Readonly<Record<string, readonly [whenOn: string, whenOff: string]>> = {
  'editor.view.toggle-rulers': ['Hide Rulers', 'Show Rulers'],
  'editor.view.toggle-annotations': ['Hide Annotations', 'Show Annotations'],
  'editor.view.toggle-guides': ['Hide Guides', 'Show Guides'],
  'editor.view.toggle-snap-to-guides': ['Disable Snap to Guides', 'Enable Snap to Guides'],
  'editor.view.toggle-pixel-grid': ['Hide Pixel Grid', 'Show Pixel Grid'],
  'editor.view.toggle-before-after-compare': ['Hide Before and After', 'Show Before and After'],
  'editor.view.toggle-panels': ['Hide Panels', 'Show Panels'],
  'editor.view.toggle-performance-hud': ['Hide Performance HUD', 'Show Performance HUD'],
  'editor.view.toggle-two-up': ['Single', 'Two Up'],
  'editor.view.toggle-zen-mode': ['Exit Zen Mode', 'Zen Mode'],
};
const PANEL_TOGGLE_ID = /^editor\.window\.toggle-[a-z-]+-panel$/;

function checkedToggleCommandTitle(item: Pick<DropdownItem, 'checked' | 'commandId' | 'label' | 'standaloneToggle'>): string | null {
  if (!item.standaloneToggle || typeof item.checked !== 'boolean' || !item.commandId) return null;
  const pair = CHECKED_TOGGLE_TITLES[item.commandId];
  if (pair) return item.checked ? pair[0] : pair[1];
  return PANEL_TOGGLE_ID.test(item.commandId) ? (item.checked ? 'Hide ' : 'Show ') + item.label + ' Panel' : null;
}

/**
 * The registered title behind a row: a plain-label row (see `PLAIN_MENU_LABELS`) answers with its original label, so
 * disabled reasons, the Hub allowlist and full-photo admission read the same title the palette and catalog use.
 */
export function menuCommandTitle(item: DropdownItem): string {
  return checkedToggleCommandTitle(item) ?? item.commandTitle ?? stripMenuCommandTitle((item.menuOnly ? (item.originalLabel ?? plainRowOriginalLabel(item.label)) : undefined) ?? item.label);
}

/** Canonical palette command ID for a menu leaf, resolving plain-label `menuOnly` rows back to their registered ID. */
export function menuLeafPaletteId(menuLabel: string, item: DropdownItem, automationId?: string): string {
  if (automationId) return automationId;
  const title = menuCommandTitle(item);
  if (item.humanOnly) return item.commandId ?? `human:${menuLabel}:${title}`;
  return editorCommandAutomationMeta(menuLabel, title, { id: item.commandId }).id;
}
