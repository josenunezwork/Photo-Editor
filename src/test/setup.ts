// @ts-expect-error The package has types for this file and forgets to export them.
import FDBKeyRange from 'fake-indexeddb/lib/FDBKeyRange';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { setResourceScope } from '@/lib/platform/resourceScope';
import { typedArrayBytesEqual } from './typedArrayEquality';

// Equal integer typed arrays (rasters) compare by bytes instead of element by element; see typedArrayEquality.ts.
expect.addEqualityTesters([typedArrayBytesEqual]);

// Where coverage is measured, many short tests in a row hold their worker for longer than the 60 s that Vitest waits for
// an answer, and the run fails with every test passed. One turn of the event loop between two tests lets the answer in.
if (process.env.TEST_CPU_BUDGET_SCALE !== undefined) {
  const atNextTurn = globalThis.setImmediate;
  afterEach(() => new Promise<void>((done) => { atNextTurn(done); }));
}

// Every browser that has IndexedDB has key ranges; a test that brings its own factory needs them as much.
if (typeof globalThis.IDBKeyRange === 'undefined') {
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: FDBKeyRange, configurable: true, writable: true });
}

// The app loads this code with the renderer, before a photo opens. A test that mounts a canvas hook with a stand-in
// renderer starts past that point, so it finds the code loaded; a test that touches no canvas never loads it.
vi.mock('@/ui/canvas/lazyCanvasEditing', async (importOriginal) => {
  const editing = await importOriginal<typeof import('@/ui/canvas/lazyCanvasEditing')>();
  await editing.loadCanvasEditing();
  return editing;
});
// The same for the menus of an open photo, which come right after the first screen.
vi.mock('@/ui/layout/menuBar/lazyPhotoMenus', async (importOriginal) => {
  const doorway = await importOriginal<typeof import('@/ui/layout/menuBar/lazyPhotoMenus')>();
  await doorway.loadPhotoMenus();
  return doorway;
});

// Vitest's common fork/thread bootstrap populates this before setup. The PID
// separates processes, and the worker id separates fresh threads within one.
if (process.env.VITEST_WORKER_ID !== undefined) {
  setResourceScope(`vitest:${process.pid}:${process.env.VITEST_WORKER_ID}`);
}

// Command-line method runs fetch the on-device object model on first need. Tests that fork method workers inherit
// this, so no test downloads it; tests of the model pass their own ports.
process.env.GIMPSHOP_LOCAL_OBJECT_MODEL ??= 'off';
// Prepare sizes its editor sessions from the machine when no count is given; tests and the CLI children they fork
// stay at one Chromium each, and the cases that test the automatic count clear or inject this pin themselves.
process.env.GIMPSHOP_PREPARE_CONCURRENCY ??= '1';

// Testing-library's default 1 s `waitFor`/`findBy*` deadline is generous on an
// idle machine but not under the full suite, where ~10 fork workers contend for
// cores and a healthy wait can outlive it on a starved worker. Raising the
// ceiling costs nothing when a test passes — `waitFor` resolves the moment its
// condition holds — and only buys headroom under contention. Vitest's own
// testTimeout (30 s) still bounds a genuinely hung test. Note this is only one
// leg of the flake fix: clicks on still-`disabled` controls are silently
// swallowed by userEvent at ANY timeout — wait for actionability (see the
// `clickWhenEnabled` helpers) rather than reaching for a longer deadline.
// 2026-12-26: 5 s fell short. The first engine call of a set loads its modules
// and came after 4.7 to 6.0 s on a machine with twice as much work as cores.
// Node-only test files do not need Testing Library's DOM graph at all.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/dom');
  configure({ asyncUtilTimeout: 12_000 });

  /*
   * jsdom ships no ResizeObserver, and Radix constructs one on mount — without a
   * stub a component test fails as an opaque Radix crash rather than a clear
   * missing-global. This inert baseline never notifies, which is what almost
   * every jsdom component test wants.
   *
   * `defineProperty`, not `vi.stubGlobal`: many files stub a notifying variant of
   * their own and call `vi.unstubAllGlobals()` in `afterEach`, which would revert
   * a setup-level `stubGlobal` and leave the rest of that file without the
   * global. Defined here, an unstub restores to this baseline instead.
   */
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  });
}

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();

  return {
    get length() {
      return entries.size;
    },
    clear: () => {
      entries.clear();
    },
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key: string) => {
      entries.delete(key);
    },
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
  };
}

function installMemoryLocalStorage(): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  });
}

installMemoryLocalStorage();

beforeEach(() => {
  installMemoryLocalStorage();
});
