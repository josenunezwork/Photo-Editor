// The stand-ins that the command line's code meets inside the app: a worker that behaves as Node's own child, page
// arguments that arrive unchanged, and a page server that serves only the batch folder.

import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createServer, pageFile } from './pageServer';

class Port extends EventEmitter {
  readonly sent: unknown[] = [];
  readonly start = vi.fn();
  readonly close = vi.fn();
  postMessage(message: unknown) { this.sent.push(message === null ? null : deserialize(message as Uint8Array)); }
}

const VITE_NODE = '/repo/node_modules/vite-node/vite-node.mjs';
const parentPort = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
const tell = (data: unknown, ports: Port[] = []) => parentPort.emit('message', { data, ports });
const realKill = process.kill.bind(process);
let code: typeof import('./childProcess'), pages: typeof import('./pages');

beforeAll(async () => {
  Object.assign(process, { parentPort });
  [code, pages] = await Promise.all([import('./childProcess'), import('./pages')]);
});
afterAll(() => { process.kill = realKill; Reflect.deleteProperty(process, 'parentPort'); });
beforeEach(() => { parentPort.postMessage.mockClear(); });

function start(stdio: 'pipe' | 'inherit' = 'pipe') {
  const child = code.fork(VITE_NODE, ['/repo/scripts/catalogue/methodWorker.ts', '--method-worker'], { stdio: ['ignore', 'ignore', stdio, 'ipc'], env: { A: '1', B: undefined } });
  const { id } = parentPort.postMessage.mock.lastCall![0] as { id: number };
  return { child, id, port: new Port() };
}

describe('a worker in the app', () => {
  it('is asked for by name, and hears what was sent before it was there', () => {
    const { child, id, port } = start();
    expect(parentPort.postMessage).toHaveBeenCalledWith({ op: 'fork', id, program: 'methodWorker', args: ['--method-worker'], env: { A: '1' } });
    child.send({ pixels: Uint8Array.of(1, 2) });
    tell({ op: 'forked', id }, [port]);
    child.send({ second: undefined });
    expect(port.sent).toEqual([{ pixels: Uint8Array.of(1, 2) }, { second: undefined }]);
  });

  it('gives its last message, then its end, as Node does', async () => {
    const { child, id, port } = start();
    tell({ op: 'forked', id }, [port]);
    const heard: unknown[] = [];
    child.on('message', message => heard.push(message));
    child.on('disconnect', () => heard.push('disconnect'));
    child.on('exit', (...how) => heard.push(how));
    tell({ op: 'worker-exit', id, code: 5 });
    // The two come over different lines, so the end can overtake the message.
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(heard).toEqual([]);
    port.emit('message', { data: serialize({ result: 1 }) });
    port.emit('close');
    await vi.waitFor(() => expect(heard).toEqual([{ result: 1 }, 'disconnect', [5, null]]));
    expect([child.connected, child.exitCode]).toEqual([false, 5]);
    await new Promise<void>((resolve) => { child.send({}, (error) => { expect(error?.message).toBe('Channel closed'); resolve(); }); });
  });

  it('is ended by the process group the code kills, and says which signal it was', async () => {
    const { child, id, port } = start();
    tell({ op: 'forked', id }, [port]);
    process.kill(-child.pid!, 'SIGKILL');
    expect(parentPort.postMessage).toHaveBeenLastCalledWith({ op: 'kill', id, signal: 'SIGKILL' });
    child.disconnect();
    expect(port.sent).toEqual([null]);
    tell({ op: 'worker-exit', id, code: 9 });
    await vi.waitFor(() => expect([child.exitCode, child.signalCode]).toEqual([null, 'SIGKILL']));
    expect(() => process.kill(-child.pid!, 'SIGKILL')).toThrow('ESRCH');
  });

  it('never starts the app again or a worker that is not bundled', () => {
    expect(() => code.spawn(process.execPath, ['-e', '1'])).toThrow('only its own bundled workers');
    expect(() => code.fork('/repo/other.mjs')).toThrow('only its own bundled workers');
    expect(() => code.spawn(process.execPath, [VITE_NODE, '/repo/scripts/other.ts'])).toThrow('no worker called other');
    expect(parentPort.postMessage).not.toHaveBeenCalled();
  });
});

describe('a page in the app', () => {
  it('gets its argument as it was, or not at all', () => {
    const value = { a: undefined, 'b-c': [1.5, -0, NaN, Infinity], text: '"\u2028\\', none: null, ['__proto__']: true };
    expect(new Function(`return ${pages.asSource(value)}`)()).toStrictEqual(value);
    expect(() => pages.asSource({ bytes: new Uint8Array(1) })).toThrow('cannot be given');
  });

  it('is never opened without the proxy that keeps it on this Mac', async () => {
    await expect(pages.chromium.launch()).rejects.toThrow('needs a proxy');
  });

  it('is served from the batch folder only', async () => {
    expect(pageFile('/assets/a.js?x', '/batch')).toBe(join('/batch', 'page/assets/a.js'));
    expect(pageFile('/litert-wasm/a.wasm', '/batch')).toBe('/batch/node_modules/@litertjs/core/wasm/a.wasm');
    for (const outside of ['/%2e%2e/secret', '/litert-wasm/../../x', '/..%2fpage-other/x']) expect(pageFile(outside, '/batch')).toBeNull();
    const server = await createServer({ plugins: [{ configureServer: ({ middlewares }) => middlewares.use((request, response, next) => { if (request.url === '/mine') response.end('mine'); else next(); }) }] });
    await server.listen();
    try {
      const get = async (path: string) => { const response = await fetch(server.resolvedUrls!.local[0]! + path); return [response.status, await response.text()]; };
      expect(await get('mine')).toEqual([200, 'mine']);
      expect(await get('scripts/catalogue/editorRuntime.ts')).toEqual([200, "export * from '/page.js';"]);
      expect(await get('nothing.js')).toEqual([404, '']);
    } finally { await server.close(); }
  });
});
