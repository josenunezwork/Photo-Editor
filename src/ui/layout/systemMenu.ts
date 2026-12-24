import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { DesktopEditCommand, DesktopEditing, DesktopMenu, DesktopMenuCommand } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformWindowSection } from '@/lib/platform/host/platformHost';
import {
  canvasDraftRedoLabel, canvasDraftUndoLabel, redoCanvasDraft, subscribeCanvasDraftUndo, undoCanvasDraft,
} from '@/lib/shell/canvasDraftUndo';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { PLAIN_MENU_LABEL_WORDS } from '@/lib/shell/plainMenuLabels';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SYSTEM_MENU_LAYOUT, SYSTEM_MENU_OMITS } from './systemMenuLayout';

type Row = DesktopMenuCommand | null;

/** The part of the editor's command registry the menus read. */
export interface CommandList {
  getCommands(): readonly EditorCommandSource[];
  subscribe(listener: () => void): () => void;
}

/** A menu command as MenuBar registers it: `menuPath` ("Layer › Merge") is set only for a command a menu shows. */
type MenuCommand = EditorCommandSource & { readonly menuPath?: string };

const MENUS = Object.keys(SYSTEM_MENU_LAYOUT) as DesktopMenu[];
const LABEL_LENGTH = 80;

/** Edit's own rows are the system's; it hears only which of these would act on the photo. The types keep the list whole. */
const EDIT_COMMANDS = Object.keys({
  'editor.edit.undo': 1, 'editor.edit.redo': 1, 'editor.edit.cut-pixels': 1, 'editor.edit.copy-composite': 1,
  'editor.edit.paste-place-image': 1, 'editor.select.all': 1,
} satisfies Record<DesktopEditCommand, 1>) as DesktopEditCommand[];

/**
 * The registry's list is written for agents, and a few of its commands act differently there. A person's choice does
 * what the same row and key do in the editor's own menus.
 */
const AS_A_PERSON: Readonly<Record<string, (actions: CanvasActions | null) => unknown>> = {
  'editor.file.save-project': actions => (actions?.saveCurrentDocument ?? actions?.saveProject)?.(),
  'editor.edit.undo': () => { if (!undoCanvasDraft()) useEditorStore.getState().undo('press'); },
  'editor.edit.redo': () => { if (!redoCanvasDraft()) useEditorStore.getState().redo('press'); },
  'editor.select.subject': actions => actions?.openLocalSegmentationSelection('subject'),
  'editor.window.project-hub': actions => (actions?.leaveEditorForProjectHub ?? openProjectHub)(),
};

/** The registry names these for agents, by where the file goes; a person's Save goes where the photo came from. */
const PERSON_LABELS: Readonly<Record<string, string>> = {
  'editor.file.save-project': 'Save',
  'editor.file.export-as': 'Export Image…',
};

/** Words the bridge accepts: one line, a slash only between spaces, so nothing in a menu reads as a path. */
function menuWords(words: string): string {
  const clean = words.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s*[\\/]\s*/gu, ' / ').trim();
  return clean.length > LABEL_LENGTH ? `${clean.slice(0, LABEL_LENGTH - 1).trimEnd()}…` : clean;
}

function rowLabel(command: MenuCommand): string {
  const own = PERSON_LABELS[command.id];
  if (own) return own;
  const asks = `${command.title}…`;
  return menuWords(PLAIN_MENU_LABEL_WORDS[asks] ?? PLAIN_MENU_LABEL_WORDS[command.title] ?? (command.automation?.requiresInput ? asks : command.title));
}

function rowEnabled(command: MenuCommand): boolean {
  if (command.id === 'editor.edit.undo' && canvasDraftUndoLabel() !== null) return true;
  if (command.id === 'editor.edit.redo' && canvasDraftRedoLabel() !== null) return true;
  return command.enabled;
}

/** The editor's own menus are out of reach: a dialog is open, or the page is held while work runs. */
function menusAreCovered(): boolean {
  return hasOpenModalLayer() || document.querySelector('[data-editor-menu-bar]')?.closest('[inert]') != null;
}

const NO_TEXT_INPUT = /^(?:checkbox|radio|range|color|button|submit|reset|file|image)$/u;

function textHasKeyboard(): boolean {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  if (focused instanceof HTMLInputElement) return !NO_TEXT_INPUT.test(focused.type);
  return focused instanceof HTMLTextAreaElement || focused instanceof HTMLIFrameElement
    || (focused instanceof HTMLElement && focused.isContentEditable);
}

function editingNow(commands: readonly MenuCommand[], covered: boolean): DesktopEditing {
  const on = covered ? [] : EDIT_COMMANDS.filter(id => commands.some(command => command.id === id && rowEnabled(command)));
  const typing = textHasKeyboard();
  return { typing, marked: !typing && document.getSelection()?.isCollapsed === false, on };
}

