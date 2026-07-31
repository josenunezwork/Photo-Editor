import { describe, expect, it } from 'vitest';

import {
  AutomationExecutionGate,
  AutomationExecutionUnavailableError,
  type AutomationLockManager,
} from './executionGate';

describe('AutomationExecutionGate', () => {
  it('fails closed and never invokes work when Web Locks are unavailable', async () => {
    const gate = new AutomationExecutionGate({ lockManager: null });
    const work = () => {
      throw new Error('must not run');
    };

    expect(gate.getCapability()).toEqual({ available: false, reason: 'web-locks-missing' });
    expect(() => gate.assertAvailable()).toThrow(AutomationExecutionUnavailableError);
    await expect(gate.runExclusive(work)).rejects.toMatchObject({
      code: 'cross_tab_coordination_unavailable',
      reason: 'web-locks-missing',
    });
  });

  it('runs explicit test FIFO work in deterministic order and releases after failures', async () => {
    const gate = new AutomationExecutionGate({ lockManager: null, fallbackMode: 'test-fifo' });
    const calls: string[] = [];
    let finishFirst: (() => void) | undefined;
    const first = gate.runExclusive(async () => {
      calls.push('first:start');
      await new Promise<void>((resolve) => { finishFirst = resolve; });
      calls.push('first:end');
    });
    const second = gate.runExclusive(() => calls.push('second:start'));

    await Promise.resolve();
    expect(calls).toEqual(['first:start']);
    if (!finishFirst) throw new Error('First task did not begin.');
    finishFirst();
    await Promise.all([first, second]);

    await expect(gate.runExclusive(() => { throw new Error('expected failure'); })).rejects.toThrow('expected failure');
    await expect(gate.runExclusive(() => 'recovered')).resolves.toBe('recovered');
    expect(calls).toEqual(['first:start', 'first:end', 'second:start']);
    expect(gate.getCapability()).toEqual({ available: true, mode: 'test-fifo' });
  });

  it('does not overlap two gates sharing an injected Web Locks-compatible manager and lock name', async () => {
    const tails = new Map<string, Promise<void>>();
    const lockManager: AutomationLockManager = {
      request: async <T>(
        name: string,
        _options: { mode: 'exclusive'; signal?: AbortSignal },
        callback: () => Promise<T> | T,
      ): Promise<T> => {
        const previous = tails.get(name) ?? Promise.resolve();
        let release: (() => void) | undefined;
        const current = new Promise<void>((resolve) => { release = resolve; });
        tails.set(name, previous.then(() => current));
        await previous;
        try { return await callback(); } finally { release?.(); }
      },
    };
    const firstGate = new AutomationExecutionGate({ lockManager });
    const secondGate = new AutomationExecutionGate({ lockManager });
    const calls: string[] = [];
    let finishFirst: (() => void) | undefined;
    const first = firstGate.runExclusive(async () => {
      calls.push('first:start');
      await new Promise<void>((resolve) => { finishFirst = resolve; });
      calls.push('first:end');
    });
    const second = secondGate.runExclusive(() => calls.push('second:start'));

    await Promise.resolve();
    expect(calls).toEqual(['first:start']);
    if (!finishFirst) throw new Error('First task did not begin.');
    finishFirst();
    await Promise.all([first, second]);
    expect(calls).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('normalizes a rejected Web Locks request before callback entry', async () => {
    const requestError = new Error('lock request rejected');
    const gate = new AutomationExecutionGate({
      lockManager: { request: async () => { throw requestError; } },
    });
    let invoked = false;

    await expect(gate.runExclusive(() => { invoked = true; })).rejects.toMatchObject({
      code: 'cross_tab_coordination_unavailable',
      reason: 'web-locks-rejected',
    });
    expect(invoked).toBe(false);
    expect(gate.getCapability()).toEqual({ available: false, reason: 'web-locks-rejected' });
  });

  it('preserves failures thrown by work after a Web Lock has been granted', async () => {
    const workError = new Error('editor mutation failed');
    const gate = new AutomationExecutionGate({
      lockManager: { request: async (_name, _options, callback) => callback() },
    });

    await expect(gate.runExclusive(() => { throw workError; })).rejects.toBe(workError);
  });

  it('settles an aborted FIFO waiter before a never-released holder finishes without running it', async () => {
    const gate = new AutomationExecutionGate({ lockManager: null, fallbackMode: 'test-fifo' });
    let releaseHolder: (() => void) | undefined;
    const holder = gate.runExclusive(() => new Promise<void>((resolve) => { releaseHolder = resolve; }));
    await Promise.resolve();

    const controller = new AbortController();
    const stopped = new DOMException('Stop requested.', 'AbortError');
    let abortedWorkRan = false;
    const queued = gate.runExclusive(() => { abortedWorkRan = true; }, { signal: controller.signal });
    controller.abort(stopped);

    await expect(queued).rejects.toBe(stopped);
    expect(abortedWorkRan).toBe(false);
    expect(gate.getCapability()).toEqual({ available: true, mode: 'test-fifo' });

    const calls: string[] = [];
    const later = gate.runExclusive(() => calls.push('later'));
    await Promise.resolve();
    expect(calls).toEqual([]);
    if (!releaseHolder) throw new Error('Holder did not begin.');
    releaseHolder();
    await Promise.all([holder, later]);
    expect(calls).toEqual(['later']);
  });

  it('does not cancel or release a FIFO critical section after its callback begins', async () => {
    const gate = new AutomationExecutionGate({ lockManager: null, fallbackMode: 'test-fifo' });
    const controller = new AbortController();
    let releaseWork: (() => void) | undefined;
    const calls: string[] = [];
    const running = gate.runExclusive(async () => {
      calls.push('started');
      controller.abort(new DOMException('Too late.', 'AbortError'));
      await new Promise<void>((resolve) => { releaseWork = resolve; });
      calls.push('finished');
      return 'complete';
    }, { signal: controller.signal });

    await Promise.resolve();
    expect(calls).toEqual(['started']);
    const next = gate.runExclusive(() => calls.push('next'));
    await Promise.resolve();
    expect(calls).toEqual(['started']);
    if (!releaseWork) throw new Error('Work did not begin.');
    releaseWork();
    await expect(running).resolves.toBe('complete');
    await next;
    expect(calls).toEqual(['started', 'finished', 'next']);
  });

  it('passes cancellation to Web Locks without poisoning capability or leaving a late rejection', async () => {
    const controller = new AbortController();
    const stopped = new DOMException('Stop requested.', 'AbortError');
    let receivedSignal: AbortSignal | undefined;
    let invoked = false;
    const lockManager: AutomationLockManager = {
      request: async <T>(
        _name: string,
        options: { mode: 'exclusive'; signal?: AbortSignal },
        callback: () => Promise<T> | T,
      ): Promise<T> => {
          receivedSignal = options.signal;
          if (!options.signal) return callback();
          return new Promise<T>((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
          });
      },
    };
    const gate = new AutomationExecutionGate({ lockManager });

    const waiting = gate.runExclusive(() => { invoked = true; }, { signal: controller.signal });
    controller.abort(stopped);
    await expect(waiting).rejects.toBe(stopped);
    expect(receivedSignal).toBe(controller.signal);
    expect(invoked).toBe(false);
    expect(gate.getCapability()).toEqual({ available: true, mode: 'web-locks' });
    await expect(gate.runExclusive(() => 'recovered')).resolves.toBe('recovered');
  });

});
