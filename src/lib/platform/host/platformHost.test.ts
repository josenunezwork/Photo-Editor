import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import {
  DESKTOP_BRIDGE_GLOBAL,
  DESKTOP_BRIDGE_VERSION,
  DESKTOP_AI_MAX_TIMEOUT_MS,
  DESKTOP_CHANNELS,
  DESKTOP_MAX_AI_PROMPT_LENGTH,
  DESKTOP_MAX_FILES,
  DESKTOP_MAX_PATH_LENGTH,
  DESKTOP_MAX_TRANSFER_BYTES,
  isDeskRow,
  isGrantId,
  isSafeFileName,
  isSafeRelativePath,
  parseEvent,
  parseRequest,
  parseResponse,
  sameDeskNames,
  type DesktopBridge,
  type DesktopChannel,
} from './desktopBridgeContract';
import { callDesktop, createDesktopPlatformHost } from './desktopPlatformHost';
import { bootPlatformHost, getPlatformHost, hostKeepsStorage, installPlatformHost, readDesktopBridge, webPlatformHost } from './platformHost';

const GRANT = '0123456789abcdef0123456789abcdef';
/** A synthetic provider key; never a real one. */
const KEY = 'test-key-SENTINEL-0123456789abcdef';
const WAVE3_SECTIONS = ['keys', 'notify', 'models', 'files', 'memory', 'ai', 'photos', 'login'] as const;
const SETUP = {
  runtime: 'bundled', sandbox: 'ready', planner: { chosen: null, choices: ['codex-cli', 'openai'] },
  keyUse: { openai: false, gemini: true }, nativeModels: 'configured',
};
const ACCOUNTS = { clis: [{ id: 'claude', installed: true, version: '2.1.0', signedIn: 'yes' }, { id: 'agy', installed: false, signedIn: 'unknown' }] };
const noop = (): undefined => undefined;

afterEach(() => {
  installPlatformHost(webPlatformHost);
  vi.unstubAllGlobals();
});

function fakeBridge(handle: (channel: string, request: unknown) => unknown, extra: Partial<DesktopBridge> = {}) {
  const listeners = new Map<string, (payload: unknown) => void>();
  const invoke = vi.fn(async (channel: string, request: unknown) => handle(channel, request));
  const bridge: DesktopBridge = {
    version: DESKTOP_BRIDGE_VERSION,
    invoke,
    on: (event, listener) => { listeners.set(event, listener); return () => { listeners.delete(event); }; },
    ...extra,
  };
  return { bridge, invoke, listeners };
}

function capabilitiesOnly(sections: readonly string[]) {
  return (channel: string) => (channel === 'capabilities'
    ? { ok: true, value: { version: 1, sections: [...sections] } }
    : { ok: true, value: null });
}

describe('web host', () => {
  it('focus calls window.focus and swallows a throw', () => {
    const focus = vi.fn();
    vi.stubGlobal('window', { focus });
    webPlatformHost.window.focus();
    expect(focus).toHaveBeenCalledTimes(1);
    vi.stubGlobal('window', { focus: () => { throw new Error('refused'); } });
    expect(() => webPlatformHost.window.focus()).not.toThrow();
  });

  it('offers no desktop sections', () => {
    expect(webPlatformHost.background).toBeNull();
    expect(webPlatformHost.folders).toBeNull();
    expect(webPlatformHost.engine).toBeNull();
    expect(webPlatformHost.image).toBeNull();
    for (const section of WAVE3_SECTIONS) expect(webPlatformHost[section], section).toBeNull();
    expect(Object.keys(webPlatformHost).sort()).toEqual(['accounts', 'ai', 'askWay', 'background', 'desk', 'engine', 'files', 'folders', 'image', 'keys', 'login', 'memory', 'models', 'notify', 'photos', 'programBox', 'window']);
    expect(getPlatformHost()).toBe(webPlatformHost);
  });

  it('does not say it keeps the page storage; a desktop host does, whatever it offers', async () => {
    expect(hostKeepsStorage()).toBe(false);
    installPlatformHost(await createDesktopPlatformHost(fakeBridge(capabilitiesOnly([])).bridge));
    expect(hostKeepsStorage()).toBe(true);
  });
});

describe('bootPlatformHost', () => {
  it('without a bridge mounts synchronously and never loads the desktop chunk', () => {
    const order: string[] = [];
    const load = vi.fn();
    const returned = bootPlatformHost(() => { order.push('mount'); }, { scope: {}, load });
    order.push('returned');
    expect(order).toEqual(['mount', 'returned']);
    expect(returned).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(getPlatformHost()).toBe(webPlatformHost);
  });

  it('reads the real global by default and finds no bridge in a plain runtime', () => {
    expect(DESKTOP_BRIDGE_GLOBAL in globalThis).toBe(false);
    const mount = vi.fn();
    expect(bootPlatformHost(mount)).toBeUndefined();
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a wrong version', { version: 2, invoke: noop, on: noop }],
    ['a string version', { version: '1', invoke: noop, on: noop }],
    ['no invoke', { version: 1, on: noop }],
    ['a non-object', 'bridge'],
  ])('with %s mounts the web host synchronously', (_label, candidate) => {
    const load = vi.fn();
    const mount = vi.fn();
    expect(bootPlatformHost(mount, { scope: { [DESKTOP_BRIDGE_GLOBAL]: candidate }, load })).toBeUndefined();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(getPlatformHost()).toBe(webPlatformHost);
  });

  it('treats a global whose getter throws as absent', () => {
    const scope = Object.defineProperty({}, DESKTOP_BRIDGE_GLOBAL, { get() { throw new Error('hostile'); } });
    expect(readDesktopBridge(scope)).toBeNull();
  });

  it('installs the desktop host with only the listed sections, then mounts', async () => {
    const { bridge, invoke } = fakeBridge(capabilitiesOnly(['window', 'folders']));
    const seen: unknown[] = [];
    const returned = bootPlatformHost(() => { seen.push(getPlatformHost()); }, {
      scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge },
      load: async () => import('./desktopPlatformHost'),
    });
    expect(seen).toEqual([]);
    await returned;
    expect(seen).toHaveLength(1);
    const host = getPlatformHost();
    expect(seen[0]).toBe(host);
    expect(host).not.toBe(webPlatformHost);
    expect(host.folders).not.toBeNull();
    expect(host.engine).toBeNull();
    expect(host.background).toBeNull();
    expect(host.image).toBeNull();
    for (const section of WAVE3_SECTIONS) expect(host[section], section).toBeNull();
    host.window.focus();
    expect(invoke).toHaveBeenCalledWith('window.focus', {});
    expect(await host.folders!.grants({})).toEqual({ ok: false, code: 'bad-reply' });
  });

  it.each([
    ['a failing capabilities call', () => { throw new Error('ipc down'); }],
    ['a malformed capabilities reply', () => ({ ok: true, value: { version: 1, sections: ['window', 'shell'] } })],
    ['an error reply', () => ({ ok: false, code: 'unavailable' })],
  ])('falls back to the web host on %s and still mounts once', async (_label, handle) => {
    const { bridge } = fakeBridge(handle);
    const mount = vi.fn();
    await bootPlatformHost(mount, { scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge }, load: async () => import('./desktopPlatformHost') });
    expect(mount).toHaveBeenCalledTimes(1);
    expect(getPlatformHost()).toBe(webPlatformHost);
  });

  it('falls back when the desktop chunk fails to load', async () => {
    const { bridge } = fakeBridge(capabilitiesOnly(['window']));
    const mount = vi.fn();
    await bootPlatformHost(mount, { scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge }, load: () => Promise.reject(new Error('chunk 404')) });
    expect(mount).toHaveBeenCalledTimes(1);
    expect(getPlatformHost()).toBe(webPlatformHost);
  });
});

