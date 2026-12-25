// The real processes, ports and hidden pages behind batch/host.ts.

import { mkdirSync } from 'node:fs';
import * as nodePath from 'node:path';

import { BrowserWindow, MessageChannelMain, session, utilityProcess } from 'electron';

import type { BatchHostDeps, BatchPage, BatchProcess } from './host';
import type { BatchPort } from './protocol';
import { APP_SHORT_NAME } from '../../../src/lib/brand';

let pages = 0;
const FRAME_GONE = /^Render frame was disposed|^Object has been destroyed/u;

/** The only address a batch page may open: this Mac's own, on a port. */
export const isLoopbackPage = (url: string): boolean => {
  const { protocol, hostname, port } = new URL(url);
  return protocol === 'http:' && hostname === '127.0.0.1' && port !== '';
};

/**
 * A hidden page with a session of its own: the app window's file access is refused as soon as another page shares its
 * session (`isAppPageAlone`). The session lives in memory, has no permission at all, and its proxy drops every address
 * but the release's own page server.
 */
async function openPage(proxy: { readonly server: string; readonly bypass: string }): Promise<BatchPage> {
  const own = session.fromPartition(`gimpshop-batch-${String(process.pid)}-${String(++pages)}`, { cache: false });
  own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', event => event.preventDefault());
  await own.setProxy({ mode: 'fixed_servers', proxyRules: proxy.server, proxyBypassRules: proxy.bypass });
  const window = new BrowserWindow({
    show: false, focusable: false, skipTaskbar: true,
    webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false },
  });
  // The release tells a lost browser from a photo's own error by these words (batchSupervisor.ts), and tries the photo again.
  let gone!: (error: Error) => void;
  const lost = new Promise<never>((_, reject) => { gone = reject; });
  lost.catch(() => undefined);
  window.webContents.on('render-process-gone', () => gone(new Error('Page crashed')));
  window.on('closed', () => gone(new Error('Target page, context or browser has been closed')));
  return {
    goto: async url => {
      if (!isLoopbackPage(url)) throw new Error('A batch page opens only this Mac.');
      await Promise.race([window.loadURL(url), lost]);
    },
    run: script => Promise.race([window.webContents.executeJavaScript(script), lost]).catch((error: unknown) => {
      // A script under way is told of a crash in Electron's words, before the event above.
      throw error instanceof Error && FRAME_GONE.test(error.message) ? new Error('Page crashed') : error;
    }),
    close: () => { if (!window.isDestroyed()) window.destroy(); },
  };
}

/** `bundle` is the folder that buildBatch.mjs made; `work` a folder of the app for the release's own small files. */
export function electronBatchDeps(bundle: string, work: string): BatchHostDeps {
  mkdirSync(work, { recursive: true });
  return {
    start: (program, env) => utilityProcess.fork(nodePath.join(bundle, 'bundle', 'start.mjs'), [], {
      cwd: work, env: { ...env }, stdio: ['ignore', 'ignore', 'pipe'], serviceName: `${APP_SHORT_NAME} batch ${program}`,
    }) as unknown as BatchProcess,
    openPage,
    channel: () => new MessageChannelMain() as unknown as { port1: BatchPort; port2: BatchPort },
    env: process.env,
    endNow: (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ } },
  };
}
