// The smoke's file access checks, in the real app: a file dropped on the window can be read, and it
// cannot be while a second page shares the app's session. The shell's rule for this depends on values
// only Electron knows (windowPolicy.ts, `isAppFileCheck`), so a unit test alone cannot show it works.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { BrowserWindow } from 'electron';

import { DESKTOP_APP_ORIGIN } from '../../src/lib/platform/host/desktopBridgeContract';

const TEXT = 'dropped';

/** Takes the next drop before the editor sees it, and keeps the dropped file's handle. */
const LISTEN = `(() => {
  addEventListener('dragover', event => { event.preventDefault(); event.stopImmediatePropagation(); }, { capture: true, once: true });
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

export async function fileAccessSmoke(window: BrowserWindow): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = { 'dropped-file-readable': false, 'second-page-stops-file-access': false };
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-desktop-smoke-drop-'));
  let second = null as BrowserWindow | null;
  try {
    const file = nodePath.join(folder, 'dropped.txt');
    writeFileSync(file, TEXT);
    const page = window.webContents;
    await page.executeJavaScript(LISTEN, true);
    page.debugger.attach('1.3');
    const data = { items: [], files: [file], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await page.debugger.sendCommand('Input.dispatchDragEvent', { type, x: 40, y: 40, data });
    }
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
    rmSync(folder, { recursive: true, force: true });
  }
  return checks;
}
