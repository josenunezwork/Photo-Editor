// The smoke's file access checks, in the real app: a file dropped on the window can be read, and it
// cannot be while a second page shares the app's session. The shell's rule for this depends on values
// only Electron knows (windowPolicy.ts, `isAppFileCheck`), so a unit test alone cannot show it works.
//
// Two more for the folders Chromium blocks by itself (`applyRestrictedPickPolicy`): the Desktop, Documents and
// Downloads reach the page, and the home folder is refused with a message. A drop asks the shell the same question
// as the folder panel, which no script can answer. The folders are this Mac's own, so only their names are read:
// nothing in them is listed or opened.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { app, BrowserWindow, type Dialog, type WebContents } from 'electron';

import { DESKTOP_APP_ORIGIN } from '../../src/lib/platform/host/desktopBridgeContract';

const TEXT = 'dropped';

/** Takes the next drop before the editor sees it, and keeps the dropped file's handle. */
const LISTEN = `(() => {
  const over = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  addEventListener('dragover', over, { capture: true });
  addEventListener('drop', () => removeEventListener('dragover', over, { capture: true }), { capture: true, once: true });
  globalThis.smokeDrop = new Promise(resolve => {
    addEventListener('drop', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      resolve(event.dataTransfer.items[0].getAsFileSystemHandle());
    }, { capture: true, once: true });
  });
  return true;
})()`;

/** The file's text, or the name of the refusal. */
const READ = `Promise.race([
  globalThis.smokeDrop.then(handle => handle.getFile()).then(file => file.text()).catch(error => error.name),
  new Promise(resolve => setTimeout(() => resolve('timeout'), 5000)),
])`;

/** The dropped folder's name, or the name of the refusal. */
const NAME = `Promise.race([
  globalThis.smokeDrop.then(handle => handle.kind + ' ' + handle.name).catch(error => error.name),
  new Promise(resolve => setTimeout(() => resolve('timeout'), 5000)),
])`;

async function drop(page: WebContents, path: string): Promise<void> {
  await page.executeJavaScript(LISTEN, true);
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await page.debugger.sendCommand('Input.dispatchDragEvent', { type, x: 40, y: 40, data });
  }
}

export async function fileAccessSmoke(window: BrowserWindow, dialog: Pick<Dialog, 'showMessageBox'>): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = {
    'dropped-file-readable': false, 'desktop-folder-usable': false, 'refused-folder-says-so': false, 'second-page-stops-file-access': false,
  };
  const ownMessageBox = dialog.showMessageBox;
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-desktop-smoke-drop-'));
  let second = null as BrowserWindow | null;
  try {
    const file = nodePath.join(folder, 'dropped.txt');
    writeFileSync(file, TEXT);
    const page = window.webContents;
    page.debugger.attach('1.3');
    const chosen: boolean[] = [];
    for (const name of ['desktop', 'documents', 'downloads'] as const) {
      const path = app.getPath(name);
      await drop(page, path);
      chosen.push(await page.executeJavaScript(NAME, true) === `directory ${nodePath.basename(path)}`);
    }
    checks['desktop-folder-usable'] = chosen.every(Boolean);

    let told = 0;
    dialog.showMessageBox = async () => { told += 1; return { response: 0, checkboxChecked: false }; };
    await drop(page, app.getPath('home'));
    checks['refused-folder-says-so'] = await page.executeJavaScript(NAME, true) === 'AbortError' && told === 1;

    await drop(page, file);
    page.debugger.detach();
    checks['dropped-file-readable'] = await page.executeJavaScript(READ, true) === TEXT;

    second = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    // Any file at the app address will do; the editor itself is not started twice.
    await second.loadURL(`${DESKTOP_APP_ORIGIN}/icon.svg`);
    checks['second-page-stops-file-access'] = await page.executeJavaScript(READ, true) === 'NotAllowedError';
  } catch {
    // The checks that did not get their answer stay false.
  } finally {
    second?.destroy();
    dialog.showMessageBox = ownMessageBox;
    rmSync(folder, { recursive: true, force: true });
  }
  return checks;
}
