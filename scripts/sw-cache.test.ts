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
    ['index.html', `<!doctype html><title>Editor ${id}</title><script src="./assets/app-${id}.js"></script><link href="./assets/app-${id}.css"><body><div id="root"></div></body>`],
    ['manifest.webmanifest', `{"name":"Editor ${id}"}`],
    ['_headers', 'never requested'],
    [`assets/app-${id}.js`, `app("${id}");${' '.repeat(400)}`],
    [`assets/dialog-${id}.js`, `dialog("${id}");${' '.repeat(400)}`],
    [`assets/app-${id}.css`, `body{--build:${id}}${' '.repeat(400)}`],
    [`heic-lazy/decoder-${id}.wasm`, `wasm ${id} ${'0'.repeat(4000)}`],
    // The same in every deploy, as most files are; decided background in scripts/offline-plan.ts, like the decoder.
    ['lut-lazy/cube.js', `cube();${' '.repeat(400)}`],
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
/** The host's own value of the header that isolates a page, or null where it sends none. */
let embedder: string | null;
const signIn = (_path: string, response: ServerResponse) => {
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(SIGN_IN);
  return true;
};

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url!.slice(1);
    requested.push(path);
    if (intercept?.(path, response)) return;
    if (embedder) response.setHeader('Cross-Origin-Embedder-Policy', embedder);
    const text = deployed.files.get(path || 'index.html');
    // A static host's single-page fallback: a missing file answers 200 with the page.
    response.writeHead(200, text === undefined || !path ? { 'Content-Type': 'text/html' } : {});
    response.end(text ?? deployed.files.get('index.html'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  scope = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { intercept = null; requested = []; embedder = null; });

type Handler = (event: object) => void;

/** One browser profile: its Cache Storage, its open windows, the active worker and whether it is online. */
function makeBrowser() {
  const storage = new Map<string, Map<string, { body: string; init: ResponseInit }>>();
  let active = null as Map<string, Handler[]> | null;
  const browser = {
    storage, online: true, windows: 1, freeEntries: Infinity, freeBytes: Infinity, storageBroken: false, clockOffset: 0,
    /** Addresses whose copy in the browser's own HTTP cache is wrong, which a `reload` request passes by. */
    badHttpCache: new Set<string>(),
    /** What the worker did, in order: stored entries and lifecycle calls. */
    log: [] as string[],
    /** Set to collect the worker's timers instead of letting them pass at once. */
    timers: null as (() => void)[] | null,
    /** The length of every pause the worker asked for, in milliseconds. */
    pauses: [] as number[],
    requests: [] as { url: string; init: RequestInit }[],
    /** Registers the deployed worker. False when it did not install, which leaves the active one in charge. */
    async update({ activate = true } = {}): Promise<boolean> {
      const worker = start(deployed.worker);
      try { await run(worker, 'install', {}); } catch { return false; }
      if (!activate) return true;
      await run(worker, 'activate', {});
      active = worker;
      return true;
    },
    async get(path: string, mode = 'cors', destination = '') {
      let answer = undefined as Promise<Response> | undefined;
      const request = { url: new URL(path, scope).href, method: 'GET', mode, destination };
      await run(active!, 'fetch', { request, respondWith: (value: Promise<Response>) => { answer = value; } });
      const response = await answer!;
      return { status: response.status, text: await response.text(), embedder: response.headers.get('Cross-Origin-Embedder-Policy') };
    },
    /** Whether the worker answers a request at all, rather than leave it to the browser. */
    async handles(url: string, method = 'GET', mode = 'cors') {
      let answered = false;
      await run(active!, 'fetch', { request: { url, method, mode }, respondWith: () => { answered = true; } });
      return answered;
    },
    async text(path: string, mode?: string) { return (await browser.get(path, mode)).text; },
    async preloadable(paths: string[]) {
      let reply = undefined as boolean | undefined;
      const data = { type: 'GIMPSHOP_PRELOAD_CACHED', urls: paths.map((path) => new URL(path, scope).href) };
      await run(active!, 'message', { data, ports: [{ postMessage: (value: boolean) => { reply = value; } }] });
      return reply;
    },
    /** What the page sends once it is idle; resolves with the worker's count once it has finished. */
    async warm() {
      let reply = undefined as unknown;
      await run(active!, 'message', { data: { type: 'GIMPSHOP_WARM' }, ports: [{ postMessage: (value: unknown) => { reply = value; } }] });
      return reply;
    },
  };

  async function run(worker: Map<string, Handler[]>, type: string, event: object) {
    const pending: Promise<unknown>[] = [];
    let answer = undefined as Promise<unknown> | undefined;
    const respondWith = (event as { respondWith?: (value: Promise<unknown>) => void }).respondWith;
    const dispatched = {
      ...event,
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      respondWith: (promise: Promise<unknown>) => { answer = promise; respondWith?.(promise); },
    };
    // A browser calls every listener of the type, in the order they were added.
    for (const handler of worker.get(type) ?? []) handler(dispatched);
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
      delete: async (url: string) => {
        release(entries.get(url));
        return entries.delete(url);
      },
      put: async (url: string, response: Response) => {
        const body = await response.text();
        if (browser.freeEntries <= 0 || body.length > browser.freeBytes) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        release(entries.get(url));
        browser.freeEntries -= 1;
        browser.freeBytes -= body.length;
        browser.log.push(url);
        entries.set(url, { body, init: { status: response.status, headers: [...response.headers] } });
      },
    };
  }

  /** A deleted entry gives its room back. Sizes count characters, which are bytes for these files and the test write. */
  function release(entry: { body: string } | undefined) {
    if (!entry) return;
    browser.freeEntries += 1;
    browser.freeBytes += entry.body.length;
  }

  function start(source: string) {
    const handlers = new Map<string, Handler[]>();
    runInNewContext(source, {
      self: {
        addEventListener: (type: string, handler: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), handler]),
        location: { origin: new URL(scope).origin },
        registration: { scope, update: async () => { browser.log.push('update'); } },
        skipWaiting: async () => { browser.log.push('skipWaiting'); },
        clients: { claim: async () => undefined, matchAll: async () => Array.from({ length: browser.windows }, () => ({})) },
      },
      caches: {
        open: async (name: string) => {
          if (browser.storageBroken) throw new DOMException('Storage is unavailable', 'UnknownError');
          return open(name);
        },
        keys: async () => [...storage.keys()],
        // As in Chromium, entries still in a deleted cache keep counting for a while (about 30 s): no room comes back
        // here. Deleting an entry first gives its room back at once.
        delete: async (name: string) => storage.delete(name),
      },
      fetch: async (target: string | { url: string }, init: RequestInit = {}) => {
        const url = typeof target === 'string' ? target : target.url;
        if (typeof target === 'string') browser.requests.push({ url, init });
        if (!browser.online || (browser.badHttpCache.has(url) && init.cache !== 'reload')) throw new TypeError('Failed to fetch');
        return fetch(url, init);
      },
      Date: class extends Date { static now() { return Date.now() + browser.clockOffset; } },
      setTimeout: (done: () => void, pause: number) => { browser.pauses.push(pause); if (browser.timers) browser.timers.push(done); else queueMicrotask(done); },
      URL, Response, Headers, crypto, btoa,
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

describe('moving to and from an isolated page', () => {
  const script = 'assets/dialog-A.js';

  it('gives an isolated page a worker script stored before the host sent the header', async () => {
    const browser = await installed();
    expect((await browser.get(script)).embedder).toBeNull();
    embedder = 'require-corp';
    expect(await browser.get(script, 'same-origin', 'worker')).toEqual({ status: 200, text: deployed.files.get(script), embedder: 'require-corp' });
    deployed = makeBuild('B');
    expect(await browser.update()).toBe(true);
    // Now a script of the build before, asked for by a tab that was already open.
    expect((await browser.get(script, 'same-origin', 'worker')).embedder).toBe('require-corp');
  });

  it('stores a page with its header set aside, so an earlier worker cannot serve it beside scripts that lack it', async () => {
    const browser = await installed();
    embedder = 'require-corp';
    deployed = makeBuild('B');
    expect(await browser.update({ activate: false })).toBe(true);
    const stored = [...browser.storage.entries()].find(([name]) => name.includes('gimpshop-B'))![1].get(scope)!;
    expect(new Headers(stored.init.headers).get('Cross-Origin-Embedder-Policy')).toBeNull();
    const page = await browser.get('./', 'navigate');
    expect(page.text).toContain('Editor B');
    expect(page.embedder).toBe('require-corp');
    expect(new Headers(stored.init.headers).get('X-Gimpshop-Embedder-Policy')).toBe('require-corp');
    browser.online = false;
    expect((await browser.get('account', 'navigate')).embedder).toBe('require-corp');
  });

  it('never isolates a page whose host does not', async () => {
    const browser = await installed();
    expect((await browser.get('./', 'navigate')).embedder).toBeNull();
    embedder = 'require-corp';
    // The same build: the stored page is the one in use, and its header comes with the next deploy.
    expect((await browser.get('./', 'navigate')).embedder).toBeNull();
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

  it('does not install part of a build, leaves nothing of it behind, and installs when the host is right', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    intercept = (path, response) => path === 'assets/app-B.css' && signIn(path, response);
    expect(await browser.update()).toBe(false);
    expect(browser.storage.size).toBe(1);
    await expectWholeBuildOffline(browser, 'A');

    intercept = null;
    expect(await browser.update()).toBe(true);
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
    expect(await browser.text('assets/dialog-B.js')).toBe(makeBuild('B').files.get('assets/dialog-B.js'));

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

describe('the larger everyday tools, stored in the background', () => {
  const background = ['heic-lazy/decoder-A.wasm', 'lut-lazy/cube.js'];

  it('are stored once the page asks, and then work offline the first time they are used', async () => {
    const browser = await installed();
    expect(await browser.warm()).toEqual({ stored: 2, kept: 0, failed: 0, skipped: 0 });
    browser.online = false;
    for (const path of background) expect(await browser.text(path)).toBe(deployed.files.get(path));
    expect(await browser.preloadable(background)).toBe(true);
  });

  it('are not part of the install, which stays as small as before', async () => {
    await installed();
    expect(requested.filter((path) => background.includes(path))).toEqual([]);
  });

  it('keep nothing from a cut-off or wrong download, and finish on the next request', async () => {
    const browser = await installed();
    intercept = (path, response) => {
      if (path === 'lut-lazy/cube.js') response.writeHead(200).end('cube();');
      else if (path === 'heic-lazy/decoder-A.wasm') signIn(path, response);
      else return false;
      return true;
    };
    expect(await browser.warm()).toEqual({ stored: 0, kept: 0, failed: 2, skipped: 0 });
    intercept = null;
    expect(await browser.warm()).toEqual({ stored: 2, kept: 0, failed: 0, skipped: 0 });
    expect(await browser.warm()).toEqual({ stored: 0, kept: 2, failed: 0, skipped: 0 });
  });

  it('store nothing while offline, and leave the files the person already has', async () => {
    const browser = await installed();
    await browser.get('lut-lazy/cube.js');
    browser.online = false;
    expect(await browser.warm()).toEqual({ stored: 0, kept: 1, failed: 1, skipped: 0 });
    await expectWholeBuildOffline(browser, 'A');
  });

  it('do not start unless 40 MB clearly fits, and do not test a nearly full device again that day', async () => {
    const browser = await installed();
    browser.freeBytes = 39 * 1024 * 1024;
    expect(await browser.warm()).toEqual({ stored: 0, kept: 0, failed: 0, skipped: 2 });
    expect(requested.filter((path) => background.includes(path))).toEqual([]);
    expect([...browser.storage.keys()]).toHaveLength(1);
    // The test write was given back; only the small note that it was refused remains.
    expect(browser.freeBytes).toBeGreaterThan(39 * 1024 * 1024 - 100);
    // Photos deleted: the room is the person's for the rest of the day, with no test write to take it.
    browser.freeBytes = 200 * 1024 * 1024;
    const logged = browser.log.length;
    expect(await browser.warm()).toEqual({ stored: 0, kept: 0, failed: 0, skipped: 2 });
    expect(browser.log.length).toBe(logged);
    browser.clockOffset = 25 * 60 * 60 * 1000;
    expect(await browser.warm()).toEqual({ stored: 2, kept: 0, failed: 0, skipped: 0 });
    expect(browser.freeBytes).toBeGreaterThan(199 * 1024 * 1024);
  });

  it('give the test write’s 40 MB back at once, not only when the browser gets round to the deleted cache', async () => {
    const browser = await installed();
    browser.freeBytes = 50 * 1024 * 1024;
    expect(await browser.warm()).toEqual({ stored: 2, kept: 0, failed: 0, skipped: 0 });
    expect(browser.storage.has(`gimpshop-room-test:${encodeURIComponent(scope)}`)).toBe(false);
    expect(browser.freeBytes).toBeGreaterThan(49 * 1024 * 1024);
  });

  it('give every one back when storage fills up midway, without costing the build in use anything', async () => {
    const browser = await installed();
    // Room for the test write, then for one file: something of the person's took the rest meanwhile.
    browser.freeEntries = 1;
    const result = await browser.warm();
    expect(result).toEqual({ stored: 0, kept: 0, failed: 1, skipped: 1, gaveBack: true });
    for (const entries of browser.storage.values()) {
      for (const path of background) expect(entries.has(`${scope}${path}`)).toBe(false);
    }
    browser.freeEntries = 100;
    expect(await browser.warm()).toMatchObject({ stored: 0, skipped: 2 });
    await expectWholeBuildOffline(browser, 'A');
  });
});

describe('an update', () => {
  it('keeps every file the person already had that the new build still ships, and downloads only what changed', async () => {
    const browser = await installed();
    await browser.get('lut-lazy/cube.js');
    deployed = makeBuild('B');
    requested = [];
    expect(await browser.update()).toBe(true);
    expect(requested).not.toContain('lut-lazy/cube.js');
    browser.windows = 0;
    deployed = makeBuild('C');
    expect(await browser.update()).toBe(true);
    expect(browser.storage.size).toBe(1);
    browser.online = false;
    expect(await browser.text('lut-lazy/cube.js')).toBe(deployed.files.get('lut-lazy/cube.js'));
    await expectWholeBuildOffline(browser, 'C');
  });

  it('installs the files it needs first, and copies optional ones only into clearly spare room', async () => {
    const browser = await installed();
    await browser.get('lut-lazy/cube.js');
    await browser.get('assets/dialog-A.js');
    deployed = makeBuild('B');
    browser.windows = 0;
    // Enough for the new build's own files, not for a 40 MB test write.
    browser.freeBytes = 1024 * 1024;
    requested = [];
    expect(await browser.update()).toBe(true);
    expect(requested).not.toContain('lut-lazy/cube.js');
    expect(browser.storage.size).toBe(1);
    await expectWholeBuildOffline(browser, 'B');
    // The optional file was left behind with the old build; it comes back with a connection.
    browser.online = false;
    expect((await browser.get('lut-lazy/cube.js')).status).toBe(503);
  });

  it('never carries over a stored copy whose bytes are not the new build’s', async () => {
    const browser = await installed();
    await browser.get('lut-lazy/cube.js');
    for (const entries of browser.storage.values()) entries.set(`${scope}lut-lazy/cube.js`, { body: SIGN_IN, init: { status: 200 } });
    deployed = makeBuild('B');
    browser.windows = 0;
    expect(await browser.update()).toBe(true);
    browser.online = false;
    expect((await browser.get('lut-lazy/cube.js')).status).toBe(503);
  });
});

describe('a page that is loading when the next worker may take over', () => {
  /** Sends a request without waiting for the worker to be done with it. */
  function send(browser: ReturnType<typeof makeBrowser>, path: string, mode?: string) {
    const load = { finished: false };
    void browser.get(path, mode).then(() => { load.finished = true; });
    return load;
  }
  /** Lets half a second pass for the worker. */
  async function pass(browser: ReturnType<typeof makeBrowser>) {
    for (const done of browser.timers!.splice(0)) done();
    await settle();
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it.each<['A' | 'B', string]>([
    ['A', 'its own page'], ['B', 'the page of the build that waits'],
  ])('keeps the worker that serves it busy until no more files are asked for: build %s, %s', async (id) => {
    const browser = await installed();
    deployed = makeBuild(id);
    if (id === 'B') expect(await browser.update({ activate: false })).toBe(true);
    browser.timers = [];
    const load = send(browser, './', 'navigate');
    await settle();
    for (const path of [`assets/app-${id}.js`, `assets/app-${id}.css`, `assets/dialog-${id}.js`]) {
      expect(await browser.text(path)).toBe(deployed.files.get(path));
      await pass(browser);
      expect(load.finished).toBe(false);
    }
    await pass(browser);
    expect(load.finished).toBe(true);
    // Shorter lets go between two files; longer lets a broken worker stay for someone who keeps reloading.
    expect(new Set(browser.pauses)).toEqual(new Set([500]));
  });

  it('leaves a page with a query string to the browser, and still stays for the files it asks for', async () => {
    const browser = await installed();
    browser.timers = [];
    browser.requests.length = 0;
    requested = [];
    const load = { finished: false, answered: undefined as boolean | undefined };
    void browser.handles(`${scope}?code=one-time`, 'GET', 'navigate').then((answered) => { Object.assign(load, { finished: true, answered }); });
    await settle();
    for (const path of ['assets/app-A.js', 'assets/app-A.css']) {
      await browser.get(path);
      await pass(browser);
      expect(load.finished).toBe(false);
    }
    await pass(browser);
    expect(load).toEqual({ finished: true, answered: false });
    expect(browser.requests).toEqual([]);
    expect(requested).toEqual([]);

    await browser.handles(`${scope}api?code=one-time`);
    expect(browser.timers).toEqual([]);
  });

  it('does not stay for files that come from the network', async () => {
    const browser = await installed();
    for (const entries of browser.storage.values()) for (const url of entries.keys()) if (url.includes('assets')) entries.delete(url);
    browser.timers = [];
    const load = send(browser, './', 'navigate');
    await settle();
    expect((await browser.get('assets/app-A.js')).status).toBe(200);
    await pass(browser);
    expect((await browser.get('assets/app-A.css')).status).toBe(200);
    await pass(browser);
    expect(load.finished).toBe(true);
  });

  it('keeps no worker whose files fail, however often the page is asked for them', async () => {
    const browser = await installed();
    for (const entries of browser.storage.values()) for (const url of entries.keys()) if (url.includes('assets')) entries.delete(url);
    browser.online = false;
    browser.timers = [];
    const load = send(browser, './', 'navigate');
    await settle();
    expect((await browser.get('assets/app-A.js')).status).toBe(503);
    await pass(browser);
    expect((await browser.get('assets/app-A.css')).status).toBe(503);
    await pass(browser);
    expect(load.finished).toBe(true);
  });

  it('never keeps it for more than twenty seconds, nor for a request that is not a page', async () => {
    const browser = await installed();
    browser.timers = [];
    const load = send(browser, './', 'navigate');
    await settle();
    let turns = 0;
    while (!load.finished && turns < 60) {
      await browser.get('assets/app-A.js');
      await pass(browser);
      turns++;
    }
    expect(turns).toBe(40);
    expect(browser.timers).toEqual([]);
  });

  it('does not make the new worker wait before it may take over', async () => {
    const browser = await installed();
    browser.timers = [];
    deployed = makeBuild('B');
    expect(await browser.update()).toBe(true);
    expect(browser.log.filter((entry) => entry === 'skipWaiting')).toHaveLength(2);
    expect(browser.timers).toEqual([]);
  });
});

describe('the order of builds', () => {
  it('does not depend on the clock, which may have been ahead when an earlier build was stored', async () => {
    deployed = makeBuild('A');
    const browser = makeBrowser();
    browser.clockOffset = 400 * 86_400_000;
    await browser.update();
    for (const [id, offset] of [['B', 0], ['C', -86_400_000]] as const) {
      browser.clockOffset = offset;
      deployed = makeBuild(id);
      expect(await browser.update({ activate: false })).toBe(true);
      await expectWholeBuildOffline(browser, id);
      expect(await browser.update()).toBe(true);
      await expectWholeBuildOffline(browser, id);
    }
    deployed = makeBuild('B');
    expect(await browser.update()).toBe(true);
    await expectWholeBuildOffline(browser, 'B');
  });

  it('takes over only once the whole build is stored and placed in the order', async () => {
    const browser = await installed();
    expect(browser.log.at(-1)).toBe('skipWaiting');
    expect(browser.log.at(-2)).toBe(`${scope}.build-order`);
    expect(browser.log).toHaveLength(6);
  });
});

describe('a host that edits the page', () => {
  const answerPage = (text: string) => (path: string, response: ServerResponse) => {
    if (path) return false;
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(text);
    return true;
  };
  const pageOf = (id: string) => makeBuild(id).files.get('index.html')!;

  it('still gets every later deploy, with the page as the host sends it', async () => {
    const browser = await installed();
    for (const id of ['B', 'C']) {
      deployed = makeBuild(id);
      const edited = pageOf(id).replace('</body>', '<script src="/analytics.js"></script></body>').replace('id="root"', 'id=root');
      intercept = answerPage(edited);
      expect(await browser.update()).toBe(true);
      browser.online = false;
      expect(await browser.text('./', 'navigate')).toBe(edited);
      browser.online = true;
    }
  });

  it.each<[string, (page: string) => string]>([
    ['carried a notice', (page) => page.replace('<body>', '<body><p>Maintenance tonight</p>')],
    ['could not start the app', (page) => page.replace('<script', '<script type="text/held-back"')],
    ['was an error page quoting ours', (page) => `<h1>Host error</h1><!-- ${page} -->`],
  ])('gets the exact page back by itself after one that %s', async (_name, alter) => {
    deployed = makeBuild('A');
    intercept = answerPage(alter(pageOf('A')));
    const browser = makeBrowser();
    expect(await browser.update()).toBe(true);
    const order = await browser.text('.build-order');
    intercept = null;
    expect(await browser.text('./', 'navigate')).toBe(alter(pageOf('A')));
    await expectWholeBuildOffline(browser, 'A');
    requested = [];
    await browser.get('./', 'navigate');
    expect(requested).toEqual([]);
    expect(await browser.text('.build-order')).toBe(order);
  });

  it('is asked for the exact page once a visit, and never sets off an update or replaces the page it edits', async () => {
    deployed = makeBuild('A');
    const edited = pageOf('A').replace('</body>', '<script src="/analytics.js"></script></body>');
    intercept = answerPage(edited);
    const browser = makeBrowser();
    await browser.update();
    browser.log.length = 0;
    requested = [];
    for (let visit = 1; visit <= 3; visit++) {
      expect(await browser.text('./', 'navigate')).toBe(edited);
      await browser.get('./');
      await browser.get('assets/app-A.js');
      expect(requested).toHaveLength(visit);
    }
    expect(browser.log).toEqual([]);
    browser.online = false;
    expect(await browser.text('./', 'navigate')).toBe(edited);
  });

  it('keeps the altered page when the exact one comes by a redirect, which browsers refuse for a navigation', async () => {
    deployed = makeBuild('A');
    const altered = pageOf('A').replace('<body>', '<body><p>Notice</p>');
    intercept = answerPage(altered);
    const browser = makeBrowser();
    await browser.update();
    intercept = (path, response) => {
      if (path) return false;
      response.writeHead(302, { Location: '/index.html' }).end();
      return true;
    };
    expect(await browser.text('./', 'navigate')).toBe(altered);
    expect(await browser.text('./', 'navigate')).toBe(altered);
    intercept = null;
    await browser.get('./', 'navigate');
    expect(await browser.text('./', 'navigate')).toBe(pageOf('A'));
  });

  it('cannot slip another build’s page in, nor disturb a newer build that is waiting', async () => {
    deployed = makeBuild('A');
    const alteredA = pageOf('A').replace('<body>', '<body><p>Notice</p>');
    intercept = answerPage(alteredA);
    const browser = makeBrowser();
    await browser.update();
    deployed = makeBuild('B');
    intercept = null;
    expect(await browser.text('./', 'navigate')).toBe(alteredA);
    expect(await browser.text('./', 'navigate')).toBe(alteredA);

    const alteredB = pageOf('B').replace('<body>', '<body><p>Notice</p>');
    intercept = answerPage(alteredB);
    expect(await browser.update({ activate: false })).toBe(true);
    intercept = answerPage(pageOf('A'));
    expect(await browser.text('./', 'navigate')).toBe(alteredB);
    expect(await browser.text('./', 'navigate')).toBe(alteredB);
    const pages = [...browser.storage.values()].map((entries) => entries.get(scope)?.body);
    expect(pages).toEqual([pageOf('A'), alteredB]);
  });

  it.each<[string, () => string]>([
    ['a sign-in page', () => SIGN_IN],
    ['the page of another build', () => pageOf('A')],
    ['a page naming only some of the files', () => pageOf('B').replace('app-B.css', 'app-A.css')],
    ['a page cut short before the app', () => pageOf('B').split('<body>')[0]],
  ])('is not confused with %s, which is refused', async (_name, text) => {
    const browser = await installed();
    deployed = makeBuild('B');
    intercept = answerPage(text());
    expect(await browser.update()).toBe(false);
    expect(browser.storage.size).toBe(1);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('refuses the right page at the end of a redirect, which browsers reject for a navigation', async () => {
    deployed = makeBuild('A');
    intercept = (path, response) => path === '' && Boolean(response.writeHead(302, { Location: '/index.html' }).end());
    expect(await makeBrowser().update()).toBe(false);
  });

  it('refuses an error answer that carries the page', async () => {
    deployed = makeBuild('A');
    intercept = (path, response) => path === '' && Boolean(response.writeHead(500).end(pageOf('A')));
    expect(await makeBrowser().update()).toBe(false);
  });
});

describe('how files are asked for', () => {
  it('follows no redirect and sends the cookies a protected site needs', async () => {
    const browser = await installed();
    await browser.get('heic-lazy/decoder-A.wasm');
    expect(browser.requests).toHaveLength(5);
    for (const { init } of browser.requests) {
      expect(init.redirect).toBe('error');
      expect(init.credentials ?? 'same-origin').toBe('same-origin');
    }
  });

  it('passes by a wrong copy in the browser’s own HTTP cache', async () => {
    deployed = makeBuild('A');
    const browser = makeBrowser();
    for (const path of ['', 'assets/app-A.js', 'heic-lazy/decoder-A.wasm']) browser.badHttpCache.add(`${scope}${path}`);
    expect(await browser.update()).toBe(true);
    expect((await browser.get('heic-lazy/decoder-A.wasm')).status).toBe(200);
  });

  it('never touches a request with a query string, which can carry a sign-in code, nor another origin or method', async () => {
    const browser = await installed();
    expect(await browser.handles(`${scope}assets/app-A.js`)).toBe(true);
    expect(await browser.handles(`${scope}?code=one-time-secret`)).toBe(false);
    expect(await browser.handles(`${scope}assets/app-A.js?v=1`)).toBe(false);
    expect(await browser.handles('https://elsewhere.test/assets/app-A.js')).toBe(false);
    expect(await browser.handles(`${scope}assets/app-A.js`, 'POST')).toBe(false);
  });

  it('answers index.html with the stored page on a network that cannot give it', async () => {
    const browser = await installed();
    intercept = signIn;
    expect(await browser.text('index.html', 'navigate')).toContain('Editor A');
  });

  it('looks for a newer deploy when the host no longer has a file of this build', async () => {
    const browser = await installed();
    deployed = makeBuild('B');
    browser.log.length = 0;
    expect((await browser.get('heic-lazy/decoder-A.wasm')).status).toBe(503);
    expect(browser.log).toEqual(['update']);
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

  it('works from the network when storage cannot be opened at all', async () => {
    const browser = await installed();
    browser.storageBroken = true;
    expect(await browser.text('assets/app-A.js')).toBe(deployed.files.get('assets/app-A.js'));
    expect(await browser.text('./', 'navigate')).toContain('Editor A');
    expect(await browser.text('unlisted.txt')).toContain('Editor A');
  });

  it('still hands over a file it has no room to keep', async () => {
    const browser = await installed();
    browser.freeEntries = 0;
    expect(await browser.text('heic-lazy/decoder-A.wasm')).toBe(deployed.files.get('heic-lazy/decoder-A.wasm'));
  });
});

describe('recovering after Cache Storage eviction', () => {
  it('asks the network for nothing when the install files and build order are whole', async () => {
    const browser = await installed();
    await browser.warm();
    requested = [];
    expect(await browser.warm()).toEqual({ stored: 0, kept: 2, failed: 0, skipped: 0 });
    await browser.get('./', 'navigate');
    expect(requested).toEqual([]);
  });

  it('restores install files and build order on one online navigation even without 40 MB spare room', async () => {
    const browser = await installed();
    browser.storage.clear();
    browser.freeBytes = 1024 * 1024;
    expect(await browser.text('./', 'navigate')).toBe(deployed.files.get('index.html'));
    const cache = [...browser.storage.values()][0];
    expect(cache?.has(`${scope}.build-order`)).toBe(true);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('restores install files and build order during warm() after Cache Storage eviction', async () => {
    const browser = await installed();
    browser.storage.clear();
    expect(await browser.warm()).toEqual({ stored: 2, kept: 0, failed: 0, skipped: 0 });
    const cache = [...browser.storage.values()][0];
    expect(cache?.has(`${scope}.build-order`)).toBe(true);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('never writes build order on a partial network failure during repair, and completes once the host recovers', async () => {
    const browser = await installed();
    browser.storage.clear();
    intercept = (path, response) => path === 'assets/app-A.css' && signIn(path, response);
    expect(await browser.text('./', 'navigate')).toBe(deployed.files.get('index.html'));
    const cache = [...browser.storage.values()][0];
    expect(cache?.has(`${scope}.build-order`)).toBe(false);
    browser.online = false;
    expect((await browser.get('./', 'navigate')).status).toBe(503);

    browser.online = true;
    intercept = null;
    expect(await browser.text('./', 'navigate')).toBe(deployed.files.get('index.html'));
    expect(cache?.has(`${scope}.build-order`)).toBe(true);
    await expectWholeBuildOffline(browser, 'A');
  });

  it('never lets an older active worker outrank a newer waiting build during cache repair', async () => {
    const browser = await installed('A');
    const cacheA = [...browser.storage.values()][0]!;
    deployed = makeBuild('B');
    expect(await browser.update({ activate: false })).toBe(true);
    // Simulate partial eviction on the older build (only .build-order lost while its page stayed).
    cacheA.delete(`${scope}.build-order`);
    await browser.warm();
    expect(cacheA.has(`${scope}.build-order`)).toBe(false);
    // Reloading still serves the newer waiting build B, never rolling back to A.
    expect(await browser.text('./', 'navigate')).toBe(deployed.files.get('index.html'));
    await expectWholeBuildOffline(browser, 'B');
  });
});
