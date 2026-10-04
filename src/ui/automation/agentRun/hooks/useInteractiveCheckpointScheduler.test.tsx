// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useInteractiveCheckpointScheduler,
  type InteractiveCheckpointRequest,
  type InteractiveCheckpointWriteResult,
} from './useInteractiveCheckpointScheduler';

function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function requestFixture(): InteractiveCheckpointRequest {
  return { bindings: { goal: 'goal', source: 'source', catalog: 'catalog', engine: 'engine' },
    epoch: 1, stopped: false, previewGeneration: 1, providerGeneration: 1,
    turns: 1, mutations: 1, visuals: 0, journalLength: 1 };
}

function harness() {
  let owner = requestFixture();
  let latest: InteractiveCheckpointRequest | null = owner;
  const write = vi.fn<Parameters<typeof useInteractiveCheckpointScheduler>[0]['write']>();
  const callbacks = () => ({ readRequest: () => latest,
    isCurrent: (value: InteractiveCheckpointRequest) => value.bindings === owner.bindings &&
      value.epoch === owner.epoch && value.stopped === owner.stopped,
    write });
  const h = renderHook(() => useInteractiveCheckpointScheduler(callbacks()));
  return { ...h, write, initial: owner,
    progress: (patch: Partial<InteractiveCheckpointRequest>) => { latest = { ...owner, ...patch }; return latest; },
    retire: (patch: Partial<InteractiveCheckpointRequest>) => { owner = { ...owner, ...patch }; latest = owner; h.rerender(); return owner; },
    admit: (value: InteractiveCheckpointRequest | null) => { latest = value; h.rerender(); },
  };
}

afterEach(cleanup);

describe('interactive checkpoint physical writer ownership', () => {
  it('coalesces newer safe progress and reports current coverage only after the last settlement', async () => {
    const h = harness();
    const first = held<InteractiveCheckpointWriteResult>();
    const second = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    expect(h.write).toHaveBeenCalledTimes(1);
    const newer = h.progress({ turns: 2, mutations: 2, journalLength: 3 });
    act(() => { expect(h.result.current.request()).toBe(saved); });
    h.progress({ ...newer, visuals: 1 });
    act(() => { expect(h.result.current.request()).toBe(saved); });
    expect(h.write.mock.calls[0][1]()).toBe(true);
    expect(h.write.mock.calls[0][2]()).toBe(false);
    expect(h.result.current.coversCurrent(h.initial)).toBe(false);
    await act(async () => { first.resolve(true); await first.promise; });
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.write.mock.calls[1][0]).toMatchObject({ turns: 2, mutations: 2, visuals: 1, journalLength: 3 });
    expect(h.write.mock.calls[1][2]()).toBe(true);
    await act(async () => { second.resolve(true); expect(await saved).toBe(h.write.mock.calls[1][0]); });
    expect(h.result.current.coversCurrent(h.write.mock.calls[1][0])).toBe(true);
  });

  it('occupies the slot before a synchronous writer publication requests another save', async () => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    let reentrant: Promise<InteractiveCheckpointRequest | null> | undefined;
    h.write.mockImplementation(() => { reentrant = h.result.current.request(); return native.promise; });
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    expect(reentrant).toBe(saved);
    expect(h.write).toHaveBeenCalledTimes(1);
    await act(async () => { native.resolve(true); await saved; });
    expect(h.write).toHaveBeenCalledTimes(1);
  });

  it.each(['refused', 'thrown'] as const)('never automatically retries a %s request after callbacks refresh', async (outcome) => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValue(native.promise);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    act(() => { void h.result.current.request(); });
    await act(async () => {
      if (outcome === 'thrown') native.reject(new Error('native write failed'));
      else native.resolve(false);
      expect(await saved).toBeNull();
    });
    act(() => { h.rerender(); });
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.result.current.replacementAvailable).toBe(false);
  });

  it.each(['Stop', 'hydrate', 'Clear'] as const)('%s retires pending work while retaining the physical slot until settlement', async (boundary) => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise).mockResolvedValue(true);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    h.progress({ turns: 2, journalLength: 2 });
    act(() => { void h.result.current.request(); });
    act(() => { h.retire(boundary === 'Stop' ? { stopped: true } : { epoch: 2 }); });
    expect(h.write.mock.calls[0][1]()).toBe(false);
    expect(h.write.mock.calls[0][2]()).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(h.write).toHaveBeenCalledTimes(1);
    await act(async () => { native.resolve(true); expect(await saved).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(1);
  });

  it('admits a distinct fresh owner only after the retired writer settles', async () => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise).mockResolvedValue(true);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    act(() => { h.retire({ epoch: 2 }); });
    act(() => { expect(h.result.current.request()).toBe(saved); });
    expect(h.write).toHaveBeenCalledTimes(1);
    await act(async () => { native.resolve(true); expect(await saved).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.write.mock.calls[1][0].epoch).toBe(2);
  });

  it('does not revive a held writer or its pending work after unmount', async () => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValue(native.promise);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    h.progress({ turns: 2, journalLength: 2 });
    act(() => { void h.result.current.request(); });
    h.unmount();
    expect(h.write.mock.calls[0][1]()).toBe(false);
    native.resolve(true);
    expect(await saved).toBeNull();
    expect(await h.result.current.request()).toBeNull();
    expect(h.write).toHaveBeenCalledTimes(1);
  });

  it('keeps a safe pending marker through temporary inadmissibility and dispatches it on restoration', async () => {
    const h = harness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise).mockResolvedValue(true);
    let saved!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { saved = h.result.current.request(); });
    const newer = h.progress({ turns: 2, journalLength: 2 });
    act(() => { void h.result.current.request(); h.admit(null); });
    await act(async () => { native.resolve(true); await saved; });
    expect(h.write).toHaveBeenCalledTimes(1);
    await act(async () => { h.admit(newer); });
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.write.mock.calls[1][0]).toBe(newer);
  });
});

