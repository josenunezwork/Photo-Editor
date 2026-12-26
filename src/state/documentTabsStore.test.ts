import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createHistoryState } from './history';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { activeTabSavepointMatches, useDocumentTabsStore } from './documentTabsStore';
import { documentsSharePublishedLineage, recoveryCopyHoldsDocument, useEditorStore } from './editorStore';
import { runTransientDocumentIsolation, TransientIsolationCleanupError } from './documentTabIsolationCoordinator';

function tab(id: string, revision = 0): DocumentTabSession {
  const document = { ...createBlankDocument(4, 4, id), revision };
  return {
    ...createEmptyDocumentTab(id), kind: 'document', title: id, dirty: true,
    session: {
      document, dirty: true, savedProjectName: null, viewport: { zoom: 1, panX: 0, panY: 0 },
      activeLayerId: document.activeLayerId, selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
      history: createHistoryState(), layerThumbnails: {}, pendingInitialFit: false,
      opacityDraft: null, effectDraft: null, selectedEffectId: null, activeEditTarget: null, quickMaskActive: false,
      channelTarget: ALL_CHANNELS_TARGETED,
      lastPickedColor: null, lastPickedColorContext: null, compareEffectsEnabled: false, compareEffectsSplit: .5,
      compareEffectsPeek: false, effectSoloTarget: null, documentStartContext: null,
    },
  };
}

beforeEach(() => useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() }));

