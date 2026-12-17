/** A failed browser start must still close the egress sink and the HTTP listener, even when browser.close() rejects. */
import { describe, expect, it, vi } from 'vitest';

const stand = vi.hoisted(() => ({ sinkClose: vi.fn(async () => undefined) }));
vi.mock('../cli/loopbackEgress', async importOriginal => {
  const actual = await importOriginal<typeof import('../cli/loopbackEgress')>();
  return { ...actual, startEgressSink: async () => ({ port: 9, close: stand.sinkClose }) };
});
vi.mock('@playwright/test', () => ({
  chromium: {
    launch: async () => ({
      newContext: async () => { throw new Error('context creation failed'); },
      close: async () => { throw new Error('browser close failed'); },
    }),
  },
}));

const { startBrowserColorDecoder } = await import('./decode');

describe('startBrowserColorDecoder cleanup', () => {
  it('closes the sink when startup fails and browser.close() rejects', async () => {
    await expect(startBrowserColorDecoder()).rejects.toThrow();
    expect(stand.sinkClose).toHaveBeenCalledTimes(1);
  });
});
