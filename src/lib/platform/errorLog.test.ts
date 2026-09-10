import { beforeEach, describe, expect, it } from 'vitest';

import {
  buildDiagnosticExport,
  clearDiagnostics,
  describeError,
  diagnosticCount,
  diagnosticFromErrorEvent,
  diagnosticFromRejectionEvent,
  DIAGNOSTIC_MESSAGES,
  ERROR_LOG_CAPACITY,
  getDiagnostics,
  installGlobalErrorHandlers,
  isModulePreloadError,
  isQuotaExceededError,
  recordDiagnostic,
  serializeDiagnostics,
  type ErrorEventLike,
  type PreloadErrorEventLike,
  type PromiseRejectionEventLike,
} from './errorLog';

beforeEach(() => {
  clearDiagnostics();
});

describe('recordDiagnostic', () => {
  it('stores the closed summary plus injected build identity and timestamp', () => {
    const entry = recordDiagnostic({ kind: 'error', message: 'boom' }, 1_700_000_000_000);

    expect(entry).toMatchObject({
      kind: 'error',
      message: DIAGNOSTIC_MESSAGES.error,
      timestamp: 1_700_000_000_000,
      appVersion: '0.0.0',
      buildSha: 'test',
    });
    // Node test env has no window.location, so url is the empty-string fallback.
    expect(entry.url).toBe('');
    expect(diagnosticCount()).toBe(1);
  });

  it('omits the stack key entirely when no stack is supplied', () => {
    const entry = recordDiagnostic({ kind: 'error', message: 'no stack' });
    expect('stack' in entry).toBe(false);
  });

  it('discards a supplied stack before retention', () => {
    const entry = recordDiagnostic({ kind: 'boundary', message: 'x', stack: 'at foo' });
    expect(entry).not.toHaveProperty('stack');
  });

  it('caps the ring buffer at capacity, dropping the oldest entries', () => {
    for (let i = 0; i < ERROR_LOG_CAPACITY + 25; i += 1) {
      recordDiagnostic({ kind: 'error', message: 'entry ' + String(i) }, i);
    }

    const entries = getDiagnostics();
    expect(entries).toHaveLength(ERROR_LOG_CAPACITY);
    // Injected timestamps distinguish entries without retaining their private messages.
    // The oldest survivor is entry #25 (0..24 evicted), newest is the last push.
    expect(entries[0]?.timestamp).toBe(25);
    expect(entries[entries.length - 1]?.timestamp).toBe(ERROR_LOG_CAPACITY + 24);
  });

  it('preserves insertion order oldest-first', () => {
    recordDiagnostic({ kind: 'error', message: 'first' }, 20);
    recordDiagnostic({ kind: 'error', message: 'second' }, 10);
    // Insertion order must survive even when the supplied clock moves backwards.
    expect(getDiagnostics().map((entry) => entry.timestamp)).toEqual([20, 10]);
  });
});

describe('getDiagnostics', () => {
  it('returns a copy so callers cannot mutate the internal buffer', () => {
    recordDiagnostic({ kind: 'error', message: 'a' });
    const snapshot = getDiagnostics() as unknown[];
    snapshot.push({ kind: 'error', message: 'injected' });
    expect(diagnosticCount()).toBe(1);
  });
});

