/**
 * The driver's static boundary: every non-test source file under `src/driver/` (core and
 * every part) is read as text and must not reach the network, browser storage, the
 * automation command bridge, or any spend, consent, recipient or credential module.
 * The driver drives the visible UI; it never fetches, stores, pays or agrees.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DRIVER_DIR = dirname(fileURLToPath(import.meta.url));

const FORBIDDEN_TEXT: ReadonlyArray<readonly [string, RegExp]> = [
  ['fetch(', /\bfetch\s*\(/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket\b/],
  ['EventSource', /\bEventSource\b/],
  ['sendBeacon', /\bsendBeacon\b/],
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/i],
  ['navigator.storage', /\bnavigator\s*\.\s*storage\b/],
  ['gimpshopAutomation', /\bgimpshopAutomation\b/],
];

const FORBIDDEN_MODULE = /imageSpend|imageReservationLedger|paidImageCall|credential|consent|recipient/i;
const IMPORT_SPECIFIER = /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Every boundary violation in one source text. */
function driverBoundaryViolations(source: string): string[] {
  const violations = FORBIDDEN_TEXT.filter(([, pattern]) => pattern.test(source)).map(([name]) => name);
  for (const [, specifier] of source.matchAll(IMPORT_SPECIFIER)) {
    if (specifier && FORBIDDEN_MODULE.test(specifier)) violations.push(`import ${specifier}`);
  }
  return violations;
}

function driverSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return driverSources(path);
    return /\.(?:[cm]?[jt]sx?)$/.test(entry.name) && !/\.test\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

describe('driver boundary', () => {
  it('scans core and every part', () => {
    const files = driverSources(DRIVER_DIR).map((path) => relative(DRIVER_DIR, path).replaceAll('\\', '/'));
    expect(files).toEqual(expect.arrayContaining(['driverApi.ts', 'installDriver.ts']));
  });

  it('no driver source fetches, touches storage, calls the automation bridge, or imports a guarded module', () => {
    const findings = driverSources(DRIVER_DIR).flatMap((path) => (
      driverBoundaryViolations(readFileSync(path, 'utf8')).map((violation) => `${relative(DRIVER_DIR, path)}: ${violation}`)
    ));
    expect(findings).toEqual([]);
  });

  it('catches each forbidden shape', () => {
    expect(driverBoundaryViolations([
      'await fetch (url);',
      'new XMLHttpRequest();',
      'new WebSocket(u);',
      'new EventSource(u);',
      'navigator.sendBeacon(u);',
      'window.localStorage.getItem(k);',
      'sessionStorage.clear();',
      'window.indexedDB.open(n);',
      'navigator.storage.getDirectory();',
      'window.gimpshopAutomation?.run();',
      "import { reserve } from '@/lib/automation/imageSpendLedger';",
      "import { x } from '../imageReservationLedgerStore';",
      "const m = await import('@/lib/paidImageCallGate');",
      "import type { K } from '@/lib/providerCredentialStore';",
      "import { ok } from '@/ui/consent/ConsentCard';",
      "export { r } from './recipientList';",
    ].join('\n'))).toEqual([
      'fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'localStorage', 'sessionStorage',
      'indexedDB', 'navigator.storage', 'gimpshopAutomation',
      'import @/lib/automation/imageSpendLedger', 'import ../imageReservationLedgerStore', 'import @/lib/paidImageCallGate',
      'import @/lib/providerCredentialStore', 'import @/ui/consent/ConsentCard', 'import ./recipientList',
    ]);
    expect(driverBoundaryViolations("const prefetched = true; import { x } from '@/lib/hosted/config';")).toEqual([]);
  });
});
