// Runs inside Electron, started by `openGraphics` (graphicsModels.ts): one hidden page that has the graphics chip and reaches no address, spoken to over
// standard input and output. The first frame names the model's file; each one after it is a view.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { pathToFileURL } from 'node:url';

import { app, BrowserWindow, MessageChannelMain, powerSaveBlocker, session } from 'electron';

import { frameReader, packed } from './boxFrames';
import { GRAPHICS_OPS, type ModelAt } from './graphicsModels';
import type { FromPage, ToPage } from './graphicsPage';

const folder = process.argv.at(-1)!;
process.on('uncaughtException', (error) => { console.error(String(error.stack)); app.exit(1); });

/** Whole and unharmed, or it is not used. */
function modelFrom({ byteLength, path, sha256 }: ModelAt): Uint8Array<ArrayBuffer> {
  const bytes = readFileSync(path);
  if (bytes.byteLength !== byteLength || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${path} is damaged.`);
  return bytes;
}

void app.whenReady().then(async () => {
  app.dock?.hide();
  // An app without a window to be seen is put to rest by macOS, and then one view takes half a minute.
  powerSaveBlocker.start('prevent-app-suspension');
  app.on('window-all-closed', () => undefined);
  const page = pathToFileURL(nodePath.join(folder, 'page.html')).href, own = session.fromPartition('graphics', { cache: false });
  own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  own.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith(page.slice(0, -'page.html'.length)) }));
  const window = new BrowserWindow({ show: false, focusable: false, skipTaskbar: true, width: 100, height: 100, webPreferences: { session: own, sandbox: true, contextIsolation: true, webgl: false, spellcheck: false, backgroundThrottling: false, preload: nodePath.join(folder, 'preload.js') } }), { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('render-process-gone', () => app.exit(1));
  await window.loadURL(page);
  const { port1, port2 } = new MessageChannelMain(), waiting = new Map<number, (said: FromPage) => void>();
  let count = 0;
  const ask = (what: { readonly model: Uint8Array } | { readonly view: Uint8Array }): Promise<FromPage> => new Promise((done) => { const id = count += 1; waiting.set(id, done); port1.postMessage({ id, ...what } as ToPage); });
  const isOpen = new Promise<FromPage>((done) => { waiting.set(0, done); });
  port1.on('message', ({ data }) => { const said = data as FromPage; waiting.get(said.id)?.(said); waiting.delete(said.id); });
  port1.start();
  webContents.postMessage('graphics', null, [port2]);
  await isOpen;
  const tell = ({ made, wrong }: FromPage): void => { process.stdout.write(wrong === undefined ? packed(GRAPHICS_OPS.made, made && new Uint8Array(made.buffer)) : packed(GRAPHICS_OPS.failed, new TextEncoder().encode(wrong))); };
  process.stdin.on('data', frameReader((op, bytes) => {
    void (async () => (op === GRAPHICS_OPS.open ? ask({ model: modelFrom(JSON.parse(new TextDecoder().decode(bytes)) as ModelAt) }) : ask({ view: bytes })))().then(tell, (error: unknown) => { tell({ id: 0, wrong: String(error) }); });
  }));
  // Whoever asked is gone, or done.
  process.stdin.on('end', () => app.exit(0));
  process.stdout.write(packed(GRAPHICS_OPS.ready));
});
