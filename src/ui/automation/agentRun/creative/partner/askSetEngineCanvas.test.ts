import { describe, expect, it, vi } from 'vitest';
import { issueGeneralImageFrameKeep, verifyGeneralImageFrameKeep } from '@/lib/automation/generalImage/framing';
import { planGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImageCapture, GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';
import { issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { createAskSetEngineCanvas } from './askSetEngineCanvas';

const capture: GeneralImageCapture = {
  binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null,
  asset: { id: 'source', name: 'photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' },
};
const target = { documentId: 'photo', revision: 1 };
const options = { selection: 'ignore', areaEdit: false } as const;
const request = { binding: capture.binding, pixels: capture.asset, name: 'Draft', form: 'replacement' as const, signal: new AbortController().signal };

function subject(host: GeneralImageCanvasPort, sourceCurrent = async () => true, reopen = () => {}) {
  const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) => {
    reopen();
    return action(host, target, () => true);
  };
  return createAskSetEngineCanvas({
    captured: capture, captureOptions: options, previewSignal: request.signal,
    withPreviewSource: visit, withKeepTarget: visit, sourceCurrent,
  });
}

describe('Ask set engine canvas', () => {
  it('recaptures an identical source and publishes with the live binding', async () => {
    const current = { ...capture, binding: { ...capture.binding, generation: 2 } };
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(current), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const canvas = subject(host);
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'published' });
    expect(host.capture).toHaveBeenCalledWith(request.signal, options);
    expect(host.publish).toHaveBeenCalledWith(expect.objectContaining({ binding: current.binding }));
    expect(vi.mocked(host.publish).mock.calls[0]?.[0]).not.toHaveProperty('canonicalRegionKey');
  });

  it('rebinds only an issued enlargement receipt to the identical recaptured source', async () => {
    const current = { ...capture, binding: { ...capture.binding, generation: 2 } };
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(current), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const canvas = subject(host);
    const pixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    const receipt = issueGeneralImageUpscaleKeep(capture.binding, capture.asset, pixels);

    await expect(canvas.publish({ ...request, pixels, upscaleKeep: { ...receipt } })).resolves.toEqual({ status: 'invalid' });
    expect(host.publish).not.toHaveBeenCalled();

    await expect(canvas.publish({ ...request, pixels, upscaleKeep: receipt })).resolves.toEqual({ status: 'published' });
    const committed = vi.mocked(host.publish).mock.calls[0]![0];
    expect(committed.binding).toBe(current.binding);
    expect(verifyGeneralImageUpscaleKeep(committed.upscaleKeep!, current.binding, current.asset, pixels)).toBe(true);
  });

  it('rebinds an issued frame receipt to a reopened photo whose fresh capture has a new binding', async () => {
    // A closed project photo reopens as a new document for Keep, so its capture is a new binding with the same bytes.
    const framed: GeneralImageCapture = {
      binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(6, 4, new Uint8Array(6 * 4 * 4).fill(90))! },
    };
    const reopened = { ...framed, binding: { documentId: 'photo', revision: 1, generation: 1 } };
    const output = { width: 4, height: 3 };
    const transform = planGeneralImageFrame({ width: 6, height: 4 }, output, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null)!;
    const pixels = Object.freeze(encodeGeneralImagePixels(4, 3, new Uint8Array(4 * 3 * 4).fill(120))!);
    const receipt = issueGeneralImageFrameKeep({ binding: framed.binding, source: framed.asset, pixels, transform, requestedSize: output, subjectMask: null });
    expect(verifyGeneralImageFrameKeep(receipt, framed.binding, framed.asset, pixels)).toBe(true);
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(reopened), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) =>
      action(host, target, () => true);
    const canvas = createAskSetEngineCanvas({ captured: framed, captureOptions: options, previewSignal: request.signal,
      withPreviewSource: visit, withKeepTarget: visit, sourceCurrent: async () => true });
    const framedRequest = { ...request, binding: framed.binding, pixels };

    // A copy was never issued: refused before the host sees it.
    await expect(canvas.publish({ ...framedRequest, frameKeep: { ...receipt } })).resolves.toEqual({ status: 'invalid' });
    expect(host.publish).not.toHaveBeenCalled();

    await expect(canvas.publish({ ...framedRequest, frameKeep: receipt })).resolves.toEqual({ status: 'published' });
    const committed = vi.mocked(host.publish).mock.calls[0]![0];
    expect(committed.binding).toBe(reopened.binding);
    // The host checks the receipt against the binding it is handed; the Run's binding would fail it.
    expect(verifyGeneralImageFrameKeep(committed.frameKeep!, reopened.binding, reopened.asset, pixels)).toBe(true);
    expect(verifyGeneralImageFrameKeep(committed.frameKeep!, framed.binding, framed.asset, pixels)).toBe(false);
    expect(committed.frameKeep).toMatchObject({ transform, requestedSize: output, subjectMask: null });
  });

  it('refuses a changed source before publication', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, asset: { ...capture.asset, rgbaBase64: 'AQAA/w==' } }), publish: vi.fn() };
    const canvas = subject(host);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses a stale source witness without reopening or publishing', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const reopen = vi.fn();
    const canvas = subject(host, async () => false, reopen);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(reopen).not.toHaveBeenCalled();
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses identical pixels captured from another document', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, binding: { ...capture.binding, documentId: 'other' } }), publish: vi.fn() };
    const canvas = subject(host);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('translates a registered canonical key across the stage and Keep captures and refuses unknown keys', async () => {
    const registerBinding = { ...capture.binding, generation: 2 };
    const keepBinding = { ...capture.binding, generation: 3 };
    const restore = vi.fn(async () => 'keep-region');
    const host: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValueOnce({ ...capture, binding: registerBinding }).mockResolvedValue({ ...capture, binding: keepBinding }),
      registerCanonicalRegion: vi.fn(async () => 'preview-region'),
      deferCanonicalRegion: vi.fn(async () => restore),
      publish: vi.fn().mockResolvedValue({ status: 'published' }),
    };
    const canvas = subject(host);
    const region = await createCanonicalApprovedRegion(Uint8Array.of(255), 1, 1);
    const key = await canvas.registerCanonicalRegion!({ binding: capture.binding, region, origin: 'engine' });
    expect(host.registerCanonicalRegion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: registerBinding, region }));
    expect(host.deferCanonicalRegion).toHaveBeenCalledExactlyOnceWith(registerBinding, 'preview-region');
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish({ ...request, areaEdit: true, canonicalRegionKey: 'other-photo' })).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish({ ...request, areaEdit: true, canonicalRegionKey: key })).resolves.toEqual({ status: 'published' });
    expect(restore).toHaveBeenCalledExactlyOnceWith(keepBinding, request.signal);
    expect(host.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: keepBinding, canonicalRegionKey: 'keep-region' }));
  });

  it('publishes a restored native stage through the composition port and releases its temporary resources', async () => {
    const stagedBinding = { ...capture.binding, generation: 2 };
    const keepBinding = { ...capture.binding, generation: 3 };
    const restore = vi.fn(async () => 'keep-stage');
    const host: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValueOnce({ ...capture, binding: stagedBinding }).mockResolvedValue({ ...capture, binding: keepBinding }),
      stageNativeAdjustmentStep: vi.fn(async ({ step }) => ({ stagedId: 'preview-stage', pixels: capture.asset, step })),
      deferComposition: vi.fn(async () => restore),
      releaseComposition: vi.fn(async () => {}),
      publishComposition: vi.fn().mockResolvedValue({ status: 'published' }),
      publish: vi.fn(),
    };
    const canvas = subject(host);
    const stage = await canvas.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset,
      step: { base: 'ORIGINAL', operations: [{ kind: 'masked-adjustment', regionId: 'panel', adjustment: 'brightness-contrast',
        name: 'Panel', values: { brightness: 0.1, contrast: 0 } }] },
      regions: [], protectionMask: null, base: null, signal: request.signal });
    expect(stage?.stagedId).toBe('preview-stage');
    expect(host.stageNativeAdjustmentStep).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: stagedBinding }));
    expect(host.publishComposition).not.toHaveBeenCalled();
    await expect(canvas.publishComposition!({ stagedId: 'preview-stage', signal: request.signal })).resolves.toEqual({ status: 'published' });
    expect(host.publish).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledExactlyOnceWith(keepBinding, request.signal);
    expect(host.publishComposition).toHaveBeenCalledExactlyOnceWith({ stagedId: 'keep-stage', signal: request.signal });
    expect(host.releaseComposition).toHaveBeenCalledExactlyOnceWith('keep-stage');
    await expect(canvas.publishComposition!({ stagedId: 'preview-stage', signal: request.signal })).resolves.toEqual({ status: 'stale' });
  });
});
