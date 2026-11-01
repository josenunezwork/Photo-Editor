import { describe, expect, it } from 'vitest';
import { GeneralImageServiceScheduler } from './serviceScheduler';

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
    const local = await scheduler.acquireLocal(new AbortController().signal);
    const model = await scheduler.acquireModel(new AbortController().signal);
    model();
    local();
  });
  it('bounds remote image work independently of local compute and removes aborted waiters', async () => {
    const scheduler = new GeneralImageServiceScheduler();
    const first = await scheduler.acquireImage(new AbortController().signal);
    const second = await scheduler.acquireImage(new AbortController().signal);
    const abort = new AbortController();
    const waiting = scheduler.acquireImage(abort.signal);
    const local = await scheduler.acquireLocal(new AbortController().signal);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    local(); first(); second();
    const next = await scheduler.acquireImage(new AbortController().signal);
    next();
  });

});
