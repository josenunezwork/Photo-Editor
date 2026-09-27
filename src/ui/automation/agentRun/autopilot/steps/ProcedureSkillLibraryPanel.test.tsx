// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AutomationMemoryDatabase } from '@/lib/automation/project/memory';
import { createAutomationMemoryStore } from '@/state/automationMemoryStore';

import { ProcedureSkillLibraryPanel } from './ProcedureSkillLibraryPanel';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/encode', () => ({ downloadBlob: download }));

const procedure = {
  version: 'agent-procedure-v3',
  title: 'Portrait polish',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [{ kind: 'call', id: 'polish', title: 'Polish subject', tool: 'gimpshop.set_layer_properties', target: { kind: 'role', role: 'subject' }, args: { visible: true, opacityBps: 6_000 } }],
};

function renderPanel(onLoadForReview = vi.fn()) {
  const database = new AutomationMemoryDatabase({ databaseName: `procedure-skills-${crypto.randomUUID()}`, indexedDb: new IDBFactory(), now: () => 100 });
  const store = createAutomationMemoryStore(database);
  render(<ProcedureSkillLibraryPanel procedure={procedure as never} onLoadForReview={onLoadForReview} memoryStore={store} />);
  return { onLoadForReview, store };
}

afterEach(() => { cleanup(); download.mockReset(); });

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('ProcedureSkillLibraryPanel', () => {
  it('rejects reserved identity-like names before persistence', async () => {
    const user = userEvent.setup();
    const { store } = renderPanel();
    await user.type(screen.getByLabelText('Procedure skill slug'), 'run-polish');
    await user.click(screen.getByRole('button', { name: 'Save New Version' }));
    expect(
      await screen.findByText(/identity-like prefixes.*reserved/i),
    ).toBeTruthy();
    expect(store.getState().skills).toEqual([]);
  });

  it('saves immutable versions, loads only freshly admitted source, and exposes labelled bounded parameters', async () => {
    const user = userEvent.setup();
    const { onLoadForReview } = renderPanel();
    await user.type(screen.getByLabelText('Procedure skill slug'), 'portrait-polish');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save New Version' }));
    await user.keyboard('{Enter}');
    await screen.findByText(/Saved “portrait-polish” version 1 locally/);
    expect(onLoadForReview).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Polish subject visible — Visibility')).toBeInstanceOf(HTMLInputElement);
    expect(screen.queryByText(/opacityBps/i)).toBeNull();
    await user.click(screen.getByLabelText('Polish subject visible — Visibility'));
    await user.clear(screen.getByLabelText('Polish subject opacity — Opacity %'));
    await user.type(screen.getByLabelText('Polish subject opacity — Opacity %'), '72');
    await user.click(screen.getByRole('button', { name: 'Load for Review' }));
    await waitFor(() => expect(onLoadForReview).toHaveBeenCalledTimes(1));
    expect(onLoadForReview.mock.calls[0]?.[0]).toContain('"opacityBps":7200');
    expect(onLoadForReview.mock.calls[0]?.[0]).toContain('"visible":false');
    await user.click(screen.getByText('Advanced artifact details'));
    expect(screen.getAllByText(/Internal slot/)).toHaveLength(2);
  });

  it('keeps a newer slug draft and selection intent while an earlier save settles', async () => {
    const user = userEvent.setup();
    const { store, onLoadForReview } = renderPanel();
    const saveNextSkill = store.getState().saveNextSkill;
    let releaseSave!: () => void;
    const pending = new Promise<void>((resolve) => { releaseSave = resolve; });
    store.setState({ saveNextSkill: async (...args) => { await pending; return saveNextSkill(...args); } });

    const slug = screen.getByLabelText('Procedure skill slug') as HTMLInputElement;
    await user.type(slug, 'portrait-polish');
    await user.click(screen.getByRole('button', { name: 'Save New Version' }));
    await user.clear(slug);
    await user.type(slug, 'newer-choice');
    await act(async () => { releaseSave(); });
    await waitFor(() => expect(store.getState().skills).toHaveLength(1));
    expect(slug.value).toBe('newer-choice');
    expect((screen.getByLabelText('Saved procedure skill version') as HTMLSelectElement).value).toBe('');
    expect(onLoadForReview).not.toHaveBeenCalled();
  });

  it('keeps export/delete local and discloses the source-label boundary', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.type(screen.getByLabelText('Procedure skill slug'), 'portrait-polish');
    await user.click(screen.getByRole('button', { name: 'Save New Version' }));
    await screen.findByRole('button', { name: 'Export Source' });
    await user.click(screen.getByRole('button', { name: 'Export Source' }));
    expect(download).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/can contain your local role labels/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete Local Version' }));
    expect(screen.getByRole('alertdialog', { name: /delete local skill version/i })).toBeTruthy();
    expect(screen.getByText(/portrait-polish.*version 1/i)).toBeTruthy();
    expect(screen.getByText(/derived local outcome memory records/i)).toBeTruthy();
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete Local Version' });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    // Wait on the terminal message, not on the version list disappearing: while
    // the Radix confirm dialog is open it aria-hides the panel behind it, so a
    // role query for "Load for Review" goes null *before* the async delete has
    // actually landed. ByText ignores aria-hidden, so the message only appears
    // once confirmDelete really completed and closed the dialog.
    await screen.findByText(/Deleted “portrait-polish” version 1/i);
    expect(screen.queryByRole('button', { name: 'Load for Review' })).toBeNull();
  });

  it('names all four human-authored text kinds when exporting with provenance', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.type(screen.getByLabelText('Procedure skill slug'), 'portrait-polish');
    await user.click(screen.getByRole('button', { name: 'Save New Version' }));
    await user.click(await screen.findByRole('button', { name: 'Export with Provenance' }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0]?.[1]).toBe('portrait-polish-v1.procedure-envelope.json');
    const [blob] = download.mock.calls[0] as [Blob];
    const envelope = JSON.parse(await readBlobText(blob)) as {
      version: string;
      sourceDigest: string;
      manifest: { humanAuthoredText: readonly string[] };
      procedure: unknown;
    };
    expect(envelope.version).toBe('agent-procedure-envelope-v1');
    expect(envelope.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(envelope.manifest.humanAuthoredText).toContain('Portrait polish');
    expect(envelope.manifest.humanAuthoredText).toContain('Subject');
    expect(envelope.manifest.humanAuthoredText).toContain('Polish subject');
    await screen.findByText(
      /procedure title, role labels, target-set labels, and step titles/i,
    );
  });
});
