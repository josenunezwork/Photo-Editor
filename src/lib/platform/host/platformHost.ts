// The platform seam: the only place, with desktopPlatformHost.ts, that knows whether the editor runs
// in a browser or in a desktop shell. Feature code asks `getPlatformHost()` for a capability
// (`host.folders`, `host.engine`, `host.background`, `host.image`, `host.keys`, ...) and never for a
// platform name. Every section but `window` is null on the web and on a shell that does not report it.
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
  /**
   * Only where the system has a menu bar of its own: shows one menu's rows there, and hears which row a person chose. A key
   * the system keeps for itself is left off its row. `editing` tells the Edit menu whether a text field has the keyboard.
   */
  readonly systemMenu?: {
    readonly show: Call<'window.menu'>;
    readonly editing: Call<'window.editing'>;
    onCommand(listener: (chosen: DesktopEventTable['window.menuCommand']) => void): Unsubscribe;
  };
}

/** Keeps a run going while the app is in the background. */
export interface PlatformBackgroundSection {
  readonly hold: Call<'awake.hold'>;
  readonly release: Call<'awake.release'>;
  /** Whether any window of the app holds a run open now. */
  readonly status?: Call<'awake.status'>;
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

/** What a restart for a changed choice came to. Only after `restarted` is the choice in use. After `busy` (work is open) and
 * `next-start` (nobody could say) nothing was stopped. */
export type EngineRestartOutcome = 'restarted' | 'busy' | 'next-start' | 'failed';
/** Restarts the running engine for a person's click and connects this window to it again; only if the engine says nothing is open. */
export type EngineWindowRestart = (click: { readonly type: string }) => Promise<EngineRestartOutcome>;

/** The local image engine, supervised by the shell. `start` and `stop` answer a person's click only. */
export interface PlatformEngineSection {
  readonly status: Call<'engine.status'>;
  readonly start: Call<'engine.start'>;
  readonly stop: Call<'engine.stop'>;
  readonly pairing: Call<'engine.pairing'>;
  readonly setup: Call<'engine.setup'>;
  /** Planner choice and the per-provider key switch; a person's click only. */
  readonly configure: Call<'engine.configure'>;
  readonly startSandbox: Call<'engine.startSandbox'>;
  /**
   * Filled by Ask once it loads, since only Ask can ask the engine whether it is idle and connect this window again. Null means
   * nobody can say, so nothing may restart the engine. Page-only: nothing here crosses the bridge.
   */
  readonly windowRestart?: { current: EngineWindowRestart | null };
  onChanged(listener: (status: DesktopEngineStatus) => void): Unsubscribe;
}

/**
 * The operating system's own image decoders. `decodeHeic` answers an sRGB PNG with the orientation
 * applied; any `{ ok: false }` means "decode it yourself" (the web path), never a refusal of the photo.
 */
export interface PlatformImageSection {
  readonly decodeHeic: Call<'image.decodeHeic'>;
}

/** Provider keys held by the operating system's keychain instead of the page's storage. */
export interface PlatformKeysSection {
  /** Last four characters per stored key, never the key. */
  readonly describe: Call<'keys.describe'>;
  /** A $0 check of the stored key; a person's click only. */
  readonly test: Call<'keys.test'>;
  readonly list: Call<'keys.list'>;
  readonly get: Call<'keys.get'>;
  readonly set: Call<'keys.set'>;
  readonly forget: Call<'keys.forget'>;
}

/** System notifications, and run progress on the Dock badge and a menu-bar item. */
export interface PlatformNotifySection {
  readonly show: Call<'notify.show'>;
  /** `null` clears the badge and the menu-bar item. */
  readonly progress: Call<'notify.progress'>;
  onClicked(listener: (click: DesktopEventTable['notify.clicked']) => void): Unsubscribe;
}

/** Native segmentation models; any `{ ok: false }` means "use the web path". A person's editor action only. */
export interface PlatformModelsSection {
  readonly status: Call<'models.status'>;
  readonly segment: Call<'models.segment'>;
}

/** Files opened with the app from the system, and dragging a file out of the app (a person's drag only). */
export interface PlatformFilesSection {
  readonly dragOut: Call<'files.dragOut'>;
  readonly takeOpened: Call<'files.takeOpened'>;
  /** Shows in Finder a file this session saved to Downloads or opened from Finder, by file name; anything else is `not-found`. */
  readonly reveal: Call<'files.reveal'>;
  /** Whether a download just asked for lies whole in Downloads. Use `saveToDownloads`, which asks this. */
  readonly arrived: Call<'files.arrived'>;
  /** Opens again, by name, a file once opened from Finder; it arrives as any opened file does. */
  readonly reopen: Call<'files.reopen'>;
  /** Tells the shell which names Recents lists; it forgets the others and answers which it can open again. */
  readonly keepOpened: Call<'files.keepOpened'>;
  /** The system's Share menu for a finished picture (a person's choice only). */
  readonly share: Call<'files.share'>;
  onOpened(listener: (opened: DesktopEventTable['files.opened']) => void): Unsubscribe;
}

/** The new Ask's setting, and its closed box for a program on one file at a time (programBoxRun.ts); only in the Mac app. `choose` answers a person's click only. */
export interface PlatformProgramBoxSection {
  readonly status: Call<'programBox.status'>;
  readonly choose: Call<'programBox.choose'>;
  readonly known: Call<'programBox.known'>;
  readonly start: Call<'programBox.start'>;
  readonly step: Call<'programBox.step'>;
  readonly end: Call<'programBox.end'>;
}

/**
 * The Python desk: a job by an id that the page mints, its pictures handed in before it starts, and its rows read from wherever the page got to.
 * `start`, `goOn` and `answer` answer a person's click only.
 */
export interface PlatformDeskSection {
  readonly status: Call<'desk.status'>;
  readonly start: Call<'desk.start'>;
  readonly goOn: Call<'desk.goOn'>;
  readonly stop: Call<'desk.stop'>;
  readonly letGo: Call<'desk.letGo'>;
  readonly answer: Call<'desk.answer'>;
  readonly rows: Call<'desk.rows'>;
  readonly give: Call<'desk.give'>;
  readonly take: Call<'desk.take'>;
}

/** The real memory limits, where the browser signals are capped. */
export interface PlatformMemorySection {
  readonly limits: Call<'memory.limits'>;
}

/** The person's installed AI command-line tools and local models. `run` and `cancel` answer an Ask turn only. */
export interface PlatformAiSection {
  readonly list: Call<'ai.list'>;
  readonly run: Call<'ai.run'>;
  readonly cancel: Call<'ai.cancel'>;
  /** Pieces of the answers of runs that asked for them; missing where nothing hands them on. */
  onWrote?(listener: (piece: DesktopEventTable['ai.wrote']) => void): Unsubscribe;
}

/** How Ask reaches Claude, by plan or by the person's own key, which stays in the shell; only in the Mac app. */
export interface PlatformAskWaySection {
  readonly state: Call<'askWay.state'>;
  readonly choose: Call<'askWay.choose'>;
  readonly saveKey: Call<'askWay.saveKey'>;
  readonly forgetKey: Call<'askWay.forgetKey'>;
  readonly testKey: Call<'askWay.testKey'>;
  readonly ask: Call<'askWay.ask'>;
  readonly cancel: Call<'askWay.cancel'>;
  onWrote(listener: (piece: DesktopEventTable['askWay.wrote']) => void): Unsubscribe;
}

/** The system Photos picker; a person's click only. */
export interface PlatformPhotosSection {
  readonly pick: Call<'photos.pick'>;
  /** The rest of the last pick, while its reply says `waiting`. */
  readonly next: Call<'photos.next'>;
}

/** Opening the app at login; `set` answers a person's click only. */
export interface PlatformLoginSection {
  readonly get: Call<'login.get'>;
  readonly set: Call<'login.set'>;
}

/** The person's AI command-line tools' sign-in state. `signIn` opens the CLI's own login and answers a person's click only. */
export interface PlatformAccountsSection {
  readonly list: Call<'accounts.list'>;
  readonly refresh: Call<'accounts.refresh'>;
  readonly signIn: Call<'accounts.signIn'>;
  onChanged(listener: (list: DesktopEventTable['accounts.changed']) => void): Unsubscribe;
}

export interface PlatformHost {
  readonly window: PlatformWindowSection;
  readonly background: PlatformBackgroundSection | null;
  readonly folders: PlatformFoldersSection | null;
  readonly engine: PlatformEngineSection | null;
  readonly image: PlatformImageSection | null;
  readonly keys: PlatformKeysSection | null;
  readonly notify: PlatformNotifySection | null;
  readonly models: PlatformModelsSection | null;
  readonly files: PlatformFilesSection | null;
  readonly memory: PlatformMemorySection | null;
  readonly ai: PlatformAiSection | null;
  readonly photos: PlatformPhotosSection | null;
  readonly login: PlatformLoginSection | null;
  readonly accounts: PlatformAccountsSection | null;
  readonly programBox: PlatformProgramBoxSection | null;
  readonly askWay: PlatformAskWaySection | null;
  readonly desk: PlatformDeskSection | null;
}

export const webPlatformHost = Object.freeze({
  window: Object.freeze({
    focus: () => { try { window.focus(); } catch { /* A browser may refuse focus; the caller carries on. */ } },
  }),
  background: null,
  folders: null,
  engine: null,
  image: null,
  keys: null,
  notify: null,
  models: null,
  files: null,
  memory: null,
  ai: null,
  photos: null,
  login: null,
  accounts: null,
  programBox: null,
  askWay: null,
  desk: null,
}) satisfies PlatformHost;

let current: PlatformHost = webPlatformHost;

export function getPlatformHost(): PlatformHost {
  return current;
}

/** Whether the host itself keeps what the page stores after the window closes. A browser may not: it has to promise it. */
export const hostKeepsStorage = (): boolean => current !== webPlatformHost;

export function installPlatformHost(host: PlatformHost): void {
  current = host;
}

export type DesktopHostLoader = () => Promise<{ createDesktopPlatformHost(bridge: DesktopBridge): Promise<PlatformHost> }>;

const loadDesktopHost: DesktopHostLoader = () => import('./desktopPlatformHost');

/** Asks an installed desktop host for its RAM once, so working-memory budgets see it from the first document. */
export type HostMemoryPrimer = (host: PlatformHost) => Promise<unknown>;

// Dynamic: deviceMemoryBudget imports this module, so a static import would be a cycle.
const primeHostMemory: HostMemoryPrimer = (host) =>
  import('@/lib/platform/deviceMemoryBudget').then(({ primeDeviceMemoryFromHost }) => primeDeviceMemoryFromHost(host));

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
 * still mounts. A desktop host with a `memory` section is asked for its RAM right after it
 * installs (fire-and-forget), so the first document's edit admission and Undo budget see it.
 */
export function bootPlatformHost(
  mount: () => void,
  options: { readonly scope?: object; readonly load?: DesktopHostLoader; readonly primeMemory?: HostMemoryPrimer } = {},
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
      const host = await createDesktopPlatformHost(bridge);
      installPlatformHost(host);
      // Fire-and-forget: mount never waits on it, and a failure leaves the web values in place.
      if (host.memory !== null) {
        try {
          void (options.primeMemory ?? primeHostMemory)(host).catch(() => undefined);
        } catch {
          // A throwing primer is ignored the same way.
        }
      }
    } catch {
      installPlatformHost(webPlatformHost);
    }
    mount();
  })();
}
