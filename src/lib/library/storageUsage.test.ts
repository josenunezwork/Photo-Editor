import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import {
  browserStoragePersisted,
  estimateBrowserStorage,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
  storageMeterMeta,
} from './storageUsage';
import { askToKeepProjectsAfterSave, onProjectsKeptAfterSave, resetKeepProjectsAskForTests } from './storagePersistence';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => {
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
});

describe('estimateBrowserStorage', () => {
  it('returns a clamped estimate when navigator.storage.estimate is supported', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: 12_345, quota: 1_000_000 }) },
    });

    expect(await estimateBrowserStorage()).toEqual({ usageBytes: 12_345, quotaBytes: 1_000_000 });
  });

  it('clamps non-finite / missing reported values to zero', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: undefined, quota: Number.NaN }) },
    });

    expect(await estimateBrowserStorage()).toEqual({ usageBytes: 0, quotaBytes: 0 });
  });

  it('returns null when the storage API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await estimateBrowserStorage()).toBeNull();

    vi.stubGlobal('navigator', { storage: {} });
    expect(await estimateBrowserStorage()).toBeNull();
  });

  it('returns null (never throws) when estimate() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.reject(new Error('denied')) },
    });

    expect(await estimateBrowserStorage()).toBeNull();
  });

  it('clamps negative and infinite estimate values to zero, and returns null if estimate resolves to null', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: -50, quota: Number.POSITIVE_INFINITY }) },
    });
    expect(await estimateBrowserStorage()).toEqual({ usageBytes: 0, quotaBytes: 0 });

    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve(null as unknown as StorageEstimate) },
    });
    expect(await estimateBrowserStorage()).toBeNull();
  });
});

describe('browserStoragePersisted', () => {
  it('reports a persisted origin', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(true) } });
    expect(await browserStoragePersisted()).toBe(true);
  });

  it('reports a best-effort origin the browser may clear', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(false) } });
    expect(await browserStoragePersisted()).toBe(false);
  });

  it('returns null when the persistence API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await browserStoragePersisted()).toBeNull();

    vi.stubGlobal('navigator', { storage: {} });
    expect(await browserStoragePersisted()).toBeNull();
  });

  it('returns null (never throws) when persisted() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { persisted: () => Promise.reject(new Error('denied')) },
    });

    expect(await browserStoragePersisted()).toBeNull();
  });

  it('never asks for persistence as a side effect of reading it', async () => {
    // Firefox prompts on `persist()`; a prompt raised by a passive read on hub
    // load would be worse than the sentence this gate exists to correct.
    const persist = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(false), persist } });

    expect(await browserStoragePersisted()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('requestBrowserStoragePersistence', () => {
  it('reports a granted request', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.resolve(true) } });
    expect(await requestBrowserStoragePersistence()).toBe(true);
  });

  it('reports a refused request', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.resolve(false) } });
    expect(await requestBrowserStoragePersistence()).toBe(false);
  });

  it('reports false when the persist API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestBrowserStoragePersistence()).toBe(false);

    vi.stubGlobal('navigator', { storage: {} });
    expect(await requestBrowserStoragePersistence()).toBe(false);
  });

  it('reports false (never throws) when persist() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { persist: () => Promise.reject(new Error('denied')) },
    });

    expect(await requestBrowserStoragePersistence()).toBe(false);
  });
});

