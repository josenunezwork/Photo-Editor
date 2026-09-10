import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDiagnosticExport,
  clearDiagnostics,
  diagnosticFromErrorEvent,
  diagnosticFromPreloadErrorEvent,
  diagnosticFromRejectionEvent,
  DIAGNOSTIC_MESSAGES,
  getDiagnostics,
  MAX_DIAGNOSTIC_FIELD_LENGTH,
  recordDiagnostic,
  serializeDiagnostics,
  type DiagnosticCode,
  type DiagnosticInput,
  type DiagnosticKind,
} from './errorLog';

beforeEach(clearDiagnostics);
afterEach(() => vi.unstubAllGlobals());

describe('diagnostic privacy at insertion', () => {
  it.each<DiagnosticKind>(['error', 'unhandledrejection', 'boundary', 'notification', 'preload'])(
    'discards private messages and stacks for %s before returning or storing an entry',
    (kind) => {
      const privateText = 'Confidential customer memo and private-portrait-SENTINEL.png';
      const input = {
        kind,
        message: `Could not open ${privateText}.`,
        stack: `Error: ${privateText}\n    at privateFunction (/Users/private-owner-SENTINEL/photo.ts:12:3)`,
      };
      const entry = recordDiagnostic(input, 42);
      expect(entry).toMatchObject({ kind, code: kind, message: DIAGNOSTIC_MESSAGES[kind], timestamp: 42 });
      expect(entry).not.toHaveProperty('stack');
      for (const snapshot of [entry, getDiagnostics(), buildDiagnosticExport()]) {
        expect(JSON.stringify(snapshot)).not.toContain('SENTINEL');
        expect(JSON.stringify(snapshot)).not.toContain('Confidential customer memo');
      }
      expect(serializeDiagnostics()).not.toContain('SENTINEL');
    },
  );

  it('sanitizes browser-event inputs through the same ring boundary', () => {
    const error = new Error('private rejection content SENTINEL');
    error.stack = 'Error: SENTINEL\n    at /Users/SENTINEL/image.png:1:2';
    recordDiagnostic(diagnosticFromErrorEvent({
      error, filename: 'https://app.example/SENTINEL?token=SENTINEL#SENTINEL', lineno: 1, colno: 2,
    }));
    recordDiagnostic(diagnosticFromRejectionEvent({ reason: error }));
    recordDiagnostic(diagnosticFromPreloadErrorEvent({ payload: error }));
    expect(getDiagnostics().map(({ kind }) => kind)).toEqual(['error', 'unhandledrejection', 'preload']);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it.each([
    ['https://user-SENTINEL:password-SENTINEL@app.example/private-SENTINEL?token=query-SENTINEL#fragment-SENTINEL', 'https:'],
    ['http://localhost:5173/private-SENTINEL?file=query-SENTINEL#fragment-SENTINEL', 'http:'],
    ['https://private-client-SENTINEL.intranet/editor', 'https:'],
    ['http://10.23.45.67:5173/editor', 'http:'],
    ['file:///Users/owner-SENTINEL/private-SENTINEL.png', ''],
    ['data:text/plain,private-SENTINEL', ''],
    ['blob:https://app.example/private-SENTINEL', ''],
    ['invalid-SENTINEL', ''],
  ])('retains only an HTTP(S) scheme from %s', (href, expected) => {
    vi.stubGlobal('window', { location: { href } });
    const entry = recordDiagnostic({ kind: 'notification', message: 'local display copy' });
    expect(entry.url).toBe(expected);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it('bounds stored fields even with an oversized origin or private input', () => {
    const longValue = 'SENTINEL'.repeat(10_000);
    vi.stubGlobal('window', { location: { href: `https://${'host.'.repeat(80)}example/` } });
    vi.stubGlobal('navigator', { userAgent: longValue });
    const entry = recordDiagnostic({ kind: 'error', message: longValue, stack: longValue });
    expect(entry.url).toBe('https:');
    for (const value of Object.values(entry)) {
      if (typeof value === 'string') expect(value.length).toBeLessThanOrEqual(MAX_DIAGNOSTIC_FIELD_LENGTH);
    }
    expect(buildDiagnosticExport().userAgent).toBe('');
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it.each([
    ['Chrome/150.0.1234.5 Safari/537.36', 'Chrome/150'],
    ['Chrome/150.0.1234.5 Safari/537.36 Edg/150.0.100', 'Edge/150'],
    ['Chrome/150.0.1234.5 Safari/537.36 OPR/120.0.100', 'Opera/120'],
    ['Firefox/145.0', 'Firefox/145'],
    ['Version/26.0 Safari/605.1.15', 'Safari/26'],
  ])('exports only a known browser family and major version from %s', (agent, expected) => {
    vi.stubGlobal('navigator', { userAgent: `Mozilla/5.0 private-SENTINEL ${agent} private-SENTINEL` });
    expect(buildDiagnosticExport().userAgent).toBe(expected);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it('normalizes an unknown runtime kind to a closed diagnostic code', () => {
    const entry = recordDiagnostic({ kind: 'private-SENTINEL', message: 'private-SENTINEL' } as unknown as DiagnosticInput);
    expect(entry.kind).toBe('error');
    expect(entry.message).toBe(DIAGNOSTIC_MESSAGES.error);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it('accepts explicit closed codes and discards unknown codes', () => {
    const explicit = recordDiagnostic({ kind: 'notification', code: 'editor-notification', message: 'private-SENTINEL' });
    expect(explicit.code).toBe('editor-notification');
    expect(explicit.message).toBe(DIAGNOSTIC_MESSAGES['editor-notification']);
    const unknown = recordDiagnostic({ kind: 'error', code: 'private-SENTINEL', message: 'private-SENTINEL' } as unknown as DiagnosticInput);
    expect(unknown.code).toBe('error');
    expect(unknown.message).toBe(DIAGNOSTIC_MESSAGES.error);
    const mismatched = recordDiagnostic({ kind: 'error', code: 'library-integrity-deferred', message: 'private-SENTINEL' });
    expect(mismatched.code).toBe('error');
    expect(mismatched.message).toBe(DIAGNOSTIC_MESSAGES.error);
    expect(recordDiagnostic({ kind: 'notification', code: 'preload', message: 'private-SENTINEL' }).code).toBe('notification');
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it.each<[string, DiagnosticCode]>([
    ['Project snapshot integrity maintenance was deferred: Error: private-SENTINEL', 'library-integrity-deferred'],
    ['Failed to persist project open-tracking analytics: Error: private-SENTINEL', 'library-open-tracking-failed'],
    ['Crash-recovery checkpoint unprotected: private-SENTINEL', 'recovery-checkpoint-unprotected'],
    ['Crash-recovery checkpoint protected again.', 'recovery-checkpoint-restored'],
  ])('retains a closed category for the legacy notification %s', (message, code) => {
    const entry = recordDiagnostic({ kind: 'notification', message });
    expect(entry.code).toBe(code);
    expect(entry.message).toBe(DIAGNOSTIC_MESSAGES[code]);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it('retains only recognised error families while omitting private names and detail', () => {
    for (const name of ['TypeError', 'QuotaExceededError', 'RangeError']) {
      const error = new Error('private-SENTINEL');
      error.name = name;
      const entry = recordDiagnostic(diagnosticFromRejectionEvent({ reason: error }));
      expect(entry.errorFamily).toBe(name);
    }
    const error = new Error('private-SENTINEL');
    error.name = 'PrivateCustomerError-SENTINEL';
    expect(recordDiagnostic(diagnosticFromErrorEvent({ error }))).not.toHaveProperty('errorFamily');
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });

  it('prevents callers from injecting private content into retained entries after insertion', () => {
    expect(Reflect.set(DIAGNOSTIC_MESSAGES, 'error', 'private-SENTINEL')).toBe(false);
    const entry = recordDiagnostic({ kind: 'error', message: 'local detail' });
    expect(Reflect.set(entry, 'message', 'private-SENTINEL')).toBe(false);
    expect(Reflect.set(getDiagnostics()[0]!, 'stack', 'private-SENTINEL')).toBe(false);
    expect(Reflect.set(buildDiagnosticExport().entries[0]!, 'url', 'private-SENTINEL')).toBe(false);
    expect(serializeDiagnostics()).not.toContain('SENTINEL');
  });
});
