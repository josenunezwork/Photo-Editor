import { describe, expect, it, vi } from 'vitest';

import { createRunWakeLock } from './runWakeLock';

function fakePage(initial: DocumentVisibilityState = 'visible') {
  const listeners = new Set<() => void>();
  return {
    visibilityState: initial,
    addEventListener: vi.fn((type: string, listener: () => void) => { if (type === 'visibilitychange') listeners.add(listener); }),
    removeEventListener: vi.fn((type: string, listener: () => void) => { if (type === 'visibilitychange') listeners.delete(listener); }),
    setVisibility(state: DocumentVisibilityState) {
      this.visibilityState = state;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
  };
}

function fakeWakeLock() {
  const sentinels: Array<{ released: boolean; release: ReturnType<typeof vi.fn>; drop: () => void }> = [];
  const wakeLock = {
    request: vi.fn(async (_type: 'screen') => {
      let onRelease: (() => void) | null = null;
      const sentinel = {
        released: false,
        release: vi.fn(async () => { sentinel.released = true; }),
        addEventListener: (_event: 'release', listener: () => void) => { onRelease = listener; },
        // The browser releasing the lock on its own, as when the page is hidden.
        drop: () => { sentinel.released = true; onRelease?.(); },
      };
      sentinels.push(sentinel);
      return sentinel;
    }),
  };
  return { wakeLock, sentinels };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createRunWakeLock', () => {
  it('requests a screen lock when a run starts and releases it when the run stops', async () => {
    const page = fakePage();
    const { wakeLock, sentinels } = fakeWakeLock();
    const lock = createRunWakeLock({ wakeLock, document: page as never });

    lock.acquire();
    lock.acquire();
    await settle();
    expect(wakeLock.request).toHaveBeenCalledTimes(1);
    expect(wakeLock.request).toHaveBeenCalledWith('screen');

    lock.release();
    expect(sentinels[0]!.release).toHaveBeenCalledTimes(1);
    expect(page.listenerCount()).toBe(0);
  });

  it('requests the lock again when the page comes back from hidden', async () => {
    const page = fakePage();
    const { wakeLock, sentinels } = fakeWakeLock();
    const lock = createRunWakeLock({ wakeLock, document: page as never });
    lock.acquire();
    await settle();

    sentinels[0]!.drop();
    page.setVisibility('hidden');
    await settle();
    expect(wakeLock.request).toHaveBeenCalledTimes(1);

    page.setVisibility('visible');
    await settle();
    expect(wakeLock.request).toHaveBeenCalledTimes(2);

    lock.release();
    expect(sentinels[1]!.release).toHaveBeenCalledTimes(1);
    page.setVisibility('hidden');
    page.setVisibility('visible');
    await settle();
    expect(wakeLock.request).toHaveBeenCalledTimes(2);
  });

  it('releases a lock that arrives after the run already stopped', async () => {
    const { wakeLock, sentinels } = fakeWakeLock();
    const lock = createRunWakeLock({ wakeLock, document: fakePage() as never });
    lock.acquire();
    lock.release();
    await settle();
    expect(sentinels[0]!.release).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a lock while the page is hidden, and asks once it is shown', async () => {
    const page = fakePage('hidden');
    const { wakeLock } = fakeWakeLock();
    const lock = createRunWakeLock({ wakeLock, document: page as never });
    lock.acquire();
    await settle();
    expect(wakeLock.request).not.toHaveBeenCalled();
    page.setVisibility('visible');
    await settle();
    expect(wakeLock.request).toHaveBeenCalledTimes(1);
    lock.release();
  });

  it('is a silent no-op where the API is missing, refused or throws', async () => {
    const missing = createRunWakeLock({ wakeLock: null, document: fakePage() as never });
    expect(() => { missing.acquire(); missing.release(); }).not.toThrow();

    const refused = createRunWakeLock({ wakeLock: { request: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) }, document: fakePage() as never });
    refused.acquire();
    await settle();
    expect(() => refused.release()).not.toThrow();

    const throwing = createRunWakeLock({ wakeLock: { request: () => { throw new TypeError('unsupported'); } }, document: null });
    expect(() => { throwing.acquire(); throwing.release(); }).not.toThrow();

    // The Node test realm has no navigator.wakeLock; the default environment must still be safe.
    const ambient = createRunWakeLock();
    expect(() => { ambient.acquire(); ambient.release(); }).not.toThrow();
  });
});
