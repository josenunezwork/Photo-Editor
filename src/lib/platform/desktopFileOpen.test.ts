import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { mimeForName, OPEN_MAX_ATTEMPTS, startDesktopFileOpen } from './desktopFileOpen';

function fakeHost(batches: Array<Array<{ name: string; bytes: Uint8Array }>>) {
  let listener = () => undefined as void;
  const takeOpened = vi.fn(async () => ({ ok: true, value: { files: batches.shift() ?? [] } }));
  const unsubscribe = vi.fn();
  const host = { ...webPlatformHost, files: { dragOut: vi.fn(), takeOpened, onOpened: (fn: () => void) => { listener = fn; return unsubscribe; } } } as unknown as PlatformHost;
  return { host, takeOpened, unsubscribe, fire: () => listener() };
}

describe('desktop file open', () => {
  it('does nothing on the web', () => {
    const drop = vi.fn();
    startDesktopFileOpen({ host: webPlatformHost, drop })();
    expect(drop).not.toHaveBeenCalled();
  });

  it('takes the queued files at start and drops them as Files with image types', async () => {
    const f = fakeHost([[{ name: 'a.PNG', bytes: Uint8Array.from([1, 2]) }, { name: 'b.heic', bytes: Uint8Array.from([3]) }]]);
    const drop = vi.fn(() => true);
    startDesktopFileOpen({ host: f.host, drop });
    await vi.waitFor(() => expect(drop).toHaveBeenCalledTimes(1));
    const files = (drop.mock.calls[0] as unknown as [File[]])[0];
    expect(files.map(file => [file.name, file.type, file.size])).toEqual([['a.PNG', 'image/png', 2], ['b.heic', 'image/heic', 1]]);
  });

  it('takes again on files.opened, and retries a drop nothing consumed, then gives up', async () => {
    const f = fakeHost([[], [{ name: 'c.jpg', bytes: Uint8Array.from([1]) }]]);
    const drop = vi.fn(() => false);
    const timers = [] as Array<() => void>;
    const stop = startDesktopFileOpen({ host: f.host, drop, setTimer: (fn) => { timers.push(fn); return 0; } });
    await vi.waitFor(() => expect(f.takeOpened).toHaveBeenCalledTimes(1));
    f.fire();
    await vi.waitFor(() => expect(drop).toHaveBeenCalledTimes(1));
    for (let i = 0; i < OPEN_MAX_ATTEMPTS + 5 && timers.length > 0; i += 1) timers.shift()?.();
    expect(drop).toHaveBeenCalledTimes(OPEN_MAX_ATTEMPTS);
    stop();
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('maps extensions to types', () => {
    expect(mimeForName('x.TIFF')).toBe('image/tiff');
    expect(mimeForName('x.bin')).toBe('');
  });
});