describe('documentTabsStore', () => {
  it('preserves an empty session when no saved document exists', () => {
    const empty = createEmptyDocumentTab('empty');
    const inactive = tab('inactive');
    useDocumentTabsStore.getState().publish([empty, inactive], empty.id);
    expect(useDocumentTabsStore.getState().tabs[0]).toBe(empty);
    expect(useDocumentTabsStore.getState().tabs[0].session).toBeNull();
    expect(useDocumentTabsStore.getState().tabs[1]).toBe(inactive);
    expect(useDocumentTabsStore.getState().savedDocumentByTabId.size).toBe(0);
  });

  it('puts one step into a photo that is not on screen and takes back only that step', () => {
    const first = tab('first'); const second = { ...tab('second'), dirty: false, session: { ...tab('second').session!, dirty: false } };
    useDocumentTabsStore.getState().publish([first, second], 'first');
    const store = useEditorStore.getState();
    const readSession = () => useDocumentTabsStore.getState().tabs[1].session!;
    const paste = store.commitToParkedTab('second', 'Paste', (document) => ({ ...document, name: 'pasted' }))!;
    expect(readSession()).toMatchObject({ dirty: true, document: { name: 'pasted' }, history: { undoStack: [paste] } });
    const later = store.commitToParkedTab('second', 'Later', (document) => ({ ...document, name: 'later' }))!;
    expect(store.undoInParkedTab('second', paste)).toBe(false);
    expect(readSession().document?.name).toBe('later');
    expect(store.undoInParkedTab('second', later)).toBe(true);
    expect(store.undoInParkedTab('second', paste)).toBe(true);
    expect(readSession()).toMatchObject({ document: { name: 'second' }, history: { undoStack: [] } });
    expect(useDocumentTabsStore.getState().tabs[0]).toBe(first);
    expect(store.commitToParkedTab('first', 'Paste', (document) => ({ ...document, name: 'no' }))).toBeNull();

    // Tied to its other sizes it is unsaved, but still the photo its file was read into, so Save goes on writing there.
    const opened = first.session!.document!, link = { family: 'poster', size: 'whole', fit: 'whole' as const, keys: {}, layers: {} };
    useEditorStore.setState({ document: opened });
    store.markDocumentSaved('first.gimpshop');
    store.linkSizes('first', link, true);
    const { dirty, document: linked } = useEditorStore.getState();
    expect([dirty, linked?.sizeLink]).toEqual([true, link]);
    expect(documentsSharePublishedLineage(opened, linked!)).toBe(true);
    // A copy in a project or for recovery that lacks the link does not count as this picture.
    expect(recoveryCopyHoldsDocument(linked!, opened)).toBe(false);
    // The file does not know the sizes yet, so no Undo leads back to it.
    store.commitDocumentChange('Rename', linked!, { ...linked!, name: 'renamed' });
    store.undo();
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, document: { name: 'first', sizeLink: link } });
  });

  it('keeps display suffixes on publication and leaves document and save names exact', () => {
    const first = { ...tab('first'), title: 'photo' };
    const second = { ...tab('second'), title: 'photo' };
    const third = { ...tab('third'), title: 'photo' };
    useDocumentTabsStore.getState().publish([first, second, third], 'third');
    expect(useDocumentTabsStore.getState().tabs[2].displayTitle).toBe('photo (3)');
    useDocumentTabsStore.getState().publish([first, third], 'third');
    expect(useDocumentTabsStore.getState().tabs[1]).toMatchObject({ title: 'photo', displayTitle: 'photo (3)' });
    expect(useDocumentTabsStore.getState().tabs[1].session?.document?.name).toBe('third');
  });

  it('clears only the exact inactive tab document saved by an async export', () => {
    const first = tab('first', 4); const second = tab('second', 8);
    useDocumentTabsStore.getState().publish([first, second], 'second');
    expect(useDocumentTabsStore.getState().markSavedDocument('first', first.session!.document!, 'first.gimpshop', 'on-disk')).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({
      dirty: false,
      saveDestination: 'on-disk',
      session: { dirty: false, savedProjectName: 'first.gimpshop', savedProjectDestination: 'on-disk' },
    });
    expect(useDocumentTabsStore.getState().tabs[1].dirty).toBe(true);
  });

  it('records a requested download without creating a confirmed savepoint or clearing dirty', () => {
    const current = tab('current', 9);
    useDocumentTabsStore.getState().publish([current], 'current');
    expect(useDocumentTabsStore.getState().markSavedDocument('current', current.session!.document!, 'copy.gimpshop', 'downloaded')).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: true, session: { dirty: true, savedProjectName: 'copy.gimpshop' } });
    expect(activeTabSavepointMatches(useDocumentTabsStore.getState(), current.session!.document)).toBe(false);
  });

  it('does not clear a divergent branch that happens to reuse the saved revision', () => {
    const current = tab('current', 9);
    useDocumentTabsStore.getState().publish([current], 'current');
    const sameRevisionDifferentBranch = { ...current.session!.document! };
    expect(useDocumentTabsStore.getState().markSavedDocument('current', sameRevisionDifferentBranch, 'old.gimpshop')).toBe(false);
    expect(useDocumentTabsStore.getState().tabs[0].dirty).toBe(true);
  });

  it('keeps an exact savepoint clean when a later publication recaptures stale dirty state', () => {
    const current = tab('current', 9);
    useDocumentTabsStore.getState().publish([current], 'current');
    useDocumentTabsStore.getState().markSavedDocument('current', current.session!.document!, 'current.gimpshop', 'on-disk');
    useDocumentTabsStore.getState().publish([{ ...current, dirty: true, session: { ...current.session!, dirty: true } }], 'current');
    expect(useDocumentTabsStore.getState().tabs[0].dirty).toBe(false);
  });

  it('recognizes undo returning to the exact savepoint object, not a same-revision branch', () => {
    const current = tab('current', 9);
    const saved = current.session!.document!;
    const divergent = { ...saved };
    useDocumentTabsStore.getState().publish([current], 'current');
    expect(useDocumentTabsStore.getState().markSavedDocument('current', saved, 'current.gimpshop', 'on-disk')).toBe(true);

    useEditorStore.getState().setDocument(divergent, { dirty: true });
    expect(activeTabSavepointMatches(useDocumentTabsStore.getState(), useEditorStore.getState().document)).toBe(false);
    expect(useEditorStore.getState().dirty).toBe(true);

    // This mirrors CanvasView's savepoint synchronization after undo restores
    // the exact immutable document object from history.
    useEditorStore.getState().setDocument(saved, { dirty: true });
    if (activeTabSavepointMatches(useDocumentTabsStore.getState(), useEditorStore.getState().document)) {
      useEditorStore.getState().markDocumentSaved();
    }

    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: false, session: { dirty: false } });
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('moves a tab in front of another or to the end, and keeps the active one active', () => {
    const store = useDocumentTabsStore.getState();
    const order = () => useDocumentTabsStore.getState().tabs.map((entry) => entry.id).join('');
    store.publish([tab('a'), tab('b'), tab('c')], 'a');
    expect(store.moveBefore('a', 'c')).toBe(true);
    expect(order()).toBe('bac');
    expect(store.moveBefore('b', null)).toBe(true);
    expect(order()).toBe('acb');
    expect(useDocumentTabsStore.getState().activeTabId).toBe('a');
    // Its own place, an unknown tab and an unknown target all leave the row alone.
    expect(store.moveBefore('a', 'c')).toBe(false);
    expect(store.moveBefore('c', 'c')).toBe(false);
    expect(store.moveBefore('gone', null)).toBe(false);
    expect(store.moveBefore('a', 'gone')).toBe(false);
    expect(order()).toBe('acb');
  });

  it('refuses to move a tab while the strip is changing documents or a run holds it', () => {
    const store = useDocumentTabsStore.getState();
    store.publish([tab('a'), tab('b')], 'a');
    for (const held of [{ busy: true }, { transitioning: true }]) {
      useDocumentTabsStore.setState({ busy: false, transitioning: false, ...held });
      expect(store.moveBefore('a', null)).toBe(false);
    }
    expect(useDocumentTabsStore.getState().tabs[0]?.id).toBe('a');
  });
});

