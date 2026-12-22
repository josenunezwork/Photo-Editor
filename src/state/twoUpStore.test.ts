import { beforeEach, describe, expect, it } from 'vitest';

import { useDocumentTabsStore, type DocumentTabsState } from './documentTabsStore';
import { TWO_UP_DEFAULT_SHARE, toggleTwoUp, twoUpTabId, useTwoUpStore } from './twoUpStore';

const tabs = (...ids: string[]) => ids.map((id) => ({ id, kind: id.startsWith('empty') ? 'empty' : 'document' })) as unknown as DocumentTabsState['tabs'];

beforeEach(() => {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false });
  useTwoUpStore.setState({ open: false, used: false, tabId: null, synced: false, share: TWO_UP_DEFAULT_SHARE, views: {} });
});

describe('twoUpTabId', () => {
  it('shows the chosen tab, or the neighbour once that tab is the canvas or closed', () => {
    const state = { tabs: tabs('a', 'b', 'c'), activeTabId: 'b' };
    expect(twoUpTabId(state, 'a')).toBe('a');
    expect(twoUpTabId(state, 'b')).toBe('c');
    expect(twoUpTabId(state, 'gone')).toBe('c');
    expect(twoUpTabId({ ...state, activeTabId: 'c' }, null)).toBe('b');
  });

  it('never shows an empty tab, and shows nothing with one document', () => {
    expect(twoUpTabId({ tabs: tabs('a', 'empty', 'c'), activeTabId: 'a' }, 'empty')).toBe('c');
    expect(twoUpTabId({ tabs: tabs('a', 'empty'), activeTabId: 'a' }, null)).toBeNull();
  });
});

describe('toggleTwoUp', () => {
  it('needs a second document to open, and always closes', () => {
    useDocumentTabsStore.setState({ tabs: tabs('a'), activeTabId: 'a' });
    toggleTwoUp();
    expect(useTwoUpStore.getState()).toMatchObject({ open: false, used: false });

    useDocumentTabsStore.setState({ tabs: tabs('a', 'b') });
    toggleTwoUp();
    expect(useTwoUpStore.getState()).toMatchObject({ open: true, used: true });

    useDocumentTabsStore.setState({ tabs: tabs('a') });
    toggleTwoUp();
    expect(useTwoUpStore.getState()).toMatchObject({ open: false, used: true });
  });
});
