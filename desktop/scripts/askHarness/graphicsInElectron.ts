// Runs inside Electron, started by `openGraphics` (graphicsModels.ts): one hidden page that has the graphics chip and reaches no address, spoken to over
// standard input and output. The first frame names the model's files; each one after it is a view.

import { createHash } from 'node:crypto';
import { createReadStream, rmSync } from 'node:fs';
import * as nodePath from 'node:path';
import { pathToFileURL } from 'node:url';

import { app, BrowserWindow, MessageChannelMain, session } from 'electron';

import { frameReader, packed } from './boxFrames';
import { GRAPHICS_OPS, type FileAt, type ModelAt } from './graphicsAsked';
import type { Asked, FromPage } from './graphicsPage';

const folder = process.argv.at(-1)!;
process.on('uncaughtException', (error) => { console.error(String(error.stack)); app.exit(1); });

/** So many bytes of a file go to the page at once. A message is copied on its way: a model of 176 MB in one piece took 0.4 GB more. */
const PIECE = 8 * 2 ** 20;
type Ask = (what: Asked) => Promise<FromPage>;
/** Whole and unharmed, or it is not used. */
async function handOver({ byteLength: size, path, sha256 }: FileAt, of: number, ask: Ask): Promise<void> {
  const sum = createHash('sha256');
  let at = 0;
  for await (const piece of createReadStream(path, { highWaterMark: PIECE }) as AsyncIterable<Uint8Array<ArrayBuffer>>) {
    sum.update(piece);
    if (at + piece.byteLength <= size) { const { wrong } = await ask({ of, size, at, piece }); if (wrong !== undefined) throw new Error(wrong); }
    at += piece.byteLength;
  }
  if (at !== size || sum.digest('hex') !== sha256) throw new Error(`${path} is damaged.`);
}

void app.whenReady().then(async () => {
  app.dock?.hide();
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
  const ask: Ask = (what) => new Promise((done) => { const id = count += 1; waiting.set(id, done); port1.postMessage({ id, ...what }); });
  const isOpen = new Promise<FromPage>((done) => { waiting.set(0, done); });
  port1.on('message', ({ data }) => { const said = data as FromPage; waiting.get(said.id)?.(said); waiting.delete(said.id); });
  port1.start();
  webContents.postMessage('graphics', null, [port2]);
  await isOpen;
  const tell = ({ made, wrong }: FromPage): void => { process.stdout.write(wrong === undefined ? packed(GRAPHICS_OPS.made, made && new Uint8Array(made.buffer)) : packed(GRAPHICS_OPS.failed, new TextEncoder().encode(wrong))); };
  const open = async ({ files, is }: ModelAt): Promise<FromPage> => { for (const [of, file] of files.entries()) await handOver(file, of, ask); return ask({ is }); };
  process.stdin.on('data', frameReader((op, bytes) => {
    (op === GRAPHICS_OPS.open ? open(JSON.parse(new TextDecoder().decode(bytes)) as ModelAt) : ask({ view: bytes as Uint8Array<ArrayBuffer> })).then(tell, (error: unknown) => { tell({ id: 0, wrong: String(error) }); });
  }));
  // Whoever asked is gone, or done, and nobody else may be there to clear the folder.
  process.stdin.on('end', () => { try { rmSync(folder, { recursive: true, force: true }); } finally { app.exit(0); } });
  process.stdout.write(packed(GRAPHICS_OPS.ready));
});
