// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CanvasActions } from './CanvasActionsContext';
import { atIdleAfterCanvas, canvasIsAsked, earlyCanvasActions, publishCanvasPresence, subscribeCanvasAsked } from './earlyCanvasActions';

const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

describe('what a person asks for before the canvas has loaded', () => {
  afterEach(() => { publishCanvasPresence(null); });

  it('calls for the canvas, waits for it, and then runs there once, in the order asked', async () => {
    const asked = vi.fn();
    const stop = subscribeCanvasAsked(asked);
    const ran: string[] = [];
    const canvas = {
      createSample: () => { ran.push('sample'); return Promise.resolve(true); },
      openDroppedFiles: ([file]: File[]) => { ran.push(file!.name); return Promise.resolve(); },
      showToast: (message: string) => { ran.push(message); },
    } as unknown as CanvasActions;

    const dropped = earlyCanvasActions.openDroppedFiles([photo('first.jpg')], []);
    earlyCanvasActions.showToast('The disk is full.', 'error');
    const sample = earlyCanvasActions.createSample();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(canvasIsAsked()).toBe(true);
    await Promise.resolve();
    expect(ran).toEqual([]);

    publishCanvasPresence(canvas);
    await dropped;
    await expect(sample).resolves.toBe(true);
    expect(ran).toEqual(['first.jpg', 'The disk is full.', 'sample']);

    // The canvas publishes itself again whenever its actions change; nothing runs a second time.
    publishCanvasPresence({ ...canvas });
    await Promise.resolve();
    expect(ran).toHaveLength(3);
    stop();
  });

  it('opens the file window during the press and hands the choice over later', async () => {
    const choice = photo('chosen.jpg');
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: [choice] });
      this.dispatchEvent(new Event('change'));
    });
    const opened = earlyCanvasActions.openFilePicker();
    expect(click).toHaveBeenCalledTimes(1);
    const openChosenFiles = vi.fn(async (files: Promise<unknown>) => { expect(await files).toEqual([{ file: choice, handle: null }]); });
    publishCanvasPresence({ openChosenFiles } as unknown as CanvasActions);
    await opened;
    expect(openChosenFiles).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('fetches code ahead of its use only once the canvas is there', () => {
    vi.useFakeTimers();
    const [warm, dropped] = [vi.fn(), vi.fn()];
    atIdleAfterCanvas(warm, 1000);
    atIdleAfterCanvas(dropped, 1000)();
    vi.runAllTimers();
    expect(warm).not.toHaveBeenCalled();
    publishCanvasPresence({} as CanvasActions);
    vi.runAllTimers();
    expect(warm).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('answers what must be read at once as an editor without a photo, and is no promise itself', async () => {
    expect(earlyCanvasActions.documentTabs).toEqual([]);
    expect(earlyCanvasActions.isCanvasEditActive).toBeUndefined();
    expect(earlyCanvasActions.deepColorExportAvailable()).toBe(false);
    await expect(Promise.resolve(earlyCanvasActions)).resolves.toBe(earlyCanvasActions);
  });
});
