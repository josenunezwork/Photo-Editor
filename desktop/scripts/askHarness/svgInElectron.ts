/** Runs inside Electron, started by svgDrawing.ts for one drawing: a hidden window without files, network or rights, in which an SVG from anywhere is drawn. */
import { readFileSync } from 'node:fs';

import { app, BrowserWindow, session } from 'electron';

import { SVG_FAILS, type SvgAsked, type SvgDrawn } from './svgFrames';

const MOST_MS = 15_000, MOST_KB = 2_000_000, LOOK_MS = 200, [file, page] = process.argv.slice(-2) as [string, string], asked = JSON.parse(readFileSync(file, 'utf8')) as SvgAsked;
let isTold = false;
function tell(drawn: SvgDrawn): void {
  if (isTold) return;
  isTold = true;
  const { data, ...head } = { data: new Uint8Array(), ...drawn };
  process.stdout.write(`${JSON.stringify(head)}\n`);
  process.stdout.write(data, () => {
    // A drawing that does not end hears no polite word.
    for (const { pid, type } of app.getAppMetrics()) if (type !== 'Browser') { try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ } }
    app.exit(0);
  });
}
process.on('uncaughtException', () => { tell({ why: SVG_FAILS.ended }); });
// Whoever asked is gone.
process.stdin.on('end', () => { app.exit(1); }).resume();

void app.whenReady().then(async () => {
  const own = session.fromPartition('svg', { cache: false });
  own.setPermissionRequestHandler((_contents, _permission, answer) => { answer(false); });
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', (event) => { event.preventDefault(); });
  // The drawing comes to its image element as a blob of this page.
  own.webRequest.onBeforeRequest(({ url }, answer) => { answer({ cancel: !/^(?:blob|data):/u.test(url) }); });
  own.enableNetworkEmulation({ offline: true });
  await own.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  const { webContents: contents } = new BrowserWindow({ show: false, focusable: false, skipTaskbar: true, width: 100, height: 100, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, webgl: false, devTools: false, spellcheck: false, backgroundThrottling: false } });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('render-process-gone', () => { tell({ why: SVG_FAILS.ended }); });
  await contents.loadURL('about:blank');
  setTimeout(() => { tell({ why: SVG_FAILS.time }); }, asked.mostMs ?? MOST_MS);
  setInterval(() => { if (app.getAppMetrics().reduce((sum, { memory }) => sum + memory.workingSetSize, 0) > MOST_KB) tell({ why: SVG_FAILS.memory }); }, LOOK_MS);
  await contents.executeJavaScript(`${readFileSync(page, 'utf8')};0`);
  tell(await contents.executeJavaScript(`drawSvg(${JSON.stringify(asked)})`) as SvgDrawn);
}).catch(() => { tell({ why: SVG_FAILS.ended }); });
