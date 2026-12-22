// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import { ProjectSnapshotOpenDialog } from './ProjectSnapshotOpenDialog';
import type { SnapshotOpenRow, SnapshotOpenView } from './snapshotOpenModel';

function makeRows(): SnapshotOpenRow[] {
  return [
    {
      status: 'not-started',
      target: {
        id: 'library-doc-ref-1111-aaaa',
        title: 'ceramic-mug-02',
        identity: 'identity-opaque-1',
        kind: 'snapshot',
        tileDocumentId: 'tiles/snap-1111',
        revisionAtAdd: 4,
        fidelity: 'editable',
      },
    },
    {
      status: 'not-started',
      target: {
        id: 'library-doc-ref-2222-bbbb',
        title: 'ceramic-bowl-01',
        identity: 'identity-opaque-2',
        kind: 'handle',
        tileDocumentId: null,
      },
    },
  ];
}

function makeView(overrides: Partial<SnapshotOpenView> = {}): SnapshotOpenView {
  const rows = overrides.rows ?? makeRows();
  return {
    projectName: 'Studio Ceramics Fall',
    hidden: 0,
    count: rows.length,
    phase: 'review',
    rows,
    message: '',
    stopped: false,
    Body: ProjectSnapshotOpenDialog,
    ...overrides,
  };
}



afterEach(() => {
  cleanup();
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
});

describe('ProjectSnapshotOpenDialog', () => {

  it('automatically calls continueEditing when "Jump to editor" is chosen and every photo opens cleanly', async () => {
    const start = vi.fn();
    const stop = vi.fn();
    const continueEditing = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={start}
        stop={stop}
        view={makeView({ phase: 'review' })}
      />,
    );

    const editorChoice = screen.getByRole('radio', { name: /Jump to editor/i });
    await user.click(editorChoice);
    expect(editorChoice.getAttribute('aria-checked')).toBe('true');

    // Transition to running
    rerender(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={start}
        stop={stop}
        view={makeView({
          phase: 'running',
          rows: makeRows().map((row, idx) => ({ ...row, status: idx === 0 ? 'opening' : 'not-started' })),
        })}
      />,
    );
    expect(screen.getByRole('progressbar', { name: 'Opening progress' })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.stop })).toBeTruthy();
    expect(continueEditing).not.toHaveBeenCalled();

    // Transition to settled with all opened
    rerender(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={start}
        stop={stop}
        view={makeView({
          phase: 'settled',
          rows: makeRows().map((row) => ({ ...row, status: 'opened' })),
        })}
      />,
    );
    expect(continueEditing).toHaveBeenCalledTimes(1);
  });

  it('stays on the dialog when "Jump to editor" is chosen but a photo is refused, and shows warn tile + stats + Continue Editing', async () => {
    const continueEditing = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={vi.fn()}
        stop={vi.fn()}
        view={makeView({ phase: 'review' })}
      />,
    );

    await user.click(screen.getByRole('radio', { name: /Jump to editor/i }));

    rerender(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={vi.fn()}
        stop={vi.fn()}
        view={makeView({ phase: 'running' })}
      />,
    );

    const mixedRows = makeRows();
    mixedRows[0] = { ...mixedRows[0], status: 'opened' };
    mixedRows[1] = { ...mixedRows[1], status: 'refused', reason: COPY.refused };

    rerender(
      <ProjectSnapshotOpenDialog
        continueEditing={continueEditing}
        start={vi.fn()}
        stop={vi.fn()}
        view={makeView({ phase: 'settled', rows: mixedRows })}
      />,
    );

    expect(continueEditing).not.toHaveBeenCalled();
    const tile = document.querySelector('[data-dialog-icon-tile]');
    expect(tile?.getAttribute('data-dialog-icon-tile')).toBe('warn');
    expect(screen.getByText(COPY.refused)).toBeTruthy();
    const continueBtn = screen.getByRole('button', { name: COPY.continue });
    expect(continueBtn.className).toContain('bg-action');
    await user.click(continueBtn);
    expect(continueEditing).toHaveBeenCalledTimes(1);
  });

  it('stops cleanly during running phase and guards double-stop', async () => {
    const stop = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <ProjectSnapshotOpenDialog
        continueEditing={vi.fn()}
        start={vi.fn()}
        stop={stop}
        view={makeView({ phase: 'running', stopped: false })}
      />,
    );

    const stopBtn = screen.getByRole('button', { name: COPY.stop });
    await user.click(stopBtn);
    expect(stop).toHaveBeenCalledTimes(1);

    rerender(
      <ProjectSnapshotOpenDialog
        continueEditing={vi.fn()}
        start={vi.fn()}
        stop={stop}
        view={makeView({ phase: 'running', stopped: true })}
      />,
    );
    expect(stopBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(stopBtn);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('never passes raw stored thumbnail reference strings directly to <img src>', () => {
    const project: LibraryProject = {
      id: 'project-ceramics',
      name: 'Studio Ceramics Fall',
      createdAt: 1,
      updatedAt: 1,
      documents: [
        {
          id: 'library-doc-ref-1111-aaaa',
          title: 'ceramic-mug-02',
          width: 960,
          height: 720,
          layerCount: 2,
          thumbnail: 'gimpshop-library-thumbnail-v1:project-ceramics/library-doc-ref-1111-aaaa/rev1',
          source: { kind: 'snapshot', tileDocumentId: 'tiles/snap-1111', fidelity: 'editable' },
          addedAt: 1,
        },
      ],
    };
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });

    const { container } = render(
      <ProjectSnapshotOpenDialog
        continueEditing={vi.fn()}
        start={vi.fn()}
        stop={vi.fn()}
        view={makeView({ rows: makeRows().slice(0, 1) })}
      />,
    );

    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs.every((img) => !img.getAttribute('src')?.startsWith('gimpshop-library-thumbnail'))).toBe(true);
  });
});
