// The device's RAM for working-memory budgets. A browser reports `navigator.deviceMemory` (GiB,
// rounded and capped by the engine); a desktop shell's `host.memory` reports the machine's real RAM.
// Budgets that scale with RAM (Undo history today) read it here, so a browser gets exactly today's
// value and a desktop shell gets the real one. Never used for caps that guard stored data or exports.

import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

const GIB = 1024 * 1024 * 1024;

/** The host's real RAM in bytes, once `memory.limits` has answered; null until then or on the web. */
let hostDeviceMemoryBytes = null as number | null;
let priming = null as Promise<number | null> | null;
let primedHost = null as PlatformHost | null;

/**
 * Asks the host for its RAM once and caches the answer for the synchronous readers below. On the
 * web (`host.memory` is null) it resolves to null and changes nothing. A failed or malformed reply
 * leaves the browser reading in place.
 */
export function primeDeviceMemoryFromHost(host: PlatformHost = getPlatformHost()): Promise<number | null> {
  if (priming !== null && primedHost === host) return priming;
  primedHost = host;
  const memory = host.memory;
  if (memory === null) {
    priming = Promise.resolve(null);
    return priming;
  }
  priming = (async () => {
    try {
      const reply = await memory.limits({});
      if (reply.ok && Number.isSafeInteger(reply.value.deviceMemoryBytes) && reply.value.deviceMemoryBytes > 0) {
        hostDeviceMemoryBytes = reply.value.deviceMemoryBytes;
      }
    } catch {
      // The browser reading stays in place.
    }
    return hostDeviceMemoryBytes;
  })();
  return priming;
}

/**
 * The device's RAM in GiB: the host's real RAM when a desktop shell has answered, else
 * `navigator.deviceMemory` exactly as a browser reports it, else null. The first read under a
 * desktop host starts the host query and answers the browser reading until it settles.
 */
export function readDeviceMemoryGb(): number | null {
  if (hostDeviceMemoryBytes !== null) return hostDeviceMemoryBytes / GIB;
  if (getPlatformHost().memory !== null) void primeDeviceMemoryFromHost();
  const raw = (globalThis.navigator as { deviceMemory?: unknown } | undefined)?.deviceMemory;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

/**
 * The host's real RAM in bytes, and only the host's: null on the web, and null under a desktop
 * host until `memory.limits` has answered well (a failed or malformed reply stays null). Never the
 * browser reading, so callers that must not scale from `navigator.deviceMemory` can tell the two
 * apart. Like `readDeviceMemoryGb`, the first read under a desktop host starts the query.
 */
export function readHostDeviceMemoryBytes(): number | null {
  if (hostDeviceMemoryBytes !== null) return hostDeviceMemoryBytes;
  if (getPlatformHost().memory !== null) void primeDeviceMemoryFromHost();
  return null;
}

/** Test seam: forgets the cached host answer. */
export function resetDeviceMemoryForTests(): void {
  hostDeviceMemoryBytes = null;
  priming = null;
  primedHost = null;
}
