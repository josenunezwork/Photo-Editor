// The system menu bar. The page sends the rows of each menu (`window.menu`); this draws them between the items macOS
// owns, and answers a choice with the row's id alone (`window.menuCommand`). Before the page has spoken, and again
// while it reloads, the bar holds the system's own items only.
//
// Keys belong to the page. Chromium offers every key to the page first and to the menu only when the page leaves it, so a
// page's row chosen by its key does nothing here, or the command would run twice. Close Photo is this file's own: the page takes Cmd+W
// only while a photo is on its way (stepPhoto.ts).
//
// Undo to Select All are this file's own rows, words and keys. The page cannot draw, name or key anything that edits text
// or pastes; it says only whether a text field has the keyboard (`window.editing`).

import type { Menu, MenuItemConstructorOptions } from 'electron';

import {
  DESKTOP_MAX_MENU_ROWS_TOGETHER, DESKTOP_MENUS, type DesktopEditCommand, type DesktopEditing, type DesktopMenu, type DesktopMenuCommand, type DesktopMenuRequest,
} from '../../src/lib/platform/host/desktopBridgeContract';
import { APP_SHORT_NAME } from './brand';

/** The name in the macOS app menu. Not `app.name`: main.ts holds that still, because the keychain item of the saved keys is named after it. */
export const APP_MENU_NAME = APP_SHORT_NAME;

type TextAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'delete' | 'selectAll';
type Rows = readonly (DesktopMenuCommand | null)[];

interface EditRow { readonly action: TextAction; readonly label: string; readonly key?: string; readonly onPhoto?: DesktopEditCommand }
const EDIT_ROWS: readonly (EditRow | null)[] = [
  { action: 'undo', label: 'Undo', key: 'Command+Z', onPhoto: 'editor.edit.undo' },
  { action: 'redo', label: 'Redo', key: 'Shift+Command+Z', onPhoto: 'editor.edit.redo' },
  null,
  { action: 'cut', label: 'Cut', key: 'Command+X', onPhoto: 'editor.edit.cut-pixels' },
  { action: 'copy', label: 'Copy', key: 'Command+C', onPhoto: 'editor.edit.copy-composite' },
  { action: 'paste', label: 'Paste', key: 'Command+V', onPhoto: 'editor.edit.paste-place-image' },
  { action: 'pasteAndMatchStyle', label: 'Paste and Match Style', key: 'Alt+Shift+Command+V' },
  { action: 'delete', label: 'Delete' },
  { action: 'selectAll', label: 'Select All', key: 'Command+A', onPhoto: 'editor.select.all' },
];
/** The page's row for closing the photo on screen. It sends the row only while there is one; switched off, a dialog covers it. */
const CLOSE_PHOTO = 'editor.file.close-document';
/** Shown beside the page's rows for the next and previous photo. The page hears these keys first and answers them itself. */
const PHOTO_KEYS: ReadonlyMap<string, string> = new Map([
  ['editor.window.next-photo', 'Control+Tab'], ['editor.window.previous-photo', 'Control+Shift+Tab'],
]);
/** This file's own row, after the page's New: only main may read the clipboard. */
const NEW_FROM_CLIPBOARD: DesktopMenuCommand = { id: 'shell.new-from-clipboard', label: 'New from Clipboard', enabled: true };
const NEW_CANVAS = 'editor.file.new';
const OPEN = 'editor.file.open';
/** The page's row for its whole list of recent work. Inside a submenu it stands apart from the photos above it. */
const ALL_RECENT = 'editor.file.open-recent';
const editRowId = (row: EditRow) => `text.${row.action}`;
/** Before the page has spoken every editing row works on whatever has the keyboard, as in any Mac app. */
const TEXT_ONLY: DesktopEditing = { typing: true, marked: false, on: [] };
const editsText = (row: EditRow, { typing, marked }: DesktopEditing) => typing || (marked && row.action === 'copy');
const editRowOn = (row: EditRow, editing: DesktopEditing) => editsText(row, editing) || (row.onPhoto !== undefined && editing.on.includes(row.onPhoto));