describe('desktop host', () => {
  it('turns malformed replies into bad-reply and a throwing invoke into failed', async () => {
    const replies: unknown[] = [
      { ok: true, value: [{ id: GRANT, name: 'Shoots' }], extra: 1 },
      { ok: true, value: [{ id: 'not-hex', name: 'Shoots' }] },
      { ok: false, code: 'boom' },
      { ok: false, code: 'denied', stack: '/Users/dev' },
      undefined,
    ];
    const { bridge } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['folders'] } }
      : replies.shift()));
    const host = await createDesktopPlatformHost(bridge);
    for (let index = 0; index < 5; index += 1) expect(await host.folders!.grants({})).toEqual({ ok: false, code: 'bad-reply' });
    const throwing = fakeBridge(() => { throw new Error('gone'); });
    expect(await callDesktop(throwing.bridge, 'engine.status', {})).toEqual({ ok: false, code: 'failed' });
  });

  it('refuses a bad request before it reaches the bridge', async () => {
    const { bridge, invoke } = fakeBridge(() => ({ ok: true, value: null }));
    const reply = await callDesktop(bridge, 'folders.read', { grantId: GRANT, path: '../secrets' });
    expect(reply).toEqual({ ok: false, code: 'bad-request' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('passes valid replies and parsed events through', async () => {
    const { bridge, listeners } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['folders', 'engine', 'awake'] } }
      : channel === 'engine.status' ? { ok: true, value: { state: 'running' } } : { ok: true, value: { id: GRANT } }));
    const host = await createDesktopPlatformHost(bridge);
    expect(await host.engine!.status({})).toEqual({ ok: true, value: { state: 'running' } });
    expect(await host.background!.hold({})).toEqual({ ok: true, value: { id: GRANT } });
    const changes: unknown[] = [];
    const off = host.folders!.onChanged(change => changes.push(change));
    listeners.get('folders.changed')!({ grantId: GRANT, paths: ['a/b.jpg'] });
    listeners.get('folders.changed')!({ grantId: GRANT, paths: ['/etc/passwd'] });
    expect(changes).toEqual([{ grantId: GRANT, paths: ['a/b.jpg'] }]);
    off();
    expect(listeners.has('folders.changed')).toBe(false);
  });

  it('wires the image section when listed and validates its reply', async () => {
    const { bridge, invoke } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['window', 'image'] } }
      : { ok: true, value: { png: PNG_3X2, width: 3, height: 2 } }));
    const host = await createDesktopPlatformHost(bridge);
    expect(await host.image!.decodeHeic({ bytes: BYTES })).toEqual({ ok: true, value: { png: PNG_3X2, width: 3, height: 2 } });
    expect(invoke).toHaveBeenLastCalledWith('image.decodeHeic', { bytes: BYTES });
    const lying = await createDesktopPlatformHost(fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['image'] } }
      : { ok: true, value: { png: PNG_3X2, width: 30, height: 20 } })).bridge);
    expect(await lying.image!.decodeHeic({ bytes: BYTES })).toEqual({ ok: false, code: 'bad-reply' });
  });
});

describe('desktop host wave 3 sections', () => {
  it.each(WAVE3_SECTIONS)('exposes %s only when the shell reports it', async (section) => {
    const without = await createDesktopPlatformHost(fakeBridge(capabilitiesOnly(['window'])).bridge);
    expect(without[section]).toBeNull();
    const withIt = await createDesktopPlatformHost(fakeBridge(capabilitiesOnly(['window', section])).bridge);
    expect(withIt[section]).not.toBeNull();
    expect(Object.isFrozen(withIt[section])).toBe(true);
    for (const other of WAVE3_SECTIONS) if (other !== section) expect(withIt[other], other).toBeNull();
  });

  it('routes each section to its own channels and validates the replies', async () => {
    const replies: Record<string, unknown> = {
      'keys.get': { value: KEY },
      'memory.limits': { heapLimitBytes: 4 * 1024 ** 3, deviceMemoryBytes: 32 * 1024 ** 3 },
      'login.set': { openAtLogin: true },
      'photos.pick': { items: [{ name: 'a.heic', bytes: BYTES, extra: '/Users/dev/a.heic' }] },
    };
    const { bridge, invoke, listeners } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['window', ...WAVE3_SECTIONS] } }
      : { ok: true, value: replies[channel] ?? null }));
    const host = await createDesktopPlatformHost(bridge);
    expect(await host.keys!.get({ provider: 'openai' })).toEqual({ ok: true, value: { value: KEY } });
    expect(invoke).toHaveBeenLastCalledWith('keys.get', { provider: 'openai' });
    expect(await host.memory!.limits({})).toEqual({ ok: true, value: replies['memory.limits'] });
    expect(await host.login!.set({ openAtLogin: true })).toEqual({ ok: true, value: { openAtLogin: true } });
    expect(await host.notify!.progress(null)).toEqual({ ok: true, value: null });
    expect(invoke).toHaveBeenLastCalledWith('notify.progress', null);
    expect(await host.photos!.pick({ max: 5 })).toEqual({ ok: false, code: 'bad-reply' });
    const before = invoke.mock.calls.length;
    expect(await host.files!.dragOut({ name: '../a.jpg', bytes: BYTES })).toEqual({ ok: false, code: 'bad-request' });
    expect(await host.keys!.set({ provider: 'openai', value: `${KEY} ` })).toEqual({ ok: false, code: 'bad-request' });
    expect(invoke.mock.calls.length).toBe(before);
    const clicks: unknown[] = [];
    const opened: unknown[] = [];
    host.notify!.onClicked(click => clicks.push(click));
    host.files!.onOpened(event => opened.push(event));
    listeners.get('notify.clicked')!({ tag: 'run-1' });
    listeners.get('notify.clicked')!({ tag: 'https://evil.test' });
    listeners.get('files.opened')!({ count: 2 });
    listeners.get('files.opened')!({ count: 2, paths: ['/Users/dev/a.jpg'] });
    expect(clicks).toEqual([{ tag: 'run-1' }]);
    expect(opened).toEqual([{ count: 2 }]);
  });
});

describe('desktop host accounts section', () => {
  it('is null without the section and exposes exactly the new calls with it', async () => {
    const without = await createDesktopPlatformHost(fakeBridge(capabilitiesOnly(['window'])).bridge);
    expect(without.accounts).toBeNull();
    expect(webPlatformHost.accounts).toBeNull();
    const { bridge, invoke, listeners } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['window', 'accounts'] } }
      : { ok: true, value: ACCOUNTS }));
    const host = await createDesktopPlatformHost(bridge);
    expect(Object.keys(host.accounts!).sort()).toEqual(['list', 'onChanged', 'refresh', 'signIn']);
    expect(Object.isFrozen(host.accounts)).toBe(true);
    expect(await host.accounts!.list({})).toEqual({ ok: true, value: ACCOUNTS });
    expect(invoke).toHaveBeenLastCalledWith('accounts.list', {});
    expect(await host.accounts!.signIn({ id: 'nope' as 'codex' })).toEqual({ ok: false, code: 'bad-request' });
    const seen: unknown[] = [];
    host.accounts!.onChanged(list => seen.push(list));
    listeners.get('accounts.changed')!(ACCOUNTS);
    listeners.get('accounts.changed')!({ clis: [], token: 'x' });
    expect(seen).toEqual([ACCOUNTS]);
  });

  it('keys and engine carry the new members only when their sections are reported', async () => {
    const host = await createDesktopPlatformHost(fakeBridge(capabilitiesOnly(['window', 'keys', 'engine'])).bridge);
    expect(Object.keys(host.keys!).sort()).toEqual(['describe', 'forget', 'get', 'list', 'set', 'test']);
    expect(Object.keys(host.engine!).sort()).toEqual(['configure', 'onChanged', 'pairing', 'setup', 'start', 'startSandbox', 'status', 'stop', 'windowRestart']);
  });
});

describe('contract primitives', () => {
  it.each([
    ['a.jpg', true],
    ['shoots/2026/a.jpg', true],
    ['a..b.jpg', true],
    ['..', false],
    ['a/../b', false],
    ['./a', false],
    ['/abs/a.jpg', false],
    ['a\\b', false],
    ['a\0b', false],
    ['a//b', false],
    ['a/', false],
    ['', false],
    ['C:/x', false],
    ['C:', false],
    ['C:evil.jpg', false],
    ['sub/C:evil.jpg', false],
    ['b.jpg:stream', false],
    ['b.jpg::$DATA', false],
    ['a/b:c/d.jpg', false],
    ['\\\\server\\share\\a.jpg', false],
    ['//server/share/a.jpg', false],
    ['C:\\x', false],
    ['a/b\\..\\c', false],
    ['../a.jpg', false],
    ['a/..', false],
    ['a/.', false],
    ['/', false],
    ['a/\0', false],
    ['a\u0001b', false],
    ['a\nb.jpg', false],
    ['a\tb.jpg', false],
    ['a\u007fb', false],
    ['CON', false],
    ['sub/nul.jpg', false],
    ['Aux.txt', false],
    ['com1', false],
    ['LPT9.png', false],
    ['a.jpg.', false],
    ['a.jpg ', false],
    ['dir./a.jpg', false],
    ['console.jpg', true],
    ['com10.jpg', true],
    ['.hidden', true],
    ['a b.jpg', true],
    ['é/ü.jpg', true],
    ['x'.repeat(DESKTOP_MAX_PATH_LENGTH), true],
    ['x'.repeat(DESKTOP_MAX_PATH_LENGTH + 1), false],
    [42, false],
  ])('isSafeRelativePath(%j) is %s', (value, expected) => {
    expect(isSafeRelativePath(value)).toBe(expected);
  });

  it.each([
    [GRANT, true],
    [GRANT.toUpperCase(), false],
    [`${GRANT}0`, false],
    ['g'.repeat(32), false],
    [null, false],
  ])('isGrantId(%j) is %s', (value, expected) => {
    expect(isGrantId(value)).toBe(expected);
  });
});

// Every channel: one accepted request, rejected requests, one accepted response, rejected responses.
const BYTES = new Uint8Array([1, 2, 3]);
const OVERSIZED = { byteLength: DESKTOP_MAX_TRANSFER_BYTES + 1 };
const COMMON_BAD_REQUESTS: unknown[] = [null, undefined, [], 'x', 1, Object.create({ evil: true })];
/** The signature and IHDR of a 3×2 PNG: all the response parser reads. */
const PNG_3X2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 2, 0, 0, 0, 0, 0, 0, 0]);

