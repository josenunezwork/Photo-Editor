// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryDocumentVersion } from '@/lib/library/types';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectQuickLook, type ProjectQuickLookProps } from './ProjectQuickLook';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { VERSION_REVIEW_PREVIEW_EDGE } from './version-review-lazy/versionReviewModel';

const mocks = vi.hoisted(() => ({
  previewFile: vi.fn(), loadOriginal: vi.fn(), loadHeader: vi.fn(), loadFitted: vi.fn(),
}));

vi.mock('@/lib/library/projectGridThumbnails', () => ({
  projectPhotoPreviewFile: mocks.previewFile,
}));
vi.mock('@/lib/library/projectDocuments', () => ({
  loadProjectDocumentSnapshotHeader: mocks.loadHeader,
  loadProjectDocumentFittedComposite: mocks.loadFitted,
}));
vi.mock('./version-review-lazy/originalVersionPreview', () => ({
  loadOriginalVersionPreview: mocks.loadOriginal,
}));
vi.mock('./useLibraryThumbnailSource', () => ({
  useLibraryThumbnailSource: (thumbnail: string | null) => thumbnail,
}));

function photo(id: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id, title: id, width: 4, height: 2, layerCount: 1, thumbnail: '/current.jpg', addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...extra,
  };
}

function version(id: string, savedAt: number): LibraryDocumentVersion {
  return { id, tileDocumentId: `tile-${id}`, savedAt, estimatedBytes: 32, revisionAtSave: 1 };
}

const kept = (id: string) => photo(id, { versions: [version(`${id}-newer`, 5), version(`${id}-oldest`, 2)] });
const fitted = {
  sourceWidth: 4, sourceHeight: 2,
  pixels: { width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(200) },
};

const toggle = () => screen.getByRole('button', { name: COPY.quickLookBefore });
/** What the photo is said to be; the pill on it says the same. */
const shownVersion = () => document.querySelector('[data-quick-look-version]')!.textContent;
const press = (key: string, repeat = false) => fireEvent.keyDown(window, { key, repeat });

function open(subject: LibraryDocumentRef, index = 0) {
  const props = { count: 2, index, onClose: vi.fn(), onNavigate: vi.fn(), photo: subject } satisfies ProjectQuickLookProps;
  const view = render(<ProjectQuickLook {...props} />, { wrapper: TooltipProvider });
  return {
    ...props,
    navigateTo: (photo: LibraryDocumentRef, index: number) => view.rerender(<ProjectQuickLook {...props} photo={photo} index={index} />),
  };
}

it('names the place in the grid of a photo that shares its name', () => {
  const props = { count: 2, index: 1, onClose: vi.fn(), onNavigate: vi.fn(), photo: photo('a') } satisfies ProjectQuickLookProps;
  const view = render(<ProjectQuickLook {...props} nameNumber={2} />, { wrapper: TooltipProvider });
  expect(screen.getByRole('dialog').textContent).toContain(`${props.photo.title} · #2`);
  view.rerender(<ProjectQuickLook {...props} />);
  expect(screen.getByRole('dialog').textContent).not.toContain('#2');
});

