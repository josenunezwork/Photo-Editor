/**
 * Installs the test-only driver on `window` (contract: `driverApi.ts`).
 *
 * Loaded only through the guarded dynamic import in `main.tsx`, whose condition a
 * default production build folds to `false`, so this chunk and every part are absent
 * from that build. The standing proof is a grep of a default production build for
 * `__gimpshopDriver` (a `window` property, so no minifier renames it), backed by the
 * privacy and hosted dist inspectors, which fail on that string.
 *
 * Install order: core keys, then every `./parts/*.part.ts` module (eager inside this
 * lazily loaded chunk), refusing a part that redefines a core key or another part's
 * key; freeze; set `window.__gimpshopDriver`; write `data-gimpshop-driver="ready"` on
 * the document root last, so a tool that sees the marker always finds the object.
 */
import { isPlainRecord } from '@/lib/automation/guards';
import { hostedAccessConfig } from '@/lib/hosted/config';

import {
  DRIVER_CORE_KEYS,
  DRIVER_GLOBAL,
  DRIVER_READY_ATTRIBUTE,
  DRIVER_VERSION,
  type DriverBuild,
  type DriverContext,
  type DriverError,
  type DriverPart,
  type GimpshopDriver,
  type ReadyReport,
} from './driverApi';

/** The automation bridge's root marker (`AUTOMATION_READY_ATTRIBUTE`); read, never written. */
const AUTOMATION_READY_ATTRIBUTE = 'data-gimpshop-automation';
const MAX_ERRORS = 200;
const STACK_LINES = 6;
const DEFAULT_READY_TIMEOUT_MS = 15_000;
const READY_POLL_MS = 50;

type PartModule = { readonly default?: DriverPart };

export interface InstallDriverOptions {
  /** Whether this build may carry the driver. Default: a development server or `VITE_GIMPSHOP_DRIVER=true`. */
  readonly gate?: () => boolean;
  /** Whether hosted access is enabled. Default: the build's hosted access config. */
  readonly hosted?: () => boolean;
  /** Part modules by path. Default: every `./parts/*.part.ts`. */
  readonly parts?: Readonly<Record<string, PartModule>>;
  readonly window?: Window;
}

function defaultGate(): boolean {
  return import.meta.env.DEV || import.meta.env.VITE_GIMPSHOP_DRIVER === 'true';
}

function defaultParts(): Readonly<Record<string, PartModule>> {
  return import.meta.glob<PartModule>('./parts/*.part.ts', { eager: true });
}

function buildInfo(): DriverBuild {
  const sha = typeof __BUILD_SHA__ === 'string' && __BUILD_SHA__.trim() !== '' ? __BUILD_SHA__ : null;
  return Object.freeze({
    mode: import.meta.env.DEV ? 'dev' : 'driver-build',
    agentic: String(import.meta.env.VITE_AGENTIC_BUILD ?? '').trim().toLowerCase() === 'true',
    sha,
  });
}

function stackHead(stack: unknown): string | null {
  if (typeof stack !== 'string' || stack.trim() === '') return null;
  return stack.split('\n').slice(0, STACK_LINES).join('\n');
}

function describeReason(reason: unknown): { message: string; stack: string | null } {
  if (reason instanceof Error) return { message: reason.message || reason.name, stack: stackHead(reason.stack) };
  if (typeof reason === 'string') return { message: reason, stack: null };
  try {
    return { message: JSON.stringify(reason) ?? String(reason), stack: null };
  } catch {
    return { message: String(reason), stack: null };
  }
}

function errorRing(win: Window): () => readonly DriverError[] {
  const entries: DriverError[] = [];
  const push = (entry: DriverError) => {
    if (entries.length < MAX_ERRORS) entries.push(Object.freeze(entry));
  };
  win.addEventListener('error', (event: ErrorEvent) => {
    const error: unknown = event.error;
    push({
      kind: 'error',
      message: event.message || (error instanceof Error ? error.message : 'Unknown error'),
      stack: error instanceof Error ? stackHead(error.stack) : null,
      at: Date.now(),
    });
  });
  win.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    push({ kind: 'unhandledrejection', ...describeReason(event.reason), at: Date.now() });
  });
  return () => Object.freeze(entries.slice());
}

