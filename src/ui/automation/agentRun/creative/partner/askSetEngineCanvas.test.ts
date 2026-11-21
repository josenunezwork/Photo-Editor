import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCanvasPort, GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { createAskSetEngineCanvas } from './askSetEngineCanvas';

const capture: GeneralImageCapture = {
  binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null,
  asset: { id: 'source', name: 'photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' },
};
const target = { documentId: 'photo', revision: 1 };
const options = { selection: 'ignore', areaEdit: false } as const;
const request = { binding: capture.binding, pixels: capture.asset, name: 'Draft', form: 'replacement' as const, signal: new AbortController().signal };

describe('Ask set engine canvas', () => {
  it('recaptures an identical source and publishes with the live binding', async () => {
    const current = { ...capture, binding: { ...capture.binding, generation: 2 } };
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(current), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const canvas = createAskSetEngineCanvas(capture, options, callback => callback(host), async () => true, () => target);
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'published' });
    expect(host.capture).toHaveBeenCalledWith(request.signal, options);
    expect(host.publish).toHaveBeenCalledWith(expect.objectContaining({ binding: current.binding }));
  });

  it('refuses a changed source before publication', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, asset: { ...capture.asset, rgbaBase64: 'AQAA/w==' } }), publish: vi.fn() };
    const canvas = createAskSetEngineCanvas(capture, options, callback => callback(host), async () => true, () => target);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses a stale source witness without reopening or publishing', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const reopen = vi.fn();
    const canvas = createAskSetEngineCanvas(capture, options, async callback => { reopen(); return callback(host); }, async () => false, () => target);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(reopen).not.toHaveBeenCalled();
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses identical pixels captured from another document', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, binding: { ...capture.binding, documentId: 'other' } }), publish: vi.fn() };
    const canvas = createAskSetEngineCanvas(capture, options, callback => callback(host), async () => true, () => target);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });
});