describe('serializeDiagnostics / buildDiagnosticExport', () => {
  it('produces a JSON envelope with build identity and entries', () => {
    recordDiagnostic({ kind: 'error', message: 'alpha' }, 10);
    recordDiagnostic({ kind: 'notification', message: 'beta' }, 20);

    const parsed = JSON.parse(serializeDiagnostics(1_700_000_000_000)) as {
      appVersion: string;
      buildSha: string;
      exportedAt: string;
      entryCount: number;
      entries: { message: string }[];
    };

    expect(parsed.appVersion).toBe('0.0.0');
    expect(parsed.buildSha).toBe('test');
    expect(parsed.exportedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(parsed.entryCount).toBe(2);
    expect(parsed.entries.map((entry) => entry.message)).toEqual([
      DIAGNOSTIC_MESSAGES.error,
      DIAGNOSTIC_MESSAGES.notification,
    ]);
  });

  it('is pretty-printed (multi-line) valid JSON', () => {
    recordDiagnostic({ kind: 'error', message: 'x' });
    const text = serializeDiagnostics();
    expect(text).toContain('\n');
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it('reports an empty entry list when nothing has been recorded', () => {
    expect(buildDiagnosticExport().entryCount).toBe(0);
    expect(buildDiagnosticExport().entries).toEqual([]);
  });
});

describe('describeError', () => {
  it('formats an Error as name: message', () => {
    expect(describeError(new TypeError('bad value'))).toBe('TypeError: bad value');
  });

  it('passes a string through unchanged', () => {
    expect(describeError('plain string')).toBe('plain string');
  });

  it('coerces other values via String()', () => {
    expect(describeError(42)).toBe('42');
    expect(describeError(null)).toBe('null');
  });
});

describe('diagnosticFromErrorEvent', () => {
  it('uses the error object and appends the source location', () => {
    const event: ErrorEventLike = {
      message: 'Script error',
      filename: 'https://app/index.js',
      lineno: 12,
      colno: 5,
      error: new RangeError('out of range'),
    };
    const input = diagnosticFromErrorEvent(event);
    expect(input.kind).toBe('error');
    expect(input.message).toBe('RangeError: out of range (https://app/index.js:12:5)');
  });

  it('falls back to the event message when no error object is present', () => {
    const input = diagnosticFromErrorEvent({ message: 'Uncaught SyntaxError' });
    expect(input.message).toBe('Uncaught SyntaxError');
    expect('stack' in input).toBe(false);
  });

  it('carries the error stack when available', () => {
    const err = new Error('with stack');
    const input = diagnosticFromErrorEvent({ error: err });
    expect(input.stack).toBe(err.stack);
  });
});

describe('diagnosticFromRejectionEvent', () => {
  it('describes the rejection reason', () => {
    const event: PromiseRejectionEventLike = { reason: new Error('rejected') };
    const input = diagnosticFromRejectionEvent(event);
    expect(input.kind).toBe('unhandledrejection');
    expect(input.message).toBe('Unhandled promise rejection: Error: rejected');
  });

  it('handles non-Error reasons', () => {
    expect(diagnosticFromRejectionEvent({ reason: 'nope' }).message)
      .toBe('Unhandled promise rejection: nope');
  });
});

describe('installGlobalErrorHandlers', () => {
  interface MockTarget {
    addEventListener(type: string, listener: (event: unknown) => void): void;
    removeEventListener(type: string, listener: (event: unknown) => void): void;
    emit(type: string, event: unknown): void;
    listenerCount(): number;
  }

  function createMockTarget(): MockTarget {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    return {
      addEventListener(type, listener) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
      emit(type, event) {
        listeners.get(type)?.forEach((listener) => listener(event));
      },
      listenerCount() {
        let total = 0;
        listeners.forEach((set) => {
          total += set.size;
        });
        return total;
      },
    };
  }

  it('records error, rejection, and chunk-preload events, and uninstalls cleanly', () => {
    const target = createMockTarget();
    const uninstall = installGlobalErrorHandlers(target as never);
    expect(target.listenerCount()).toBe(3);

    target.emit('error', { error: new Error('render throw') } satisfies ErrorEventLike);
    target.emit('unhandledrejection', { reason: new Error('async throw') } satisfies PromiseRejectionEventLike);
    target.emit('vite:preloadError', {
      payload: new TypeError('Failed to fetch dynamically imported module: /assets/x.js'),
    } satisfies PreloadErrorEventLike);

    const messages = getDiagnostics().map((entry) => entry.message);
    expect(messages).toEqual([
      DIAGNOSTIC_MESSAGES.error,
      DIAGNOSTIC_MESSAGES.unhandledrejection,
      DIAGNOSTIC_MESSAGES.preload,
    ]);
    expect(getDiagnostics()[2]?.kind).toBe('preload');

    uninstall();
    expect(target.listenerCount()).toBe(0);
    // No further events are captured after uninstall.
    target.emit('error', { message: 'ignored' });
    target.emit('vite:preloadError', { payload: new Error('ignored') });
    expect(diagnosticCount()).toBe(3);
  });

  it('returns a no-op uninstall when no target is available', () => {
    expect(() => installGlobalErrorHandlers(undefined)()).not.toThrow();
  });
});

describe('isModulePreloadError', () => {
  it('recognises every engine wording for a missing chunk', () => {
    const wordings = [
      'Failed to fetch dynamically imported module: /assets/EditorChrome-a1b2c3.js',
      'error loading dynamically imported module',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/index-d4e5f6.css',
      'Failed to load module script: Expected a JavaScript module',
    ];

    for (const message of wordings) {
      expect(isModulePreloadError(new TypeError(message)), message).toBe(true);
    }

    const named = new Error('loading chunk 42 failed');
    named.name = 'ChunkLoadError';
    expect(isModulePreloadError(named)).toBe(true);
  });

  it('does not claim ordinary application faults', () => {
    expect(isModulePreloadError(new Error('layer id collision'))).toBe(false);
    expect(isModulePreloadError(new Error('WebGL context lost'))).toBe(false);
    expect(isModulePreloadError(null)).toBe(false);
  });
});

describe('isQuotaExceededError', () => {
  it('recognises the browser signal by name', () => {
    expect(isQuotaExceededError({ name: 'QuotaExceededError' })).toBe(true);
    const error = new Error('out of room');
    error.name = 'QuotaExceededError';
    expect(isQuotaExceededError(error)).toBe(true);
  });

  it('rejects every other failure', () => {
    expect(isQuotaExceededError(new Error('boom'))).toBe(false);
    expect(isQuotaExceededError({ name: 'AbortError' })).toBe(false);
    expect(isQuotaExceededError('QuotaExceededError')).toBe(false);
    expect(isQuotaExceededError(null)).toBe(false);
    expect(isQuotaExceededError(undefined)).toBe(false);
  });

  it('survives a value whose property access throws', () => {
    const hostile = Object.defineProperty({}, 'name', {
      get() { throw new Error('hostile getter'); },
    });
    expect(isQuotaExceededError(hostile)).toBe(false);
  });
});