/** The rows of every system menu, in the layout's order; a command the layout does not name goes last. */
function systemMenus(commands: readonly MenuCommand[], covered: boolean): Map<DesktopMenu, Row[]> {
  const menus = new Map<DesktopMenu, Row[]>();
  for (const menu of MENUS) {
    const groups = SYSTEM_MENU_LAYOUT[menu].map((): Row[] => []);
    const last: Row[] = [];
    const seats = new Map(SYSTEM_MENU_LAYOUT[menu].flatMap((group, at) => group.map((name, seat) => [name, { at, seat }] as const)));
    const placed = [] as { readonly at: number; readonly seat: number; readonly row: Row }[];
    for (const command of commands) {
      if (command.group !== menu || !command.menuPath || SYSTEM_MENU_OMITS.has(command.id)) continue;
      if (menu === 'Edit' && EDIT_COMMANDS.some(id => id === command.id)) continue;
      const folder = command.menuPath.split(' › ').slice(1);
      const shortcut = command.shortcut?.includes('Cmd+') ? command.shortcut : undefined;
      const row: Row = {
        id: command.id, label: rowLabel(command), enabled: !covered && rowEnabled(command),
        ...(shortcut ? { shortcut } : {}),
        ...(folder.length > 0 ? { folder: folder.map(menuWords).join(' › ') } : {}),
      };
      const seat = seats.get(folder[0] ?? command.id.slice(command.id.lastIndexOf('.') + 1));
      if (seat) placed.push({ ...seat, row });
      else last.push(row);
    }
    placed.sort((a, b) => a.at - b.at || a.seat - b.seat);
    for (const { at, row } of placed) groups[at]!.push(row);
    const rows = [...groups, last].filter(group => group.length > 0).flatMap((group, at) => (at === 0 ? group : [null, ...group]));
    menus.set(menu, rows);
  }
  return menus;
}

/** Photo work waits for the full-size photo, as it does from the editor's own menus. */
function waitsForFullPhoto(command: MenuCommand): boolean {
  const effect = command.automation?.sideEffect;
  if (command.id === 'editor.edit.free-transform') return false;
  if (['Image', 'Layer', 'Select', 'Filter'].includes(command.group)) return effect !== 'view' && effect !== 'read';
  return effect === 'reversible-edit' || effect === 'destructive'
    || ['editor.edit.paste-place-image', 'editor.file.place-as-layer', 'editor.file.replace-contents'].includes(command.id);
}

/**
 * Keeps the system's menu bar showing the editor's commands, and runs the one a person chooses there. Each menu is sent
 * only when one of its rows changed. Returns the stop.
 */
export function startSystemMenu(
  systemMenu: NonNullable<PlatformWindowSection['systemMenu']>,
  registry: CommandList,
  readActions: () => CanvasActions | null,
): () => void {
  const sent = new Map<DesktopMenu, string>();
  let sentEditing = '';
  let timer = undefined as number | undefined;
  // Sent at once when the keyboard moves, so the first Cmd+V in a field already finds the row that pastes there.
  const sendEditing = () => {
    const editing = editingNow(registry.getCommands(), menusAreCovered());
    const wanted = JSON.stringify(editing);
    if (wanted === sentEditing) return;
    sentEditing = wanted;
    void systemMenu.editing(editing).then((reply) => { if (!reply.ok && sentEditing === wanted) sentEditing = ''; });
  };
  const send = () => {
    timer = undefined;
    sendEditing();
    for (const [menu, rows] of systemMenus(registry.getCommands(), menusAreCovered())) {
      const wanted = JSON.stringify(rows);
      if ((sent.get(menu) ?? '[]') === wanted) continue;
      sent.set(menu, wanted);
      void systemMenu.show({ menu, rows }).then((reply) => { if (!reply.ok) sent.delete(menu); });
    }
  };
  // MenuBar registers its list again on each change, a release and a registration at a time; one send takes both.
  const sendSoon = () => { timer ??= window.setTimeout(send, 40); };

  const offCommand = systemMenu.onCommand(({ id }) => {
    const command = (registry.getCommands() as readonly MenuCommand[]).find(candidate => candidate.id === id);
    if (!command?.menuPath || menusAreCovered() || !rowEnabled(command)) return;
    const wait = waitsForFullPhoto(command) ? fullResolutionBlockReason(useEditorStore.getState().document?.id) : null;
    if (wait) { readActions()?.showToast(wait, 'info'); return; }
    const asAPerson = AS_A_PERSON[id];
    void (asAPerson ? asAPerson(readActions()) : command.run());
  });
  const offRegistry = registry.subscribe(sendSoon);
  const offDraft = subscribeCanvasDraftUndo(sendSoon);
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
    offRegistry();
    offDraft();
    covers.disconnect();
    document.removeEventListener('focusin', sendEditing);
    document.removeEventListener('focusout', sendSoon);
    document.removeEventListener('selectionchange', sendSoon);
  };
}