const CHANNEL_CASES: { readonly [C in DesktopChannel]: { good: unknown; badRequests: unknown[]; goodReply: unknown; badReplies: unknown[] } } = {
  capabilities: {
    good: {}, badRequests: [{ extra: 1 }],
    goodReply: { version: 1, sections: ['window', 'awake'] },
    badReplies: [{ version: 2, sections: [] }, { version: 1, sections: ['shell'] }, { version: 1, sections: ['window', 'window'] }, { version: 1, sections: [], x: 1 }],
  },
  'window.focus': { good: {}, badRequests: [{ force: true }], goodReply: null, badReplies: [{}, false] },
  'window.menu': {
    good: { menu: 'Layer', rows: [{ id: 'editor.layer.new-layer', label: 'New Layer…', enabled: true, shortcut: 'Shift+Cmd+N' }, { id: 'editor.image.curves', label: 'Curves…', enabled: true, shortcut: 'Cmd+M' }, null, { id: 'editor.layer.align-layer-left', label: 'Pinch / Bulge', enabled: false, folder: 'Align & Snap › Align to Canvas' }] },
    badRequests: [
      { menu: 'Services', rows: [] },
      ...[
        { id: 'quit' }, { id: 'editor.x; rm' }, { label: '/etc/passwd' }, { label: 'gimpshop://app' }, { label: '' }, { label: 'x'.repeat(81) },
        { shortcut: 'Q' }, { shortcut: 'Cmd+Tab' }, { shortcut: 'Cmd+Cmd+K' }, { shortcut: 'Cmd+Q' }, { shortcut: 'Shift+Cmd+Q' },
        { shortcut: 'Cmd+Alt+H' }, { shortcut: 'Cmd+M' }, { shortcut: 'Cmd+,' }, { shortcut: 'Cmd+V' }, { shortcut: 'Alt+Shift+Cmd+V' }, { shortcut: 'Ctrl+Cmd+F' },
        { id: 'text.paste' }, { id: 'editor.edit.paste-place-image' }, { id: 'editor.select.all' }, { label: 'Quit GIMPshop' }, { label: `Quit ${APP_NAME}` }, { label: ` Quit  ${APP_SHORT_NAME}… ` }, { label: 'Settings…' }, { label: 'Paste' },
        { folder: 'Services' }, { shortcut: undefined, folder: 1 }, { folder: 'a/b' }, { folder: 'a › b › c › d' }, { role: 'quit' }, { enabled: 1 },
      ].map(wrong => ({ menu: 'File', rows: [{ id: 'editor.file.open', label: 'Open…', enabled: true, ...wrong }] })),
      { menu: 'File', rows: [1, 2].map(() => ({ id: 'editor.file.open', label: 'Open…', enabled: true })) },
      { menu: 'File', rows: new Array(251).fill(null) },
      { menu: 'File', rows: new Array(3) },
      { menu: 'File', rows: Array.from({ length: 41 }, (_, at) => ({ id: `editor.a.b${at}`, label: 'x', enabled: true, folder: `f${at}` })) },
      { menu: 'File', rows: [Object.defineProperty({ label: 'x', enabled: true }, 'id', { enumerable: true, get: () => 'editor.file.open' })] },
    ],
    goodReply: null, badReplies: [{}, false],
  },
  'window.editing': {
    good: { typing: false, marked: true, on: ['editor.edit.undo', 'editor.select.all'] },
    badRequests: [{ typing: 1, marked: false, on: [] }, { typing: true, on: [] }, { typing: true, marked: false, on: ['editor.file.open'] }, { typing: true, marked: false, on: ['editor.edit.undo', 'editor.edit.undo'] }, { typing: true, marked: false, on: new Array(1) }, { typing: true, marked: false, on: [], label: 'x' }],
    goodReply: null, badReplies: [{}, false],
  },
  'folders.pick': {
    good: {}, badRequests: [{ path: '/' }],
    goodReply: { id: GRANT, name: 'Shoots' },
    badReplies: [{ id: GRANT, name: 'a/b' }, { id: GRANT, name: '' }, { id: GRANT, name: 'x', path: '/Users/dev' }, { id: 'nope', name: 'x' }],
  },
  'folders.grants': {
    good: {}, badRequests: [{ all: true }],
    goodReply: [{ id: GRANT, name: 'Shoots' }],
    badReplies: [{ id: GRANT, name: 'x' }, [{ id: GRANT }], new Array(257).fill({ id: GRANT, name: 'x' })],
  },
  'folders.entries': {
    good: { grantId: GRANT, maxDepth: 6, maxFiles: DESKTOP_MAX_FILES },
    badRequests: [
      { grantId: GRANT, maxDepth: 7, maxFiles: 10 }, { grantId: GRANT, maxDepth: -1, maxFiles: 10 },
      { grantId: GRANT, maxDepth: Number.NaN, maxFiles: 10 }, { grantId: GRANT, maxDepth: 1.5, maxFiles: 10 },
      { grantId: GRANT, maxDepth: 2, maxFiles: 0 }, { grantId: GRANT, maxDepth: 2, maxFiles: DESKTOP_MAX_FILES + 1 },
      { grantId: GRANT, maxDepth: '2', maxFiles: 10 }, { grantId: 'abc', maxDepth: 2, maxFiles: 10 },
      { grantId: GRANT, maxDepth: 2 }, { grantId: GRANT, maxDepth: 2, maxFiles: 10, root: '/' },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: '' },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: '../out' },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: '/out' },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: 'a\\b' },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: null },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: undefined },
      { grantId: GRANT, maxDepth: 2, maxFiles: 10, exclude: 123 },
    ],
    goodReply: [{ path: 'a/b.jpg', kind: 'file', size: 10, modified: 1_700_000_000_000 }, { path: 'a', kind: 'folder', size: 0, modified: 0 }],
    badReplies: [
      [{ path: '../b.jpg', kind: 'file', size: 10, modified: 0 }],
      [{ path: 'b.jpg', kind: 'link', size: 10, modified: 0 }],
      [{ path: 'b.jpg', kind: 'file', size: -1, modified: 0 }],
      [{ path: 'b.jpg', kind: 'file', size: 1, modified: Number.NaN }],
      [{ path: 'b.jpg', kind: 'file', size: 1, modified: 0, absolute: '/Users/dev/b.jpg' }],
      new Array(DESKTOP_MAX_FILES + 1).fill({ path: 'b.jpg', kind: 'file', size: 1, modified: 0 }),
    ],
  },
  'folders.read': {
    good: { grantId: GRANT, path: 'a/b.jpg' },
    badRequests: [{ grantId: GRANT, path: '../b.jpg' }, { grantId: GRANT, path: '/b.jpg' }, { grantId: GRANT }, { grantId: GRANT, path: 'b', mode: 'r' }],
    goodReply: BYTES,
    badReplies: ['bytes', [1, 2, 3], BYTES.buffer],
  },
  'folders.write': {
    good: { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES },
    badRequests: [
      { grantId: GRANT, path: 'out/b.jpg', bytes: [1, 2] },
      { grantId: GRANT, path: 'out\\b.jpg', bytes: BYTES },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, overwrite: true },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: false },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: 'true' },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: 1 },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: null },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: undefined },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, replace: true, overwrite: true },
      { grantId: GRANT, path: '../b.jpg', bytes: BYTES, replace: true },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: false },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: 'true' },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: 1 },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: null },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: undefined },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: true, replace: false },
      { grantId: GRANT, path: 'out/b.jpg', bytes: BYTES, createParents: true, mkdir: true },
      { grantId: GRANT, path: '../out/b.jpg', bytes: BYTES, createParents: true },
    ],
    goodReply: null,
    badReplies: [{ written: 3 }],
  },
  'folders.reveal': {
    good: { grantId: GRANT },
    badRequests: [{ grantId: GRANT, path: '' }, { grantId: GRANT, path: 'a/./b' }, { path: 'a' }],
    goodReply: null,
    badReplies: [true],
  },
  'folders.watch': { good: { grantId: GRANT }, badRequests: [{ grantId: GRANT, path: 'a' }, { grantId: 7 }], goodReply: null, badReplies: [{ id: 1 }] },
  'folders.unwatch': { good: { grantId: GRANT }, badRequests: [{}], goodReply: null, badReplies: [0] },
  'folders.forget': { good: { grantId: GRANT }, badRequests: [{ grantId: GRANT, deleteFiles: true }], goodReply: null, badReplies: [''] },
  'engine.status': { good: {}, badRequests: [{ verbose: true }], goodReply: { state: 'not-configured' }, badReplies: [{ state: 'exploded' }, { state: 'running', pid: 4 }] },
  'engine.start': { good: {}, badRequests: [{ origin: 'https://evil.test' }], goodReply: { state: 'starting' }, badReplies: [{}] },
  'engine.stop': { good: {}, badRequests: [{ signal: 'SIGKILL' }], goodReply: { state: 'draining' }, badReplies: [null] },
  'engine.pairing': {
    good: {}, badRequests: [{ token: 'x' }],
    goodReply: { token: 'abc_DEF-123' },
    badReplies: [{ token: '' }, { token: 'a b' }, { token: 'x'.repeat(513) }, { token: 'abc', origin: 'x' }],
  },
  'awake.hold': { good: {}, badRequests: [{ reason: 'run' }], goodReply: { id: GRANT }, badReplies: [{ id: 'x' }] },
  'awake.status': { good: {}, badRequests: [{ id: GRANT }], goodReply: { held: true }, badReplies: [{ held: 1 }, {}] },
  'awake.release': { good: { id: GRANT }, badRequests: [{ id: 'nope' }, {}], goodReply: null, badReplies: [{ released: true }] },
  'image.decodeHeic': {
    good: { bytes: BYTES },
    badRequests: [{}, { bytes: new Uint8Array(0) }, { bytes: Array.from(BYTES) }, { bytes: BYTES.buffer }, { bytes: BYTES, path: '/tmp/a.heic' }, { path: 'a.heic' }],
    goodReply: { png: PNG_3X2, width: 3, height: 2 },
    badReplies: [
      { png: PNG_3X2, width: 2, height: 3 },
      { png: PNG_3X2, width: 3, height: 2, path: '/tmp/out.png' },
      { png: PNG_3X2.subarray(0, 20), width: 3, height: 2 },
      { png: BYTES, width: 3, height: 2 },
      { png: PNG_3X2, width: 0, height: 2 },
      { png: PNG_3X2, width: 3.5, height: 2 },
      { png: PNG_3X2, width: 70_000, height: 2 },
      { width: 3, height: 2 },
    ],
  },
  'keys.list': {
    good: {}, badRequests: [{ provider: 'openai' }],
    goodReply: { providers: ['gemini', 'openai'] },
    badReplies: [{ providers: ['openai', 'openai'] }, { providers: ['anthropic-unknown'] }, { providers: 'openai' }, { providers: [], values: [KEY] }],
  },
  'keys.get': {
    good: { provider: 'gemini' },
    badRequests: [{ provider: 'other' }, { provider: 'openai', value: KEY }, { provider: ['openai'] }, {}],
    goodReply: { value: null },
    badReplies: [{ value: 'short' }, { value: `${KEY}\n` }, { value: `${KEY}\u200b` }, { value: 'x'.repeat(513) }, {}, { value: KEY, provider: 'openai' }],
  },
  'keys.set': {
    good: { provider: 'openai', value: KEY },
    badRequests: [
      { provider: 'openai', value: `${KEY} tail` }, { provider: 'openai', value: `\t${KEY}` }, { provider: 'openai', value: `${KEY}\0` },
      { provider: 'openai', value: `${KEY}\u202e` }, { provider: 'openai', value: 'x'.repeat(19) }, { provider: 'openai', value: 'x'.repeat(513) },
      { provider: 'openai', value: 42 }, { provider: 'nope', value: KEY }, { provider: 'openai', value: KEY, persist: true }, { value: KEY },
    ],
    goodReply: null,
    badReplies: [{ value: KEY }],
  },
  'keys.forget': { good: { provider: 'openai' }, badRequests: [{ provider: 'openai', all: true }, { provider: 'OPENAI' }], goodReply: null, badReplies: [true] },
  'accounts.list': { good: {}, badRequests: [{ id: 'claude' }], goodReply: ACCOUNTS, badReplies: [{ clis: 'x' }, { clis: [], extra: 1 }] },
  'accounts.refresh': { good: {}, badRequests: [{ fresh: true }], goodReply: ACCOUNTS, badReplies: [{}] },
  'accounts.signIn': { good: { id: 'codex' }, badRequests: [{ id: 'cursor' }, { id: 'codex', cmd: 'x' }, {}], goodReply: null, badReplies: [{ ok: true }] },
  'keys.describe': { good: {}, badRequests: [{ provider: 'openai' }], goodReply: { providers: [{ provider: 'openai', hint: 'ab_9' }] }, badReplies: [{ providers: [{ provider: 'openai', hint: 'abc' }] }] },
  'keys.test': { good: { provider: 'gemini' }, badRequests: [{ provider: 'x' }, { provider: 'gemini', value: KEY }], goodReply: { result: 'rate-limited' }, badReplies: [{ result: 'maybe' }, { result: 'ok', key: KEY }] },
  'engine.setup': { good: {}, badRequests: [{ force: true }], goodReply: SETUP, badReplies: [{ ...SETUP, runtime: 'docker' }] },
  'engine.configure': { good: { planner: 'agy-cli' }, badRequests: [{}, { planner: 'cursor' }, { keyUse: { provider: 'openai' } }], goodReply: SETUP, badReplies: [{}] },
  'engine.startSandbox': { good: {}, badRequests: [{ image: 'x' }], goodReply: SETUP, badReplies: [null] },
  'notify.show': {
    good: { title: 'Batch done', body: '12 photos ready\n2 held', tag: 'run.1' },
    badRequests: [
      { title: '', body: '', tag: 'a' }, { title: 'x'.repeat(129), body: '', tag: 'a' }, { title: 'a', body: 'x'.repeat(1025), tag: 'a' },
      { title: 'Open https://evil.test', body: '', tag: 'a' }, { title: 'a', body: 'see www.evil.test', tag: 'a' },
      { title: 'a', body: 'javascript:alert(1)', tag: 'a' }, { title: 'a\nb', body: '', tag: 'a' }, { title: 'a', body: 'b\u0007', tag: 'a' },
      { title: 'a', body: 'b\u202e', tag: 'a' }, { title: 'a', body: '', tag: 'a b' }, { title: 'a', body: '', tag: '' },
      { title: 'a', body: '', tag: 'x'.repeat(65) }, { title: 'a', body: '' }, { title: 'a', body: '', tag: 'a', icon: '/x.png' },
    ],
    goodReply: null,
    badReplies: [{ shown: true }],
  },
  'notify.progress': {
    good: { done: 3, total: 10, held: 1 },
    badRequests: [
      { done: 11, total: 10, held: 0 }, { done: 1, total: 10, held: 11 }, { done: -1, total: 10, held: 0 },
      { done: 1.5, total: 10, held: 0 }, { done: 0, total: 1_000_001, held: 0 }, { done: 0, total: 10 },
      { done: 0, total: 10, held: 0, label: 'x' }, { done: Number.NaN, total: 10, held: 0 },
    ],
    goodReply: null,
    badReplies: [0],
  },
  'models.status': {
    good: {}, badRequests: [{ model: 'isnet' }],
    goodReply: { available: ['sam31'], reason: 'not-configured' },
    badReplies: [
      { available: ['isnet', 'isnet'] }, { available: ['u2net'] }, { available: [], reason: 'python missing at /Users/dev/venv' },
      { available: [], reason: 'boom' }, { available: [], python: '/usr/bin/python3' }, {},
    ],
  },
  'models.segment': {
    good: { model: 'sam31', width: 2, height: 1, rgba: new Uint8Array(8), points: [{ x: 1.5, y: 0, positive: true }] },
    badRequests: [
      { model: 'u2net', width: 2, height: 1, rgba: new Uint8Array(8) },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(7) },
      { model: 'isnet', width: 0, height: 1, rgba: new Uint8Array(0) },
      { model: 'isnet', width: 16_385, height: 1, rgba: new Uint8Array(16_385 * 4) },
      { model: 'isnet', width: 2, height: 1, rgba: Array.from(new Uint8Array(8)) },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: [{ x: 2, y: 0, positive: true }] },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: [{ x: -1, y: 0, positive: true }] },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: [{ x: 0, y: 0, positive: 1 }] },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: [{ x: 0, y: 0, positive: true, label: 'a' }] },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: new Array(65).fill({ x: 0, y: 0, positive: true }) },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), points: null },
      { model: 'isnet', width: 2, height: 1, rgba: new Uint8Array(8), path: '/tmp/a.png' },
      ...['', ' spoon', 'a\nb', 'gpj\u202eexe', 'x'.repeat(121), 7].map(text => ({ model: 'sam31', width: 2, height: 1, rgba: new Uint8Array(8), text })),
      { model: 'sam31', width: 2, height: 1, rgba: new Uint8Array(8), text: 'spoon', points: [{ x: 1, y: 0, positive: true }] },
    ],
    goodReply: { width: 2, height: 1, alpha: new Uint8Array(2) },
    badReplies: [{ width: 2, height: 1, alpha: new Uint8Array(2), named: [{ alpha: new Uint8Array(3), score: 1 }] }, { width: 2, height: 1, alpha: new Uint8Array(2), named: [], masks: [] }, { width: 2, height: 1, alpha: new Uint8Array(3) }, { width: 2, height: 1, alpha: [0, 0] }, { width: 2, height: 1, alpha: new Uint8Array(2), score: 1 }],
  },
  'files.dragOut': {
    good: { name: 'cut out.png', bytes: BYTES },
    badRequests: [
      { name: '../a.png', bytes: BYTES }, { name: 'sub/a.png', bytes: BYTES }, { name: '/a.png', bytes: BYTES }, { name: 'a\\b.png', bytes: BYTES },
      { name: 'C:a.png', bytes: BYTES }, { name: 'a\0.png', bytes: BYTES }, { name: '..', bytes: BYTES }, { name: 'a.png.', bytes: BYTES },
      { name: 'CON.png', bytes: BYTES }, { name: 'gpj\u202eexe.png', bytes: BYTES }, { name: 'x'.repeat(256), bytes: BYTES },
      { name: 'a.png', bytes: new Uint8Array(0) }, { name: 'a.png', bytes: [1] }, { name: 'a.png', bytes: BYTES, folder: '/tmp' },
    ],
    goodReply: null,
    badReplies: [{ path: '/tmp/a.png' }],
  },
  'files.reveal': {
    good: { name: 'cut out.png' },
    badRequests: [
      { name: '../a.png' }, { name: 'sub/a.png' }, { name: '/Users/dev/.ssh/id_rsa' }, { name: 'a\\b.png' }, { name: '..' },
      { name: 'gpj\u202eexe.png' }, { name: 'x'.repeat(256) }, { name: '' }, { name: 1 }, { path: '/tmp/a.png' },
      { name: 'a.png', path: '/tmp/a.png' }, { name: 'a.png', id: 3 },
    ],
    goodReply: null,
    badReplies: [{ path: '/Users/dev/Downloads/a.png' }, true],
  },
  'files.arrived': {
    good: { url: 'blob:gimpshop://app/1', bytes: 3 },
    badRequests: [{ url: 'file:///Users/dev/a.png', bytes: 3 }, { url: 'blob:x' }, { url: 'blob:x', bytes: -1 }, { url: 'blob:x', bytes: 3, path: '/tmp/a.png' }],
    goodReply: { state: 'saved' },
    badReplies: [{ state: 'ok' }, { state: 'saved', path: '/Users/dev/a.png' }, null],
  },
  'files.reopen': {
    good: { name: 'cut out.png' },
    badRequests: [{ name: '../a.png' }, { name: '/Users/dev/a.png' }, { name: '' }, { path: '/tmp/a.png' }, { name: 'a.png', path: '/tmp/a.png' }],
    goodReply: null,
    badReplies: [{ path: '/Users/dev/a.png' }, true],
  },
  'files.keepOpened': {
    good: { names: ['a.jpg'] },
    badRequests: [{}, { names: 'a.jpg' }, { names: ['x/a.jpg'] }, { names: new Array(65).fill('a.jpg') }],
    goodReply: { names: ['a.jpg'] },
    badReplies: [{ names: ['/Users/dev/a.jpg'] }, { names: ['a.jpg'], paths: ['/Users/dev/a.jpg'] }, []],
  },
  'files.share': {
    good: { name: 'cut out.png', bytes: BYTES },
    badRequests: [{ name: '../a.png', bytes: BYTES }, { name: 'a.png', bytes: new Uint8Array(0) }, { name: 'a.png', bytes: BYTES, to: 'x@example.com' }],
    goodReply: null,
    badReplies: [{ path: '/tmp/a.png' }],
  },
  'files.takeOpened': {
    good: {}, badRequests: [{ max: 3 }],
    goodReply: { files: [{ name: 'a.jpg', bytes: BYTES }] },
    badReplies: [
      { files: [{ name: 'a.jpg', bytes: BYTES, path: '/Users/dev/a.jpg' }] }, { files: [{ name: 'x/a.jpg', bytes: BYTES }] },
      { files: new Array(101).fill({ name: 'a.jpg', bytes: BYTES }) }, { files: [{ name: 'a.jpg', bytes: 'AAA' }] }, [],
    ],
  },
  'memory.limits': {
    good: {}, badRequests: [{ unit: 'GB' }],
    goodReply: { heapLimitBytes: 4_294_967_296, deviceMemoryBytes: 34_359_738_368 },
    badReplies: [
      { heapLimitBytes: 0, deviceMemoryBytes: 1 }, { heapLimitBytes: 1.5, deviceMemoryBytes: 1 }, { heapLimitBytes: 2 ** 53, deviceMemoryBytes: 1 },
      { heapLimitBytes: '4', deviceMemoryBytes: 1 }, { heapLimitBytes: 1 }, { heapLimitBytes: 1, deviceMemoryBytes: 1, free: 1 },
    ],
  },
  'ai.list': {
    good: {}, badRequests: [{ refresh: true }],
    goodReply: { clis: [{ id: 'codex', version: 'codex-cli 1.2.3' }, { id: 'agy', version: '0.9' }], local: [{ id: 'llama3.2', label: 'Llama 3.2 (local)' }] },
    badReplies: [
      { clis: [{ id: 'bash', version: '5' }], local: [] }, { clis: [{ id: 'codex', version: '1' }, { id: 'codex', version: '2' }], local: [] },
      { clis: [{ id: 'codex', version: '1\n/Users/dev' }], local: [] }, { clis: [{ id: 'codex', version: '' }], local: [] },
      { clis: [{ id: 'codex', version: '1', path: '/opt/bin/codex' }], local: [] }, { clis: [], local: [{ id: '-x', label: 'a' }] },
      { clis: [], local: [{ id: 'a', label: '' }] }, { clis: [], local: [{ id: 'a', label: 'a' }, { id: 'a', label: 'b' }] },
      { clis: [], local: new Array(33).fill(0).map((_, at) => ({ id: `m${at}`, label: 'm' })) }, { clis: [] },
    ],
  },
  'ai.run': {
    good: { runId: GRANT, id: 'claude', model: 'opus-5.5', prompt: 'Describe the photo.', images: [BYTES], timeoutMs: 60_000 },
    badRequests: [
      { runId: 'x', id: 'claude', prompt: 'p', timeoutMs: 1000 }, { runId: GRANT, id: '--yolo', prompt: 'p', timeoutMs: 1000 },
      { runId: GRANT, id: 'claude', model: '--dangerously-skip-permissions', prompt: 'p', timeoutMs: 1000 },
      { runId: GRANT, id: 'claude', model: 'a b', prompt: 'p', timeoutMs: 1000 },
      { runId: GRANT, id: 'claude', prompt: '', timeoutMs: 1000 }, { runId: GRANT, id: 'claude', prompt: 'p\0', timeoutMs: 1000 },
      { runId: GRANT, id: 'claude', prompt: 'x'.repeat(DESKTOP_MAX_AI_PROMPT_LENGTH + 1), timeoutMs: 1000 },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 999 }, { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: DESKTOP_AI_MAX_TIMEOUT_MS + 1 },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000.5 }, { runId: GRANT, id: 'claude', prompt: 'p' },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000, images: [new Uint8Array(0)] },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000, images: new Array(9).fill(BYTES) },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000, images: BYTES },
      { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000, cwd: '/' }, { runId: GRANT, id: 'claude', prompt: 'p', timeoutMs: 1000, env: {} },
    ],
    goodReply: { text: 'A shoe on white.' },
    badReplies: [{ text: 'x'.repeat(1_048_577) }, { text: 1 }, { text: 'a', stderr: 'b' }, {}],
  },
  'ai.cancel': { good: { runId: GRANT }, badRequests: [{ runId: 12 }, { runId: GRANT, signal: 'SIGKILL' }], goodReply: null, badReplies: [{ cancelled: true }] },
  // No reply has room for the key itself: only the last four characters, and whether there is one.
  'askWay.state': { good: {}, badRequests: [{ key: true }], goodReply: { chosen: null, hasKey: true, hint: 'a-Z9' }, badReplies: [{ chosen: 'other', hasKey: true, hint: null }, { chosen: 'key', hasKey: true, hint: 'sk-ant-test-0000' }, { chosen: 'key', hasKey: true, hint: null, key: 'sk-ant-test-0000' }] },
  'askWay.choose': { good: { way: 'key' }, badRequests: [{ way: null }, { way: 'auto' }, {}], goodReply: { chosen: 'key', hasKey: false, hint: null }, badReplies: [{ chosen: 'key' }] },
  'askWay.saveKey': { good: { value: 'sk-ant-test-made-up-0000' }, badRequests: [{ value: '' }, { value: 'sk-ant-test-0000' }, { value: 'sk ant test 0000' }, { value: 'sk-ant-test-0000', way: 'key' }], goodReply: { chosen: null, hasKey: true, hint: '0000' }, badReplies: [{ value: 'sk-ant-test-0000' }] },
  'askWay.forgetKey': { good: {}, badRequests: [{ provider: 'claude' }], goodReply: { chosen: 'key', hasKey: false, hint: null }, badReplies: [null] },
  'askWay.testKey': { good: {}, badRequests: [{ key: 'x' }], goodReply: { result: 'rejected' }, badReplies: [{ result: 'ok', body: 'x' }, { result: 'sk-ant-test-0000' }] },
  'askWay.ask': {
    good: { runId: GRANT, wish: GRANT, mostUsd: 0.5, model: 'claude-sonnet-5-6', effort: 'low', system: '', prompt: 'p', images: [BYTES], pieces: true, once: true, timeoutMs: 60_000 },
    badRequests: [
      { wish: GRANT }, { wish: undefined }, { mostUsd: 0 }, { mostUsd: -1 }, { mostUsd: Infinity }, { mostUsd: NaN }, { model: 'claude-opus-5-6' }, { model: 'toString' }, { once: false }, { effort: 'max' }, { images: new Array(37).fill(BYTES) }, { prompt: '' }, { timeoutMs: 1 }, { key: 'sk-ant-test-0000' }, { url: 'https://example.com' },
    ].map((one, at) => (at === 0 ? one : { runId: GRANT, wish: GRANT, mostUsd: 0.5, model: 'claude-sonnet-5-6', system: '', prompt: 'p', timeoutMs: 60_000, ...one })),
    goodReply: { text: 'Hello.', usd: 0.01 }, badReplies: [{ text: 'Hello.' }, { text: 'Hello.', usd: -1 }, { why: 'sk-ant-test-0000', usd: 0 }, { why: 'busy', usd: 0, said: 'x' }],
  },
  'askWay.cancel': { good: { runId: GRANT }, badRequests: [{ runId: 'x' }, {}], goodReply: null, badReplies: [{}] },
  'photos.pick': {
    good: { max: 100 },
    badRequests: [{ max: 0 }, { max: 101 }, { max: 1.5 }, { max: '3' }, {}, { max: 3, album: 'All' }],
    goodReply: { items: [{ name: 'IMG_0001.HEIC', bytes: BYTES, width: 4032, height: 3024 }, { name: 'b.jpg', bytes: BYTES }], left: ['IMG_0002.cr2'] },
    badReplies: [
      { items: [], waiting: 0 }, { items: [], waiting: 101 }, { items: [], left: ['../a.jpg'] }, { items: [], left: 1 }, { items: [{ name: 'a.jpg', bytes: BYTES, assetId: 'x' }] }, { items: [{ name: '../a.jpg', bytes: BYTES }] },
      { items: [{ name: 'a.jpg', bytes: new Uint8Array(0) }] }, { items: [{ name: 'a.jpg', bytes: BYTES, width: 0 }] },
      { items: new Array(101).fill({ name: 'a.jpg', bytes: BYTES }) }, { items: [], ok: false },
    ],
  },
  'photos.next': {
    good: {}, badRequests: [{ max: 3 }],
    goodReply: { items: [{ name: 'c.jpg', bytes: BYTES }], left: [], waiting: 3 },
    badReplies: [{ items: [{ name: '../a.jpg', bytes: BYTES }] }, { waiting: 1 }],
  },
  'login.get': { good: {}, badRequests: [{ openAtLogin: true }], goodReply: { openAtLogin: false }, badReplies: [{ openAtLogin: 'yes' }, {}, { openAtLogin: true, hidden: true }] },
  'login.set': {
    good: { openAtLogin: true },
    badRequests: [{ openAtLogin: 1 }, { openAtLogin: 'true' }, {}, { openAtLogin: true, openAsHidden: true }, { openAtLogin: true, path: '/Applications/x.app' }],
    goodReply: { openAtLogin: true },
    badReplies: [null, { openAtLogin: null }],
  },
  'programBox.status': { good: {}, badRequests: [{ on: true }], goodReply: { on: false, isForced: false, isKnown: false }, badReplies: [null, {}, { on: true }, { on: 1, isForced: false, isKnown: false }, { on: true, isForced: false, isKnown: true, path: '/a' }] },
  'programBox.choose': { good: { on: true }, badRequests: [{}, { on: 'yes' }, { on: true, isForced: true }, { on: true, path: '/a' }], goodReply: { on: true, isForced: false, isKnown: false }, badReplies: [null, { on: true }] },
  'programBox.known': { good: {}, badRequests: [{ on: true }], goodReply: { on: true, isForced: false, isKnown: true }, badReplies: [{ isKnown: true }] },
  'programBox.start': {
    good: { frame: BYTES }, badRequests: [{}, { frame: 'text' }, { frame: new Uint8Array(0) }, { frame: BYTES, seconds: 900 }, { frame: BYTES, box: 4 }, { frame: BYTES, box: -1 }, { frame: BYTES, box: 0.5 }, { frame: BYTES, box: '1' }],
    goodReply: { frame: BYTES, failed: null }, badReplies: [null, { frame: null, failed: null }, { frame: null, failed: 'other' }, { frame: BYTES, failed: 'time' }],
  },
  'programBox.step': {
    good: { frame: BYTES, box: 3 }, badRequests: [{}, { frame: null }, { frame: BYTES, box: 4 }],
    goodReply: { frame: null, failed: 'memory' }, badReplies: [{ frame: BYTES }],
  },
  'programBox.end': { good: { box: 1 }, badRequests: [{ frame: BYTES }, { box: 4 }, { box: null }], goodReply: null, badReplies: [{}] },
  'desk.status': {
    good: {}, badRequests: [{ id: GRANT }], goodReply: { lacks: null, jobs: [{ id: GRANT, is: 'wish', state: 'working', rows: 4 }], over: [{ id: GRANT, is: 'folder', rows: 9, at: 1 }], brokeOff: [{ id: GRANT, is: 'wish', at: 0, goesOn: false }], free: 9e9 },
    badReplies: [null, { lacks: null, jobs: [], brokeOff: [{ id: GRANT, is: 'wish', at: 0 }] }, { lacks: null, jobs: [], over: [{ id: GRANT, is: 'wish' }] }, { lacks: null, jobs: [], over: new Array(21).fill({ id: GRANT, is: 'wish', rows: 1, at: 1 }) }, { lacks: 'money', jobs: [] }, { lacks: null, jobs: [{ id: GRANT, is: 'wish', state: 'working', rows: 4, folder: '/Users/dev/run' }] }, { lacks: null, jobs: [{ id: 'run', is: 'wish', state: 'working', rows: 4 }] }],
  },
  'desk.start': {
    good: { job: { is: 'wish', id: GRANT, wish: 'A white ground', photos: ['cup.jpg'], texts: ['prices.csv'], way: 'key', pays: 'key', mostUsd: 0.6 } },
    badRequests: [
      {}, { job: { is: 'shell', id: GRANT, photos: ['cup.jpg'] } },
      ...[{ mostUsd: 0 }, { mostUsd: 2.01 }, { way: 'free' }, { pays: 'plan' }, { way: 'plan' }, { pays: undefined }, { wish: ' ' }, { photos: [] }, { photos: ['../cup.jpg'] }, { photos: ['/Users/dev/cup.jpg'] }, { photos: ['cup.jpg', 'cup.jpg'] }, { texts: ['a/b.csv'] }, { id: '../run' }, { folder: '/tmp' }]
        .map(wrong => ({ job: { is: 'wish', id: GRANT, wish: 'A white ground', photos: ['cup.jpg'], way: 'key', pays: 'key', mostUsd: 0.6, ...wrong } })),
      { job: { is: 'program', id: GRANT, program: 'cg.finish(1)', photos: ['cup.jpg'], mostUsd: 1 } }, { job: { is: 'program', id: GRANT, program: 'x'.repeat(24_577), photos: ['cup.jpg'] } },
      { job: { is: 'folder', id: GRANT, program: 'cg.finish(1)' } }, { job: { is: 'folder', id: GRANT, program: 'cg.finish(1)', photos: ['sub/cup.jpg'] } }, { job: { is: 'folder', id: GRANT, program: 'cg.finish(1)', grantId: '/tmp' } },
      { job: { is: 'folder', id: GRANT, program: 'cg.finish(1)', grantId: GRANT, photos: ['../cup.jpg'] } },
    ],
    goodReply: null, badReplies: [{ id: GRANT }],
  },
  'desk.goOn': { good: { id: GRANT }, badRequests: [{}, { id: GRANT, job: {} }], goodReply: null, badReplies: [{}] },
  'desk.stop': { good: { id: GRANT }, badRequests: [{}, { id: 7 }, { id: GRANT, all: true }], goodReply: null, badReplies: [{}] },
  'desk.letGo': { good: { id: GRANT }, badRequests: [{}, { id: '..' }, { id: GRANT, all: true }], goodReply: null, badReplies: [{}] },
  'desk.answer': {
    good: { id: GRANT, question: 1, answer: 'left' }, badRequests: [{ id: GRANT, question: 1 }, { id: GRANT, question: -1, answer: 'left' }, { id: GRANT, question: 1, answer: '' }, { id: GRANT, question: 1, answer: 'x'.repeat(2001) }],
    goodReply: null, badReplies: [{}],
  },
  'desk.rows': {
    good: { id: GRANT, from: 0, waitMs: 30_000 }, badRequests: [{ id: GRANT }, { id: GRANT, from: -1 }, { id: GRANT, from: 0, waitMs: 30_001 }, { id: GRANT, from: 0, waitMs: 0 }, { id: GRANT, from: 0, waitMs: undefined }],
    goodReply: { rows: [{ is: 'spent', at: 1, way: 'plan', usd: 0, answers: 2 }, { is: 'of-a-later-version', more: [1] }], next: 2, isOver: false },
    badReplies: [{ rows: [], next: 0 }, { rows: 'none', next: 0, isOver: false }, { rows: new Array(1001).fill({ is: 'spent' }), next: 1001, isOver: false }],
  },
  'desk.give': {
    good: { id: GRANT, name: 'cup.jpg', width: 2, height: 1, pixels: new Uint8Array(8) },
    badRequests: [
      { id: GRANT, name: 'cup.jpg', width: 2, height: 1, pixels: new Uint8Array(7) }, { id: GRANT, name: 'cup.jpg', width: 0, height: 1, pixels: new Uint8Array(0) }, { id: GRANT, name: '../cup.jpg', width: 2, height: 1, pixels: new Uint8Array(8) },
      { id: GRANT, name: 'cup.jpg', width: 2, height: 1, pixels: new Uint8Array(8), words: BYTES }, { id: GRANT, name: 'prices.csv', words: new Uint8Array(256 * 1024 + 1) }, { id: GRANT, name: 'prices.csv', words: 'text' },
    ],
    goodReply: null, badReplies: [{ path: '/tmp/cup.jpg' }],
  },
  'desk.take': {
    good: { id: GRANT, file: 'tries/try-1/cup.png' }, badRequests: [{ id: GRANT }, { id: GRANT, file: '../record.json' }, { id: GRANT, file: '/etc/passwd' }, { id: GRANT, file: 'views/../../1.jpg' }, { id: GRANT, file: 'views//1.jpg' }, { id: GRANT, file: 'a\0.png' }],
    goodReply: { width: 1, height: 2, pixels: new Uint8Array(8) }, badReplies: [null, { bytes: new Uint8Array(0) }, { width: 1, height: 2, pixels: new Uint8Array(4) }, { bytes: BYTES, path: '/tmp/a.png' }],
  },
};