export interface AppMenuActions {
  readonly openSettings: () => void;
  /** Sends the id of the row a person chose to the page. */
  readonly choose: (id: string) => void;
  /** The system's own editing, on whatever has the keyboard in the page. */
  readonly editText: (action: TextAction) => void;
  /** Opens what was copied, a picture or files, as new photos. */
  readonly newFromClipboard: () => void;
  /** The rows macOS shows on a long press or right click of the Dock icon. */
  readonly showInDock?: (rows: MenuItemConstructorOptions[]) => void;
  readonly isPackaged: boolean;
  readonly runBatch?: () => void;
  /** The licences of the Python that the app carries and of its packages, where it carries one; of nothing else in the app. */
  readonly showPythonLicenses?: () => void;
}

/** Electron reads one `&` as an underline mark and drops it. */
const words = (label: string): string => label.replaceAll('&', '&&');
const accelerator = (shortcut: string): string => shortcut.replace(/\+\+$/u, '+Plus').replace('Cmd', 'Command');

function commandItem(row: DesktopMenuCommand, actions: AppMenuActions): MenuItemConstructorOptions {
  if (row === NEW_FROM_CLIPBOARD) return { id: row.id, label: row.label, click: () => actions.newFromClipboard() };
  const photoKey = PHOTO_KEYS.get(row.id);
  const key = photoKey ?? (row.shortcut === undefined ? undefined : accelerator(row.shortcut));
  return {
    id: row.id, label: words(row.label), enabled: row.enabled,
    ...(key === undefined ? {} : { accelerator: key }),
    // Not `triggeredByAccelerator`: Electron sets it for any held key, Shift with a mouse press too. Every key here has Cmd, but for the photo keys.
    click: (_item, _window, event) => { if (event.metaKey !== true && (photoKey === undefined || event.ctrlKey !== true)) actions.choose(row.id); },
  };
}

/** A key the page left alone edits text. A choice by hand does too while a field has the keyboard, and Copy with words highlighted; otherwise it acts on the photo. */
function editItem(row: EditRow, editing: () => DesktopEditing, actions: AppMenuActions): MenuItemConstructorOptions {
  return {
    id: editRowId(row), label: row.label, enabled: editRowOn(row, editing()),
    ...(row.key === undefined ? {} : { accelerator: row.key }),
    click: (_item, _window, event) => {
      if (event.metaKey === true || editsText(row, editing())) actions.editText(row.action);
      else if (row.onPhoto !== undefined) actions.choose(row.onPhoto);
    },
  };
}

/**
 * Cmd+W closes the photo's tab and Shift+Cmd+W the window, as in every Mac app with tabs; with no photo Cmd+W is the
 * window's. The page has no use for either key, so these two do answer a key. Behind a dialog Cmd+W does nothing.
 */
function closeItems(photo: DesktopMenuCommand | undefined, actions: AppMenuActions): MenuItemConstructorOptions[] {
  return [
    {
      id: CLOSE_PHOTO, label: 'Close Photo', enabled: photo?.enabled === true, ...(photo ? { accelerator: 'Command+W' } : {}),
      click: () => actions.choose(CLOSE_PHOTO),
    },
    { role: 'close', label: 'Close Window', accelerator: photo ? 'Shift+Command+W' : 'Command+W' },
  ];
}

/** Rows to items: `folder` becomes submenus, each where its first row stands. */
function menuItems(rows: Rows, actions: AppMenuActions): MenuItemConstructorOptions[] {
  const top = [] as MenuItemConstructorOptions[];
  const folders = new Map<string, MenuItemConstructorOptions[]>();
  const inside = (path: readonly string[]): MenuItemConstructorOptions[] => {
    if (path.length === 0) return top;
    const known = folders.get(path.join(' › '));
    if (known) return known;
    const submenu = [] as MenuItemConstructorOptions[];
    folders.set(path.join(' › '), submenu);
    inside(path.slice(0, -1)).push({ label: words(path.at(-1)!), submenu });
    return submenu;
  };
  for (const row of rows) {
    if (row?.id === CLOSE_PHOTO) continue;
    if (row === null) {
      if (top.length > 0 && top.at(-1)!.type !== 'separator') top.push({ type: 'separator' });
    } else {
      const items = inside(row.folder?.split(' › ') ?? []);
      if (row.id === ALL_RECENT && row.folder !== undefined && items.length > 0) items.push({ type: 'separator' });
      items.push(commandItem(row, actions));
    }
  }
  return top;
}

function withClipboardRow(rows: Rows): Rows {
  const after = rows.findIndex(row => row?.id === NEW_CANVAS) + 1;
  return [...rows.slice(0, after), NEW_FROM_CLIPBOARD, ...rows.slice(after)];
}

