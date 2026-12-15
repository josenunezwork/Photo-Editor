// @vitest-environment node
/**
 * What the offline worker may store and serve. The real public/sw.js, stamped as the build stamps it, runs against a
 * real local server through Node's fetch, which enforces `integrity` as browsers do. Only Cache Storage is a stand-in.
 */
import { readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { stampServiceWorker } from './sw-build';

const WORKER = readFileSync('public/sw.js', 'utf8');
const SIGN_IN = '<!doctype html><title>Hotel Wi-Fi</title><p>Sign in to continue</p>';

interface Build { files: Map<string, string>; worker: string; install: string[] }

/** A small deploy: a page, its script and style, one unhashed file, and a `.wasm` and a chunk fetched on first use. */
function makeBuild(id: string): Build {
  const files = new Map([
    ['index.html', `<!doctype html><title>Editor ${id}</title><script src="./assets/app-${id}.js"></script>`],
    ['manifest.webmanifest', `{"name":"Editor ${id}"}`],
    ['_headers', 'never requested'],
    [`assets/app-${id}.js`, `app("${id}");${' '.repeat(400)}`],
    [`assets/dialog-${id}.js`, `dialog("${id}");${' '.repeat(400)}`],
    [`assets/app-${id}.css`, `body{--build:${id}}${' '.repeat(400)}`],
    [`heic-lazy/decoder-${id}.wasm`, `wasm ${id} ${'0'.repeat(4000)}`],
  ]);
  const install = ['./', './index.html', `./assets/app-${id}.js`, `./assets/dialog-${id}.js`, `./assets/app-${id}.css`];
  const bytes = new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)]));
  return { files, install, worker: stampServiceWorker(WORKER, `gimpshop-${id}`, bytes, install) };
}

let server: Server, scope: string;
let deployed: Build;
/** Replaces the host's normal answer, as a captive network or a proxy does. Returning false lets the host answer. */
let intercept: ((path: string, response: ServerResponse) => boolean) | null;
let requested: string[];
const signIn = (_path: string, response: ServerResponse) => {
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(SIGN_IN);
  return true;
};

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url!.slice(1);
    requested.push(path);
    if (intercept?.(path, response)) return;
    const text = deployed.files.get(path || 'index.html');
    // A static host's single-page fallback: a missing file answers 200 with the page.
    response.writeHead(200, text === undefined || !path ? { 'Content-Type': 'text/html' } : {});
    response.end(text ?? deployed.files.get('index.html'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  scope = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { intercept = null; requested = []; });

type Handler = (event: object) => void;

/** One browser profile: its Cache Storage, its open windows, the active worker and whether it is online. */
function makeBrowser() {
  const storage = new Map<string, Map<string, { body: string; init: ResponseInit }>>();
  let active = null as Map<string, Handler> | null;
  const browser = {
    storage, online: true, windows: 1, freeEntries: Infinity,
    /** Registers the deployed worker. False when it did not install, which leaves the active one in charge. */
    async update({ activate = true } = {}): Promise<boolean> {
      // Completion times order the builds; real deploys are further apart than a millisecond.
      await new Promise((resolve) => setTimeout(resolve, 3));
      const worker = start(deployed.worker);
      try { await run(worker, 'install', {}); } catch { return false; }
      if (!activate) return true;
      await run(worker, 'activate', {});
      active = worker;
      return true;
    },
    async get(path: string, mode = 'cors') {
      let answer = undefined as Promise<Response> | undefined;
      const request = { url: new URL(path, scope).href, method: 'GET', mode };
      await run(active!, 'fetch', { request, respondWith: (value: Promise<Response>) => { answer = value; } });
      const response = await answer!;
      return { status: response.status, text: await response.text() };
    },
    async text(path: string, mode?: string) { return (await browser.get(path, mode)).text; },
    async preloadable(paths: string[]) {
      let reply = undefined as boolean | undefined;
      const data = { type: 'GIMPSHOP_PRELOAD_CACHED', urls: paths.map((path) => new URL(path, scope).href) };
      await run(active!, 'message', { data, ports: [{ postMessage: (value: boolean) => { reply = value; } }] });
      return reply;
    },
  };

  async function run(worker: Map<string, Handler>, type: string, event: object) {
    const pending: Promise<unknown>[] = [];
    let answer = undefined as Promise<unknown> | undefined;
    const respondWith = (event as { respondWith?: (value: Promise<unknown>) => void }).respondWith;
    worker.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      respondWith: (promise: Promise<unknown>) => { answer = promise; respondWith?.(promise); },
    });
    await answer;
    await Promise.all(pending);
  }

  function open(name: string) {
    if (!storage.has(name)) storage.set(name, new Map());
    const entries = storage.get(name)!;
    return {
      match: async (url: string) => {
        const entry = entries.get(url);
        return entry && new Response(entry.body, entry.init);
      },
      put: async (url: string, response: Response) => {
        const body = await response.text();
        if (browser.freeEntries <= 0) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        browser.freeEntries -= 1;
        entries.set(url, { body, init: { status: response.status } });
      },
    };
  }

  function start(source: string) {
    const handlers = new Map<string, Handler>();
    runInNewContext(source, {
      self: {
        addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
        location: { origin: new URL(scope).origin },
        registration: { scope },
        skipWaiting: async () => undefined,
        clients: { claim: async () => undefined, matchAll: async () => Array.from({ length: browser.windows }, () => ({})) },
      },
      caches: {
        open: async (name: string) => open(name),
        keys: async () => [...storage.keys()],
        delete: async (name: string) => storage.delete(name),
      },
      fetch: (target: string | { url: string }, init?: RequestInit) => browser.online
        ? fetch(typeof target === 'string' ? target : target.url, init)
        : Promise.reject(new TypeError('Failed to fetch')),
      URL, Response,
    });
    return handlers;
  }
  return browser;
}

