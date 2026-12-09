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
 * Privacy contract (non-negotiable): entries store only a closed diagnostic
 * kind, code, summary and recognised error family, a timestamp, the page scheme,
 * and the build identity. They MUST NEVER
 * contain document pixels, layer contents, file paths the user opened, or any
 * other user data. The recorder discards free-form messages and stacks before
 * insertion: exception text can contain arbitrary private content that a
 * pattern-based redactor cannot reliably recognise. Display copy remains local
 * to its caller. Exports describe only the browser family and major version,
 * not its raw user-agent string. Nothing is uploaded automatically.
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

export type DiagnosticCode = DiagnosticKind | 'editor-notification' | 'library-integrity-deferred'
  | 'library-open-tracking-failed' | 'recovery-checkpoint-unprotected' | 'recovery-checkpoint-restored' | 'ask-refusal';

/** Closed summaries: caller text is never retained, even for global errors. */
export const DIAGNOSTIC_MESSAGES: Readonly<Record<DiagnosticCode, string>> = Object.freeze({
  error: 'Uncaught error.',
  unhandledrejection: 'Unhandled promise rejection.',
  boundary: 'Render boundary error.',
  notification: 'Editor error notification.',
  preload: 'Module preload failed.',
  'editor-notification': 'Editor error notification.',
  'library-integrity-deferred': 'Library integrity maintenance deferred.',
  'library-open-tracking-failed': 'Library open tracking failed.',
  'recovery-checkpoint-unprotected': 'Recovery checkpoint unprotected.',
  'recovery-checkpoint-restored': 'Recovery checkpoint protected again.',
  'ask-refusal': 'Ask refused a request.',
});

export const MAX_DIAGNOSTIC_FIELD_LENGTH = 256;
/** A detail is a code-constant slug such as `site:reason`; anything else (free text, paths, words) is dropped. */
const DIAGNOSTIC_DETAIL = /^[a-z][a-z0-9-]{0,47}(?::[a-z][a-z0-9-]{0,31})?$/u;

const DIAGNOSTIC_KINDS: readonly DiagnosticKind[] = ['error', 'unhandledrejection', 'boundary', 'notification', 'preload'];

/** Transitional attribution for existing callers outside the editor toast path.
 * Only fixed prefixes classify the event; no suffix enters the retained record.
 * Callers can migrate to explicit codes without exposing display text. */
function diagnosticCode(input: DiagnosticInput, kind: DiagnosticKind): DiagnosticCode {
  // Every specialized code currently belongs to a notification; the five
  // general codes retain their matching event kinds.
  const codeKind = DIAGNOSTIC_KINDS.find((candidate) => candidate === input.code) ?? 'notification';
  if (input.code && Object.hasOwn(DIAGNOSTIC_MESSAGES, input.code) && codeKind === kind) return input.code;
  if (kind === 'notification') {
    if (input.message.startsWith('Project snapshot integrity maintenance was deferred: ')) return 'library-integrity-deferred';
    if (input.message.startsWith('Failed to persist project open-tracking analytics: ')) return 'library-open-tracking-failed';
    if (input.message.startsWith('Crash-recovery checkpoint unprotected: ')) return 'recovery-checkpoint-unprotected';
    if (input.message === 'Crash-recovery checkpoint protected again.') return 'recovery-checkpoint-restored';
  }
  return kind;
}

function errorFamily(message: string): string | undefined {
  // Closed browser/JS exception names only, never an arbitrary Error.name.
  return /(?:^|: |Uncaught )((?:Type|Range|Reference|Syntax|Eval|URI|Aggregate|QuotaExceeded|Abort|NotAllowed|NotFound|NotReadable|Security|InvalidState|Network)?Error)(?=:|$)/u
    .exec(message.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH))?.[1];
}

export interface DiagnosticEntry {
  readonly kind: DiagnosticKind;
  /** Stable diagnostic code, independent of the local display message. */
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly errorFamily?: string;
  /** Which producer recorded the event, as a closed `site:reason` slug; only `ask-refusal` carries it. */
  readonly detail?: string;
  /** Compatibility field: the recorder always omits it. */
  readonly stack?: string;
  readonly timestamp: number;
  /** Legacy field name; retains only the HTTP(S) scheme, never a hostname. */
  readonly url: string;
  readonly appVersion: string;
  readonly buildSha: string;
}

/** Fields a caller supplies; the recorder fills in the environment context. */
export interface DiagnosticInput {
  readonly kind: DiagnosticKind;
  readonly code?: DiagnosticCode;
  readonly message: string;
  /** A code constant naming the producer; never words, paths or other caller data. */
  readonly detail?: string;
  readonly stack?: string;
}

const buffer: DiagnosticEntry[] = [];

function currentUrl(): string {
  try {
    if (typeof window !== 'undefined' && window.location) {
      const url = new URL(window.location.href);
      // Even a hostname can identify a private deployment. Only the scheme
      // survives; file/data/blob URLs are omitted entirely.
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return url.protocol;
      }
    }
  } catch {
    // A missing or nonstandard location must not prevent error recording.
  }
  return '';
}

function browserSummary(): string {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  // Allow only known family labels and a bounded major version. Embedded
  // browsers can append private application details to the raw user agent.
  const boundedAgent = userAgent.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH);
  // Edge and Opera also carry Chrome tokens. Prefer their own family tokens.
  const match = /\b(Edg|OPR)\/(\d{1,3})(?:\.\d+)*(?:\s|$)/u.exec(boundedAgent)
    ?? /\b(Firefox|Chrome|Version)\/(\d{1,3})(?:\.\d+)*(?:\s|$)/u.exec(boundedAgent);
  if (!match) return '';
  const family = match[1] === 'Version' ? 'Safari' : match[1] === 'Edg' ? 'Edge' : match[1] === 'OPR' ? 'Opera' : match[1];
  return family + '/' + match[2];
}

/**
 * Append a diagnostic to the ring buffer, dropping the oldest entry when the
 * buffer is at capacity. Returns the stored entry (with environment context
 * filled in) for convenience.
 */
export function recordDiagnostic(input: DiagnosticInput, now = Date.now()): DiagnosticEntry {
  const kind = DIAGNOSTIC_KINDS.includes(input.kind) ? input.kind : 'error';
  const code = diagnosticCode(input, kind);
  const family = errorFamily(input.message);
  const entry: DiagnosticEntry = Object.freeze({
    kind,
    code,
    message: DIAGNOSTIC_MESSAGES[code],
    ...(family ? { errorFamily: family } : {}),
    ...(code === 'ask-refusal' && input.detail && DIAGNOSTIC_DETAIL.test(input.detail) ? { detail: input.detail } : {}),
    timestamp: now,
    url: currentUrl(),
    appVersion: __APP_VERSION__.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH),
    buildSha: __BUILD_SHA__.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH),
  });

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
    appVersion: __APP_VERSION__.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH),
    buildSha: __BUILD_SHA__.slice(0, MAX_DIAGNOSTIC_FIELD_LENGTH),
    exportedAt: new Date(now).toISOString(),
    userAgent: browserSummary(),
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
 * here classifies "the editor went blank after a deploy" as a preload failure
 * without retaining a possibly private chunk URL or exception message.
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
