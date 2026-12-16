import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { clearRecoverySession, saveTiledRecoverySession, type TiledRecoverySaveStatus } from '@/lib/platform/sessionRecovery';
import { writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';

vi.mock('@/lib/platform/sessionRecovery', () => ({ clearRecoverySession: vi.fn(), saveTiledRecoverySession: vi.fn() }));
function tab(id: string, dirty = true): DocumentTabSession {
  const document = createDocument({ name: id, width: 4, height: 4 });
  useEditorStore.getState().setDocument(document);
  return { id, title: id, kind: 'document', dirty, memoryBytes: 0, session: { ...useEditorStore.getState().captureDocumentSession()!, dirty } };
}
function status(value: TiledRecoverySaveStatus) {
  return { status: value, estimatedBytes: 0, unchangedTiles: 0, writtenTiles: 0 };
}
const pixels = { readLayerPixels: () => null, readMaskPixels: () => null, onLostMasks: () => {}, masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' } };
const run = (tabs: DocumentTabSession[]) => writeRecoveryCheckpointTabs(() => tabs, id => tabs.find(t => t.id === id)?.session ?? null, pixels);
beforeEach(() => { vi.clearAllMocks(); });

describe('per-tab checkpoint confirmation', () => {
  it.each(['saved', 'unchanged'] as const)('confirms %s writes and retains clean-tab cleanup', async value => {
    vi.mocked(saveTiledRecoverySession).mockResolvedValue(status(value));
    expect(await run([tab('Dirty'), tab('Clean', false)])).toEqual({ ok: true, saved: 1, failed: [] });
    expect(saveTiledRecoverySession).toHaveBeenCalledOnce();
    expect(clearRecoverySession).toHaveBeenCalledWith('Clean');
    expect(await run([])).toEqual({ ok: true, saved: 0, failed: [] });
  });
  it.each(['failed', 'limit', 'quota', 'superseded', 'unavailable'] as const)('names %s tabs and still attempts later tabs', async value => {
    vi.mocked(saveTiledRecoverySession).mockResolvedValueOnce(status(value)).mockResolvedValueOnce(status('saved'));
    expect(await run([tab('First'), tab('Second')])).toEqual({ ok: false, saved: 1, failed: ['First'] });
    expect(saveTiledRecoverySession).toHaveBeenCalledTimes(2);
  });
  it('continues after a thrown write', async () => {
    vi.mocked(saveTiledRecoverySession).mockRejectedValueOnce(new Error('write')).mockResolvedValueOnce(status('saved'));
    expect(await run([tab('First'), tab('Second')])).toEqual({ ok: false, saved: 1, failed: ['First'] });
  });
  it('does not replace or clear recovery while a project Keep holds the editor', async () => {
    const active = tab('In-progress Keep');
    const document = active.session!.document!;
    const editor = useEditorStore.getState();
    const token = editor.acquireDocumentIsolation(document.id);
    try {
      expect(await run([active])).toEqual({ ok: false, saved: 0, failed: ['In-progress Keep'] });
      expect(saveTiledRecoverySession).not.toHaveBeenCalled();
      expect(clearRecoverySession).not.toHaveBeenCalled();
    } finally { editor.releaseDocumentIsolation(token, () => true); }
  });
  it('rejects a changed document even if the storage write succeeds', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async options => {
      expect(options.isCurrent?.()).toBe(true);
      tabs[0] = tab('First');
      expect(options.isCurrent?.()).toBe(false);
      return status('saved');
    });
    expect(await run(tabs)).toEqual({ ok: false, saved: 0, failed: ['First'] });
  });
  it('rejects changed saved selections without changing document history', async () => {
    const tabs = [tab('First')];
    const document = tabs[0]!.session!.document!;
    const history = tabs[0]!.session!.history;
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async options => {
      expect(options.isCurrent?.()).toBe(true);
      useEditorStore.setState({ savedSelections: { [document.id]: [] } });
      expect(options.isCurrent?.()).toBe(false);
      return status('saved');
    });
    expect(await run(tabs)).toEqual({ ok: false, saved: 0, failed: ['First'] });
    expect(tabs[0]!.session!.history).toBe(history);
  });
  it('refuses a dirty tab opened during the write', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async () => {
      // Replace the inventory so the current iteration cannot accidentally visit the new tab.
      latest = [...tabs, tab('New')];
      return status('saved');
    });
    let latest = tabs;
    expect(await writeRecoveryCheckpointTabs(() => latest, id => latest.find(t => t.id === id)?.session ?? null, pixels))
      .toEqual({ ok: false, saved: 1, failed: ['New'] });
  });
  it('cleans up a superseded write when the tab becomes clean', async () => {
    const tabs = [tab('First')];
    vi.mocked(saveTiledRecoverySession).mockImplementationOnce(async () => {
      tabs[0]!.session!.dirty = false;
      return status('superseded');
    });
    expect(await run(tabs)).toEqual({ ok: true, saved: 0, failed: [] });
    expect(clearRecoverySession).toHaveBeenCalledWith('First');
  });
});
