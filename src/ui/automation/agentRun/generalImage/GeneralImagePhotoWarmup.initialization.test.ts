import { expect, it, vi } from 'vitest';

it('imports without reading session setup before the component mounts', async () => {
  const readSetup = vi.fn(() => { throw new Error('Session setup is not initialized'); });
  vi.resetModules();
  vi.doMock('./generalImageSessionSetup', () => ({
    get generalImageSessionSetup() { return readSetup(); },
  }));
  try {
    const module = await import('./GeneralImagePhotoWarmup');
    expect(module.GeneralImagePhotoWarmup).toBeTypeOf('function');
    expect(readSetup).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('./generalImageSessionSetup');
    vi.resetModules();
  }
});
