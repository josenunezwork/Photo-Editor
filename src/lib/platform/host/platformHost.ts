// The platform seam: the only place, with desktopPlatformHost.ts, that knows whether the editor runs
// in a browser or in a desktop shell. Feature code asks `getPlatformHost()` for a capability
// (`host.folders`, `host.engine`, `host.background`, `host.image`) and never for a platform name.
//
// Boot bytes: the contract is imported for types only. Its parsers reach the app only inside the
// lazy desktop chunk, which loads only when a desktop bridge of the right version is present.

import type {
  DESKTOP_BRIDGE_GLOBAL,
  DESKTOP_BRIDGE_VERSION,
  DesktopBridge,
  DesktopChannel,
  DesktopEngineStatus,
  DesktopEventTable,
  DesktopReply,
  DesktopRequest,
  DesktopResponse,
} from './desktopBridgeContract';

// Pinned to the contract's literals at compile time without importing its runtime.
const BRIDGE_GLOBAL: typeof DESKTOP_BRIDGE_GLOBAL = 'gimpshopDesktop';
const BRIDGE_VERSION: typeof DESKTOP_BRIDGE_VERSION = 1;

type Call<C extends DesktopChannel> = (request: DesktopRequest<C>) => Promise<DesktopReply<DesktopResponse<C>>>;
type Unsubscribe = () => void;

export interface PlatformWindowSection {
  /** Brings the editor window forward; never throws. */
  focus(): void;
}

/** Keeps a run going while the app is in the background. */
export interface PlatformBackgroundSection {
  readonly hold: Call<'awake.hold'>;
  readonly release: Call<'awake.release'>;
}

/** Folders the person picked in a native dialog, addressed by grant id and relative path only. */
export interface PlatformFoldersSection {
  readonly pick: Call<'folders.pick'>;
  readonly grants: Call<'folders.grants'>;
  readonly entries: Call<'folders.entries'>;
  readonly read: Call<'folders.read'>;
  readonly write: Call<'folders.write'>;
  readonly reveal: Call<'folders.reveal'>;
  readonly watch: Call<'folders.watch'>;
  readonly unwatch: Call<'folders.unwatch'>;
  readonly forget: Call<'folders.forget'>;
  onChanged(listener: (change: DesktopEventTable['folders.changed']) => void): Unsubscribe;
}

/** The local image engine, supervised by the shell. `start` and `stop` answer a person's click only. */
export interface PlatformEngineSection {
  readonly status: Call<'engine.status'>;
  readonly start: Call<'engine.start'>;
  readonly stop: Call<'engine.stop'>;
  readonly pairing: Call<'engine.pairing'>;
  onChanged(listener: (status: DesktopEngineStatus) => void): Unsubscribe;
}

/**
 * The operating system's own image decoders. `decodeHeic` answers an sRGB PNG with the orientation
 * applied; any `{ ok: false }` means "decode it yourself" (the web path), never a refusal of the photo.
 */
export interface PlatformImageSection {
  readonly decodeHeic: Call<'image.decodeHeic'>;
}

export interface PlatformHost {
  readonly window: PlatformWindowSection;
  readonly background: PlatformBackgroundSection | null;
  readonly folders: PlatformFoldersSection | null;
  readonly engine: PlatformEngineSection | null;
  readonly image: PlatformImageSection | null;
}

export const webPlatformHost = Object.freeze({
  window: Object.freeze({
    focus: () => { try { window.focus(); } catch { /* A browser may refuse focus; the caller carries on. */ } },
  }),
  background: null,
  folders: null,
  engine: null,
  image: null,
}) satisfies PlatformHost;

let current: PlatformHost = webPlatformHost;

export function getPlatformHost(): PlatformHost {
  return current;
}

export function installPlatformHost(host: PlatformHost): void {
  current = host;
}

export type DesktopHostLoader = () => Promise<{ createDesktopPlatformHost(bridge: DesktopBridge): Promise<PlatformHost> }>;

const loadDesktopHost: DesktopHostLoader = () => import('./desktopPlatformHost');

/** The bridge when one of the expected version and shape is present; otherwise null. Never throws. */
export function readDesktopBridge(scope: object = globalThis): DesktopBridge | null {
  try {
    const candidate = (scope as Record<string, unknown>)[BRIDGE_GLOBAL];
    if (typeof candidate !== 'object' || candidate === null) return null;
    const bridge = candidate as Partial<Record<keyof DesktopBridge, unknown>>;
    if (bridge.version !== BRIDGE_VERSION) return null;
    if (typeof bridge.invoke !== 'function' || typeof bridge.on !== 'function') return null;
    return candidate as DesktopBridge;
  } catch {
    return null;
  }
}

/**
 * Installs the platform host, then calls `mount` exactly once. Without a desktop bridge (every
 * browser) `mount` runs synchronously, before this returns, and nothing is loaded. With one, the
 * desktop host loads and reports its sections first; any failure falls back to the web host and
 * still mounts.
 */
export function bootPlatformHost(
  mount: () => void,
  options: { readonly scope?: object; readonly load?: DesktopHostLoader } = {},
): Promise<void> | undefined {
  const bridge = readDesktopBridge(options.scope);
  if (bridge === null) {
    installPlatformHost(webPlatformHost);
    mount();
    return undefined;
  }
  const load = options.load ?? loadDesktopHost;
  return (async () => {
    try {
      const { createDesktopPlatformHost } = await load();
      installPlatformHost(await createDesktopPlatformHost(bridge));
    } catch {
      installPlatformHost(webPlatformHost);
    }
    mount();
  })();
}