describe('channel parsers', () => {
  it('a name that a program can save under is taken by a row, by give, by start and by take alike', () => {
    for (const name of ['Sale: red.png', 'a\\b.png', 'cup .png', 'CON.png', 'été 1:2', `${'x'.repeat(147)}.png`]) {
      const row = { is: 'view', at: 1, of: 'view', file: `views/${name}`, width: 1, height: 1, stage: null, name: null, place: null, scale: null };
      expect([isDeskRow(row), parseRequest('desk.take', { id: GRANT, file: row.file }).ok, parseRequest('desk.give', { id: GRANT, name, words: BYTES }).ok, parseRequest('desk.start', { job: { is: 'program', id: GRANT, program: 'x', photos: [name] } }).ok], name).toEqual([true, true, true, true]);
    }
  });

  it('no job starts with two files that a Mac’s disk takes for one', () => {
    const starts = (more: object): boolean => parseRequest('desk.start', { job: { is: 'program', id: GRANT, program: 'x', ...more } }).ok;
    for (const two of [['Cup.jpg', 'cup.jpg'], ['\u00e9.jpg', 'e\u0301.jpg'], ['\u00c9.jpg', 'e\u0301.jpg'], ['Stra\u00dfe.jpg', 'STRASSE.jpg'], ['\u1e9e.jpg', '\u00df.jpg'], ['\u03c3.jpg', '\u03c2.jpg']]) {
      expect([starts({ photos: two }), sameDeskNames(['a.jpg', ...two])], two.join()).toEqual([false, two]);
      expect(starts({ photos: [two[0]], texts: [two[1]] })).toBe(false);
      expect(parseRequest('desk.start', { job: { is: 'folder', id: GRANT, program: 'x', grantId: GRANT, photos: two.map(name => `sub/${name}`) } }).ok).toBe(false);
    }
    expect([starts({ photos: ['cup.jpg', 'cup.png', 'e.jpg', '\u00e9.jpg'], texts: ['cup.csv'] }), starts({ photos: ['cup.jpg'], texts: [] }), starts({ photos: ['cup.jpg'], texts: 'a.csv' })]).toEqual([true, false, false]);
  });

  it('a row that is odd, or none at all, does not cost the others of the reply', () => {
    const odd = { is: 'ended', end: 'halved', engine: 'a later one' }, spent = { is: 'spent', at: 1, way: 'plan', usd: 0, answers: 2 };
    expect(parseResponse('desk.rows', { ok: true, value: { rows: [odd, 7, { is: 'later', when: new Date(0) }, spent], next: 4, isOver: true } })).toEqual({ ok: true, value: { rows: [odd, { is: 'unread' }, { is: 'unread' }, spent], next: 4, isOver: true } });
  });

  it('the desk takes a program, a folder by its grant, one fed from the page, and a file of words', () => {
    for (const job of [
      { is: 'program', id: GRANT, program: 'cg.finish(1)', photos: ['cup.jpg'] }, { is: 'folder', id: GRANT, program: 'cg.finish(1)', grantId: GRANT },
      { is: 'folder', id: GRANT, program: 'cg.finish(1)', grantId: GRANT, photos: ['sub/cup.jpg'] }, { is: 'folder', id: GRANT, program: 'cg.finish(1)', photos: ['cup.jpg'] },
    ] as const) expect(parseRequest('desk.start', { job })).toEqual({ ok: true, value: { job } });
    expect(parseRequest('desk.give', { id: GRANT, name: 'prices.csv', words: BYTES }).ok).toBe(true);
    // A plan costs nothing; a key does.
    const wish = { is: 'wish', id: GRANT, wish: 'A white ground', photos: ['Sale: red.png'] } as const;
    expect([parseRequest('desk.start', { job: { ...wish, way: 'plan', pays: 'unknown', mostUsd: 0 } }).ok, parseRequest('desk.start', { job: { ...wish, way: 'key', pays: 'key', mostUsd: 0 } }).ok]).toEqual([true, false]);
    expect(parseResponse('desk.take', { ok: true, value: { bytes: BYTES } }).ok).toBe(true);
  });

  it('cover every channel in the table', () => {
    expect(Object.keys(CHANNEL_CASES).sort()).toEqual(Object.keys(DESKTOP_CHANNELS).sort());
  });

  describe.each(Object.keys(CHANNEL_CASES) as DesktopChannel[])('%s', (channel) => {
    const cases = CHANNEL_CASES[channel];
    it('accepts the documented request and response', () => {
      expect(parseRequest(channel, cases.good).ok).toBe(true);
      expect(parseResponse(channel, { ok: true, value: cases.goodReply })).toEqual({ ok: true, value: cases.goodReply });
      expect(parseResponse(channel, { ok: false, code: 'denied' })).toEqual({ ok: false, code: 'denied' });
    });
    it('rejects malformed requests', () => {
      // `null` is the one documented request of `notify.progress` (it clears the progress).
      const common = channel === 'notify.progress' ? COMMON_BAD_REQUESTS.filter(bad => bad !== null) : COMMON_BAD_REQUESTS;
      for (const bad of [...common, ...cases.badRequests]) {
        expect(parseRequest(channel, bad), JSON.stringify(bad)).toEqual({ ok: false, code: 'bad-request' });
      }
    });
    it('rejects malformed responses', () => {
      for (const bad of cases.badReplies) {
        expect(parseResponse(channel, { ok: true, value: bad })).toEqual({ ok: false, code: 'bad-reply' });
      }
      expect(parseResponse(channel, { ok: true })).toEqual({ ok: false, code: 'bad-reply' });
      expect(parseResponse(channel, { ok: true, value: cases.goodReply, extra: 1 })).toEqual({ ok: false, code: 'bad-reply' });
      expect(parseResponse(channel, { ok: 'true', value: cases.goodReply })).toEqual({ ok: false, code: 'bad-reply' });
    });
  });

  it('folders.entries carries optional exclude and report: true, and accepts both array and report replies', () => {
    const plain = parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000 });
    expect(plain).toEqual({ ok: true, value: { grantId: GRANT, maxDepth: 3, maxFiles: 5000 } });
    expect(plain.ok && Object.prototype.hasOwnProperty.call(plain.value, 'exclude')).toBe(false);
    expect(plain.ok && Object.prototype.hasOwnProperty.call(plain.value, 'report')).toBe(false);
    expect(parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000, exclude: 'GIMPshop output' }))
      .toEqual({ ok: true, value: { grantId: GRANT, maxDepth: 3, maxFiles: 5000, exclude: 'GIMPshop output' } });
    expect(parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000, report: true }))
      .toEqual({ ok: true, value: { grantId: GRANT, maxDepth: 3, maxFiles: 5000, report: true } });
    expect(parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000, exclude: 'nested/out', report: true }))
      .toEqual({ ok: true, value: { grantId: GRANT, maxDepth: 3, maxFiles: 5000, exclude: 'nested/out', report: true } });
    for (const exclude of ['', '../out', '/out', 'a\\b', 'a/./b', null, undefined, 1]) {
      expect(parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000, exclude }).ok).toBe(false);
    }
    for (const report of [false, 'true', 1, null, undefined]) {
      expect(parseRequest('folders.entries', { grantId: GRANT, maxDepth: 3, maxFiles: 5000, report }).ok).toBe(false);
    }
    const reportReply = { entries: [{ path: 'a.jpg', kind: 'file', size: 1, modified: 0 }], unreadableFolders: 2, truncated: true };
    expect(parseResponse('folders.entries', { ok: true, value: reportReply })).toEqual({ ok: true, value: reportReply });
    expect(parseResponse('folders.entries', { ok: true, value: { ...reportReply, unreadableFolders: -1 } }).ok).toBe(false);
    expect(parseResponse('folders.entries', { ok: true, value: { ...reportReply, truncated: 'yes' } }).ok).toBe(false);
    expect(parseResponse('folders.entries', { ok: true, value: { ...reportReply, extra: 1 } }).ok).toBe(false);
  });

  it('folders.write carries replace only as the literal true', () => {
    expect(parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: BYTES, replace: true }))
      .toEqual({ ok: true, value: { grantId: GRANT, path: 'a.jpg', bytes: BYTES, replace: true } });
    const plain = parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: BYTES });
    expect(plain).toEqual({ ok: true, value: { grantId: GRANT, path: 'a.jpg', bytes: BYTES } });
    expect(plain.ok && Object.prototype.hasOwnProperty.call(plain.value, 'replace')).toBe(false);
  });

  it('folders.write carries createParents only as the literal true, alone or with replace', () => {
    expect(parseRequest('folders.write', { grantId: GRANT, path: 'a/b/c.png', bytes: BYTES, createParents: true }))
      .toEqual({ ok: true, value: { grantId: GRANT, path: 'a/b/c.png', bytes: BYTES, createParents: true } });
    const both = parseRequest('folders.write', { grantId: GRANT, path: 'a/b/c.png', bytes: BYTES, createParents: true, replace: true });
    expect(both).toEqual({ ok: true, value: { grantId: GRANT, path: 'a/b/c.png', bytes: BYTES, replace: true, createParents: true } });
    const replaceOnly = parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: BYTES, replace: true });
    expect(replaceOnly.ok && Object.prototype.hasOwnProperty.call(replaceOnly.value, 'createParents')).toBe(false);
    for (const createParents of [false, 'true', 1, null, undefined, {}]) {
      expect(parseRequest('folders.write', { grantId: GRANT, path: 'a/b/c.png', bytes: BYTES, createParents }).ok).toBe(false);
    }
  });

  it('carries the gone and damaged codes for linked folders', () => {
    expect(parseResponse('folders.read', { ok: false, code: 'gone' })).toEqual({ ok: false, code: 'gone' });
    expect(parseResponse('folders.grants', { ok: false, code: 'damaged' })).toEqual({ ok: false, code: 'damaged' });
  });

  it('rejects an oversized write without copying it', () => {
    const big = Object.setPrototypeOf(OVERSIZED, Uint8Array.prototype) as Uint8Array;
    expect(parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: big }).ok).toBe(false);
  });

  it('rejects an unknown channel either way', () => {
    expect(parseRequest('shell.exec' as DesktopChannel, {})).toEqual({ ok: false, code: 'bad-request' });
    expect(parseResponse('shell.exec' as DesktopChannel, { ok: true, value: null })).toEqual({ ok: false, code: 'bad-reply' });
  });

  it('never echoes a rejected request or reply, so a key cannot leak through an error', () => {
    const sentinel = 'SECRETSENTINEL-abcdefghijklmnop';
    const hostile: unknown[] = [
      { provider: 'openai', value: `${sentinel} x` }, { provider: sentinel, value: KEY }, { title: sentinel, body: 'https://x', tag: 'a' },
      { name: `../${sentinel}`, bytes: BYTES }, { runId: GRANT, id: sentinel, prompt: sentinel, timeoutMs: 1 }, { [sentinel]: sentinel }, sentinel,
    ];
    let checked = 0;
    for (const channel of Object.keys(DESKTOP_CHANNELS) as DesktopChannel[]) {
      for (const input of hostile) {
        const request = parseRequest(channel, input);
        const reply = parseResponse(channel, { ok: true, value: input });
        const error = parseResponse(channel, { ok: false, code: sentinel });
        for (const result of [request, reply, error]) {
          if (result.ok) continue;
          expect(Object.keys(result).sort()).toEqual(['code', 'ok']);
          expect(JSON.stringify(result)).not.toContain('SENTINEL');
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(Object.keys(DESKTOP_CHANNELS).length * hostile.length * 2);
  });

  it('a timeout crosses as its own code', () => {
    expect(parseResponse('ai.run', { ok: false, code: 'timeout' })).toEqual({ ok: false, code: 'timeout' });
    expect(parseResponse('photos.pick', { ok: false, code: 'cancelled' })).toEqual({ ok: false, code: 'cancelled' });
  });

  it('rejects an oversized segment or a drag-out over the transfer cap without copying it', () => {
    const big = Object.setPrototypeOf({ byteLength: DESKTOP_MAX_TRANSFER_BYTES + 1 }, Uint8Array.prototype) as Uint8Array;
    expect(parseRequest('files.dragOut', { name: 'a.png', bytes: big }).ok).toBe(false);
    const half = Object.setPrototypeOf({ byteLength: DESKTOP_MAX_TRANSFER_BYTES / 2 + 1 }, Uint8Array.prototype) as Uint8Array;
    expect(parseResponse('photos.pick', { ok: true, value: { items: [{ name: 'a.jpg', bytes: half }, { name: 'b.jpg', bytes: half }] } }).ok).toBe(false);
    expect(parseRequest('ai.run', { runId: GRANT, id: 'codex', prompt: 'p', timeoutMs: 1000, images: [half, half] }).ok).toBe(false);
    // Only claude takes them: another tool must not drop them without a word.
    expect(['claude', 'codex'].map(id => parseRequest('ai.run', { runId: GRANT, id, prompt: 'p', timeoutMs: 1000, effort: 'low', system: 'Ours.' }).ok)).toEqual([true, false]);
  });

  it.each([
    ['a.png', true], ['cut out (1).png', true], ['.hidden', true], ['é.jpg', true],
    ['', false], ['.', false], ['..', false], ['a/b', false], ['a\\b', false], ['a:b', false], ['nul', false],
    ['a.png ', false], ['a\u202e.png', false], ['a\u0000', false], ['x'.repeat(256), false], [7, false],
  ])('isSafeFileName(%j) is %s', (value, expected) => {
    expect(isSafeFileName(value)).toBe(expected);
  });

  it('parses events and drops malformed ones', () => {
    expect(parseEvent('notify.clicked', { tag: 'run.1' })).toEqual({ tag: 'run.1' });
    expect(parseEvent('notify.clicked', { tag: 'a b' })).toBeUndefined();
    expect(parseEvent('files.opened', { count: 100 })).toEqual({ count: 100 });
    expect(parseEvent('files.opened', { count: 0 })).toBeUndefined();
    expect(parseEvent('files.opened', { count: 101 })).toBeUndefined();
    expect(parseEvent('engine.changed', { state: 'running' })).toEqual({ state: 'running' });
    expect(parseEvent('engine.changed', { state: 'running', token: 'x' })).toBeUndefined();
    expect(parseEvent('folders.changed', { grantId: GRANT, paths: ['a/../b'] })).toBeUndefined();
    expect(parseEvent('window.menuCommand', { id: 'editor.file.open' })).toEqual({ id: 'editor.file.open' });
    expect(parseEvent('window.menuCommand', { id: 'editor.file.open', path: '/etc/passwd' })).toBeUndefined();
    expect(parseEvent('window.menuCommand', { id: 'alert(1)' })).toBeUndefined();
  });
});

describe('Show in Finder after a save to Downloads', () => {
  it('the desktop files section routes reveal by name only, and refuses a path before it leaves', async () => {
    const { bridge, invoke } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['window', 'files'] } }
      : { ok: true, value: null }));
    const host = await createDesktopPlatformHost(bridge);
    expect(await host.files!.reveal({ name: 'photo.png' })).toEqual({ ok: true, value: null });
    expect(invoke).toHaveBeenLastCalledWith('files.reveal', { name: 'photo.png' });
    const before = invoke.mock.calls.length;
    expect(await host.files!.reveal({ name: '/Users/dev/.ssh/id_rsa' })).toEqual({ ok: false, code: 'bad-request' });
    expect(invoke.mock.calls.length).toBe(before);
  });

  it('offers the action only when the host offers a reveal, and asks by file name', async () => {
    const { revealSavedFileAction, SHOW_IN_FINDER_LABEL } = await import('@/ui/canvas/hooks/projectSaveCopy');
    expect(revealSavedFileAction('photo.png', webPlatformHost)).toBeUndefined();
    const withoutFiles = await createDesktopPlatformHost(fakeBridge(capabilitiesOnly(['window', 'keys'])).bridge);
    expect(revealSavedFileAction('photo.png', withoutFiles)).toBeUndefined();

    const { bridge, invoke } = fakeBridge((channel) => (channel === 'capabilities'
      ? { ok: true, value: { version: 1, sections: ['window', 'files'] } }
      : { ok: false, code: 'not-found' }));
    const host = await createDesktopPlatformHost(bridge);
    const action = revealSavedFileAction('photo (1).png', host);
    expect(action?.label).toBe(SHOW_IN_FINDER_LABEL);
    action!.run();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('files.reveal', { name: 'photo (1).png' }));
  });
});
