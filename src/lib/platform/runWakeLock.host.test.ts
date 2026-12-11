import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformBackgroundSection, type PlatformHost } from './host/platformHost';
import { createRunWakeLock } from './runWakeLock';

const ID = '0123456789abcdef0123456789abcdef';
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

function fakeBackground(hold?: () => Promise<unknown>) {
  const section = {
    hold: vi.fn(hold ?? (async () => ({ ok: true, value: { id: ID } }))),
    release: vi.fn(async () => ({ ok: true, value: null })),
  };
  return { section, typed: section as unknown as PlatformBackgroundSection };
}

function install(background: PlatformBackgroundSection | null): void {
  installPlatformHost({ ...webPlatformHost, background } as PlatformHost);
}

function fakePage() {
  const listeners = new Set<() => void>();
  return {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: ((_t: string, l: () => void) => { listeners.add(l); }) as Document['addEventListener'],
    removeEventListener: ((_t: string, l: () => void) => { listeners.delete(l); }) as Document['removeEventListener'],
    fire() { for (const l of [...listeners]) l(); },
  };
}

function fakeWakeLock() {
  return { request: vi.fn(async () => ({ released: false, release: vi.fn(async () => undefined) })) };
}

describe('run wake lock with a host background section', () => {
  it('takes one hold per acquire and releases it on release', async () => {
    const { section, typed } = fakeBackground();
    install(typed);
    const lock = createRunWakeLock({ wakeLock: null, document: null });
    lock.acquire();
    lock.acquire();
    await flush();
    expect(section.hold).toHaveBeenCalledTimes(1);
    expect(section.release).not.toHaveBeenCalled();
    lock.release();
    lock.release();
    await flush();
    expect(section.release).toHaveBeenCalledTimes(1);
    expect(section.release).toHaveBeenCalledWith({ id: ID });
  });

  it('takes no extra holds when the page visibility changes', async () => {
    const { section, typed } = fakeBackground();
    install(typed);
    const page = fakePage();
    const lock = createRunWakeLock({ wakeLock: fakeWakeLock(), document: page });
    lock.acquire();
    page.fire();
    page.fire();
    await flush();
    expect(section.hold).toHaveBeenCalledTimes(1);
    lock.release();
  });

  it('releases a hold that arrives after release, and does not release on a bare release', async () => {
    let resolveHold: (value: unknown) => void = () => undefined;
    const { section, typed } = fakeBackground(() => new Promise((resolve) => { resolveHold = resolve; }));
    install(typed);
    const lock = createRunWakeLock({ wakeLock: null, document: null });
    lock.release();
    expect(section.release).not.toHaveBeenCalled();
    lock.acquire();
    lock.release();
    resolveHold({ ok: true, value: { id: ID } });
    await flush();
    expect(section.release).toHaveBeenCalledTimes(1);
  });

  it('stays silent when a hold throws, rejects or is refused', async () => {
    for (const hold of [
      () => { throw new Error('boom'); },
      async () => { throw new Error('boom'); },
      async () => ({ ok: false, code: 'unavailable' }),
    ]) {
      const { section, typed } = fakeBackground(hold as () => Promise<unknown>);
      install(typed);
      const lock = createRunWakeLock({ wakeLock: null, document: null });
      expect(() => lock.acquire()).not.toThrow();
      await flush();
      expect(() => lock.release()).not.toThrow();
      await flush();
      expect(section.release).not.toHaveBeenCalled();
    }
  });

  it('leaves the wake-lock calls as they are without a host section', async () => {
    install(null);
    const withHost = fakeWakeLock();
    const lock = createRunWakeLock({ wakeLock: withHost, document: fakePage() });
    lock.acquire();
    await flush();
    lock.release();
    const baseline = fakeWakeLock();
    const plain = createRunWakeLock({ wakeLock: baseline, document: fakePage(), background: null });
    plain.acquire();
    await flush();
    plain.release();
    expect(withHost.request.mock.calls).toEqual(baseline.request.mock.calls);
    expect(withHost.request).toHaveBeenCalledTimes(1);
  });
});
