import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESKTOP_BRIDGE_GLOBAL,
  DESKTOP_BRIDGE_VERSION,
  DESKTOP_CHANNELS,
  DESKTOP_MAX_FILES,
  DESKTOP_MAX_PATH_LENGTH,
  DESKTOP_MAX_TRANSFER_BYTES,
  isGrantId,
  isSafeRelativePath,
  parseEvent,
  parseRequest,
  parseResponse,
  type DesktopBridge,
  type DesktopChannel,
} from './desktopBridgeContract';
import { callDesktop, createDesktopPlatformHost } from './desktopPlatformHost';
import { bootPlatformHost, getPlatformHost, installPlatformHost, readDesktopBridge, webPlatformHost } from './platformHost';

const GRANT = '0123456789abcdef0123456789abcdef';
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
    expect(getPlatformHost()).toBe(webPlatformHost);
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
};

describe('channel parsers', () => {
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
      for (const bad of [...COMMON_BAD_REQUESTS, ...cases.badRequests]) {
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

  it('folders.write carries replace only as the literal true', () => {
    expect(parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: BYTES, replace: true }))
      .toEqual({ ok: true, value: { grantId: GRANT, path: 'a.jpg', bytes: BYTES, replace: true } });
    const plain = parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: BYTES });
    expect(plain).toEqual({ ok: true, value: { grantId: GRANT, path: 'a.jpg', bytes: BYTES } });
    expect(plain.ok && Object.prototype.hasOwnProperty.call(plain.value, 'replace')).toBe(false);
  });

  it('carries the gone code for a grant whose folder vanished', () => {
    expect(parseResponse('folders.read', { ok: false, code: 'gone' })).toEqual({ ok: false, code: 'gone' });
  });

  it('rejects an oversized write without copying it', () => {
    const big = Object.setPrototypeOf(OVERSIZED, Uint8Array.prototype) as Uint8Array;
    expect(parseRequest('folders.write', { grantId: GRANT, path: 'a.jpg', bytes: big }).ok).toBe(false);
  });

  it('rejects an unknown channel either way', () => {
    expect(parseRequest('shell.exec' as DesktopChannel, {})).toEqual({ ok: false, code: 'bad-request' });
    expect(parseResponse('shell.exec' as DesktopChannel, { ok: true, value: null })).toEqual({ ok: false, code: 'bad-reply' });
  });

  it('parses events and drops malformed ones', () => {
    expect(parseEvent('engine.changed', { state: 'running' })).toEqual({ state: 'running' });
    expect(parseEvent('engine.changed', { state: 'running', token: 'x' })).toBeUndefined();
    expect(parseEvent('folders.changed', { grantId: GRANT, paths: ['a/../b'] })).toBeUndefined();
  });
});