function readyProbe(win: Window): (start: number, fonts: boolean) => ReadyReport {
  return (start, fonts) => {
    const doc = win.document;
    return {
      root: (doc.getElementById('root')?.childElementCount ?? 0) > 0,
      fonts,
      automation: doc.documentElement.getAttribute(AUTOMATION_READY_ATTRIBUTE) === 'ready',
      elapsedMs: Math.round(win.performance.now() - start),
    };
  };
}

function readyFn(win: Window): GimpshopDriver['ready'] {
  const probe = readyProbe(win);
  return async (o) => {
    const timeoutMs = o?.timeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    const start = win.performance.now();
    let fonts = false;
    const fontSet = win.document.fonts as FontFaceSet | undefined;
    if (fontSet?.ready) void fontSet.ready.then(() => { fonts = true; }, () => { fonts = true; });
    else fonts = true;
    for (;;) {
      const report = probe(start, fonts);
      if (report.root && report.fonts && report.automation) return Object.freeze(report);
      if (report.elapsedMs >= timeoutMs) {
        throw new Error(`Driver ready() timed out after ${timeoutMs.toString()} ms: ${JSON.stringify(report)}`);
      }
      await new Promise<void>((resolve) => { win.setTimeout(resolve, READY_POLL_MS); });
    }
  };
}

/**
 * Freezes the driver and its plain-object members (`build`, `seed`), one level deep.
 * Deliberately not recursive: a member must never freeze app state it merely references.
 */
function freezeDriver(driver: Record<string, unknown>): Readonly<Record<string, unknown>> {
  for (const value of Object.values(driver)) {
    if (isPlainRecord(value)) Object.freeze(value);
  }
  return Object.freeze(driver);
}

/**
 * Installs the driver and returns it, or returns `null` when this build may not carry
 * it or hosted access is enabled. A second call (StrictMode, HMR) returns the object
 * already on `window` and adds no listeners. Throws when a part redefines a key.
 */
export function installDriver(options: InstallDriverOptions = {}): Readonly<Partial<GimpshopDriver>> | null {
  const gate = options.gate ?? defaultGate;
  if (!gate()) return null;
  const hosted = options.hosted ?? (() => hostedAccessConfig().config.enabled);
  if (hosted()) {
    // eslint-disable-next-line no-console -- the one line saying why a flagged hosted build has no driver.
    console.info('GIMPshop driver refused: hosted access is enabled.');
    return null;
  }

  const win = options.window ?? window;
  const existing = win[DRIVER_GLOBAL];
  if (existing && existing.version === DRIVER_VERSION) return existing;

  const build = buildInfo();
  const core: Pick<GimpshopDriver, (typeof DRIVER_CORE_KEYS)[number]> = {
    version: DRIVER_VERSION,
    build,
    ready: readyFn(win),
    errors: errorRing(win),
  };
  const driver: Record<string, unknown> = { ...core };
  const owner = new Map<string, string>(DRIVER_CORE_KEYS.map((key) => [key, 'core']));
  const context: DriverContext = Object.freeze({ window: win, document: win.document, build });

  const parts = options.parts ?? defaultParts();
  for (const path of Object.keys(parts).sort()) {
    const part = parts[path]?.default;
    if (!part || typeof part.install !== 'function') {
      throw new Error(`Driver part ${path} has no default export with install().`);
    }
    const provided = part.install(context) as Record<string, unknown>;
    for (const key of Object.keys(provided)) {
      const previous = owner.get(key);
      if (previous !== undefined) {
        throw new Error(`Driver part "${part.name}" redefines "${key}", owned by ${previous === 'core' ? 'core' : `part "${previous}"`}.`);
      }
      owner.set(key, part.name);
      driver[key] = provided[key];
    }
  }

  const frozen = freezeDriver(driver) as Readonly<Partial<GimpshopDriver>>;
  Object.defineProperty(win, DRIVER_GLOBAL, { value: frozen, configurable: true, enumerable: false, writable: false });
  win.document.documentElement.setAttribute(DRIVER_READY_ATTRIBUTE, 'ready');
  return frozen;
}
