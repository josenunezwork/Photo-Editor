// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives';
import { DUPLICATES_NARROW_WIDTH_CLASS, DUPLICATES_WIDE_WIDTH_CLASS, ProjectDuplicatesDialog } from './ProjectDuplicatesDialog';
import type { DuplicatePhoto } from './duplicateGroups';
import { PROJECT_DUPLICATE_COPY as COPY } from './projectDuplicateCopy';
import { scanProjectDuplicates } from './projectDuplicateScan';

vi.mock('./projectDuplicateScan', () => ({ scanProjectDuplicates: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const photo = (id: string, protectedPhoto = false): DuplicatePhoto => ({
  ref: { id, title: id, width: 400, height: 400, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: id }, ...(protectedPhoto ? { flag: 'pick', rating: 4 } : {}) },
  signature: null, exact: 'exact', fileBytes: null, notes: protectedPhoto ? ['A note'] : [],
  looks: protectedPhoto ? ['A look'] : [], edits: false,
});

it('protects extra work by default and hands off only the chosen duplicates', async () => {
  const keeper = photo('keeper'), copy = photo('copy'), protectedPhoto = photo('protected', true);
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [keeper.ref, copy.ref, protectedPhoto.ref] };
  vi.mocked(scanProjectDuplicates).mockResolvedValue({ groups: [[keeper, copy, protectedPhoto]], unavailable: 0 });
  const user = userEvent.setup();
  const onRemove = vi.fn(() => true);
  const onClose = vi.fn();
  const { unmount } = render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={onClose} onRemove={onRemove} /></TooltipProvider>);

  const dialog = within(await screen.findByRole('dialog', { name: COPY.title }));
  const protectedBox = await dialog.findByRole('checkbox', { name: COPY.select('protected') }) as HTMLInputElement;
  expect(protectedBox.checked).toBe(false);
  expect(dialog.getByText(COPY.hasExtras([COPY.rating, COPY.flag, COPY.notes, COPY.looks]))).toBeTruthy();
  const copyBox = dialog.getByRole('checkbox', { name: COPY.select('copy') }) as HTMLInputElement;
  await user.click(copyBox);
  await user.click(dialog.getByRole('button', { name: COPY.chooseKeeper('keeper') }));
  expect(copyBox.checked).toBe(false);
  await user.click(dialog.getByRole('button', { name: COPY.chooseKeeper('protected') }));
  expect(copyBox.checked).toBe(false);
  await user.click(dialog.getByRole('button', { name: COPY.chooseKeeper('keeper') }));
  await user.click(dialog.getByRole('button', { name: COPY.exclude('copy') }));
  expect((dialog.getByRole('button', { name: COPY.remove(0) }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(dialog.getByRole('button', { name: COPY.chooseKeeper('protected') }));
  expect(dialog.getByRole('button', { name: COPY.chooseKeeper('protected') }).getAttribute('aria-pressed')).toBe('true');
  await user.click(dialog.getByRole('button', { name: COPY.remove(1) }));
  expect(onRemove).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'keeper', removalGuard: expect.any(Function) })]);
  expect(onClose).toHaveBeenCalledOnce();
  const signal = vi.mocked(scanProjectDuplicates).mock.calls[0][1];
  unmount();
  expect(signal.aborted).toBe(true);
});

it('always shows dimensions and only shows bytes when they distinguish the copies', async () => {
  const sizedPhoto = (id: string, bytes: number, file = false): DuplicatePhoto => {
    const entry = photo(id);
    return file ? { ...entry, fileBytes: bytes } : { ...entry, ref: { ...entry.ref, storageBytes: bytes } };
  };
  const groups = [
    [sizedPhoto('a', 139 * 1024), sizedPhoto('b', 139 * 1024 + 1)],
    [sizedPhoto('c', 139 * 1024), sizedPhoto('d', 200 * 1024, true), photo('e')],
  ];
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: groups.flat().map(entry => entry.ref) };
  vi.mocked(scanProjectDuplicates).mockResolvedValue({ groups, unavailable: 0 });
  render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={vi.fn()} /></TooltipProvider>);
  const [sameSize, differentSizes] = await screen.findAllByRole('region');
  expect(within(sameSize).getAllByText(COPY.dimensions(400, 400))).toHaveLength(2);
  expect(sameSize.textContent).not.toContain(COPY.fileSize(139 * 1024));
  const cards = within(differentSizes).getAllByRole('article');
  expect(cards.map(card => card.querySelector('p')?.textContent)).toEqual([
    COPY.dimensions(400, 400) + COPY.fileSize(139 * 1024),
    COPY.dimensions(400, 400) + COPY.fileSize(200 * 1024),
    COPY.dimensions(400, 400),
  ]);
});

