import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, resolve, sep } from 'node:path';

const TYPES: Readonly<Record<string, string>> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css' };

export interface PageServer { readonly origin: string; close(): Promise<void> }

/**
 * Serves the built page on a free loopback port: `handle` first, then the page's own files, then `public/`. The page's
 * files are read now, so deleting the build during a run does not break an open page. Its
 * module answers at `moduleAddress`, the address Vite's development server gives it, so callers import it the same way.
 */
export async function serveBuiltPage(options: {
  readonly page: string; readonly publicFolder: string; readonly moduleAddress: string;
  readonly handle: (request: IncomingMessage, response: ServerResponse) => boolean;
}): Promise<PageServer> {
  const publicFolder = resolve(options.publicFolder);
  const page = new Map(readdirSync(options.page, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name)).map(path => ['/' + relative(options.page, path).split(sep).join('/'), readFileSync(path)] as const));
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const send = (type: string, body: string | Uint8Array) => { response.setHeader('Content-Type', type); response.end(body); };
    const address = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (address === options.moduleAddress) { send('text/javascript', 'export * from "/page.js";'); return; }
    const name = decodeURIComponent(address);
    const path = join(publicFolder, name);
    const bytes = page.get(name) ?? (path.startsWith(publicFolder + sep) ? await readFile(path).catch(() => null) : null);
    if (bytes) { send(TYPES[extname(name)] ?? 'application/octet-stream', bytes); return; }
    response.statusCode = 404;
    response.end('missing');
  };
  const server = createServer((request, response) => {
    if (options.handle(request, response)) return;
    answer(request, response).catch(() => { response.statusCode = 400; response.end('bad request'); });
  });
  await new Promise<void>((done, failed) => { server.once('error', failed).listen(0, '127.0.0.1', done); });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => new Promise(done => { server.close(() => done()); server.closeAllConnections(); }),
  };
}
