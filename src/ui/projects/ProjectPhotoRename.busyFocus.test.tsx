// @vitest-environment jsdom
// Rename's own buttons stay focusable while the rename writes, and refuse a second start.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renameProjectPhotos } from '@/lib/library/projectPhotoNames';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { useProjectPhotoRename } from './ProjectPhotoRename';

type RenameResult = { status: 'changed' | 'missing'; project: LibraryProject };
const hold = vi.hoisted(() => ({ release: null as ((result: { status: string; project: unknown }) => void) | null, fail: null as (() => void) | null, undone: null as (() => void) | null }));
vi.mock('@/lib/library/projectPhotoNames', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectPhotoNames')>()),
  renameProjectPhotos: vi.fn(() => new Promise((resolve, reject) => {
    hold.release = resolve;
    hold.fail = () => reject(new Error('interrupted'));
  })),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); hold.release = null; hold.fail = null; hold.undone = null; });

const ref: LibraryDocumentRef = {
  id: 'doc-1', title: 'Old name', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
};
let projectSeq = 0;
function makeProject(): LibraryProject {
  projectSeq += 1;
  return { id: `rename-busy-${projectSeq}`, name: 'Project', createdAt: 1_000, updatedAt: 1_000, documents: [ref] };
}

const undoChange = vi.fn(() => new Promise<void>(resolve => { hold.undone = resolve; }));

function Host({ project }: { project: LibraryProject }) {
  const rename = useProjectPhotoRename(project, () => ({ finish: () => undefined, current: () => true }), undoChange, () => undefined);
  return <TooltipProvider>
    <button type="button" onClick={() => rename.begin([ref])}>Begin</button>
    {rename.notice}
    {rename.dialog}
  </TooltipProvider>;
}

async function openDialog(user: ReturnType<typeof userEvent.setup>, project: LibraryProject) {
  render(<Host project={project} />);
  await user.click(screen.getByRole('button', { name: 'Begin' }));
  const input = await screen.findByRole('textbox', { name: COPY.name });
  await user.clear(input);
  await user.type(input, 'New name');
  return input;
}

function expectRefusing(button: HTMLElement) {
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
}

describe('photo rename busy controls', () => {
  it('keeps Rename and Cancel focusable while the rename writes, and Enter or a click does not start it twice', async () => {
    const user = userEvent.setup();
    const input = await openDialog(user, makeProject());
    const save = screen.getByRole('button', { name: COPY.save });
    await user.click(save);
    expect(renameProjectPhotos).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(save);
    expectRefusing(save);
    await user.click(save);
    expect(document.activeElement).toBe(save);
    await user.keyboard('{Enter}');
    input.focus();
    await user.keyboard('{Enter}');
    expect(renameProjectPhotos).toHaveBeenCalledTimes(1);

    const cancel = screen.getByRole('button', { name: COPY.cancel });
    expectRefusing(cancel);
    await user.click(cancel);
    expect(document.activeElement).toBe(cancel);
    expect(screen.getByRole('textbox', { name: COPY.name })).toBe(input);

    await act(async () => { hold.release!({ status: 'missing', project: makeProject() }); });
    await screen.findByRole('alert');
    expect(save.getAttribute('aria-disabled')).toBeNull();
    expect(cancel.getAttribute('aria-disabled')).toBeNull();
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps Undo Rename focusable while the undo writes, and a second click does not undo twice', async () => {
    const user = userEvent.setup();
    const project = makeProject();
    useLibraryStore.setState({ applySyncProjectPostimage: vi.fn() } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
    await openDialog(user, project);
    await user.click(screen.getByRole('button', { name: COPY.save }));
    await act(async () => { hold.release!({ status: 'changed', project } satisfies RenameResult); });
    const undo = await screen.findByRole('button', { name: COPY.undo });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: COPY.name })).toBeNull());

    await user.click(undo);
    expect(undoChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(undo);
    expectRefusing(undo);
    await user.click(undo);
    await user.keyboard('{Enter}');
    expect(undoChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(undo);

    await act(async () => { hold.undone!(); });
    expect(renameProjectPhotos).toHaveBeenCalledTimes(1);
    expect(undo.getAttribute('aria-disabled')).toBeNull();
  });

  it('preserves product metadata for {sku}, {handle}, {title}, and {nnnn} previews and disables save if any target is empty', async () => {
    const user = userEvent.setup();
    const docs: LibraryDocumentRef[] = [
      { ...ref, id: 'doc-1', title: 'shot-a', product: { sku: 'SKU-01', handle: 'locker-gray' } },
      { ...ref, id: 'doc-2', title: 'shot-b' },
    ];
    const project: LibraryProject = { ...makeProject(), documents: docs };
    function MultiHost() {
      const rename = useProjectPhotoRename(project, () => ({ finish: () => undefined, current: () => true }), undoChange, () => undefined);
      return <TooltipProvider>
        <button type="button" onClick={() => rename.begin(docs)}>Begin Multi</button>
        {rename.dialog}
      </TooltipProvider>;
    }
    render(<MultiHost />);
    await user.click(screen.getByRole('button', { name: 'Begin Multi' }));
    const input = await screen.findByRole('textbox', { name: COPY.pattern });

    // Pattern using only {sku} leaves doc-2 empty, disabling Rename and showing guidance.
    // In user-event v14, "{{" escapes a literal "{" while "}" is already literal.
    await user.clear(input);
    await user.type(input, '{{sku}');
    expect((input as HTMLInputElement).value).toBe('{sku}');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.save }).disabled).toBe(true);
    expect(document.querySelector('[data-photo-rename-empty-hint="true"]')?.textContent).toContain('empty name');

    // Pattern combining tokens previews expanded values and submits them.
    await user.clear(input);
    await user.type(input, '{{sku}-{{title}-{{nnnn}');
    expect((input as HTMLInputElement).value).toBe('{sku}-{title}-{nnnn}');
    expect(screen.getByText('SKU-01-shot-a-0001')).toBeTruthy();
    expect(screen.getByText('-shot-b-0002')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.save }));
    expect(renameProjectPhotos).toHaveBeenCalledWith({
      projectId: project.id,
      createdAt: project.createdAt,
      changes: [
        { id: 'doc-1', before: 'shot-a', after: 'SKU-01-shot-a-0001' },
        { id: 'doc-2', before: 'shot-b', after: '-shot-b-0002' },
      ],
    });
  });
});
