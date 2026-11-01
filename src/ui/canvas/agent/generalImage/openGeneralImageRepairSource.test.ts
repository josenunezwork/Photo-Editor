import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import type { Document } from '@/model/Document';
import { openGeneralImageRepairSource } from './openGeneralImageRepairSource';

vi.mock('@/lib/automation/generalImage/cohortStore', () => ({ generalImageCohortStore: { readRepairSource: vi.fn(), isRepairSourceCurrent: vi.fn() } }));
import { generalImageCohortStore } from '@/lib/automation/generalImage/cohortStore';

async function fixture() {
  const bytes = new Uint8Array([1, 2, 3, 255]);
  const source = { png: new Blob(['png'], { type: 'image/png' }), name: 'source', width: 1, height: 1, sourcePixelDigest: await digestGeneralImagePixelBytes(bytes), context: { goal: 'goal' } };
  vi.mocked(generalImageCohortStore.readRepairSource).mockResolvedValue(source as never);
  vi.mocked(generalImageCohortStore.isRepairSourceCurrent).mockResolvedValue(true);
  const document = { id: 'doc', revision: 1 } as Document;
  const owner = { tabId: 'tab', document: new WeakRef(document), epoch: 1 };
  const capture = { binding: { documentId: 'doc', revision: 1, generation: 1 }, asset: { ...encodeGeneralImagePixels(1, 1, bytes)!, id: 'asset', name: 'source', role: 'source' as const }, sourceKey: null };
  const ports = { open: vi.fn(async (_file, before, stillAllowed, published) => { await before(); if (!stillAllowed()) return false; published(owner); return true; }), capture: vi.fn().mockResolvedValue(capture), ownerIsCurrent: vi.fn().mockReturnValue(true), generationIsCurrent: vi.fn().mockReturnValue(true) };
  return { owner, capture, ports };
}

describe('repair source opening', () => {
  it('returns the genuine capture and permanent document witness', async () => {
    const { owner, capture, ports } = await fixture();
    const result = await openGeneralImageRepairSource({} as never, new AbortController().signal, ports);
    expect(result).toMatchObject({ status: 'ready', owner, capture });
  });
  it('invalidates a ready capture when the canvas generation changes', async () => {
    const { ports } = await fixture();
    const result = await openGeneralImageRepairSource({} as never, new AbortController().signal, ports);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('Expected a capture.');
    expect(result.isCurrent()).toBe(true);
    ports.generationIsCurrent.mockReturnValue(false);
    expect(result.isCurrent()).toBe(false);
  });
  it('retains the opened owner when the canvas generation changes during capture', async () => {
    const { owner, capture, ports } = await fixture();
    ports.capture.mockImplementation(async () => { ports.generationIsCurrent.mockReturnValue(false); return capture; });
    expect(await openGeneralImageRepairSource({} as never, new AbortController().signal, ports)).toMatchObject({ status: 'opened-without-capture', owner });
  });
  it('retains the witness when capture fails after publication', async () => {
    const { owner, ports } = await fixture();
    ports.capture.mockRejectedValue(new Error('capture failed'));
    expect(await openGeneralImageRepairSource({} as never, new AbortController().signal, ports)).toMatchObject({ status: 'opened-without-capture', owner });
  });
  it('refuses a stale source before publication', async () => {
    const { ports } = await fixture();
    vi.mocked(generalImageCohortStore.isRepairSourceCurrent).mockResolvedValue(false);
    expect(await openGeneralImageRepairSource({} as never, new AbortController().signal, ports)).toMatchObject({ status: 'not-opened' });
    expect(ports.capture).not.toHaveBeenCalled();
  });
});
