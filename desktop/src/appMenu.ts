// The system menu bar. The page sends the rows of each menu (`window.menu`); this draws them between the items macOS
// owns, and answers a choice with the row's id alone (`window.menuCommand`). Before the page has spoken, and again
// while it reloads, the bar holds the system's own items only.
//
// Keys belong to the page. Chromium offers every key to the page first and to the menu only when the page leaves it,
// so a row chosen by its key does nothing here, or the command would run twice. The exception is text: the six editing
// keys the page leaves alone are passed to the system's own editing (`TEXT_KEYS`).

import type { Menu, MenuItemConstructorOptions } from 'electron';

import { DESKTOP_MENUS, type DesktopMenu, type DesktopMenuCommand, type DesktopMenuRequest } from '../../src/lib/platform/host/desktopBridgeContract';

/** The name in the macOS app menu. Not `app.setName`: that would rename the keychain item `safeStorage` keys use. */
export const APP_MENU_NAME = 'GIMPshop';

type TextAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'delete' | 'selectAll';
type Rows = readonly (DesktopMenuCommand | null)[];

/** What the page sends in place of its own rows while a text field has the keyboard. */
const TEXT_ROWS: Readonly<Record<string, TextAction>> = {
  'text.undo': 'undo', 'text.redo': 'redo', 'text.cut': 'cut', 'text.copy': 'copy', 'text.paste': 'paste',
  'text.paste-plain': 'pasteAndMatchStyle', 'text.delete': 'delete', 'text.select-all': 'selectAll',
};
/** The same keys on the editor's rows. Paste on the photo arrives this way too: the page listens for the paste itself. */
const TEXT_KEYS: Readonly<Record<string, TextAction>> = {
  'editor.edit.undo': 'undo', 'editor.edit.redo': 'redo', 'editor.edit.cut-pixels': 'cut',
  'editor.edit.copy-composite': 'copy', 'editor.edit.paste-place-image': 'paste', 'editor.select.all': 'selectAll',
};
const MINIMIZE_KEY = 'Cmd+M';

export interface AppMenuActions {
  readonly openSettings: () => void;
  /** Sends the id of the row a person chose to the page. */
  readonly choose: (id: string) => void;
  /** The system's own editing, on whatever has the keyboard in the page. */
  readonly editText: (action: TextAction) => void;
  readonly isPackaged: boolean;
  readonly runBatch?: () => void;
}

/** Electron reads one `&` as an underline mark and drops it. */
const words = (label: string): string => label.replaceAll('&', '&&');
const accelerator = (shortcut: string): string => shortcut.replace(/\+\+$/u, '+Plus').replace('Cmd', 'Command');

/** An off row gives up Cmd+M, so the key still minimises the window where the editor has no use for it. */
const shownKey = (row: DesktopMenuCommand): string | undefined => (row.shortcut === MINIMIZE_KEY && !row.enabled ? undefined : row.shortcut);

function commandItem(row: DesktopMenuCommand, actions: AppMenuActions): MenuItemConstructorOptions {
  const key = shownKey(row);
  return {
    id: row.id, label: words(row.label), enabled: row.enabled,
    ...(key === undefined ? {} : { accelerator: accelerator(key) }),
    click: (_item, _window, event) => {
      // Not `triggeredByAccelerator`: Electron sets it for any held key, Shift with a mouse press too. Every key here has Cmd.
      const byKey = event.metaKey === true;
      const text = TEXT_ROWS[row.id] ?? (byKey ? TEXT_KEYS[row.id] : undefined);
      if (text !== undefined) actions.editText(text);
      else if (!byKey) actions.choose(row.id);
    },
  };
}

/** Rows to items: `folder` becomes submenus, each where its first row stands. */
export function menuItems(rows: Rows, actions: AppMenuActions): MenuItemConstructorOptions[] {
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
    if (row === null) top.push({ type: 'separator' });
    else inside(row.folder?.split(' › ') ?? []).push(commandItem(row, actions));
  }
  return top;
}

/** The app menu with Settings… (Cmd+,), the editor's menus around the system's own items, and Window and Help last. */
export function appMenuTemplate(menus: ReadonlyMap<DesktopMenu, Rows>, actions: AppMenuActions): MenuItemConstructorOptions[] {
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
  const curvesHasMinimizeKey = [...menus.values()].flat().some(row => row !== null && shownKey(row) === MINIMIZE_KEY);
  const template: Record<DesktopMenu, MenuItemConstructorOptions> = {
    File: { label: 'File', submenu: [...withRule(rows('File')), { role: 'close', label: 'Close Window' }] },
    Edit: menus.get('Edit')?.length ? { label: 'Edit', submenu: rows('Edit') } : { role: 'editMenu' },
    Image: { label: 'Image', submenu: rows('Image') },
    Layer: { label: 'Layer', submenu: rows('Layer') },
    Select: { label: 'Select', submenu: rows('Select') },
    Filter: { label: 'Filter', submenu: rows('Filter') },
    // Not Electron's `viewMenu` role: its zoom items take Cmd+= / Cmd+- / Cmd+0, which belong to the canvas.
    View: { label: 'View', submenu: [...withRule(rows('View')), { role: 'togglefullscreen' }, ...developer] },
    Window: {
      role: 'window',
      submenu: [
        // `null` keeps the role from claiming a key another menu shows.
        { role: 'minimize', ...(curvesHasMinimizeKey ? { accelerator: null as unknown as string } : {}) },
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
  show(request: DesktopMenuRequest): void;
  /** The page is gone or loading: back to the system's own items. */
  clear(): void;
}

/** Several menus arrive together when the page starts; one rebuild takes them all. */
const REBUILD_AFTER_MS = 16;

export function createAppMenu(actions: AppMenuActions, electronMenu: Pick<typeof Menu, 'buildFromTemplate' | 'setApplicationMenu'>): AppMenu {
  const menus = new Map<DesktopMenu, Rows>();
  let shown = null as Menu | null;
  let shownLayout = '';
  let openMenus = 0;
  let timer = undefined as ReturnType<typeof setTimeout> | undefined;

  const draw = () => {
    timer = undefined;
    // A menu that is open stays as it is until it closes.
    if (openMenus > 0) return;
    const rows = [...menus.values()].flat().filter(row => row !== null);
    const layout = JSON.stringify([...menus].map(([menu, list]) => [menu, list.map(row => (row === null ? null : [row.id, row.label, row.folder, shownKey(row)]))]));
    if (shown !== null && layout === shownLayout) {
      for (const row of rows) {
        const item = shown.getMenuItemById(row.id);
        if (item) item.enabled = row.enabled;
      }
      return;
    }
    const menu = electronMenu.buildFromTemplate(appMenuTemplate(menus, actions));
    for (const { submenu } of menu.items) {
      submenu?.on('menu-will-show', () => { openMenus += 1; });
      submenu?.on('menu-will-close', () => { openMenus = Math.max(0, openMenus - 1); drawSoon(); });
    }
    openMenus = 0;
    shown = menu;
    shownLayout = layout;
    electronMenu.setApplicationMenu(menu);
  };
  const drawSoon = () => { timer ??= setTimeout(draw, REBUILD_AFTER_MS); };

  draw();
  return {
    show: ({ menu, rows }) => { menus.set(menu, rows); drawSoon(); },
    clear: () => { if (menus.size > 0) { menus.clear(); drawSoon(); } },
  };
}
