import { describe, expect, it, vi } from 'vitest';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import type { CreativeDirectionIdV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createRetainedDirectionsWorkspaceControllerV1, type RetainedDirectionsWorkspaceHostV1 } from './retainedDirectionsWorkspaceController';

function frame(value: number): ReadbackPixels {
  const data = new Uint8Array(400);
  for (let i = 0; i < data.length; i += 4) data.set([value, 80, 100, 255], i);
  return { width: 10, height: 10, data };
}
function setup() {
  let current = true; let serial = 0;
  const values: Record<CreativeDirectionIdV1, number> = { 'warm-color': 25, 'tonal-contrast': 40, 'soft-detail': 60 };
  const host: RetainedDirectionsWorkspaceHostV1 = {
    contextKey: 'source:reference', referenceCandidateId: 'reference', isCurrent: () => current,
    captureDirectionFrame: vi.fn(async treatment => frame(treatment ? values[treatment.templateId as CreativeDirectionIdV1] : 10)),
    auditionDirection: vi.fn(async () => true), compare: vi.fn(async () => true),
    useDirectionAsReference: vi.fn(async () => true), release: vi.fn(),
  };
  const controller = createRetainedDirectionsWorkspaceControllerV1(host, () => `direction-${++serial}`);
  return { host, controller, drift: () => { current = false; } };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('mounted retained directions controller', () => {
  it('screens actual frames in closed catalog order and accounts every retained byte before capture', async () => {
    const { controller, host } = setup();
    expect(await controller.screen()).toBe(true);
    expect(vi.mocked(host.captureDirectionFrame).mock.calls.map(call => [call[0], call[2]])).toEqual([
      [null, 0], [{ templateId: 'warm-color' }, 400], [{ templateId: 'tonal-contrast' }, 800], [{ templateId: 'soft-detail' }, 1200],
    ]);
    expect(controller.getSnapshot().offers.map(offer => offer.directionId)).toEqual(['warm-color', 'tonal-contrast', 'soft-detail']);
    expect(host.auditionDirection).not.toHaveBeenCalled(); expect(host.useDirectionAsReference).not.toHaveBeenCalled();
    expect(JSON.stringify(controller.getSnapshot())).not.toContain('data');
  });
  it('rejects oversized reference metadata before requesting any candidate frames', async () => {
    const { controller, host } = setup();
    vi.mocked(host.captureDirectionFrame).mockResolvedValueOnce({ width: 3_000_001, height: 1, data: Uint8Array.of(0, 0, 0, 255) });
    expect(await controller.screen()).toBe(false); expect(host.captureDirectionFrame).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().offers).toEqual([]);
  });
  it('shows fewer directions for an unchanged frame, absent frame, and an equivalent pair', async () => {
    const { controller, host } = setup();
    vi.mocked(host.captureDirectionFrame).mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(frame(10))
      .mockResolvedValueOnce(frame(40)).mockResolvedValueOnce(frame(40));
    await controller.screen();
    expect(controller.getSnapshot().offers.map(offer => offer.directionId)).toEqual(['tonal-contrast']);
    vi.mocked(host.captureDirectionFrame).mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(null)
      .mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(frame(10));
    await controller.screen(); expect(controller.getSnapshot().offers).toEqual([]);
    expect(controller.getSnapshot().status).toBe('unavailable');
    expect(controller.getSnapshot().screenedDirectionCount).toBe(2);
  });
  it('distinguishes an entirely failed screen from three successfully unchanged directions', async () => {
    const { controller, host } = setup();
    vi.mocked(host.captureDirectionFrame).mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect(await controller.screen()).toBe(false);
    expect(controller.getSnapshot()).toMatchObject({ status: 'unavailable', offers: [], screenedDirectionCount: 0 });
    vi.mocked(host.captureDirectionFrame).mockResolvedValue(frame(10));
    expect(await controller.screen()).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ status: 'ready', offers: [], screenedDirectionCount: 3 });
  });
  it('offers a genuinely different completed result while reporting an incomplete screen', async () => {
    const { controller, host } = setup();
    vi.mocked(host.captureDirectionFrame).mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(frame(30))
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) });
    expect(await controller.screen()).toBe(true);
    expect(controller.getSnapshot().offers.map(offer => offer.directionId)).toEqual(['warm-color']);
    expect(controller.getSnapshot()).toMatchObject({ status: 'ready', screenedDirectionCount: 1 });
  });
  it('retains A, auditions B then A without replacing the reference, and separates Compare from explicit adoption', async () => {
    const { controller, host } = setup(); await controller.screen();
    const [a, b] = controller.getSnapshot().offers;
    await controller.audition(a!); controller.event({ type: 'retain', direction: a! });
    await controller.audition(b!); controller.event({ type: 'retain', direction: b! });
    await controller.audition(a!);
    expect(vi.mocked(host.auditionDirection).mock.calls.map(call => call[0])).toEqual([a, b, a]);
    expect(controller.getSnapshot().retained.items).toEqual([a, b]);
    expect(controller.getSnapshot().retained.referenceCandidateId).toBe('reference');
    expect(host.useDirectionAsReference).not.toHaveBeenCalled();
    await controller.toggleReference();
    expect(vi.mocked(host.compare).mock.calls[0]![0]).toBe(true);
    expect(controller.getSnapshot().showingReference).toBe(true);
    expect(await controller.useAsReference(a!)).toBe(false);
    await controller.toggleReference();
    expect(controller.getSnapshot().previewReadyCandidateId).toBe(a!.candidateId);
    expect(vi.mocked(host.auditionDirection).mock.calls[vi.mocked(host.auditionDirection).mock.calls.length - 1]![0]).toBe(a);
    expect(await controller.useAsReference(a!)).toBe(true);
    expect(vi.mocked(host.useDirectionAsReference).mock.calls[0]![0]).toBe(a);
  });
  it('permits retention only after a successful exact known audition and caps descriptors at three', async () => {
    const { controller, host } = setup(); await controller.screen();
    const offers = controller.getSnapshot().offers;
    controller.event({ type: 'retain', direction: offers[0]! });
    expect(controller.getSnapshot().retained.items).toHaveLength(0);
    vi.mocked(host.auditionDirection).mockResolvedValueOnce(false);
    expect(await controller.audition(offers[0]!)).toBe(false);
    controller.event({ type: 'retain', direction: offers[0]! });
    expect(controller.getSnapshot().retained.items).toHaveLength(0);
    for (const offer of offers) { await controller.audition(offer); controller.event({ type: 'retain', direction: offer }); }
    controller.event({ type: 'retain', direction: { ...offers[0]!, candidateId: 'foreign' } });
    expect(controller.getSnapshot().retained.items).toHaveLength(3);
    controller.event({ type: 'remove', candidateId: offers[0]!.candidateId });
    expect(controller.getSnapshot().retained.items).toHaveLength(2);
    expect(host.useDirectionAsReference).not.toHaveBeenCalled();
  });
  it('abandons late screening on cancellation and releases only through the host ownership callback', async () => {
    const { controller, host } = setup(); const pending = deferred<ReadbackPixels | null>();
    vi.mocked(host.captureDirectionFrame).mockReturnValueOnce(pending.promise);
    const work = controller.screen(); controller.cancel(); pending.resolve(frame(10));
    expect(await work).toBe(false); expect(controller.getSnapshot().status).toBe('idle');
    expect(controller.getSnapshot().offers).toEqual([]); expect(host.release).toHaveBeenCalledOnce();
    expect(host.captureDirectionFrame).toHaveBeenCalledOnce();
    expect(vi.mocked(host.captureDirectionFrame).mock.calls[0]![1].aborted).toBe(true);
  });
  it('rejects a source drift after rendering and a late audition after teardown', async () => {
    const first = setup(); const capture = deferred<ReadbackPixels | null>();
    vi.mocked(first.host.captureDirectionFrame).mockReturnValueOnce(capture.promise);
    const screen = first.controller.screen(); first.drift(); capture.resolve(frame(10));
    expect(await screen).toBe(false); expect(first.controller.getSnapshot().status).toBe('stale');
    const next = setup(); await next.controller.screen(); const show = deferred<boolean>();
    vi.mocked(next.host.auditionDirection).mockReturnValueOnce(show.promise);
    const audition = next.controller.audition(next.controller.getSnapshot().offers[0]!);
    next.controller.cancel(); show.resolve(true);
    expect(await audition).toBe(false); expect(next.controller.getSnapshot().previewReadyCandidateId).toBeNull();
  });
  it('does not launch a second operation while capture is in flight or claim a failed comparison is shown', async () => {
    const { controller, host } = setup(); const pending = deferred<ReadbackPixels | null>();
    vi.mocked(host.captureDirectionFrame).mockReturnValueOnce(pending.promise);
    const work = controller.screen(); expect(await controller.screen()).toBe(false);
    expect(await controller.toggleReference()).toBe(false); pending.resolve(frame(10)); await work;
    vi.mocked(host.compare).mockResolvedValueOnce(false);
    expect(await controller.toggleReference()).toBe(false); expect(controller.getSnapshot().showingReference).toBe(false);
  });
});
