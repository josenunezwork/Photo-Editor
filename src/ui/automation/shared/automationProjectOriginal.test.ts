import { afterEach, describe, expect, it, vi } from 'vitest';
import { retainAutomationProjectOriginal } from './automationProjectOriginal';

afterEach(() => vi.unstubAllGlobals());

describe('explicit local-original retention', () => {
  it('refuses unavailable local storage without falling back to a remote or temporary source', async () => {
    vi.stubGlobal('navigator', { storage: {} });
    await expect(retainAutomationProjectOriginal(new File(['camera'], 'camera.jpg'))).rejects.toThrow(/unavailable/);
  });
  it('writes exact supplied bytes under a generated local identity and permits discarding an unattached file', async () => {
    const writer = { write: vi.fn(), close: vi.fn() };
    const handle = { createWritable: vi.fn(async () => writer) };
    const directory = { getFileHandle: vi.fn(async (_name: string, _options?: { create?: boolean }) => handle), removeEntry: vi.fn() };
    const getDirectoryHandle = vi.fn(async () => directory);
    vi.stubGlobal('navigator', { storage: { getDirectory: vi.fn(async () => ({ getDirectoryHandle })) } });
    const file = new File(['exact camera bytes'], 'camera.jpg', { type: 'image/jpeg' });
    const saved = await retainAutomationProjectOriginal(file);
    expect(getDirectoryHandle).toHaveBeenCalledWith('gimpshop-imported-originals', { create: true });
    expect(directory.getFileHandle).toHaveBeenCalledWith(expect.stringMatching(/^[\da-f-]+\.jpg$/), { create: true });
    expect(writer.write).toHaveBeenCalledWith(file);
    expect(writer.close).toHaveBeenCalled();
    expect(directory.removeEntry).not.toHaveBeenCalled();
    await saved.discardUnattached();
    expect(directory.removeEntry).toHaveBeenCalledWith(directory.getFileHandle.mock.calls[0][0]);
  });
  it('removes only its own unattached file when a local write fails', async () => {
    const writer = { write: vi.fn(async () => { throw new Error('Local quota exceeded'); }), close: vi.fn(), abort: vi.fn(async () => {}) };
    const directory = { getFileHandle: vi.fn(async (_name: string, _options?: { create?: boolean }) => ({ createWritable: vi.fn(async () => writer) })), removeEntry: vi.fn() };
    vi.stubGlobal('navigator', { storage: { getDirectory: vi.fn(async () => ({ getDirectoryHandle: vi.fn(async () => directory) })) } });
    await expect(retainAutomationProjectOriginal(new File(['camera'], 'camera.jpg'))).rejects.toThrow(/quota/);
    expect(writer.abort).toHaveBeenCalled();
    expect(directory.removeEntry).toHaveBeenCalledWith(directory.getFileHandle.mock.calls[0][0]);
  });
});
