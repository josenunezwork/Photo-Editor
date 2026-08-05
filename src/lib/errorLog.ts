/*
 * Local error observability — a dependency-free, in-memory diagnostic ring
 * buffer.
 *
 * The editor is 100% client-side: there is no server to receive telemetry and
 * (by the AGENTS.md guardrail) no third-party tracker may be introduced. Yet an
 * uncaught render throw or an unhandled promise rejection is otherwise
 * completely invisible — the toast system only ever sees errors that call
 * showToast explicitly. This module captures those otherwise-silent failures
 * into a bounded, exportable log the *user* can copy into a bug report.
 *
 * Privacy contract (non-negotiable): entries store only a message, an optional
 * stack, a timestamp, the page URL, and the build identity. They MUST NEVER
 * contain document pixels, layer contents, file paths the user opened, or any
 * other user data. Callers are responsible for not passing such data as a
 * message; the built-in handlers only forward the browser-provided error text.
 *
 * The buffer is a fixed-capacity ring: once full, the oldest entry is dropped
 * so a runaway error loop cannot grow memory without bound.
 */

/** Maximum number of diagnostic entries retained. Oldest are dropped past this. */
export const ERROR_LOG_CAPACITY = 50;

/**
 * The kind of diagnostic event.
 *
 * SEAM (deferred): a future 'perf-sample' kind will let the PerfHud push frame
 * timing / GPU upload samples through the same ring buffer and export path, so
 * a bug report can carry recent performance context alongside errors. Add the
 * literal here and a dedicated recorder (e.g. `recordPerfSample`) when that
 * lands; `recordDiagnostic` and the export envelope already accommodate it.
 */
export type DiagnosticKind = 'error' | 'unhandledrejection' | 'boundary' | 'notification' | 'preload';

export interface DiagnosticEntry {
  readonly kind: DiagnosticKind;
  readonly message: string;
  readonly stack?: string;
  readonly timestamp: number;
  readonly url: string;
  readonly appVersion: string;
  readonly buildSha: string;
}

/** Fields a caller supplies; the recorder fills in the environment context. */
export interface DiagnosticInput {
  readonly kind: DiagnosticKind;
  readonly message: string;
  readonly stack?: string;
}

const buffer: DiagnosticEntry[] = [];

function currentUrl(): string {
  if (typeof window !== 'undefined' && window.location) {
    return window.location.href;
  }
  return '';
}

/**
 * Append a diagnostic to the ring buffer, dropping the oldest entry when the
 * buffer is at capacity. Returns the stored entry (with environment context
 * filled in) for convenience.
 */
export function recordDiagnostic(input: DiagnosticInput, now = Date.now()): DiagnosticEntry {
  const entry: DiagnosticEntry = {
    kind: input.kind,
    message: input.message,
    ...(input.stack ? { stack: input.stack } : {}),
    timestamp: now,
    url: currentUrl(),
    appVersion: __APP_VERSION__,
    buildSha: __BUILD_SHA__,
  };

  buffer.push(entry);
  if (buffer.length > ERROR_LOG_CAPACITY) {
    buffer.splice(0, buffer.length - ERROR_LOG_CAPACITY);
  }

  return entry;
}

/** A snapshot copy of the current diagnostics, oldest-first. */
export function getDiagnostics(): readonly DiagnosticEntry[] {
  return buffer.slice();
}

/** How many diagnostics are currently retained. */
export function diagnosticCount(): number {
  return buffer.length;
}

/** Drop every retained diagnostic (used by the export/clear UI and tests). */
export function clearDiagnostics(): void {
  buffer.length = 0;
}

export interface DiagnosticExport {
  readonly appVersion: string;
  readonly buildSha: string;
  readonly exportedAt: string;
  readonly userAgent: string;
  readonly entryCount: number;
  readonly entries: readonly DiagnosticEntry[];
}

/** Build the export envelope (build identity + entries) without serializing. */
export function buildDiagnosticExport(now = Date.now()): DiagnosticExport {
  const entries = buffer.slice();
  return {
    appVersion: __APP_VERSION__,
    buildSha: __BUILD_SHA__,
    exportedAt: new Date(now).toISOString(),
    userAgent: typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '',
    entryCount: entries.length,
    entries,
  };
}

/** Pretty-printed JSON of the export envelope, suitable for a clipboard write. */
export function serializeDiagnostics(now = Date.now()): string {
  return JSON.stringify(buildDiagnosticExport(now), null, 2);
}

/** Normalise an unknown thrown value into a readable message string. */
export function describeError(value: unknown): string {
  if (value instanceof Error) {
    return value.name + ': ' + value.message;
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return String(value);
  } catch {
    return 'Unknown error';
  }
}

function stackOf(value: unknown): string | undefined {
  return value instanceof Error && typeof value.stack === 'string' ? value.stack : undefined;
}

/**
 * Whether a thrown value is the browser's out-of-storage signal.
 *
 * Storage exhaustion is the one IndexedDB failure a user can actually act on,
 * so callers that collapse everything into a generic "failed" lose the only
 * message worth showing. Structural rather than `instanceof`-only: some
 * embedders and test doubles surface a plain object carrying the same `name`,
 * and `instanceof DOMException` is unavailable in a Node test environment.
 */
export function isQuotaExceededError(value: unknown): boolean {
  try {
    if (typeof value !== 'object' || value === null) {
      return false;
    }

    if (typeof DOMException !== 'undefined' && value instanceof DOMException) {
      return value.name === 'QuotaExceededError';
    }

    return (value as { name?: unknown }).name === 'QuotaExceededError';
  } catch {
    return false;
  }
}

