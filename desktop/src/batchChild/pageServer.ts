// `vite`'s `createServer` for the command line's code in the app: the same loopback address, the same handlers of the
// caller, and in place of source files made on the way, the page that buildBatch.mjs made in advance.

import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

type Handler = (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
interface ServerOptions { readonly plugins: readonly { configureServer(server: { middlewares: { use(handler: Handler): void } }): void }[] }

const BATCH_ROOT = fileURLToPath(new URL('../', import.meta.url));
/** The one module the caller imports by its source address. */
const PAGE_MODULE = '/scripts/catalogue/editorRuntime.ts';
const TYPES: Readonly<Record<string, string>> = { '.js': 'text/javascript', '.wasm': 'application/wasm' };

/** The file for an address: the page's own build, or the model runtime that the web build serves from `litert-wasm/`. */
export function pageFile(url: string, root = BATCH_ROOT): string | null {
  const path = decodeURIComponent(url.split('?', 1)[0]!);
  const [folder, name] = path.startsWith('/litert-wasm/') ? ['node_modules/@litertjs/core/wasm', path.slice('/litert-wasm/'.length)] : ['page', path];
  const base = join(root, folder), file = join(base, name);
  return file.startsWith(base + sep) ? file : null;
}

async function serveFile(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.url === PAGE_MODULE) {
    // Not the file itself: its own imports are found from where it lies.
    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end("export * from '/page.js';");
    return;
  }
  const file = request.method === 'GET' ? pageFile(request.url ?? '/') : null;
  const bytes = file === null ? null : await readFile(file).catch(() => null);
  if (file === null || bytes === null) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': bytes.byteLength }).end(bytes);
}

export function createServer(options: ServerOptions) {
  const handlers: Handler[] = [];
  for (const plugin of options.plugins) plugin.configureServer({ middlewares: { use: handler => { handlers.push(handler); } } });
  const server = createHttpServer((request, response) => {
    const from = (at: number): void => {
      const handler = handlers[at];
      if (handler) handler(request, response, () => from(at + 1));
      else void serveFile(request, response).catch(() => { response.destroy(); });
    };
    from(0);
  });
  const started = {
    resolvedUrls: null as { local: string[] } | null,
    listen: () => new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address === null || typeof address === 'string') { reject(new Error('The page server has no port.')); return; }
        started.resolvedUrls = { local: [`http://127.0.0.1:${String(address.port)}/`] };
        resolve();
      });
    }),
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
  return Promise.resolve(started);
}
