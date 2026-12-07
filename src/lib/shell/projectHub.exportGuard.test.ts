import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { registerExportDepartureGuard } from './exportDepartureGuard';
import { openProjectHub, openProjectsForStorage } from './projectHub';

/** Pretends the detail page of `p1` is running an export: holds every departure until `proceed` is called. */
function holdWhileExporting() {
  const held: Array<() => void> = [];
  const ask = vi.fn((proceed: () => void) => { held.push(proceed); });
  const unregister = registerExportDepartureGuard(ask);
  return { ask, held, unregister };
}

const nav = () => ({ hubSection: useLibraryStore.getState().hubSection, hubProjectId: useLibraryStore.getState().hubProjectId });

let unregister: (() => void) | null = null;
beforeEach(() => {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'p1' });
});
afterEach(() => { unregister?.(); unregister = null; });

describe('openProjectHub while an export is running', () => {
  // Each exit is the options its caller passes: Recents row, Project panel / tab-strip Home return
  // target, storage notification, and a section change.
  const exits: Array<[string, () => void, { hubSection: string; hubProjectId: string | null }]> = [
    ['Recents opening another project', () => openProjectHub({ section: 'projects', projectId: 'p2' }), { hubSection: 'projects', hubProjectId: 'p2' }],
    ['project panel / tab Home return target', () => openProjectHub({ section: 'projects', projectId: 'p3' }), { hubSection: 'projects', hubProjectId: 'p3' }],
    ['storage notification (back to the grid)', () => openProjectsForStorage(), { hubSection: 'projects', hubProjectId: null }],
    ['a different section', () => openProjectHub({ section: 'recents' }), { hubSection: 'recents', hubProjectId: 'p1' }],
  ];

  for (const [name, exit, landing] of exits) {
    it(`asks once and changes nothing until confirmed: ${name}`, () => {
      const g = holdWhileExporting();
      unregister = g.unregister;
      exit();
      expect(g.ask).toHaveBeenCalledTimes(1);
      expect(nav()).toEqual({ hubSection: 'projects', hubProjectId: 'p1' });
      g.held[0]();
      expect(nav()).toEqual(landing);
    });

    it(`goes straight through when idle: ${name}`, () => {
      exit();
      expect(nav()).toEqual(landing);
    });
  }

  it('never asks for wordmark, menu or keymap opens that change nothing', () => {
    const g = holdWhileExporting();
    unregister = g.unregister;
    openProjectHub();
    openProjectHub({ section: 'projects', projectId: 'p1' });
    expect(g.ask).not.toHaveBeenCalled();
    expect(nav()).toEqual({ hubSection: 'projects', hubProjectId: 'p1' });
  });

  it('never asks when the hub is closed (the export is not on screen to stop)', () => {
    useEditorStore.setState({ hubOpen: false });
    const g = holdWhileExporting();
    unregister = g.unregister;
    openProjectHub({ section: 'projects', projectId: 'p2' });
    expect(g.ask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(nav().hubProjectId).toBe('p2');
  });
});