async function installed(id = 'A') {
  deployed = makeBuild(id);
  const browser = makeBrowser();
  expect(await browser.update()).toBe(true);
  return browser;
}

/** Every file a person at the screen needs, from one build, with no network. */
async function expectWholeBuildOffline(browser: ReturnType<typeof makeBrowser>, id: string) {
  browser.online = false;
  const build = makeBuild(id);
  expect(await browser.text('./', 'navigate')).toBe(build.files.get('index.html'));
  expect(await browser.text('index.html', 'navigate')).toBe(build.files.get('index.html'));
  for (const path of build.install.slice(2)) expect(await browser.text(path)).toBe(build.files.get(path.slice(2)));
  browser.online = true;
}

describe('a wrong answer that arrives as a 200', () => {
  it.each<[string, (path: string, response: ServerResponse) => boolean]>([
    ['a sign-in page', signIn],
    ['a redirect to a sign-in page', (path, response) => {
      if (path === 'login') return signIn(path, response);
      response.writeHead(302, { Location: '/login' }).end();
      return true;
    }],
    ['a sign-in page labelled as the file’s own type', (path, response) => {
      response.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'application/wasm' }).end(SIGN_IN);
      return true;
    }],
    ['a file cut short', (path, response) => {
      response.writeHead(200).end((deployed.files.get(path || 'index.html') ?? '').slice(0, 10));
      return true;
    }],
    ['the files of another deploy', (path, response) => {
      response.writeHead(200).end(makeBuild('B').files.get(path.replace('-A', '-B') || 'index.html'));
      return true;
    }],
  ])('%s never replaces a stored file, and is never served or stored as one', async (_name, answer) => {
    const browser = await installed();
    intercept = answer;
    for (const path of ['./assets/app-A.js', './assets/app-A.css']) {
      expect(await browser.text(path)).toBe(deployed.files.get(path.slice(2)));
    }
    expect(await browser.text('./', 'navigate')).toContain('Editor A');
    await expectWholeBuildOffline(browser, 'A');

    expect((await browser.get('heic-lazy/decoder-A.wasm')).status).toBe(503);
    expect((await browser.get('manifest.webmanifest')).status).toBe(503);

    intercept = null;
    expect(await browser.text('heic-lazy/decoder-A.wasm')).toBe(deployed.files.get('heic-lazy/decoder-A.wasm'));
    browser.online = false;
    expect(await browser.text('heic-lazy/decoder-A.wasm')).toBe(deployed.files.get('heic-lazy/decoder-A.wasm'));
  });

  it('asks the network for nothing it already holds', async () => {
    const browser = await installed();
    requested = [];
    await browser.get('./', 'navigate');
    await browser.get('assets/app-A.js');
    expect(requested).toEqual([]);
  });

  it('does not store the page a host sends for a file it does not have', async () => {
    const browser = await installed();
    expect(await browser.text('assets/gone.js')).toContain('Editor A');
    browser.online = false;
    expect((await browser.get('assets/gone.js')).status).toBe(503);
  });

  it('still lets a person reach the sign-in page when the stored page is missing', async () => {
    const browser = await installed();
    for (const cache of browser.storage.values()) cache.delete(scope);
    intercept = signIn;
    expect(await browser.text('./', 'navigate')).toBe(SIGN_IN);
    expect(await browser.text('account', 'navigate')).toBe(SIGN_IN);
    intercept = null;
    expect(await browser.text('./', 'navigate')).toContain('Editor A');
  });
});