/** New from Clipboard, Open… and the recent work of the File menu. macOS adds the window and Quit. */
function dockRows(file: Rows, actions: AppMenuActions): MenuItemConstructorOptions[] {
  const open = file.find(row => row?.id === OPEN);
  const all = file.find(row => row?.id === ALL_RECENT);
  const recent = all?.folder === undefined ? [] : file.filter(row => row !== null && row.folder === all.folder && row !== all);
  return menuItems([...recent.map(row => ({ ...row!, folder: undefined })), null, NEW_FROM_CLIPBOARD, ...(open ? [{ ...open, shortcut: undefined }] : [])], actions);
}

/** The app menu with Settings… (Cmd+,), the editor's menus around the system's own items, and Window and Help last. */
function appMenuTemplate(menus: ReadonlyMap<DesktopMenu, Rows>, editing: () => DesktopEditing, fullScreen: boolean, actions: AppMenuActions): MenuItemConstructorOptions[] {
  const rows = (menu: DesktopMenu) => menuItems(menus.get(menu) ?? [], actions);
  const withRule = (items: MenuItemConstructorOptions[]) => (items.length === 0 ? [] : [...items, { type: 'separator' as const }]);
  const { runBatch } = actions;
  // Reload (which an unsaved page refuses) and the developer tools are only in unpackaged builds.
  const developer: MenuItemConstructorOptions[] = actions.isPackaged ? [] : [
    { type: 'separator' },
    { role: 'reload' },
    { role: 'toggleDevTools' },
    ...(runBatch ? [{ label: 'Run a Folder Batch (Developer)…', click: () => runBatch() }] : []),
  ];
  const editRows = EDIT_ROWS.map((row): MenuItemConstructorOptions => (row === null ? { type: 'separator' } : editItem(row, editing, actions)));
  const photoEditRows = rows('Edit');
  const template: Record<DesktopMenu, MenuItemConstructorOptions> = {
    File: { label: 'File', submenu: [...withRule(menuItems(withClipboardRow(menus.get('File') ?? []), actions)), ...closeItems(menus.get('File')?.find(row => row?.id === CLOSE_PHOTO) ?? undefined, actions)] },
    Edit: { label: 'Edit', submenu: [...editRows, ...(photoEditRows.length > 0 ? [{ type: 'separator' as const }, ...photoEditRows] : [])] },
    Image: { label: 'Image', submenu: rows('Image') },
    Layer: { label: 'Layer', submenu: rows('Layer') },
    Select: { label: 'Select', submenu: rows('Select') },
    Filter: { label: 'Filter', submenu: rows('Filter') },
    // Not Electron's `viewMenu` role: its zoom items take Cmd+= / Cmd+- / Cmd+0, which belong to the canvas.
    View: { label: 'View', submenu: [...withRule(rows('View')), { role: 'togglefullscreen', label: fullScreen ? 'Exit Full Screen' : 'Enter Full Screen' }, ...developer] },
    Window: {
      role: 'window',
      submenu: [
        // Cmd+M is Curves here, as in Photoshop. The key itself is taken in windowChrome.ts, before the page hears it.
        // Not the `minimize` role: macOS puts Cmd+M back on that one, whatever key it is given.
        { label: 'Minimize', accelerator: 'Control+Command+M', click: (_item, window) => { window?.minimize(); } },
        { role: 'zoom' },
        { type: 'separator' },
        ...withRule(rows('Window')),
        { role: 'front' },
      ],
    },
    // The role gives the menu macOS's own search field, which finds every row of every menu.
    Help: { role: 'help', submenu: rows('Help') },
  };
  return [
    {
      label: APP_MENU_NAME,
      submenu: [
        { label: `About ${APP_MENU_NAME}`, role: 'about' },
        ...(actions.showPythonLicenses ? [{ label: 'Licenses of Python and Its Packages', click: () => { actions.showPythonLicenses?.(); } }] : []),
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Command+,', click: () => actions.openSettings() },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { label: `Hide ${APP_MENU_NAME}`, role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: `Quit ${APP_MENU_NAME}`, role: 'quit' },
      ],
    },
    ...DESKTOP_MENUS.map(menu => template[menu]).filter(item => !Array.isArray(item.submenu) || item.submenu.length > 0),
  ];
}

