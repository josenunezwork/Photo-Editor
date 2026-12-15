// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  headroom: vi.fn<() => Promise<number | null>>(),
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  projectSnapshotStorageHeadroom: mocks.headroom,
}));

import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { ProjectSnapshotFallbackDialog } from './ProjectSnapshotFallbackDialog';

afterEach(() => {
  cleanup();
  mocks.headroom.mockReset();
  useEditorStore.setState({ document: null });
});

describe('ProjectSnapshotFallbackDialog', () => {
  it('uses warn tone, icon tile, non-red primary button, safe Cancel focus, photo name, and storage headroom facts', async () => {
    const doc = createBlankDocument(1200, 900, 'studio-ceramic');
    doc.layers.push(
      createRasterLayer({ id: 'layer-retouch', name: 'Retouch', width: 1200, height: 900 }),
      createRasterLayer({ id: 'layer-shadow', name: 'Shadow', width: 1200, height: 900 }),
    );
    useEditorStore.setState({ document: doc });
    mocks.headroom.mockResolvedValue(11 * 1024 * 1024);

    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ProjectSnapshotFallbackDialog
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
        open
      />,
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Save Flattened Version?' });

    // Warn header tile is rendered
    const tile = dialog.querySelector('[data-dialog-icon-tile]');
    expect(tile?.getAttribute('data-dialog-icon-tile')).toBe('warn');

    // Subtitle includes photo name and storage headroom
    await waitFor(() => {
      expect(dialog.textContent).toContain('studio-ceramic');
      expect(dialog.textContent).toContain('11 MB free');
    });

    // Structured facts checklist (success, warn, danger, muted)
    const checklist = within(dialog).getByRole('list', { name: 'Save Flattened Version?' });
    const items = within(checklist).getAllByRole('listitem');
    expect(items.length).toBe(4);
    expect(items[0].getAttribute('data-fact-tone')).toBe('success');
    expect(items[0].textContent).toContain('Your open editor tab stays fully layered');
    expect(items[0].textContent).toContain('3 layers');
    expect(items[1].getAttribute('data-fact-tone')).toBe('warn');
    expect(items[1].textContent).toContain('Project copy saves as 1 flattened layer');
    expect(items[2].getAttribute('data-fact-tone')).toBe('danger');
    expect(items[2].textContent).toContain('won’t stay separately editable');
    expect(items[3].getAttribute('data-fact-tone')).toBe('muted');
    expect(items[3].textContent).toContain('Storage available on this device');
    expect(items[3].textContent).toContain('11 MB');

    // Primary button is NOT red destructive
    const saveBtn = within(dialog).getByRole('button', { name: 'Save Flattened' });
    expect(saveBtn.className).not.toContain('bg-danger-action');
    expect(saveBtn.className).toContain('bg-action');

    // Focus lands on the safe Cancel choice, never Save Flattened
    const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelBtn);

    // Clicking Save Flattened confirms and closes
    const user = userEvent.setup();
    await user.click(saveBtn);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('supports explicit overrides and gracefully handles unavailable headroom', async () => {
    mocks.headroom.mockResolvedValue(null);
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ProjectSnapshotFallbackDialog
        availableBytes={null}
        documentName="ceramic-bowl-01"
        editableBytes={18 * 1024 * 1024}
        flattenedBytes={4 * 1024 * 1024}
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
        open
      />,
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Save Flattened Version?' });
    expect(mocks.headroom).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('ceramic-bowl-01');
    expect(dialog.textContent).toContain('18 MB');
    expect(dialog.textContent).toContain('4.0 MB');
    expect(dialog.textContent).toContain('Editable copy would need');

    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('ignores late headroom resolution after unmount', async () => {
    let resolveHeadroom = null as ((value: number | null) => void) | null;
    mocks.headroom.mockReturnValue(new Promise<number | null>((resolve) => {
      resolveHeadroom = resolve;
    }));

    const { unmount } = render(
      <ProjectSnapshotFallbackDialog
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
        open
      />,
    );

    unmount();
    resolveHeadroom?.(8 * 1024 * 1024);
    await Promise.resolve();
    expect(mocks.headroom).toHaveBeenCalledTimes(1);
  });
});