/**
 * Structural shape of the pieces of an ErrorEvent we read. Kept minimal so the
 * pure describe helpers can be unit-tested with hand-rolled objects in a Node
 * environment (no DOM lib required).
 */
export interface ErrorEventLike {
  readonly message?: string;
  readonly filename?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly error?: unknown;
}

/** Build a diagnostic input from a window 'error' event. */
export function diagnosticFromErrorEvent(event: ErrorEventLike): DiagnosticInput {
  const base = event.error !== undefined && event.error !== null
    ? describeError(event.error)
    : (event.message ?? 'Uncaught error');
  const location = event.filename
    ? ' (' + event.filename + ':' + String(event.lineno ?? 0) + ':' + String(event.colno ?? 0) + ')'
    : '';
  return {
    kind: 'error',
    message: base + location,
    ...(stackOf(event.error) ? { stack: stackOf(event.error) } : {}),
  };
}

export interface PromiseRejectionEventLike {
  readonly reason?: unknown;
}

/** Build a diagnostic input from a window 'unhandledrejection' event. */
export function diagnosticFromRejectionEvent(event: PromiseRejectionEventLike): DiagnosticInput {
  return {
    kind: 'unhandledrejection',
    message: 'Unhandled promise rejection: ' + describeError(event.reason),
    ...(stackOf(event.reason) ? { stack: stackOf(event.reason) } : {}),
  };
}

/**
 * Vite fires `vite:preloadError` on `window` when a `<link rel=modulepreload>`
 * or a dynamic `import()` cannot fetch its chunk; the original error rides on
 * the event's `payload`.
 */
export interface PreloadErrorEventLike {
  readonly payload?: unknown;
}

/** Build a diagnostic input from a 'vite:preloadError' event. */
export function diagnosticFromPreloadErrorEvent(event: PreloadErrorEventLike): DiagnosticInput {
  return {
    kind: 'preload',
    message: 'Module preload failed: ' + describeError(event.payload),
    ...(stackOf(event.payload) ? { stack: stackOf(event.payload) } : {}),
  };
}

/*
 * Substrings every engine uses for "a dynamically imported chunk did not
 * arrive". There is no shared error type to test against: Chromium, Firefox,
 * Safari, and Vite's own preload helper each throw a plain `TypeError` with
 * their own wording, and webpack-era tooling used a `ChunkLoadError` name that
 * still shows up in embedders. Matching text is unlovely but it is the only
 * signal available, and the consequence of a miss is merely the generic
 * boundary the app already had.
 */
const MODULE_LOAD_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'importing a module script failed',
  'unable to preload css',
  'failed to load module script',
  'chunkloaderror',
] as const;

/**
 * Whether a thrown value is a lazy chunk that failed to download, as opposed to
 * application code that threw. The distinction is the whole point of
 * `LazyBoundary`: a chunk 404 after a deploy is fixed by reloading, and telling
 * the user "something went wrong" instead is a misframing that hides the fix.
 */
export function isModulePreloadError(value: unknown): boolean {
  const haystack = (describeError(value) + ' ' + (stackOf(value) ?? '')).toLowerCase();
  return MODULE_LOAD_ERROR_PATTERNS.some((pattern) => haystack.includes(pattern));
}

/**
 * Minimal EventTarget surface so this can register against `window` in the
 * browser or a mock target in tests.
 */
export interface ErrorEventTarget {
  addEventListener(type: 'error', listener: (event: ErrorEventLike) => void): void;
  addEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEventLike) => void): void;
  addEventListener(type: 'vite:preloadError', listener: (event: PreloadErrorEventLike) => void): void;
  removeEventListener(type: 'error', listener: (event: ErrorEventLike) => void): void;
  removeEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEventLike) => void): void;
  removeEventListener(type: 'vite:preloadError', listener: (event: PreloadErrorEventLike) => void): void;
}

/**
 * Register window-level 'error', 'unhandledrejection', and 'vite:preloadError'
 * listeners that funnel into the ring buffer. Returns an uninstall function
 * that removes them again.
 *
 * The preload listener matters because a failed chunk fetch is otherwise
 * completely invisible: Vite's own handler only re-throws, and the resulting
 * rejection surfaces as an opaque `TypeError` far from its cause. Capturing it
 * here means a bug report from "the editor went blank after a deploy" carries
 * the actual reason.
 *
 * Defaults to the global `window`; passing an explicit target keeps this
 * testable without a DOM. A no-op uninstall is returned when no target exists
 * (e.g. a non-browser build step importing this module).
 */
export function installGlobalErrorHandlers(
  target: ErrorEventTarget | undefined = typeof window !== 'undefined'
    ? (window as unknown as ErrorEventTarget)
    : undefined,
): () => void {
  if (!target) {
    return () => {};
  }

  const onError = (event: ErrorEventLike) => {
    recordDiagnostic(diagnosticFromErrorEvent(event));
  };
  const onRejection = (event: PromiseRejectionEventLike) => {
    recordDiagnostic(diagnosticFromRejectionEvent(event));
  };
  const onPreloadError = (event: PreloadErrorEventLike) => {
    recordDiagnostic(diagnosticFromPreloadErrorEvent(event));
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  target.addEventListener('vite:preloadError', onPreloadError);

  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
    target.removeEventListener('vite:preloadError', onPreloadError);
  };
}