export interface AppMenu {
  /** False, and nothing changes, when the menus together would hold too many rows. */
  show(request: DesktopMenuRequest): boolean;
  setEditing(editing: DesktopEditing): void;
  /** The window filled the screen or came back, which one row of View names. */
  setFullScreen(on: boolean): void;
  /** Whether the page's rows on show still have this command, switched on. A menu left open outlives the page that filled it. */
  offers(id: string): boolean;
  /** The page is gone: back to the system's own items at once. */
  clear(): void;
}

/**
 * A page that floods the menu costs main at most a fifth of its time: each redraw waits ten times what the last one took. A field
 * that takes the keyboard needs its keys at once, so it goes ahead of that wait, but only as often as its own equal wait allows.
 */
const REDRAW_APART_MS = 50;
const REDRAW_SHARE = 10;

export function createAppMenu(
  actions: AppMenuActions,
  electronMenu: Pick<typeof Menu, 'buildFromTemplate' | 'setApplicationMenu'>,
  now: () => number = () => performance.now(),
): AppMenu {
  const menus = new Map<DesktopMenu, Rows>();
  let editing = TEXT_ONLY;
  let fullScreen = false;
  let shown = null as Menu | null;
  let shownLayout = '';
  let nextDrawAt = 0;
  let nextFieldDrawAt = 0;
  let timer = undefined as ReturnType<typeof setTimeout> | undefined;

  let shownInDock = '';
  const drawDock = () => {
    const rows = dockRows(menus.get('File') ?? [], actions);
    const wanted = JSON.stringify(rows);
    if (wanted === shownInDock) return;
    shownInDock = wanted;
    actions.showInDock?.(rows);
  };
  const build = () => {
    shown = electronMenu.buildFromTemplate(appMenuTemplate(menus, () => editing, fullScreen, actions));
    // While a menu is open Electron waits for it to close before it swaps the bar.
    electronMenu.setApplicationMenu(shown);
  };
  const draw = () => {
    clearTimeout(timer);
    timer = undefined;
    const started = now();
    const layout = JSON.stringify([...menus].map(([menu, rows]) => [menu, rows.map(row => (row === null ? null : [row.id, row.label, row.folder, row.shortcut]))]));
    const editRows = EDIT_ROWS.filter(row => row !== null);
    // macOS learns that a greyed row is on again only when its menu opens, and until then drops its key. A new bar has every key.
    const wasOff = (id: string) => shown?.getMenuItemById(id)?.enabled === false;
    const keyComesBack = editRows.some(row => editRowOn(row, editing) && wasOff(editRowId(row)))
      || (wasOff(CLOSE_PHOTO) && menus.get('File')?.some(row => row?.id === CLOSE_PHOTO && row.enabled) === true);
    if (shown === null || layout !== shownLayout || keyComesBack) build();
    else {
      const set = (id: string, enabled: boolean) => { const item = shown?.getMenuItemById(id); if (item) item.enabled = enabled; };
      for (const rows of menus.values()) for (const row of rows) if (row !== null) set(row.id, row.enabled);
      for (const row of editRows) set(editRowId(row), editRowOn(row, editing));
    }
    shownLayout = layout;
    drawDock();
    const ended = now();
    nextDrawAt = ended + Math.max(REDRAW_APART_MS, (ended - started) * REDRAW_SHARE);
  };
  const drawSoon = () => {
    if (timer !== undefined) return;
    const wait = nextDrawAt - now();
    if (wait <= 0) draw();
    else timer = setTimeout(draw, wait);
  };

  draw();
  return {
    show: ({ menu, rows }) => {
      let together = rows.length;
      for (const [other, list] of menus) if (other !== menu) together += list.length;
      if (together > DESKTOP_MAX_MENU_ROWS_TOGETHER) return false;
      menus.set(menu, rows);
      drawSoon();
      return true;
    },
    setEditing: (next) => {
      const fieldTakesKeyboard = next.typing && !editing.typing;
      editing = next;
      if (fieldTakesKeyboard && now() >= nextFieldDrawAt) {
        draw();
        nextFieldDrawAt = nextDrawAt;
      } else drawSoon();
    },
    setFullScreen: (on) => { if (on !== fullScreen) { fullScreen = on; build(); } },
    offers: id => editing.on.some(on => on === id) || [...menus.values()].some(rows => rows.some(row => row?.id === id && row.enabled)),
    clear: () => {
      if (menus.size === 0 && editing === TEXT_ONLY) return;
      menus.clear();
      editing = TEXT_ONLY;
      draw();
    },
  };
}
