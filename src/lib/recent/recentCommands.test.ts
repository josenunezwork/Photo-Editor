import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_RECENT_COMMANDS,
  RECENT_COMMANDS_STORAGE_KEY,
  clearRecentCommands,
  loadRecentCommands,
  persistRecentCommands,
  recentCommandsWith,
} from './recentCommands';

interface FakeStorage extends Pick<Storage, 'getItem' | 'removeItem' | 'setItem'> {
  storedValue: () => string | null;
}

function fakeStorage(initialValue: string | null = null): FakeStorage {
  let value = initialValue;

  return {
    getItem: vi.fn((key: string) => (key === RECENT_COMMANDS_STORAGE_KEY ? value : null)),
    setItem: vi.fn((key: string, nextValue: string) => {
      if (key === RECENT_COMMANDS_STORAGE_KEY) {
        value = nextValue;
      }
    }),
    removeItem: vi.fn((key: string) => {
      if (key === RECENT_COMMANDS_STORAGE_KEY) {
        value = null;
      }
    }),
    storedValue: () => value,
  };
}

function installStorage(storage: Partial<Storage> & Pick<Storage, 'getItem' | 'setItem'>): void {
  vi.stubGlobal('window', { localStorage: storage as unknown as Storage });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recentCommandsWith', () => {
  it('prepends the latest command, dedupes, trims, and caps the list', () => {
    const overflow = Array.from({ length: MAX_RECENT_COMMANDS + 4 }, (_, index) => 'command-' + index.toString());
    const result = recentCommandsWith(['  command-2  ', '', ...overflow], ' command-7 ');

    expect(result).toHaveLength(MAX_RECENT_COMMANDS);
    expect(result[0]).toBe('command-7');
    expect(result.filter((id) => id === 'command-7')).toHaveLength(1);
    expect(result).not.toContain('');
  });
});

describe('loadRecentCommands', () => {
  it('returns an empty list when browser storage is unavailable', () => {
    vi.stubGlobal('window', undefined);

    expect(loadRecentCommands()).toEqual([]);
  });

  it('normalizes persisted command ids', () => {
    const storage = fakeStorage(JSON.stringify([' tool.brush ', 'tool.brush', 7, '', 'file.export']));
    installStorage(storage);

    expect(loadRecentCommands()).toEqual(['tool.brush', 'file.export']);
  });

  it('ignores malformed or unexpected storage payloads', () => {
    const storage = fakeStorage('not json');
    installStorage(storage);

    expect(loadRecentCommands()).toEqual([]);

    storage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify({ id: 'tool.brush' }));

    expect(loadRecentCommands()).toEqual([]);
  });

  it('treats localStorage access failures as an empty recent list', () => {
    const blockedWindow = {};

    Object.defineProperty(blockedWindow, 'localStorage', {
      get(): Storage {
        throw new Error('blocked');
      },
    });

    vi.stubGlobal('window', blockedWindow);

    expect(loadRecentCommands()).toEqual([]);
  });
});

describe('persistRecentCommands', () => {
  it('writes a normalized JSON payload to browser storage', () => {
    const storage = fakeStorage();
    installStorage(storage);

    persistRecentCommands([' file.export ', 'tool.brush', 'file.export', '']);

    expect(storage.setItem).toHaveBeenCalledWith(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(['file.export', 'tool.brush']));
    expect(storage.storedValue()).toBe(JSON.stringify(['file.export', 'tool.brush']));
  });

  it('does not throw when browser storage rejects writes', () => {
    const storage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(() => {
        throw new Error('quota');
      }),
    };
    installStorage(storage);

    expect(() => persistRecentCommands(['tool.brush'])).not.toThrow();
  });
});

describe('clearRecentCommands', () => {
  it('removes the persisted recent-command payload', () => {
    const storage = fakeStorage(JSON.stringify(['tool.brush']));
    installStorage(storage);

    clearRecentCommands();

    expect(storage.removeItem).toHaveBeenCalledWith(RECENT_COMMANDS_STORAGE_KEY);
    expect(storage.storedValue()).toBeNull();
  });

  it('does not throw when browser storage is unavailable or rejects removals', () => {
    vi.stubGlobal('window', undefined);

    expect(() => clearRecentCommands()).not.toThrow();

    const storage: Pick<Storage, 'getItem' | 'removeItem' | 'setItem'> = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(() => {
        throw new Error('blocked');
      }),
    };
    installStorage(storage);

    expect(() => clearRecentCommands()).not.toThrow();
  });
});
