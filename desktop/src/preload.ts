// The preload: runs sandboxed in the app window's main frame only, bundled to one CommonJS file
// whose only runtime import is `electron`. It exposes one frozen `gimpshopDesktop` object shaped as
// the contract's `DesktopBridge`: `version`, `invoke(channel, request)` for contract channels only,
// and `on(event, listener)` for the two contract events, returning an unsubscribe. It never exposes
// `ipcRenderer`, an IPC event object, or a way to name a channel outside the contract.

import { contextBridge, ipcRenderer } from 'electron';

import {
  DESKTOP_BRIDGE_GLOBAL,
  DESKTOP_BRIDGE_VERSION,
  DESKTOP_CHANNELS,
  DESKTOP_EVENTS,
  type DesktopBridge,
} from '../../src/lib/platform/host/desktopBridgeContract';
import { watchWindowLook, WINDOW_LOOK_CHANNEL } from './windowChrome';

export interface IpcRendererLike {
  invoke(channel: string, payload: unknown): Promise<unknown>;
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
  removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
}

const has = (table: object, key: unknown) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);

/** Builds the frozen bridge over an injected ipcRenderer (the tests pass a fake). */
export function createBridge(ipc: IpcRendererLike): DesktopBridge {
  const bridge: DesktopBridge = {
    version: DESKTOP_BRIDGE_VERSION,
    invoke: async (channel, request) => {
      if (!has(DESKTOP_CHANNELS, channel)) return { ok: false, code: 'bad-request' };
      try {
        return await ipc.invoke(channel, request);
      } catch {
        // An IPC rejection carries Electron's message text; the page gets the code only.
        return { ok: false, code: 'unavailable' };
      }
    },
    on: (event, listener) => {
      if (!has(DESKTOP_EVENTS, event) || typeof listener !== 'function') return () => undefined;
      const forward = (_event: unknown, payload: unknown) => { listener(payload); };
      ipc.on(event, forward);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        ipc.removeListener(event, forward);
      };
    },
  };
  return Object.freeze(bridge);
}

// The tests mock `electron`, so this line exposes the bridge to a spy there.
contextBridge.exposeInMainWorld(DESKTOP_BRIDGE_GLOBAL, createBridge(ipcRenderer));

if (typeof document !== 'undefined') watchWindowLook(document, look => { ipcRenderer.send(WINDOW_LOOK_CHANNEL, look); });
