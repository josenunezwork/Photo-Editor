import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { DesktopEditCommand, DesktopEditing, DesktopMenu, DesktopMenuCommand } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformWindowSection } from '@/lib/platform/host/platformHost';
import { PLAIN_MENU_LABEL_WORDS } from '@/lib/shell/plainMenuLabels';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { personCommands } from './menuBar/personCommands';
import { menusAreCovered } from './menusAreCovered';
import { OPEN_RECENT_FOLDER, systemFileRows } from './systemFileRows';
import { SYSTEM_MENU_ASKS, SYSTEM_MENU_LAYOUT, SYSTEM_MENU_OMITS } from './systemMenuLayout';

type Row = DesktopMenuCommand | null;

const MENUS = Object.keys(SYSTEM_MENU_LAYOUT) as DesktopMenu[];
const LABEL_LENGTH = 80;

/** Edit's own rows are the system's; it hears only which of these would act on the photo. The types keep the list whole. */
const EDIT_COMMANDS = Object.keys({
  'editor.edit.undo': 1, 'editor.edit.redo': 1, 'editor.edit.cut-pixels': 1, 'editor.edit.copy-composite': 1,
  'editor.edit.paste-place-image': 1, 'editor.select.all': 1,
} satisfies Record<DesktopEditCommand, 1>) as DesktopEditCommand[];

/** Words the bridge accepts: one line, a slash only between spaces, so nothing in a menu reads as a path. */
function menuWords(words: string): string {
  const clean = words.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s*[\\/]\s*/gu, ' / ').trim();
  return clean.length > LABEL_LENGTH ? `${clean.slice(0, LABEL_LENGTH - 1).trimEnd()}…` : clean;
}

/** The bridge takes ids of the form `editor.…`; a few commands only a person has are named by their words instead. */
function rowId({ id, group, title }: PaletteCommand): string {
  return id.startsWith('human:') ? `editor.person.${`${group}.${title}`.toLowerCase().replace(/[^a-z0-9.]+/gu, '-')}` : id;
}

function rowLabel(command: PaletteCommand): string {
  const asks = `${command.title}…`;
  const opensDialog = command.automation?.requiresInput || SYSTEM_MENU_ASKS.has(rowId(command));
  return menuWords(PLAIN_MENU_LABEL_WORDS[asks] ?? PLAIN_MENU_LABEL_WORDS[command.title] ?? (opensDialog ? asks : command.title));
}

const NO_TEXT_INPUT = /^(?:checkbox|radio|range|color|button|submit|reset|file|image)$/u;

function textHasKeyboard(): boolean {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  if (focused instanceof HTMLInputElement) return !NO_TEXT_INPUT.test(focused.type);
  return focused instanceof HTMLTextAreaElement || focused instanceof HTMLIFrameElement
    || (focused instanceof HTMLElement && focused.isContentEditable);
}

function editingNow(commands: readonly PaletteCommand[], covered: boolean): DesktopEditing {
  const on = covered ? [] : EDIT_COMMANDS.filter(id => commands.some(command => command.id === id && command.enabled));
  const typing = textHasKeyboard();
  return { typing, marked: !typing && document.getSelection()?.isCollapsed === false, on };
}

const OPEN_RECENT = 'editor.file.open-recent';

/** The rows of every system menu, in the layout's order; a command the layout does not name goes last. */
function systemMenus(commands: readonly PaletteCommand[], covered: boolean): Map<DesktopMenu, Row[]> {
  const menus = new Map<DesktopMenu, Row[]>();
  for (const menu of MENUS) {
    const groups = SYSTEM_MENU_LAYOUT[menu].map((): Row[] => []);
    const last: Row[] = [];
    const seats = new Map(SYSTEM_MENU_LAYOUT[menu].flatMap((group, at) => group.map((name, seat) => [name, { at, seat }] as const)));
    const placed = [] as { readonly at: number; readonly seat: number; readonly row: Row }[];
    for (const command of commands) {
      const visualMenu = command.menuPath?.split(' › ')[0];
      if (visualMenu !== menu || !command.menuPath || SYSTEM_MENU_OMITS.has(command.id)) continue;
      if (menu === 'Edit' && EDIT_COMMANDS.some(id => id === command.id)) continue;
      // The shell's own Close Photo stands on this row: none is sent while no photo is on screen, and Cmd+W is then the window's.
      if (command.id === 'editor.file.close-document' && !command.enabled) continue;
      const folder = command.menuPath.split(' › ').slice(1);
      const shortcut = command.shortcut?.includes('Cmd+') ? command.shortcut : undefined;
      const id = rowId(command);
      const row: Row = {
        // Main draws Close Photo in its own words and takes only this row's id and state. Those words are reserved
        // (isMenuLabel), so sending them would cost the whole File menu.
        id, label: command.id === 'editor.file.close-document' ? 'Close Tab' : rowLabel(command), enabled: !covered && command.enabled,
        ...(shortcut ? { shortcut } : {}),
        ...(folder.length > 0 ? { folder: folder.map(menuWords).join(' › ') } : {}),
      };
      const seat = seats.get(folder[0] ?? id.slice(id.lastIndexOf('.') + 1));
      if (seat) placed.push({ ...seat, row });
      else last.push(row);
    }
    if (menu === 'File') {
      const own = systemFileRows.get();
      const all = placed.find(({ row }) => row?.id === OPEN_RECENT);
      // The whole list stands under the recent work itself, once there is any.
      if (all?.row && own.some(({ folder }) => folder === OPEN_RECENT_FOLDER)) {
        const at = seats.get(OPEN_RECENT_FOLDER)!;
        placed.splice(placed.indexOf(all), 1);
        for (const row of own) if (row.folder) placed.push({ ...at, row: { id: row.id, label: menuWords(row.label) || 'Untitled', enabled: !covered && row.enabled, folder: row.folder } });
        placed.push({ ...at, row: { ...all.row, label: 'Show All Recent…', folder: OPEN_RECENT_FOLDER } });
      }
      for (const row of own) {
        const seat = seats.get(row.id.slice(row.id.lastIndexOf('.') + 1));
        if (seat) placed.push({ ...seat, row: { id: row.id, label: row.label, enabled: !covered && row.enabled } });
      }
    }
    placed.sort((a, b) => a.at - b.at || a.seat - b.seat);
    for (const { at, row } of placed) groups[at]!.push(row);
    const rows = [...groups, last].filter(group => group.length > 0).flatMap((group, at) => (at === 0 ? group : [null, ...group]));
    menus.set(menu, rows);
  }
  return menus;
}

