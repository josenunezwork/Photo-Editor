import { afterEach, describe, expect, it, vi } from 'vitest';

import { canvasDraftPresent, publishCanvasDraftPresence, subscribeCanvasDraftPresence } from './canvasDraftPresence';

afterEach(() => publishCanvasDraftPresence(false));

describe('canvasDraftPresence', () => {
  it('reports a draft while one is published and notifies on each change', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCanvasDraftPresence(listener);

    publishCanvasDraftPresence(true);
    expect(canvasDraftPresent()).toBe(true);
    publishCanvasDraftPresence(false);
    expect(canvasDraftPresent()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it('does not notify for a repeat of the current value, nor after unsubscribing', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCanvasDraftPresence(listener);

    publishCanvasDraftPresence(false);
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
    publishCanvasDraftPresence(true);
    expect(listener).not.toHaveBeenCalled();
  });
});