describe('moving between deploys', () => {
  it('does not install from a sign-in network, and the build in use stays whole', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    intercept = signIn;
    expect(await browser.update()).toBe(false);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('does not install part of a build, and continues from the files that did arrive', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    intercept = (path, response) => path === 'assets/app-B.css' && signIn(path, response);
    expect(await browser.update()).toBe(false);
    await expectWholeBuildOffline(browser, 'A');

    intercept = null;
    requested = [];
    expect(await browser.update()).toBe(true);
    expect(requested).toEqual(['assets/app-B.css']);
    await expectWholeBuildOffline(browser, 'B');
  });

  it('never shows the next deploy’s page before its worker has every file', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    expect(await browser.text('./', 'navigate')).toContain('Editor A');
    await expectWholeBuildOffline(browser, 'A');
  });

  it('gives a reload the new build whole while its worker is stored but still waiting', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    expect(await browser.update({ activate: false })).toBe(true);
    await expectWholeBuildOffline(browser, 'B');
    expect(await browser.text('assets/dialog-A.js')).toBe(makeBuild('A').files.get('assets/dialog-A.js'));
  });

  it('keeps serving a tab opened before the deploy its own chunks', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    expect(await browser.update()).toBe(true);
    expect(await browser.text('assets/dialog-A.js')).toBe(makeBuild('A').files.get('assets/dialog-A.js'));
    expect(await browser.preloadable(['assets/dialog-A.js', 'assets/dialog-B.js'])).toBe(true);
    expect(await browser.preloadable(['heic-lazy/decoder-B.wasm'])).toBe(false);
    await expectWholeBuildOffline(browser, 'B');
  });

  it('holds at most one earlier build, and none when no tab is open', async () => {
    const browser = await installed();
    for (const id of ['B', 'C', 'D']) {
      deployed = makeBuild(id);
      expect(await browser.update()).toBe(true);
      expect(browser.storage.size).toBe(2);
    }
    browser.windows = 0;
    deployed = makeBuild('E');
    expect(await browser.update()).toBe(true);
    expect(browser.storage.size).toBe(1);
  });

  it('rolls back whole without downloading again, and then keeps the build that was in use', async () => {
    const browser = await installed('A');
    deployed = makeBuild('B');
    await browser.update();
    deployed = makeBuild('A');
    requested = [];
    expect(await browser.update()).toBe(true);
    expect(requested).toEqual([]);
    await expectWholeBuildOffline(browser, 'A');

    deployed = makeBuild('C');
    await browser.update();
    expect([...browser.storage.keys()].filter((name) => name.includes('gimpshop-A'))).toHaveLength(1);
    expect([...browser.storage.keys()].filter((name) => name.includes('gimpshop-B'))).toHaveLength(0);
  });

  it('replaces whatever a worker from before this check had stored', async () => {
    deployed = makeBuild('A');
    const browser = makeBrowser();
    const bad = { body: SIGN_IN, init: { status: 200 } };
    const older = `gimpshop-shell:${encodeURIComponent(scope)}:gimpshop-A`;
    browser.storage.set(older, new Map([[scope, bad], [`${scope}assets/app-A.js`, bad]]));
    expect(await browser.update()).toBe(true);
    expect(browser.storage.has(older)).toBe(false);
    await expectWholeBuildOffline(browser, 'A');
  });
});

describe('storage that is full', () => {
  it('keeps the build in use and gives back the space of the one that did not fit', async () => {
    const browser = await installed();
    browser.freeEntries = 2;
    deployed = makeBuild('B');
    expect(await browser.update()).toBe(false);
    expect(browser.storage.size).toBe(1);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('still hands over a file it has no room to keep', async () => {
    const browser = await installed();
    browser.freeEntries = 0;
    expect(await browser.text('heic-lazy/decoder-A.wasm')).toBe(deployed.files.get('heic-lazy/decoder-A.wasm'));
  });
});
