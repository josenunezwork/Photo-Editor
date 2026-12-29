// The real page behind host.ts: a hidden window with a process, a session and a system sandbox of its own.
//
// The walls, from outside in: the system's sandbox around the process (no files, no programs, no keys); a session that
// cancels every request, resolves no address and grants no permission; a frame without an origin whose policy allows no
// address; and the inner wall in worker.ts. Each holds without the ones after it (codeBoxAttacks/run.mjs).
//
// Chromium gives the frame without an origin a process of its own beside the page's, and the program is in that one: so
// memory is counted, and the end is sent, for every process of the window, never for the page's alone.

import * as nodePath from 'node:path';

import { app, BrowserWindow, MessageChannelMain, session } from 'electron';

import type { BoxPage, BoxPageMessage } from './host';

let pages = 0;
const OPEN_MS = 10_000;

export async function openBoxPage(folder: string, onMessage: (message: BoxPageMessage) => void, onGone: () => void): Promise<BoxPage> {
  const own = session.fromPartition(`gimpshop-program-box-${String(process.pid)}-${String(++pages)}`, { cache: false });
  own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', event => event.preventDefault());
  own.webRequest.onBeforeRequest((_details, answer) => answer({ cancel: true }));
  own.enableNetworkEmulation({ offline: true });
  await own.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  const window = new BrowserWindow({
    show: false, focusable: false, skipTaskbar: true, width: 100, height: 100,
    webPreferences: {
      session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, webgl: false,
      devTools: false, spellcheck: false, backgroundThrottling: false,
      // The frame's process says how much it holds from a preload of its own; the program, in a worker, never meets it.
      nodeIntegrationInSubFrames: true, preload: nodePath.join(folder, 'pagePreload.js'),
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  await Promise.race([window.loadURL('about:blank'), new Promise((_, reject) => { setTimeout(reject, OPEN_MS, new Error('The box did not open.')); })])
    .catch((error: unknown) => { if (!window.isDestroyed()) window.destroy(); throw error; });
  const processes = new Set<number>();
  const boxProcesses = (): ReadonlySet<number> => {
    // A frame that is just going throws when it is read; the processes seen before are still ours to count and to end.
    try { for (const frame of contents.mainFrame.framesInSubtree) if (frame.osProcessId > 0) processes.add(frame.osProcessId); } catch { /* as above */ }
    return processes;
  };
  const { port1, port2 } = new MessageChannelMain();
  let gone = false;
  const lost = (): void => { if (gone) return; gone = true; port1.close(); onGone(); };
  contents.on('render-process-gone', lost);
  contents.ipc.on('program-box-holds', (event, bytes: unknown) => {
    if (typeof bytes === 'number' && event.senderFrame?.parent) onMessage({ holds: bytes });
  });
  window.on('closed', lost);
  port1.on('message', event => onMessage(event.data as BoxPageMessage));
  port1.start();
  contents.postMessage('program-box', null, [port2]);
  return {
    post: message => { if (!gone) port1.postMessage(message); },
    resident: () => {
      const mine = boxProcesses();
      return app.getAppMetrics().reduce((sum, one) => (mine.has(one.pid) ? sum + one.memory.workingSetSize * 1024 : sum), 0);
    },
    kill: () => {
      if (gone) return;
      const mine = boxProcesses();
      const running = new Set(app.getAppMetrics().map(one => one.pid));
      gone = true;
      port1.close();
      // A page in a loop does not hear a polite end; the system's signal needs no answer from it.
      for (const pid of mine) if (running.has(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ } }
      if (!window.isDestroyed()) window.destroy();
    },
  };
}
