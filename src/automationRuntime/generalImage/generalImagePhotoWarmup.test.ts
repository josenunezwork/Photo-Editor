import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AQID/w==' };
function fixture() {
  const worker: GeneralImageWorkerPort = { status: vi.fn(), propose: vi.fn(), imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(), prewarmPhoto: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ready: true as const, width: 1, height: 1, sourceSha256: 'a'.repeat(64) })) };
  const canvas = { capture: vi.fn(), publish: vi.fn() };
  return { worker, canvas, controller: createGeneralImageTaskController(worker, canvas) };
}
describe('controller photo warmup', () => {
  it('prepares a supplied photo without capture, task changes or publication', async () => {
    const { worker, canvas, controller } = fixture(); const before = controller.getSnapshot();
    expect(await controller.prewarmPhoto!(source, new AbortController().signal)).toBe(true);
    expect(controller.getSnapshot()).toEqual(before);
    expect(worker.prewarmPhoto).toHaveBeenCalledOnce(); expect(worker.propose).not.toHaveBeenCalled();
    expect(canvas.capture).not.toHaveBeenCalled(); expect(canvas.publish).not.toHaveBeenCalled();
    controller.dispose();
  });
  it('does not dispatch after cancellation or disposal, and treats unavailable warmup as optional', async () => {
    const { worker, controller } = fixture(); const abort = new AbortController(); abort.abort();
    expect(await controller.prewarmPhoto!(source, abort.signal)).toBe(false);
    expect(worker.prewarmPhoto).not.toHaveBeenCalled();
    vi.mocked(worker.prewarmPhoto!).mockRejectedValueOnce(Error('unavailable'));
    expect(await controller.prewarmPhoto!(source, new AbortController().signal)).toBe(false);
    controller.dispose();
    expect(await controller.prewarmPhoto!(source, new AbortController().signal)).toBe(false);
    expect(worker.prewarmPhoto).toHaveBeenCalledOnce();
  });
});
