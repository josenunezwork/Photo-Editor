import { createBlankDocument } from '@/model/Document';
import { describe, expect, it, vi } from 'vitest';
import type { CommandSpillController } from './history';

/**
 * A painted step whose tiles go to disk, like region-tile history: every caller shares one read, and the step
 * stays non-resident until the test lets that read finish.
 */
function diskBackedStep() {
  let resident = true;
  let read: { readonly promise: Promise<boolean>; readonly finish: () => void } | null = null;
  const hydrate = vi.fn((): Promise<boolean> => {
    if (resident) return Promise.resolve(true);
    if (!read) {
      let finish!: () => void;
      const promise = new Promise<boolean>((resolve) => {
        finish = () => { read = null; resident = true; resolve(true); };
      });
      read = { promise, finish };
    }
    return read.promise;
  });
  const spill: CommandSpillController = {
    canSpill: () => resident,
    residentMemoryBytes: () => (resident ? 1024 : 0),
    needsHydration: () => !resident,
    beginSpill: async () => { resident = false; return true; },
    hydrate,
  };
  return { spill, hydrate, reading: () => read !== null, finishRead: () => read?.finish() };
}

type DiskBackedStep = ReturnType<typeof diskBackedStep>;

const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** Lets every pending read finish, one round at a time, until nothing is loading any more. */
async function finishReads(steps: readonly DiskBackedStep[]): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await nextTask();
    const reading = steps.filter((step) => step.reading());
    if (reading.length === 0) return;
    for (const step of reading) step.finishRead();
  }
  throw new Error('History reads never settled.');
}

/** Paints `strokes` steps on one tab, leaves it for another tab (spilling all of them) and comes back. */
async function returnToSpilledTab(strokes: number, undoneBeforeLeaving = 0) {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const store = () => useEditorStore.getState();
  store().setDocument(createBlankDocument(4, 4, 'Other photo'));
  const otherTab = store().captureDocumentSession();
  store().setDocument(createBlankDocument(4, 4, 'Photo'));
  const steps = Array.from({ length: strokes }, (_, index) => {
    const step = diskBackedStep();
    store().commitCompletedResourceCommand(`Stroke ${index + 1}`, () => {}, () => {}, undefined, 1024, { spillController: step.spill });
    return step;
  });
  for (let index = 0; index < undoneBeforeLeaving; index += 1) store().undo();
  const photoTab = store().captureDocumentSession();
  // Leaving a tab writes every step of its history to disk (spillDocumentHistory).
  for (const step of steps) await step.spill.beginSpill();
  store().restoreDocumentSession(otherTab);
  store().restoreDocumentSession(photoTab);
  return { store, steps };
}

const labels = (commands: readonly { label: string }[]) => commands.map((command) => command.label);

describe('Undo and Redo pressed while a step is still loading after returning to a tab', () => {
  it('applies every Undo press instead of collapsing them into one step', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    store().undo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5', 'Stroke 4']);
  });

  it('applies every Redo press instead of collapsing them into one step', async () => {
    const { store, steps } = await returnToSpilledTab(6, 3);
    store().redo('press');
    store().redo('press');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });

  it('runs mixed presses in the order they were made', async () => {
    const { store, steps } = await returnToSpilledTab(6, 1);
    store().undo('press');
    store().undo('press');
    store().redo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5']);
  });

  it('applies presses that arrive while a later step in the same run is loading', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    // The first read lands and its Undo runs; the second step starts loading.
    steps[5]!.finishRead();
    await nextTask();
    expect(store().history.undoStack).toHaveLength(5);
    store().undo('press');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(3);
    expect(store().history.redoStack).toHaveLength(3);
  });

  it('loads nothing back from disk when the tab comes back', async () => {
    // Ask and the isolation rollback visit tabs without undoing; decoding history there blocked the main thread.
    const { steps } = await returnToSpilledTab(6, 2);
    await nextTask();
    for (const step of steps) expect(step.hydrate).not.toHaveBeenCalled();
  });

  it('loads only the step the first press needs', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().undo('press');
    // Undo side: strokes 4, 3, 2, 1. Redo side: strokes 5 and 6. The press needs Stroke 4 alone.
    expect(steps.map((step) => step.hydrate.mock.calls.length)).toEqual([0, 0, 0, 1, 0, 0]);
  });

  it('drops waiting presses when a new edit lands before the step arrives', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().undo('press');
    store().undo('press');
    store().setLayerName(store().activeLayerId!, 'Renamed while loading');
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(7);
    expect(store().history.undoStack.at(-1)?.label).not.toMatch(/^Stroke/);
    expect(store().history.redoStack).toHaveLength(0);
  });

  it('lets a History jump replace presses that are still waiting', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().undo('press');
    store().undo('press');
    // Stroke 4 (top of Undo) is still reading. The jump needs Stroke 5 and starts loading it.
    store().jumpToHistory(4);
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });

  it('applies presses made while a History jump is still loading, after the jump', async () => {
    const { store, steps } = await returnToSpilledTab(6);
    store().jumpToHistory(2);
    store().undo('press');
    await finishReads(steps);
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2']);
    expect(store().history.redoStack).toHaveLength(4);
  });

  // Spot-repair Undo, the inspector's Undo, a duplicate's toast Undo and the agent checkpoint check the top step and
  // then call undo(). Their step must act now, as it did before presses could wait, not after a press they never saw.
  it('undoes a step that code checked at once, while a Redo press waits on a load', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().redo('press');
    steps[4]!.finishRead();
    await nextTask();
    // Stroke 5 is back on top of Undo and in memory; the next Redo press waits on Stroke 6.
    store().redo('press');
    expect(steps[5]!.spill.needsHydration()).toBe(true);
    const checked = store().history.undoStack.at(-1);
    expect(checked?.label).toBe('Stroke 5');
    store().undo();
    expect(store().history.redoStack.at(-1)).toBe(checked);
    await finishReads(steps);
    // The waiting Redo was made against a History that has since changed, so it is dropped.
    expect(labels(store().history.undoStack)).toEqual(['Stroke 1', 'Stroke 2', 'Stroke 3', 'Stroke 4']);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6', 'Stroke 5']);
  });

  it('redoes a step that code checked at once, while an Undo press waits on a load', async () => {
    const { store, steps } = await returnToSpilledTab(6, 2);
    store().redo('press');
    steps[4]!.finishRead();
    await nextTask();
    store().undo('press');
    // Stroke 5 is back on top of Redo and in memory; the next Undo press waits on Stroke 4.
    store().undo('press');
    expect(steps[3]!.spill.needsHydration()).toBe(true);
    const checked = store().history.redoStack.at(-1);
    expect(checked?.label).toBe('Stroke 5');
    store().redo();
    expect(store().history.undoStack.at(-1)).toBe(checked);
    await finishReads(steps);
    expect(store().history.undoStack).toHaveLength(5);
    expect(labels(store().history.redoStack)).toEqual(['Stroke 6']);
  });
});