describe('askToKeepProjectsAfterSave', () => {
  const CHROME = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36';
  const FIREFOX = 'Mozilla/5.0 (Macintosh; rv:150.0) Gecko/20100101 Firefox/150.0';
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function browser(userAgent: string, persist: () => Promise<boolean>, options: { persisted?: boolean; touched?: boolean } = {}) {
    const request = vi.fn(persist);
    vi.stubGlobal('navigator', { userAgent, userActivation: { hasBeenActive: options.touched ?? true },
      storage: { persisted: () => Promise.resolve(options.persisted ?? false), persist: request } });
    return request;
  }

  function storedKeys() {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } });
  }

  beforeEach(() => {
    resetKeepProjectsAskForTests();
    storedKeys();
  });

  it('asks on the first save only, and tells the Projects page when the browser agrees', async () => {
    const request = browser(CHROME, () => Promise.resolve(true));
    const kept = vi.fn();
    onProjectsKeptAfterSave(kept);
    askToKeepProjectsAfterSave();
    askToKeepProjectsAfterSave();
    await settle();
    askToKeepProjectsAfterSave();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it('never asks before the person has touched the page, then asks once they have', async () => {
    const early = browser(CHROME, () => Promise.resolve(true), { touched: false });
    askToKeepProjectsAfterSave();
    await settle();
    expect(early).not.toHaveBeenCalled();
    const later = browser(CHROME, () => Promise.resolve(true));
    askToKeepProjectsAfterSave();
    await settle();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('does not ask when storage is already protected', async () => {
    const request = browser(CHROME, () => Promise.resolve(true), { persisted: true });
    askToKeepProjectsAfterSave();
    await settle();
    expect(request).not.toHaveBeenCalled();
  });

  it('asks a browser without a prompt again on the next visit after a refusal', async () => {
    const request = browser(CHROME, () => Promise.resolve(false));
    for (let visit = 0; visit < 2; visit++) {
      resetKeepProjectsAskForTests();
      askToKeepProjectsAfterSave();
      await settle();
    }
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('asks Firefox once ever, whether a save or the button asked first', async () => {
    const request = browser(FIREFOX, () => Promise.resolve(false));
    for (let visit = 0; visit < 3; visit++) {
      resetKeepProjectsAskForTests();
      askToKeepProjectsAfterSave();
      await settle();
    }
    expect(request).toHaveBeenCalledTimes(1);

    storedKeys();
    await requestBrowserStoragePersistence();
    resetKeepProjectsAskForTests();
    askToKeepProjectsAfterSave();
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('leaves Firefox alone when it cannot remember having asked', async () => {
    const request = browser(FIREFOX, () => Promise.resolve(false));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked'); } });
    askToKeepProjectsAfterSave();
    await settle();
    expect(request).not.toHaveBeenCalled();
  });

  it('stays quiet when the browser refuses, fails or has no such feature', async () => {
    const kept = vi.fn();
    for (const answer of [() => Promise.resolve(false), () => Promise.reject(new Error('broken')), () => { throw new Error('broken'); }]) {
      resetKeepProjectsAskForTests();
      onProjectsKeptAfterSave(kept);
      browser(CHROME, answer);
      expect(() => askToKeepProjectsAfterSave()).not.toThrow();
      await settle();
    }
    resetKeepProjectsAskForTests();
    vi.stubGlobal('navigator', {});
    expect(() => askToKeepProjectsAfterSave()).not.toThrow();
    await settle();
    expect(kept).not.toHaveBeenCalled();
  });

  it('stops notifying a listener after it unsubscribes before the persistence grant resolves', async () => {
    let resolvePersist!: (granted: boolean) => void;
    browser(CHROME, () => new Promise<boolean>((resolve) => { resolvePersist = resolve; }));
    const kept = vi.fn();
    const unsubscribe = onProjectsKeptAfterSave(kept);

    askToKeepProjectsAfterSave();
    await settle();
    unsubscribe();
    resolvePersist(true);
    await settle();

    expect(kept).not.toHaveBeenCalled();
  });

  it.fails('still notifies later grant listeners if an earlier onProjectsKeptAfterSave listener throws', async () => {
    // Defect at src/lib/library/storagePersistence.ts:91:
    // `grantListeners.forEach((listener) => listener())` aborts on the first throwing listener and `.catch(() => undefined)`
    // swallows the error, so later subscribers never learn that persistent storage was granted.
    browser(CHROME, () => Promise.resolve(true));
    const second = vi.fn();
    onProjectsKeptAfterSave(() => { throw new Error('stale subscriber failed'); });
    onProjectsKeptAfterSave(second);

    askToKeepProjectsAfterSave();
    await settle();

    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('storageMeterMeta', () => {
  it('computes a rounded, clamped percentage and human labels', () => {
    const meta = storageMeterMeta(500, 1000);
    expect(meta.percent).toBe(50);
    expect(meta.percentLabel).toBe('50%');
    expect(meta.usageLabel).toBe('500 B');
    expect(meta.quotaLabel).toBe('1000 B');
    expect(meta.ariaLabel).toBe('GIMPshop browser storage, 500 B of 1000 B (50%)');
  });

  it('guards against a zero quota rather than dividing by zero', () => {
    const meta = storageMeterMeta(500, 0);
    expect(meta.percent).toBe(0);
    expect(meta.percentLabel).toBe('0%');
  });

  it('clamps an over-quota usage to 100 percent', () => {
    expect(storageMeterMeta(2000, 1000).percent).toBe(100);
  });
});

describe('LIBRARY_STORAGE_COPY and storageMeterMeta across platforms', () => {
  it('keeps browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: ask this browser not to clear your projects when space runs low',
    );
    expect(LIBRARY_STORAGE_COPY.keepDescription).toBe(
      'Ask this browser not to clear your projects when space runs low',
    );
    expect(LIBRARY_STORAGE_COPY.bestEffort).toContain('saved in this browser on this device');
    expect(LIBRARY_STORAGE_COPY.persisted).toContain('This browser has agreed to keep that storage');
    expect(LIBRARY_STORAGE_COPY.dockFragment).toBe(
      ' — named collections of documents, saved in this browser',
    );
    expect(LIBRARY_STORAGE_COPY.keepGranted).toBe('This browser will keep your projects.');
    expect(LIBRARY_STORAGE_COPY.keepRefused).toContain('This browser did not grant persistent storage.');
    expect(storageMeterMeta(500, 1000).ariaLabel).toBe(
      'GIMPshop browser storage, 500 B of 1000 B (50%)',
    );
  });

  it('says projects are stored on this Mac on desktop, with no browser words', () => {
    installPlatformHost(desktopHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: projects are stored on this Mac',
    );
    expect(LIBRARY_STORAGE_COPY.keepDescription).toBe('Projects are stored on this Mac');
    expect(LIBRARY_STORAGE_COPY.bestEffort).toBe(
      'Projects are named collections of your documents, stored on this Mac.',
    );
    expect(LIBRARY_STORAGE_COPY.persisted).toBe(
      'Projects are named collections of your documents, stored on this Mac.',
    );
    expect(LIBRARY_STORAGE_COPY.dockFragment).toBe(
      ' — named collections of documents, stored on this Mac',
    );
    expect(LIBRARY_STORAGE_COPY.keepGranted).toBe('Your projects are stored on this Mac.');
    expect(LIBRARY_STORAGE_COPY.keepRefused).toBe(
      'Could not update storage persistence. Your projects are still stored on this Mac.',
    );
    const meter = storageMeterMeta(500, 1000);
    expect(meter.ariaLabel).toBe('Saved on this Mac, 500 B of 1000 B (50%)');

    const allDesktopCopy = [
      LIBRARY_STORAGE_COPY.bestEffort,
      LIBRARY_STORAGE_COPY.persisted,
      LIBRARY_STORAGE_COPY.dockFragment,
      LIBRARY_STORAGE_COPY.keepLabel,
      LIBRARY_STORAGE_COPY.keepDescription,
      LIBRARY_STORAGE_COPY.keepTooltip,
      LIBRARY_STORAGE_COPY.keepGranted,
      LIBRARY_STORAGE_COPY.keepRefused,
      meter.ariaLabel,
    ];
    for (const line of allDesktopCopy) {
      expect(line, line).not.toMatch(/browser/iu);
    }
  });

  it('reads the host per use so switching back to web restores web copy', () => {
    installPlatformHost(desktopHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: projects are stored on this Mac',
    );
    installPlatformHost(webPlatformHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: ask this browser not to clear your projects when space runs low',
    );
  });
});
