// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives/Dialog';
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

const SAMPLE_THUMB =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

function seedProjectWithThumbnails() {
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
        thumbnail: SAMPLE_THUMB,
        source: { kind: 'snapshot', tileDocumentId: 'tiles/snap-1111', fidelity: 'editable' },
        addedAt: 1,
      },
      {
        id: 'library-doc-ref-2222-bbbb',
        title: 'ceramic-bowl-01',
        width: 1200,
        height: 900,
        layerCount: 1,
        thumbnail: SAMPLE_THUMB,
        source: { kind: 'handle', handle: {} as FileSystemFileHandle },
        addedAt: 2,
      },
    ],
  };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
}

afterEach(() => {
  cleanup();
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
});

describe('ProjectSnapshotOpenDialog', () => {
  it('a double click on Open does not stop it, and a late Stop does not leave the results', () => {
    seedProjectWithThumbnails();
    vi.useFakeTimers();
    try {
      const run = { start: vi.fn(), stop: vi.fn(), continueEditing: vi.fn() };
      const dialog = (view: SnapshotOpenView) => <Dialog onOpenChange={vi.fn()} open title={COPY.title}><ProjectSnapshotOpenDialog {...run} view={view} /></Dialog>;
      const rendered = render(dialog(makeView()));
      const opened = makeRows().map((row, index) => index === 0 ? { ...row, status: 'opened' as const } : row);
      for (const [view, name, acted] of [[makeView({ phase: 'running' }), COPY.stop, run.stop], [makeView({ phase: 'settled', stopped: true, rows: opened }), COPY.continue, run.continueEditing]] as const) {
        rendered.rerender(dialog(view));
        const button = screen.getByRole('button', { name });
        act(() => { vi.advanceTimersByTime(100); });
        expect(button.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(button);
        expect(acted).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(700); });
        fireEvent.click(button);
        expect(acted).toHaveBeenCalledTimes(1);
      }
    } finally { vi.useRealTimers(); }
  });

  it('moves initial focus off the host Dialog close × button onto the filled primary Open button, renders thumbnails, choice cards, and hides internal IDs', async () => {
    seedProjectWithThumbnails();
    const start = vi.fn();
    const stop = vi.fn();
    const continueEditing = vi.fn();

    render(
      <Dialog onOpenChange={vi.fn()} open title={COPY.title}>
        <ProjectSnapshotOpenDialog
          continueEditing={continueEditing}
          start={start}
          stop={stop}
          view={makeView()}
        />
      </Dialog>,
    );

    const dialog = await screen.findByRole('dialog', { name: COPY.title });
    const primaryBtn = within(dialog).getByRole('button', { name: 'Open 2 Tabs' });

    // Initial focus moves off × onto the primary action button
    const closeBtn = within(dialog).getByRole('button', { name: `Close ${COPY.title} dialog` });
    expect(document.activeElement).not.toBe(closeBtn);
    expect(document.activeElement).toBe(primaryBtn);

    // Primary button uses filled action styling, and Stop is not cluttering review phase
    expect(primaryBtn.className).toContain('bg-action');
    expect(within(dialog).queryByRole('button', { name: COPY.stop })).toBeNull();

    // Header icon tile present
    const tile = dialog.querySelector('[data-dialog-icon-tile]');
    expect(tile?.getAttribute('data-dialog-icon-tile')).toBe('tool');

    // Thumbnails & dimensions rendered from library store, no internal IDs leaked
    const images = dialog.querySelectorAll('img');
    expect(images.length).toBe(2);
    expect(dialog.textContent).toContain('960 × 720 px');
    expect(dialog.textContent).toContain('1200 × 900 px');
    expect(dialog.textContent).not.toContain('library-doc-ref-1111-aaaa');
    expect(dialog.textContent).not.toContain('tiles/snap-1111');
    expect(dialog.textContent).not.toContain('identity-opaque-1');
    // Does not print "0 hidden" in main view
    expect(dialog.textContent).not.toContain('0 hidden');

    // Choice cards radiogroup with arrow-key navigation
    const radioGroup = within(dialog).getByRole('radiogroup', { name: 'After opening' });
    const reviewChoice = within(radioGroup).getByRole('radio', { name: /Review results first/i });
    const editorChoice = within(radioGroup).getByRole('radio', { name: /Jump to editor/i });
    expect(reviewChoice.getAttribute('aria-checked')).toBe('true');
    expect(editorChoice.getAttribute('aria-checked')).toBe('false');

    // Tab & memory caveats tucked inside collapsed Details
    const detailsEl = dialog.querySelector('details');
    expect(detailsEl).not.toBeNull();
    expect(detailsEl?.hasAttribute('open')).toBe(false);

    // Clicking primary calls start()
    const user = userEvent.setup();
    await user.click(primaryBtn);
    expect(start).toHaveBeenCalledTimes(1);
  });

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
    await passSwapHold();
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

  it('renders an empty state when no rows are queued', () => {
    render(
      <ProjectSnapshotOpenDialog
        continueEditing={vi.fn()}
        start={vi.fn()}
        stop={vi.fn()}
        view={makeView({ phase: 'settled', count: 25, rows: [], message: COPY.limit })}
      />,
    );
    expect(screen.getByText('Select 24 or fewer photos to open at once.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.continue })).toBeNull();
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