describe('ProjectQuickLook before and after', () => {
  const putImageData = vi.fn();

  beforeEach(() => {
    mocks.previewFile.mockReset().mockResolvedValue(null);
    mocks.loadOriginal.mockReset().mockResolvedValue(fitted);
    mocks.loadHeader.mockReset().mockResolvedValue({ document: { width: 4, height: 2 }, fidelity: 'flattened' });
    mocks.loadFitted.mockReset().mockResolvedValue(fitted);
    putImageData.mockReset();
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      ((context: string) => context === '2d' ? { putImageData } : null) as typeof HTMLCanvasElement.prototype.getContext,
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens Photo Info over the photo with I, which then owns the keys', async () => {
    const { onNavigate, onClose } = open(photo('a'));
    press('i');
    await waitFor(() => expect(document.querySelector('[data-info-sheet]')).not.toBeNull());
    press('ArrowRight');
    press(' ');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    press('i');
    await waitFor(() => expect(document.querySelector('[data-info-sheet]')).toBeNull());
    press('ArrowRight');
    expect(onNavigate).toHaveBeenCalledWith('ArrowRight');
  });

  it('preserves the current preview for photos without earlier versions, and only offers comparison with an earlier source', async () => {
    const view = open(photo('plain'));
    expect(screen.queryByRole('button', { name: COPY.quickLookBefore })).toBeNull();
    expect(shownVersion()).toBe('');
    expect(document.querySelector('[data-before-pill]')).toBeNull();
    expect(screen.getByRole('img', { name: 'plain' }).getAttribute('src')).toBe('/current.jpg');
    press('b');

    view.navigateTo(kept('saved'), 1);
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(toggle().getAttribute('aria-keyshortcuts')).toBe('B');
    expect(shownVersion()).toBe(COPY.quickLookAfter);

    view.navigateTo(photo('linked', { originalHandle: {} as FileSystemFileHandle }), 0);
    expect(toggle()).toBeTruthy();
    await screen.findByText(COPY.previewUnavailable);
    expect(mocks.loadHeader).not.toHaveBeenCalled();
    expect(mocks.loadOriginal).not.toHaveBeenCalled();
  });

  it('loads the oldest stored version only after B, displays its pixels, and reuses it on a pointer toggle', async () => {
    open(kept('saved'));
    press('B');
    expect(screen.getByText(COPY.quickLookBeforeLoading)).toBeTruthy();
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    await waitFor(() => expect(shownVersion()).toBe(COPY.quickLookBefore));
    expect(screen.getByRole('img', { name: COPY.quickLookBeforeImage('saved') }).tagName).toBe('CANVAS');
    expect(screen.queryByRole('img', { name: 'saved' })).toBeNull();
    expect(mocks.loadHeader).toHaveBeenCalledExactlyOnceWith('tile-saved-oldest');
    expect(mocks.loadFitted).toHaveBeenCalledExactlyOnceWith('tile-saved-oldest', VERSION_REVIEW_PREVIEW_EDGE);
    expect(putImageData).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      data: new Uint8ClampedArray(fitted.pixels.data),
    }), 0, 0);

    press('B', true);
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    press('b');
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    fireEvent.click(toggle());
    expect(shownVersion()).toBe(COPY.quickLookBefore);
    expect(mocks.loadFitted).toHaveBeenCalledTimes(1);
  });

  it('B stays on a tap and goes back when a held key is let go; the pill names the version shown', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    open(kept('saved'));
    press('b');
    now.mockReturnValue(1080);
    fireEvent.keyUp(window, { key: 'b' });
    await waitFor(() => expect(shownVersion()).toBe(COPY.quickLookBefore));
    expect(document.querySelector('[data-before-pill]')!.textContent).toBe('Before');
    press('b');
    fireEvent.keyUp(window, { key: 'b' });
    expect(document.querySelector('[data-before-pill]')!.textContent).toBe('After');
    press('b');
    now.mockReturnValue(1500);
    expect(shownVersion()).toBe(COPY.quickLookBefore);
    fireEvent.keyUp(window, { key: 'b' });
    expect(shownVersion()).toBe(COPY.quickLookAfter);
  });

  it('prefers the linked original and keeps the After image visible when it cannot be read', async () => {
    const originalHandle = { queryPermission: vi.fn().mockResolvedValue('prompt') } as unknown as FileSystemFileHandle;
    const subject = { ...kept('linked'), originalHandle };
    mocks.loadOriginal.mockResolvedValueOnce(null).mockRejectedValueOnce(new DOMException('Gone', 'NotFoundError'));
    open(subject);
    press('b');
    await screen.findByText(COPY.quickLookBeforeNoAccess);
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    expect(screen.getByRole('img', { name: 'linked' }).getAttribute('src')).toBe('/current.jpg');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    press('b');
    await screen.findByText(COPY.quickLookBeforeUnavailable);
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    press('b');
    await waitFor(() => expect(shownVersion()).toBe(COPY.quickLookBefore));
    expect(mocks.loadOriginal).toHaveBeenCalledTimes(3);
    expect(mocks.loadOriginal).toHaveBeenLastCalledWith(expect.objectContaining({ originalHandle }));
    expect(mocks.loadFitted).not.toHaveBeenCalled();
  });

  it('resets to After on navigation in either direction and ignores a pending read from the previous photo', async () => {
    let resolvePreview!: (value: typeof fitted) => void;
    mocks.loadFitted.mockImplementationOnce(() => new Promise(resolve => { resolvePreview = resolve; }));
    const first = kept('first');
    const view = open(first);
    press('b');
    await waitFor(() => expect(mocks.loadFitted).toHaveBeenCalledTimes(1));
    press('b');
    expect(screen.queryByText(COPY.quickLookBeforeLoading)).toBeNull();
    press('b');
    expect(screen.getByText(COPY.quickLookBeforeLoading)).toBeTruthy();

    press('ArrowRight');
    expect(view.onNavigate).toHaveBeenCalledWith('ArrowRight');
    view.navigateTo(kept('second'), 1);
    await act(async () => { resolvePreview(fitted); });
    expect(putImageData).not.toHaveBeenCalled();
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    press('b');
    await waitFor(() => expect(shownVersion()).toBe(COPY.quickLookBefore));
    fireEvent.click(screen.getByRole('button', { name: COPY.quickLookPrevious }));
    expect(view.onNavigate).toHaveBeenLastCalledWith('ArrowLeft');
    view.navigateTo(first, 0);
    expect(shownVersion()).toBe(COPY.quickLookAfter);
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await screen.findByText(COPY.previewUnavailable);
    expect(mocks.loadFitted).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: COPY.quickLookNext, index: 0 },
    { name: COPY.quickLookPrevious, index: 1 },
    { name: COPY.quickLookClose, index: 0 },
    { name: dialogCloseMeta(COPY.quickLook).ariaLabel, index: 0 },
  ])('leaves Space activation to the focused $name button', async ({ name, index }) => {
    const { onClose, onNavigate } = open(kept('keyboard'), index);
    const button = screen.getByRole('button', { name });
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(fireEvent.keyDown(button, { key: ' ' })).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    await screen.findByText(COPY.previewUnavailable);
  });

  it('takes Space on the focused Before button as a press on Before, not as Close', async () => {
    const { onClose } = open(kept('keyboard'));
    toggle().focus();
    fireEvent.keyDown(toggle(), { key: ' ' });
    fireEvent.keyUp(toggle(), { key: ' ' });
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(shownVersion()).toBe(COPY.quickLookBefore));
  });

  it('restores focus when the Before toggle disappears and lets Space dismiss from a non-control target', async () => {
    const { onClose, navigateTo } = open(kept('keyboard'));
    toggle().focus();
    navigateTo(photo('plain'), 1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.quickLookClose }));
    expect(fireEvent.keyDown(screen.getByRole('dialog', { name: COPY.quickLook }), { key: ' ' })).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    await screen.findByText(COPY.previewUnavailable);
  });

  it('names the photo in the header subtitle and keeps Close a quiet footer action', async () => {
    open(kept('studio-plate'));
    const dialog = screen.getByRole('dialog', { name: COPY.quickLook });
    expect(dialog.textContent).toContain('studio-plate');
    const close = screen.getByRole('button', { name: COPY.quickLookClose });
    expect(document.activeElement).toBe(close);
    expect(close.className).not.toMatch(/\bborder\b|bg-input/);
    expect(close.closest('.bg-dialog-footer')).toBeTruthy();
    expect(toggle().closest('.bg-dialog-footer')).toBeTruthy();
    expect(dialog.querySelector('[data-project-quick-look]')?.className).not.toMatch(/\bborder\b/);
    await screen.findByText(COPY.previewUnavailable);
  });

  it('shows the photo’s marks and sets them with the grid’s keys, once per press', async () => {
    const onRate = vi.fn(), onFlag = vi.fn();
    render(<ProjectQuickLook count={2} index={0} onClose={vi.fn()} onFlag={onFlag} onNavigate={vi.fn()} onRate={onRate}
      photo={photo('a', { rating: 3, flag: 'pick' })} />, { wrapper: TooltipProvider });
    expect(screen.getByRole('button', { name: COPY.menu.stars(3) }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: COPY.menu.pick }).getAttribute('aria-pressed')).toBe('true');
    for (const key of ['x', 'u', '4', '0']) { press(key); press(key, true); }
    expect(onFlag.mock.calls).toEqual([['reject'], [null]]);
    expect(onRate.mock.calls).toEqual([[4], [null]]);
    // Pressing what is set clears it.
    fireEvent.click(screen.getByRole('button', { name: COPY.menu.pick }));
    expect(onFlag).toHaveBeenLastCalledWith(null);
    await screen.findByText(COPY.previewUnavailable);
  });

  it('does not read the picture again when only its marks change', async () => {
    mocks.previewFile.mockResolvedValue(null);
    const view = open(photo('a'));
    await screen.findByText(COPY.previewUnavailable);
    view.navigateTo(photo('a', { flag: 'reject' }), 0);
    expect(mocks.previewFile).toHaveBeenCalledTimes(1);
    view.navigateTo(photo('b'), 1);
    await waitFor(() => expect(mocks.previewFile).toHaveBeenCalledTimes(2));
  });

  it('shows the photo at actual size with Z and keeps it so on the next photo', async () => {
    mocks.previewFile.mockResolvedValue(new File(['x'], 'a.png', { type: 'image/png' }));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:full', revokeObjectURL: () => undefined }));
    const view = open(photo('a'));
    await waitFor(() => expect(screen.getByRole('img', { name: 'a' }).getAttribute('src')).toBe('blob:full'));
    const zoom = () => document.querySelector('[data-quick-look-zoom]')!.getAttribute('data-quick-look-zoom');
    expect(zoom()).toBe('fit');
    press('z');
    expect(zoom()).toBe('100');
    expect(screen.getByRole('img', { name: 'a' }).style.width).toBe('4px');
    view.navigateTo(photo('b'), 1);
    expect(zoom()).toBe('100');
    press('z');
    expect(zoom()).toBe('fit');
  });

  it('opens Quick Look keyboard shortcuts on ? from a focused button inside the dialog and ignores text inputs', async () => {
    open(kept('keyboard'));
    const close = screen.getByRole('button', { name: COPY.quickLookClose });
    close.focus();
    expect(document.activeElement).toBe(close);

    const input = document.createElement('input');
    screen.getByRole('dialog', { name: COPY.quickLook }).append(input);
    expect(fireEvent.keyDown(input, { key: '?', shiftKey: true })).toBe(true);
    expect(screen.queryByText(/^Keys for Quick Look/)).toBeNull();
    input.remove();

    expect(fireEvent.keyDown(close, { key: '?', shiftKey: true })).toBe(false);
    expect(await screen.findByText(/^Keys for Quick Look/)).toBeTruthy();
    await screen.findByText(COPY.previewUnavailable);
  });
});
