import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { primeDeviceMemoryFromHost, readDeviceMemoryGb, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { DESKTOP_BRIDGE_GLOBAL, DESKTOP_BRIDGE_VERSION } from '@/lib/platform/host/desktopBridgeContract';
import { bootPlatformHost, getPlatformHost, installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import {
  DESKTOP_ADMISSION_CEILING_CAP_BYTES,
  DOCUMENT_BYTE_ADMISSION_CEILING_BYTES,
  admitDocumentByteGrowth,
  documentByteAdmissionCeilingBytes,
  documentByteAdmissionDesktopCeilingReads,
} from './documentByteAdmission';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { MAX_DOCUMENT_TABS_SESSION_BYTES } from './documentTabs';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function desktopHost(limits: () => Promise<unknown>): PlatformHost {
  return Object.freeze({ ...webPlatformHost, memory: Object.freeze({ limits }) }) as unknown as PlatformHost;
}

function answering(deviceMemoryBytes: number): PlatformHost {
  return desktopHost(async () => ({ ok: true, value: { heapLimitBytes: 4 * GIB, deviceMemoryBytes } }));
}

async function installDesktop(host: PlatformHost): Promise<void> {
  installPlatformHost(host);
  await primeDeviceMemoryFromHost(host);
}

beforeEach(() => {
  resetDeviceMemoryForTests();
  installPlatformHost(webPlatformHost);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetDeviceMemoryForTests();
  installPlatformHost(webPlatformHost);
});

describe('documentByteAdmissionCeilingBytes', () => {
  it('is exactly the web constant on the web, for any navigator.deviceMemory, and never takes the desktop branch', () => {
    const reads = documentByteAdmissionDesktopCeilingReads();
    for (const deviceMemory of [undefined, 0.25, 2, 4, 8, 32, 64]) {
      vi.stubGlobal('navigator', deviceMemory === undefined ? {} : { deviceMemory });
      expect(documentByteAdmissionCeilingBytes()).toBe(1 * GIB);
    }
    expect(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES).toBe(MAX_DOCUMENT_TABS_SESSION_BYTES);
    expect(documentByteAdmissionDesktopCeilingReads()).toBe(reads);
  });

  it.each([
    [4, 1 * GIB],
    [8, 1 * GIB],
    [16, 2 * GIB],
    [18, 2.25 * GIB],
    [24, 3 * GIB],
    [32, 3 * GIB],
    [64, 3 * GIB],
    [128, 3 * GIB],
  ])('on a %i GiB desktop host is RAM / 8 clamped to 1-3 GiB', async (ramGib, expected) => {
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    await installDesktop(answering(ramGib * GIB));
    const reads = documentByteAdmissionDesktopCeilingReads();
    const ceiling = documentByteAdmissionCeilingBytes();
    expect(ceiling).toBe(expected);
    expect(ceiling).toBeLessThanOrEqual(DESKTOP_ADMISSION_CEILING_CAP_BYTES);
    expect(ceiling).toBeGreaterThanOrEqual(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    expect(documentByteAdmissionDesktopCeilingReads()).toBe(reads + 1);
  });

  it.each([
    ['an error reply', async () => ({ ok: false, code: 'unavailable' })],
    ['a throwing call', async () => { throw new Error('ipc down'); }],
    ['a fractional RAM', async () => ({ ok: true, value: { heapLimitBytes: 4 * GIB, deviceMemoryBytes: 16.5 * GIB + 0.5 } })],
    ['a zero RAM', async () => ({ ok: true, value: { heapLimitBytes: 4 * GIB, deviceMemoryBytes: 0 } })],
    ['a string RAM', async () => ({ ok: true, value: { heapLimitBytes: 4 * GIB, deviceMemoryBytes: '17179869184' } })],
  ])('falls back to 1 GiB on %s, even when the browser reports 8 GiB', async (_label, limits) => {
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    await installDesktop(desktopHost(limits));
    expect(readDeviceMemoryGb()).toBe(8);
    expect(documentByteAdmissionCeilingBytes()).toBe(1 * GIB);
  });

  it('answers 1 GiB before the host has answered, then the scaled value', async () => {
    let answer = (_value: unknown) => {};
    const host = desktopHost(() => new Promise((resolve) => { answer = resolve; }));
    installPlatformHost(host);
    expect(documentByteAdmissionCeilingBytes()).toBe(1 * GIB);
    answer({ ok: true, value: { heapLimitBytes: 4 * GIB, deviceMemoryBytes: 16 * GIB } });
    await primeDeviceMemoryFromHost(host);
    expect(documentByteAdmissionCeilingBytes()).toBe(2 * GIB);
  });
});

describe('24 MP duplicate with history', () => {
  function photo(layerCount: number): Document {
    const layers = Array.from({ length: layerCount }, (_, index) => createRasterLayer({ name: `Layer ${index}`, width: 6000, height: 4000 }));
    return createDocument({ name: 'Synthetic 24 MP', width: 6000, height: 4000, layers });
  }
  const input = { beforeDocument: photo(1), afterDocument: photo(2), historyBytes: 700 * MIB };
  const afterBytes = 700 * MIB + 2 * 6000 * 4000 * 8;

  it('is refused on the web exactly as main', () => {
    const reads = documentByteAdmissionDesktopCeilingReads();
    expect(admitDocumentByteGrowth(input)).toEqual({
      admitted: false,
      refusal: {
        code: 'document-bytes-over-ceiling',
        message: `This change would grow the document to about ${byteSizeAndLimit(afterBytes, 1 * GIB).join(', above the ')} in-session safety limit. Reduce the target size, or remove layers, masks, or history first.`,
        predictedBytes: afterBytes,
        ceilingBytes: 1 * GIB,
      },
    });
    expect(documentByteAdmissionDesktopCeilingReads()).toBe(reads);
  });

  it('is admitted on a 16 GiB desktop host, and refused there when the host never answered', async () => {
    const reads = documentByteAdmissionDesktopCeilingReads();
    await installDesktop(answering(16 * GIB));
    expect(admitDocumentByteGrowth(input)).toEqual({ admitted: true });
    expect(documentByteAdmissionDesktopCeilingReads()).toBe(reads + 1);
    resetDeviceMemoryForTests();
    await installDesktop(desktopHost(async () => ({ ok: false, code: 'unavailable' })));
    expect(admitDocumentByteGrowth(input).admitted).toBe(false);
  });
});

describe('bootPlatformHost primes the host RAM', () => {
  const bridge = { version: DESKTOP_BRIDGE_VERSION, invoke: () => undefined, on: () => () => undefined };

  it('primes once, right after a desktop host with memory installs, and still mounts', async () => {
    const host = answering(16 * GIB);
    const order: string[] = [];
    const primeMemory = vi.fn(async (primed: PlatformHost) => {
      order.push('prime');
      expect(getPlatformHost()).toBe(primed);
      return primeDeviceMemoryFromHost(primed);
    });
    await bootPlatformHost(() => { order.push('mount'); }, {
      scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge },
      load: async () => ({ createDesktopPlatformHost: async () => host }),
      primeMemory,
    });
    expect(primeMemory).toHaveBeenCalledTimes(1);
    expect(primeMemory).toHaveBeenCalledWith(host);
    expect(order).toEqual(['prime', 'mount']);
    await primeMemory.mock.results[0]!.value;
    expect(documentByteAdmissionCeilingBytes()).toBe(2 * GIB);
  });

  it('primes by default through deviceMemoryBudget', async () => {
    const host = answering(32 * GIB);
    await bootPlatformHost(() => undefined, {
      scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge },
      load: async () => ({ createDesktopPlatformHost: async () => host }),
    });
    await vi.waitFor(() => expect(documentByteAdmissionCeilingBytes()).toBe(3 * GIB));
  });

  it('never primes for the web host or a desktop host without memory, and a failing primer still mounts', async () => {
    const primeMemory = vi.fn(async () => null);
    const mount = vi.fn();
    expect(bootPlatformHost(mount, { scope: {}, primeMemory })).toBeUndefined();
    await bootPlatformHost(mount, {
      scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge },
      load: async () => ({ createDesktopPlatformHost: async () => Object.freeze({ ...webPlatformHost }) as PlatformHost }),
      primeMemory,
    });
    expect(primeMemory).not.toHaveBeenCalled();
    const rejecting = vi.fn(() => Promise.reject(new Error('gone')));
    const throwing = vi.fn(() => { throw new Error('sync'); });
    for (const failing of [rejecting, throwing]) {
      await bootPlatformHost(mount, {
        scope: { [DESKTOP_BRIDGE_GLOBAL]: bridge },
        load: async () => ({ createDesktopPlatformHost: async () => answering(16 * GIB) }),
        primeMemory: failing,
      });
      expect(failing).toHaveBeenCalledTimes(1);
      expect(getPlatformHost()).not.toBe(webPlatformHost);
    }
    expect(mount).toHaveBeenCalledTimes(4);
  });
});
