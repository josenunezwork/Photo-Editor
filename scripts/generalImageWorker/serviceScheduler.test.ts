import { describe, expect, it, vi } from 'vitest';
import { GeneralImageSchedulerBusyError, GeneralImageServiceScheduler } from './serviceScheduler';

describe('General Image worker scheduling', () => {
  it('does not let cancellation of an intermediate waiter bypass the running task', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const first = await scheduler.acquireTask('task', new AbortController().signal);
    const cancelled = new AbortController();
    const middle = scheduler.acquireTask('task', cancelled.signal);
    let thirdEntered = false;
    const third = scheduler.acquireTask('task', new AbortController().signal).then(release => { thirdEntered = true; return release; });
    cancelled.abort();
    await expect(middle).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    expect(thirdEntered).toBe(false);
    first();
    const releaseThird = await third;
    expect(thirdEntered).toBe(true);
    releaseThird();
  });

  it('holds exclusive task work until all competing sources drain and preserves queue order', async () => {
    const scheduler = new GeneralImageServiceScheduler({ layerSourceConcurrency: 2 });
    const { signal } = new AbortController();
    const first = await scheduler.acquireTask('task', signal, 'layer-source');
    const second = await scheduler.acquireTask('task', signal, 'layer-source');
    const exclusiveEntered = vi.fn();
    const exclusive = scheduler.acquireTask('task', signal).then(release => {
      exclusiveEntered();
      return release;
    });
    const sourceEntered = vi.fn();
    const source = scheduler.acquireTask('task', signal, 'layer-source').then(release => {
      sourceEntered();
      return release;
    });

    first();
    const independent = await scheduler.acquireTask('independent', signal);
    independent();
    expect(scheduler.isTaskIdle('task')).toBe(false);
    expect(exclusiveEntered).not.toHaveBeenCalled();
    expect(sourceEntered).not.toHaveBeenCalled();

    second();
    const releaseExclusive = await exclusive;
    expect(sourceEntered).not.toHaveBeenCalled();
    releaseExclusive();
    (await source)();
    expect(scheduler.isTaskIdle('task')).toBe(true);
  });

  it('admits a queued layer source when its preceding exclusive waiter aborts', async () => {
    const scheduler = new GeneralImageServiceScheduler({ layerSourceConcurrency: 2 });
    const { signal } = new AbortController();
    const first = await scheduler.acquireTask('task', signal, 'layer-source');
    const controller = new AbortController();
    const exclusive = scheduler.acquireTask('task', controller.signal);
    const source = scheduler.acquireTask('task', signal, 'layer-source');

    controller.abort();
    await expect(exclusive).rejects.toMatchObject({ name: 'AbortError' });
    (await source)();
    expect(scheduler.isTaskIdle('task')).toBe(false);
    first();
    expect(scheduler.isTaskIdle('task')).toBe(true);
  });

  it('releases an aborted pool waiter without occupying a model slot', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    scheduler.setModelLimit(1);
    const first = await scheduler.acquireModel(new AbortController().signal);
    const cancelled = new AbortController();
    const middle = scheduler.acquireModel(cancelled.signal);
    const third = scheduler.acquireModel(new AbortController().signal);
    cancelled.abort();
    await expect(middle).rejects.toMatchObject({ name: 'AbortError' });
    first();
    const releaseThird = await third;
    releaseThird();
    const fourth = await scheduler.acquireModel(new AbortController().signal);
    fourth();
  });

  it('allows independent model work while local compute is occupied', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const local = await scheduler.acquireNative(new AbortController().signal);
    const model = await scheduler.acquireModel(new AbortController().signal);
    model();
    local();
  });
  it('runs queued interactive native work before background jobs without sharing the permit', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const { signal } = new AbortController();
    const running = await scheduler.acquireNative(signal, true);
    const background = vi.fn();
    const queued = scheduler.acquireNative(signal, true).then(release => { background(); return release; });
    const interactive = scheduler.acquireNative(signal);
    running();
    const releaseInteractive = await interactive;
    expect(background).not.toHaveBeenCalled();
    releaseInteractive();
    const releaseBackground = await queued;
    expect(background).toHaveBeenCalledOnce();
    releaseBackground();
  });
  it('bounds remote image work independently of local compute and removes aborted waiters', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const first = await scheduler.acquireImage(new AbortController().signal);
    const second = await scheduler.acquireImage(new AbortController().signal);
    const third = await scheduler.acquireImage(new AbortController().signal);
    const fourth = await scheduler.acquireImage(new AbortController().signal);
    const abort = new AbortController();
    const waiting = scheduler.acquireImage(abort.signal);
    const local = await scheduler.acquireNative(new AbortController().signal);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    local(); first(); second(); third(); fourth();
    const next = await scheduler.acquireImage(new AbortController().signal);
    next();
  });

  it('queues the fourth sandbox independently of the three running sandboxes', async () => {
    const scheduler = new GeneralImageServiceScheduler({ sandboxConcurrency: 3 });
    const { signal } = new AbortController();
    const releases = await Promise.all(Array.from({ length: 3 }, () => scheduler.acquireSandbox(signal)));
    const queued = vi.fn();
    const waiting = scheduler.acquireSandbox(signal).then(release => { queued(); return release; });
    await Promise.resolve();
    expect(queued).not.toHaveBeenCalled();
    const native = await scheduler.acquireNative(signal);
    native();
    releases[0]!();
    const release = await waiting;
    expect(queued).toHaveBeenCalledOnce();
    release();
    releases.forEach(done => done());
  });

  it.each(['acquireSam', 'acquireNative'] as const)('keeps the configured local queue for %s', async acquire => {
    const scheduler = new GeneralImageServiceScheduler({ maxLocalResourceWaiters: 20 });
    const { signal } = new AbortController();
    const first = await scheduler[acquire](signal);
    const waiting = Array.from({ length: 20 }, () => scheduler[acquire](signal).then(release => release()));
    await expect(scheduler[acquire](signal)).rejects.toBeInstanceOf(GeneralImageSchedulerBusyError);
    first();
    await Promise.all(waiting);
  });

  it('keeps task ordering independent of the single-child SAM queue', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const taskA = await scheduler.acquireTask('a', new AbortController().signal);
    const sam = await scheduler.acquireSam(new AbortController().signal);
    const taskB = await scheduler.acquireTask('b', new AbortController().signal);
    expect(scheduler.isTaskIdle('a')).toBe(false);
    expect(scheduler.isTaskIdle('b')).toBe(false);
    taskB(); sam(); taskA();
    expect(scheduler.isTaskIdle('a')).toBe(true);
    expect(scheduler.isTaskIdle('b')).toBe(true);
  });

  it.each(['acquireSam', 'acquireNative'] as const)('serializes %s owners with idempotent release', async acquire => {
    const scheduler = new GeneralImageServiceScheduler();
    const first = await scheduler[acquire](new AbortController().signal);
    const order: number[] = [];
    const second = scheduler[acquire](new AbortController().signal).then(release => { order.push(2); return release; });
    const third = scheduler[acquire](new AbortController().signal).then(release => { order.push(3); return release; });
    await Promise.resolve();
    expect(order).toEqual([]);
    first(); first();
    const releaseSecond = await second;
    expect(order).toEqual([2]);
    releaseSecond();
    const releaseThird = await third;
    expect(order).toEqual([2, 3]);
    releaseThird();
  });

  it('removes each repeatedly aborted task waiter without consuming queue capacity or releasing its owner', async () => {
    const scheduler = new GeneralImageServiceScheduler({ maxQueuedPerTask: 1 });
    const owner = await scheduler.acquireTask('task', new AbortController().signal);
    for (let i = 0; i < 20; i += 1) {
      const controller = new AbortController();
      const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
      const waiting = scheduler.acquireTask('task', controller.signal);
      controller.abort(); controller.abort();
      await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
      expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(scheduler.isTaskIdle('task')).toBe(false);
    }
    let entered = false;
    const next = scheduler.acquireTask('task', new AbortController().signal).then(release => { entered = true; return release; });
    await Promise.resolve();
    expect(entered).toBe(false);
    owner();
    (await next)();
    expect(scheduler.isTaskIdle('task')).toBe(true);
  });

  it('rejects task overflow with a typed busy error while independent tasks progress', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const first = await scheduler.acquireTask('busy', new AbortController().signal);
    const second = scheduler.acquireTask('busy', new AbortController().signal);
    const third = scheduler.acquireTask('busy', new AbortController().signal);
    await expect(scheduler.acquireTask('busy', new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageSchedulerBusyError);
    const independent = await scheduler.acquireTask('other', new AbortController().signal);
    independent();
    expect(scheduler.isTaskIdle('other')).toBe(true);
    expect(scheduler.isTaskIdle('busy')).toBe(false);
    first();
    (await second)();
    (await third)();
    expect(scheduler.isTaskIdle('busy')).toBe(true);
  });

  it('bounds resource waiters to eight and immediately reuses a cancelled queue position', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const owner = await scheduler.acquireNative(new AbortController().signal);
    const controllers = Array.from({ length: 8 }, () => new AbortController());
    const queued = controllers.map(controller => scheduler.acquireNative(controller.signal));
    await expect(scheduler.acquireNative(new AbortController().signal)).rejects.toMatchObject({ name: 'GeneralImageSchedulerBusyError', resource: 'native' });
    controllers[3].abort();
    await expect(queued[3]).rejects.toMatchObject({ name: 'AbortError' });
    const replacement = scheduler.acquireNative(new AbortController().signal);
    owner();
    for (let i = 0; i < queued.length; i += 1) if (i !== 3) (await queued[i])();
    (await replacement)();
  });

  it('refuses pre-aborted signals without creating task ownership', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const controller = new AbortController();
    controller.abort();
    await expect(scheduler.acquireTask('task', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(scheduler.acquireNative(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(scheduler.isTaskIdle('task')).toBe(true);
  });

  it('removes the final task queue only after its active owner releases', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const controller = new AbortController();
    const owner = await scheduler.acquireTask('task', controller.signal);
    controller.abort();
    expect(scheduler.isTaskIdle('task')).toBe(false);
    owner(); owner();
    expect(scheduler.isTaskIdle('task')).toBe(true);
    const next = await scheduler.acquireTask('task', new AbortController().signal);
    expect(scheduler.isTaskIdle('task')).toBe(false);
    next();
    expect(scheduler.isTaskIdle('task')).toBe(true);
  });

});
