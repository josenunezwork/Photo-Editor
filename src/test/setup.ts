import { beforeEach } from 'vitest';
import { setResourceScope } from '@/lib/platform/resourceScope';

// Vitest's common fork/thread bootstrap populates this before setup. The PID
// separates processes, and the worker id separates fresh threads within one.
if (process.env.VITEST_WORKER_ID !== undefined) {
  setResourceScope(`vitest:${process.pid}:${process.env.VITEST_WORKER_ID}`);
}

// Testing-library's default 1 s `waitFor`/`findBy*` deadline is generous on an
// idle machine but not under the full suite, where ~10 fork workers contend for
// cores and a healthy wait can outlive it on a starved worker. Raising the
// ceiling costs nothing when a test passes — `waitFor` resolves the moment its
// condition holds — and only buys headroom under contention. Vitest's own
// testTimeout (30 s) still bounds a genuinely hung test. Note this is only one
// leg of the flake fix: clicks on still-`disabled` controls are silently
// swallowed by userEvent at ANY timeout — wait for actionability (see the
// `clickWhenEnabled` helpers) rather than reaching for a longer deadline.
// Node-only test files do not need Testing Library's DOM graph at all.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/dom');
  configure({ asyncUtilTimeout: 5_000 });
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