describe('explicit missing checkpoint replacement', () => {
  const locator = { jobId: 'deleted-job', digest: 'a'.repeat(64) };
  async function missingHarness() {
    const h = harness();
    h.write.mockResolvedValueOnce({ status: 'missing', locator });
    await act(async () => { expect(await h.result.current.request()).toBeNull(); });
    return h;
  }

  it('requires typed missing and an explicit one-use intent; autosave and Park cannot create', async () => {
    const h = await missingHarness();
    expect(h.result.current.missing).toBe('available');
    expect(h.result.current.replacementAvailable).toBe(true);
    await act(async () => { expect(await h.result.current.request()).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(1);
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise);
    let replacement!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { replacement = h.result.current.replaceMissing(); });
    expect(h.write.mock.calls[1][3]).toBe(locator);
    expect(h.result.current.missing).toBe('pending');
    await act(async () => { expect(await h.result.current.replaceMissing()).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(2);
    await act(async () => { native.resolve(false); expect(await replacement).toBeNull(); });
    expect(h.result.current.missing).toBe('consumed');
    await act(async () => { await h.result.current.replaceMissing(); await h.result.current.request(); });
    expect(h.write).toHaveBeenCalledTimes(2);
  });

  it('starts newer ordinary progress only after replacement confirms its locator', async () => {
    const h = await missingHarness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise).mockResolvedValue(true);
    let replacement!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { replacement = h.result.current.replaceMissing(); });
    h.progress({ turns: 2, journalLength: 2 });
    await act(async () => { await h.result.current.request(); });
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.write.mock.calls[1][2]()).toBe(false);
    await act(async () => { native.resolve(true); await replacement; });
    expect(h.write).toHaveBeenCalledTimes(3);
    expect(h.write.mock.calls[2][3]).toBeUndefined();
    expect(h.write.mock.calls[2][0].turns).toBe(2);
    expect(h.result.current.missing).toBeNull();
  });

  it('discards newer pending progress when an explicit replacement fails', async () => {
    const h = await missingHarness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise);
    let replacement!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { replacement = h.result.current.replaceMissing(); });
    h.progress({ turns: 2, journalLength: 2 });
    await act(async () => { await h.result.current.request(); });
    await act(async () => { native.resolve(false); expect(await replacement).toBeNull(); });
    act(() => { h.rerender(); });
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.result.current.missing).toBe('consumed');
    await act(async () => { expect(await h.result.current.request()).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(2);
  });

  it.each(['Stop', 'hydrate'] as const)('retires a replacement on %s without reviving autosave', async (boundary) => {
    const h = await missingHarness();
    const native = held<InteractiveCheckpointWriteResult>();
    h.write.mockReturnValueOnce(native.promise);
    let replacement!: Promise<InteractiveCheckpointRequest | null>;
    await act(async () => { replacement = h.result.current.replaceMissing(); });
    h.progress({ turns: 2, journalLength: 2 });
    await act(async () => { await h.result.current.request(); });
    act(() => { h.retire(boundary === 'Stop' ? { stopped: true } : { epoch: 2 }); });
    expect(h.write.mock.calls[1][1]()).toBe(false);
    expect(h.result.current.replacementAvailable).toBe(false);
    await act(async () => { native.resolve(true); expect(await replacement).toBeNull(); });
    expect(h.write).toHaveBeenCalledTimes(2);
  });
});
