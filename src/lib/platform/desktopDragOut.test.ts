import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { canDragOut, dragResultOut, resultDragProps } from './desktopDragOut';

function fakeHost(dragOut: (r: { name: string; bytes: Uint8Array }) => Promise<{ ok: boolean }>): PlatformHost {
  return { ...webPlatformHost, files: { dragOut, takeOpened: vi.fn(), onOpened: vi.fn() } } as unknown as PlatformHost;
}

describe('desktop drag-out', () => {
  it('is unavailable on the web and changes nothing there', async () => {
    expect(canDragOut(webPlatformHost)).toBe(false);
    expect(await dragResultOut(new Blob([new Uint8Array([1])]), 'a.jpg', webPlatformHost)).toBe(false);
    expect(resultDragProps(new Blob(), 'a.jpg', webPlatformHost)).toEqual({});
  });

  it('sends the file bytes and name to the host', async () => {
    const dragOut = vi.fn(async () => ({ ok: true }));
    const host = fakeHost(dragOut);
    expect(await dragResultOut(new Blob([new Uint8Array([9, 8, 7])]), 'r.jpg', host)).toBe(true);
    expect(dragOut).toHaveBeenCalledTimes(1);
    const arg = (dragOut.mock.calls[0] as unknown as [{ name: string; bytes: Uint8Array }])[0];
    expect(arg.name).toBe('r.jpg');
    expect([...arg.bytes]).toEqual([9, 8, 7]);
  });

  it('refuses empty files and survives a host failure', async () => {
    const dragOut = vi.fn(async () => { throw new Error('x'); });
    expect(await dragResultOut(new Blob([]), 'r.jpg', fakeHost(dragOut))).toBe(false);
    expect(dragOut).not.toHaveBeenCalled();
    expect(await dragResultOut(new Blob([new Uint8Array([1])]), 'r.jpg', fakeHost(dragOut))).toBe(false);
  });

  it('dragstart on a desktop host prevents the browser drag and starts the native one', async () => {
    const dragOut = vi.fn(async () => ({ ok: true }));
    const props = resultDragProps(new Blob([new Uint8Array([5])]), 'r.png', fakeHost(dragOut));
    expect(props.draggable).toBe(true);
    const preventDefault = vi.fn();
    props.onDragStart?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(dragOut).toHaveBeenCalledTimes(1));
  });
});
