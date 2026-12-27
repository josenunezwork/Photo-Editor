import { PLAIN_MENU_LABEL_WORDS } from '@/lib/shell/plainMenuLabels';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface WorkspaceMenu { label: string; items: DropdownItem[]; paletteOnly?: DropdownItem[] }

/**
 * Menu rows whose shown label is plainer than the registered title (an algorithm name, a CW/CCW direction, an internal
 * pack name). The row becomes `menuOnly` and the original moves to the menu's palette-only list, so the registered
 * title and id do not change (saved recipes, Ask, automation). Search Commands prints the plain words too (the table
 * lives in `plainMenuLabels.ts`) and keeps the registered words as a search keyword, except where the plain words need
 * their submenu. The new words are also palette keywords in `commandAliases.ts`.
 */
const PLAIN_MENU_LABELS: Readonly<Record<string, Partial<DropdownItem>>> = Object.fromEntries(
  Object.entries(PLAIN_MENU_LABEL_WORDS).map(([original, label]) => [original, { label }]),
);

/** Essentials' "Go to Scopes Panel in Pro Workspace" rows read "Go to Scopes in Pro"; the registered title keeps the long form. */
const PRO_PANEL_ROW = /^(Go to) (.+) Panel in Pro Workspace$/u;

const ORIGINAL_MENU_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries(PLAIN_MENU_LABELS).map(([original, plain]) => [plain.label!, original]),
);
const PLAIN_PRO_PANEL_ROW = /^(Go to) (.+) in Pro$/u;

/** The original label of a plain-label row, or undefined when `label` is not one. */
export function plainRowOriginalLabel(label: string): string | undefined {
  const original = ORIGINAL_MENU_LABELS.get(label);
  if (original) return original;
  const pro = PLAIN_PRO_PANEL_ROW.exec(label);
  return pro ? pro[1]! + ' ' + pro[2]! + ' Panel in Pro Workspace' : undefined;
}

/** The plain label for a leaf row, if it has one. */
function plainMenuLabel(label: string): Partial<DropdownItem> | undefined {
  const plain = PLAIN_MENU_LABELS[label];
  if (plain) return plain;
  const pro = PRO_PANEL_ROW.exec(label);
  return pro ? { label: pro[1]! + ' ' + pro[2]! + ' in Pro' } : undefined;
}

/** A filter dialog's heading: the words its menu row shows, without the ellipsis. */
export function filterTitle(label: string): string {
  return (plainMenuLabel(label + '…')?.label ?? label).replace(/…$/u, '');
}

/**
 * Developer readouts, specialist generators and sample tours that the Essentials menus leave out. They move to the
 * menu's palette-only list there (the same list retired rows use), so every command stays registered and searchable,
 * and Pro shows them in place as before.
 */
const ESSENTIALS_PALETTE_ONLY_LABELS = new Set([
  'Inspect Pixel Provenance', 'Copy Navigator View Summary', 'Copy Workspace Summary', 'Performance HUD',
  'Canny Edges…', 'Normal Map…', 'Stamp Visible', 'Specialist Tools', 'Try Sample', 'Samples',
  'Cut Pixels at Scale', 'Copy Merged at Scale', 'Share Details', 'Color Palette',
  'Cut Pixels at 75%', 'Cut Pixels at 50%', 'Cut Pixels at 25%',
  'Copy Merged at 75%', 'Copy Merged at 50%', 'Copy Merged at 25%',
  'Convert to Smart Object', 'Edit Contents', 'Commit Contents…', 'Rasterize Smart Object',
  'Vector Path to Selection', 'Rasterize Vector Layer',
  'Center Text in Canvas', 'Center Text Horizontally', 'Center Text Vertically',
  'Fit Text to Canvas', 'Fit Text to Selection', 'Fit Text to Canvas Width', 'Fit Text to Selection Width',
  'Text to Selection', 'Add Text to Selection', 'Subtract Text from Selection', 'Intersect Text with Selection',
  'Rasterize Text Layer',
  'Copy Layer Stack Summary', 'Copy Layer Position CSS', 'Copy Layer Position HTML', 'Copy Layer Position HTML and CSS',
  'Copy Text Content', 'Copy Text CSS', 'Copy Text HTML', 'Copy Text HTML and CSS', 'Copy Text SVG',
]);

function essentialsPaletteOnlyRow(label: string): boolean {
  return ESSENTIALS_PALETTE_ONLY_LABELS.has(label) || label.startsWith('Try Sample:');
}

/** Drops leading, trailing and doubled separators left behind when rows leave a menu. */
function tidySeparators(items: DropdownItem[]): DropdownItem[] {
  const tidy = items.filter((item, index) => item.label !== '-' || (index > 0 && items[index - 1]!.label !== '-'));
  while (tidy[0]?.label === '-') tidy.shift();
  while (tidy[tidy.length - 1]?.label === '-') tidy.pop();
  return tidy;
}

/** Applies the plain labels everywhere and the Essentials row choices for `experienceMode`. */
export function workspaceMenu(menu: WorkspaceMenu, experienceMode: ExperienceMode): WorkspaceMenu {
  const essentials = experienceMode === 'essentials';
  const moved: DropdownItem[] = [];
  let changed = false;
  const visit = (items: DropdownItem[]): DropdownItem[] => {
    let removed = false;
    const out: DropdownItem[] = [];
    for (const item of items) {
      if (essentials && essentialsPaletteOnlyRow(item.label)) {
        if (!item.menuOnly) moved.push(item);
        removed = true;
        changed = true;
        continue;
      }
      const plain = item.children ? undefined : plainMenuLabel(item.label);
      if (plain) {
        if (!item.menuOnly) moved.push(item);
        out.push({ ...item, ...plain, menuOnly: true, originalLabel: item.originalLabel ?? item.label });
        changed = true;
        continue;
      }
      const children = item.children ? visit(item.children) : undefined;
      // Every row of the submenu went to the palette, so nothing is left to open.
      if (children?.length === 0) {
        removed = true;
        changed = true;
        continue;
      }
      out.push(children ? { ...item, children } : item);
    }
    return removed ? tidySeparators(out) : out;
  };
  const items = visit(menu.items);
  return changed || moved.length > 0
    ? { ...menu, items, ...(moved.length > 0 ? { paletteOnly: [...(menu.paletteOnly ?? []), ...moved] } : {}) }
    : menu;
}