describe('documentTabIsolationCoordinator', () => {
  function ports(overrides: Partial<Parameters<typeof runTransientDocumentIsolation<string, string, string>>[1]> = {}) {
    return {
      acquire: vi.fn(() => 'token'), publishLease: vi.fn(), clearLease: vi.fn(), work: vi.fn(async () => 'done'),
      assertActive: vi.fn(), restore: vi.fn(), restorationHolds: vi.fn(() => true),
      release: vi.fn((_token: string, restorationHolds: () => boolean, onReleased: () => void) => {
        if (!restorationHolds()) throw new Error('restoration failed');
        onReleased();
      }),
      disposeTransient: vi.fn(), quarantine: vi.fn(), finish: vi.fn(), ...overrides,
    };
  }
  describe('runTransientDocumentIsolation', () => {
    it('restores then releases, and disposes only after the release postcondition is proven', async () => {
      const order: string[] = [];
      const p = ports({
        restore: vi.fn(() => order.push('restore')),
        release: vi.fn((_token, restorationHolds, onReleased) => {
          order.push('release');
          expect(restorationHolds()).toBe(true);
          expect(order).toEqual(['restore', 'release']);
          onReleased();
        }),
        disposeTransient: vi.fn(() => order.push('dispose')),
      });
      await expect(runTransientDocumentIsolation('lease', p)).resolves.toBe('done');
      expect(order).toEqual(['restore', 'release', 'dispose']);
      expect(p.quarantine).not.toHaveBeenCalled();
      expect(p.disposeTransient).toHaveBeenCalledOnce();
    });
    it('restores and releases after a work failure before surfacing that exact failure', async () => {
      const failure = new Error('work'); const p = ports({ work: vi.fn(async () => { throw failure; }) });
      await expect(runTransientDocumentIsolation('lease', p)).rejects.toBe(failure);
      expect(p.restore).toHaveBeenCalledWith('token');
      expect(p.release).toHaveBeenCalledOnce();
      expect(p.disposeTransient).toHaveBeenCalledOnce();
      expect(p.finish).toHaveBeenCalledOnce();
    });
    it('surfaces a work rejection that carries no reason instead of resolving as success', async () => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a reasonless rejection is the case under test
      const p = ports({ work: vi.fn(() => Promise.reject()) });
      await expect(runTransientDocumentIsolation('lease', p)).rejects.toBeUndefined();
      expect(p.release).toHaveBeenCalledOnce();
      expect(p.finish).toHaveBeenCalledOnce();
    });
    it('quarantines and never disposes when release rejects its restoration proof', async () => {
      const releaseFailure = new Error('restoration proof failed');
      const p = ports({
        release: vi.fn(() => { throw releaseFailure; }),
      });
      await expect(runTransientDocumentIsolation('lease', p)).rejects.toBeInstanceOf(TransientIsolationCleanupError);
      expect(p.quarantine).toHaveBeenCalledWith('token', 'restore-integrity-failed');
      expect(p.release).toHaveBeenCalledOnce();
      expect(p.disposeTransient).not.toHaveBeenCalled();
      expect(p.finish).toHaveBeenCalledOnce();
    });
    it('aggregates cleanup failures, retains the exact work failure, and finishes exactly once', async () => {
      const workFailure = new Error('work');
      const clearFailure = new Error('clear');
      const restoreFailure = new Error('restore');
      const quarantineFailure = new Error('quarantine');
      const finishFailure = new Error('finish');
      const p = ports({
        work: vi.fn(async () => { throw workFailure; }),
        clearLease: vi.fn(() => { throw clearFailure; }),
        restore: vi.fn(() => { throw restoreFailure; }),
        quarantine: vi.fn(() => { throw quarantineFailure; }),
        finish: vi.fn(() => { throw finishFailure; }),
      });

      await expect(runTransientDocumentIsolation('lease', p)).rejects.toMatchObject({
        name: 'TransientIsolationCleanupError',
        errors: [workFailure, clearFailure, restoreFailure, quarantineFailure, finishFailure],
      });
      expect(p.publishLease).toHaveBeenCalledWith('lease', 'token');
      expect(p.assertActive).toHaveBeenCalledOnce();
      expect(p.release).not.toHaveBeenCalled();
      expect(p.disposeTransient).not.toHaveBeenCalled();
      expect(p.finish).toHaveBeenCalledOnce();
    });
  });
});