/** Photo work waits for the full-size photo, as it does from the editor's own menus. */
function waitsForFullPhoto(command: PaletteCommand): boolean {
  const effect = command.automation?.sideEffect;
  if (command.id === 'editor.edit.free-transform' || command.id === 'editor.file.close-document') return false;
  if (['Image', 'Layer', 'Select', 'Filter'].includes(command.group)) return effect !== 'view' && effect !== 'read';
  return effect === 'reversible-edit' || effect === 'destructive'
    || ['editor.edit.paste-place-image', 'editor.file.place-as-layer', 'editor.file.replace-contents', 'editor.file.revert-to-saved'].includes(command.id);
}

/**
 * Keeps the system's menu bar showing the editor's commands, and runs the one a person chooses there. Each menu is sent
 * only when one of its rows changed. Returns the stop.
 */
export function startSystemMenu(
  systemMenu: NonNullable<PlatformWindowSection['systemMenu']>,
  readActions: () => CanvasActions | null,
): () => void {
  const sent = new Map<DesktopMenu, string>();
  let sentEditing = '';
  let timer = undefined as number | undefined;
  // Sent at once when the keyboard moves, so the first Cmd+V in a field already finds the row that pastes there.
  const sendEditing = () => {
    const editing = editingNow(personCommands.get(), menusAreCovered());
    const wanted = JSON.stringify(editing);
    if (wanted === sentEditing) return;
    sentEditing = wanted;
    void systemMenu.editing(editing).then((reply) => { if (!reply.ok && sentEditing === wanted) sentEditing = ''; });
  };
  const send = () => {
    timer = undefined;
    sendEditing();
    for (const [menu, rows] of systemMenus(personCommands.get(), menusAreCovered())) {
      const wanted = JSON.stringify(rows);
      if ((sent.get(menu) ?? '[]') === wanted) continue;
      sent.set(menu, wanted);
      void systemMenu.show({ menu, rows }).then((reply) => { if (!reply.ok) sent.delete(menu); });
    }
  };
  // MenuBar publishes its list again on each change, an empty one and then the new one; one send takes both.
  const sendSoon = () => { timer ??= window.setTimeout(send, 40); };

  const offCommand = systemMenu.onCommand(({ id }) => {
    const own = systemFileRows.get().find(row => row.id === id);
    if (own) {
      if (!own.enabled || menusAreCovered()) return;
      const wait = own.needsFullPhoto ? fullResolutionBlockReason(useEditorStore.getState().document?.id) : null;
      if (wait) readActions()?.showToast(wait, 'info');
      else own.run();
      return;
    }
    const command = personCommands.get().find(candidate => rowId(candidate) === id);
    if (!command?.menuPath || menusAreCovered() || !command.enabled) return;
    const wait = waitsForFullPhoto(command) ? fullResolutionBlockReason(useEditorStore.getState().document?.id) : null;
    if (wait) { readActions()?.showToast(wait, 'info'); return; }
    void command.run();
  });
  const offCommands = personCommands.subscribe(sendSoon);
  const offFileRows = systemFileRows.listen(sendSoon);
  // A dialog that opens or closes shows as `inert` or `aria-hidden` on what it covers.
  const covers = new MutationObserver(sendSoon);
  covers.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert', 'aria-hidden'] });
  // `focusout` waits: between two fields the keyboard belongs to neither for a moment.
  document.addEventListener('focusin', sendEditing);
  document.addEventListener('focusout', sendSoon);
  document.addEventListener('selectionchange', sendSoon);
  sendSoon();

  return () => {
    window.clearTimeout(timer);
    offCommand();
    offCommands();
    offFileRows();
    covers.disconnect();
    document.removeEventListener('focusin', sendEditing);
    document.removeEventListener('focusout', sendSoon);
    document.removeEventListener('selectionchange', sendSoon);
  };
}