it('preselects only the same-size copy and lets the user opt into removing a size variant', async () => {
  const keeper = photo('keeper');
  const copy = photo('copy');
  const variant = photo('variant');
  const smaller = { ...variant, exact: 'other', ref: { ...variant.ref, width: 200, height: 200 } };
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [keeper.ref, copy.ref, smaller.ref] };
  vi.mocked(scanProjectDuplicates).mockResolvedValue({ groups: [[keeper, copy, smaller]], unavailable: 0 });
  const onRemove = vi.fn(() => true);
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={onRemove} /></TooltipProvider>);

  const copyBox = await screen.findByRole<HTMLInputElement>('checkbox', { name: COPY.select(copy.ref.title) });
  const variantBox = screen.getByRole<HTMLInputElement>('checkbox', { name: COPY.select(smaller.ref.title) });
  expect(copyBox.checked).toBe(true);
  expect(variantBox.checked).toBe(false);
  expect(screen.getByText(COPY.hasExtras([COPY.otherDimensions]))).toBeTruthy();
  await user.click(variantBox);
  await user.click(screen.getByRole('button', { name: COPY.remove(2) }));
  expect(onRemove).toHaveBeenCalledWith([expect.objectContaining({ id: 'copy' }), expect.objectContaining({ id: 'variant' })]);
});

it('offers Try Again after a failed check and shows the groups when the retry succeeds', async () => {
  const keeper = photo('keeper'), copy = photo('copy');
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [keeper.ref, copy.ref] };
  vi.mocked(scanProjectDuplicates).mockRejectedValueOnce(new Error('read failed'));
  let finish = (_value: Awaited<ReturnType<typeof scanProjectDuplicates>>) => {};
  vi.mocked(scanProjectDuplicates).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={vi.fn()} /></TooltipProvider>);

  const dialog = within(await screen.findByRole('dialog', { name: COPY.title }));
  expect((await dialog.findByRole('alert')).textContent).toBe(COPY.failed);
  await user.click(dialog.getByRole('button', { name: COPY.tryAgain }));
  expect(scanProjectDuplicates).toHaveBeenCalledTimes(2);
  expect(dialog.queryByRole('alert')).toBeNull();
  expect(dialog.getByRole('status').textContent).toBe(COPY.checking(0, 2));
  // Focus is on the drawn line, which a screen reader can still read; only the quiet status announces the count.
  expect(document.activeElement?.textContent).toBe(COPY.checking(0, 2));
  expect(document.activeElement?.closest('[aria-hidden="true"], [role="status"]')).toBeNull();
  finish({ groups: [[keeper, copy]], unavailable: 0 });
  expect(await dialog.findAllByRole('region')).toHaveLength(1);
  expect(dialog.queryByRole('alert')).toBeNull();
  expect(dialog.queryByRole('button', { name: COPY.tryAgain })).toBeNull();
});

it('sets nothing when closing the dialog aborts a check that then fails', async () => {
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [photo('a').ref] };
  let fail = (_reason: unknown) => {};
  vi.mocked(scanProjectDuplicates).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { unmount } = render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={vi.fn()} /></TooltipProvider>);
  await screen.findByRole('dialog', { name: COPY.title });
  const signal = vi.mocked(scanProjectDuplicates).mock.calls[0][1];
  unmount();
  expect(signal.aborted).toBe(true);
  fail(new DOMException('Aborted', 'AbortError'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(errors).not.toHaveBeenCalled();
  expect(scanProjectDuplicates).toHaveBeenCalledTimes(1);
});

it('sizes to its content: narrow for the one-line states, wide only when photo rows show', async () => {
  const keeper = photo('keeper'), copy = photo('copy');
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [keeper.ref, copy.ref] };
  vi.mocked(scanProjectDuplicates).mockResolvedValueOnce({ groups: [], unavailable: 0 });
  const { unmount } = render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={vi.fn()} /></TooltipProvider>);
  const empty = await screen.findByRole('dialog', { name: COPY.title });
  expect(within(empty).getByText(COPY.subtitle('Catalogue', 2))).toBeTruthy();
  expect((await within(empty).findByRole('status')).textContent).toBe(COPY.empty);
  expect(empty.className).toContain(DUPLICATES_NARROW_WIDTH_CLASS);
  expect(empty.className).not.toContain('1040px');
  unmount();
  vi.mocked(scanProjectDuplicates).mockResolvedValueOnce({ groups: [[keeper, copy]], unavailable: 0 });
  render(<TooltipProvider><ProjectDuplicatesDialog project={project} busy={false} onClose={vi.fn()} onRemove={vi.fn()} /></TooltipProvider>);
  const filled = await screen.findByRole('dialog', { name: COPY.title });
  await within(filled).findByRole('region');
  expect(filled.className).toContain(DUPLICATES_WIDE_WIDTH_CLASS);
  expect(within(filled).getAllByRole('button').filter(button => button.className.includes('bg-danger-action'))).toHaveLength(1);
});
