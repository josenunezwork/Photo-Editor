import { afterEach, describe, expect, it, vi } from 'vitest';

import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';

function memoryStorage(entries: Record<string, string>): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hosted local privacy cleanup', () => {
  it('removes only GIMPshop-owned browser keys', async () => {
    const local = memoryStorage({
      'gimpshop:appearance': '{}',
      'gimpshop.recentFiles.v1': '[]',
      unrelated: 'keep-me',
    });
    const session = memoryStorage({
      'gimpshop.hosted.client-instance.v1': 'id',
      unrelated: 'keep-me-too',
    });
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(local.getItem('gimpshop:appearance')).toBeNull();
    expect(local.getItem('gimpshop.recentFiles.v1')).toBeNull();
    expect(local.getItem('unrelated')).toBe('keep-me');
    expect(session.getItem('gimpshop.hosted.client-instance.v1')).toBeNull();
    expect(session.getItem('unrelated')).toBe('keep-me-too');
  });

  it('reports incomplete cleanup when browser storage is unavailable', async () => {
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('blocked'); },
      get sessionStorage() { throw new Error('blocked'); },
    });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false });
  });
});
