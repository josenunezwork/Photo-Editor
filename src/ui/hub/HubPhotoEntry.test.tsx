// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { clearHubOpenTransitionFrame, getHubOpenTransitionFrame, registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubPhotoEntry, type HubPhotoEntryProps } from './HubPhotoEntry';
import { START_SECTION_COPY } from './startSectionCopy';

const { requestDropProject, createSampleProductFiles, openFileByMode, showToast, warmImageOpen, releaseWarmedImageOpen } = vi.hoisted(() => ({
  requestDropProject: vi.fn(), createSampleProductFiles: vi.fn(), openFileByMode: vi.fn(), showToast: vi.fn(),
  warmImageOpen: vi.fn(), releaseWarmedImageOpen: vi.fn(),
}));
vi.mock('./hubDropProject', () => ({ requestDropProject }));
vi.mock('./hubSampleProducts', async (importOriginal) => ({ ...await importOriginal<typeof import('./hubSampleProducts')>(), createSampleProductFiles }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ openFileByMode, showToast, openFileList: vi.fn() }) }));
vi.mock('@/lib/image/open', () => ({ warmImageOpen, releaseWarmedImageOpen }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => { clearHubOpenTransitionFrame(); cleanup(); vi.unstubAllGlobals(); });

function renderEntry(overrides: Partial<HubPhotoEntryProps> = {}) {
  const input: HubPhotoEntryProps = {
    onOpenFilePicker: vi.fn(), onPasteImage: vi.fn(), onOpenNewDocumentSetup: vi.fn(), onNewProject: vi.fn(),
    onImportFolderAsProject: vi.fn(), onSampleProject: vi.fn(), onCreateSample: vi.fn(), ...overrides,
  };
  return { input, ...render(<TooltipProvider><HubPhotoEntry {...input} /></TooltipProvider>) };
}
const tile = (kind: 'photo' | 'project') => document.querySelector<HTMLButtonElement>(`button[data-sample-tile="${kind}"]`)!;
const moreButton = () => screen.getByRole('button', { name: FIRST_RUN_COPY.more });
const pendingFetch = () => {
  let finish = (_: unknown) => {};
  const fetch = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  vi.stubGlobal('fetch', fetch);
  return { fetch, finish: (value: unknown) => finish(value) };
};

describe('Start has one door', () => {

  it('has no "or" inside the drop target, and holds exactly two door buttons', () => {
    const { container } = renderEntry();
    const target = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    expect(target.textContent).toBe(`${FIRST_RUN_COPY.dropHere}${FIRST_RUN_COPY.doorDetail}${FIRST_RUN_COPY.choose}${START_SECTION_COPY.importFolderAsProject}`);
    expect(FIRST_RUN_COPY.choose).toBe('Choose Photos…');
    expect(START_SECTION_COPY.importFolderAsProject).toBe('Import Folder…');
    expect(within(target).getAllByRole('button')).toHaveLength(2);
  });

  it('keeps New Canvas, Paste Photo, Open Sample Document and New Project out of the document until More is opened', async () => {
    const { input } = renderEntry();
    const names = [emptyCanvasActionMeta('new').label, emptyCanvasActionMeta('paste').label, SAMPLE_QUICK_OPEN_LABEL, START_SECTION_COPY.newProject];
    for (const name of names) expect(screen.queryByText(name)).toBeNull();
    expect(moreButton().getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(moreButton().getAttribute('aria-controls')!)!.className).toContain('hidden');
    const user = userEvent.setup();
    await user.click(moreButton());
    expect(moreButton().getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(moreButton().getAttribute('aria-controls')!)!;
    expect(panel.className).not.toContain('hidden');
    for (const name of names) expect(within(panel).getByText(name)).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: emptyCanvasActionMeta('new').ariaLabel }));
    await user.click(within(panel).getByRole('button', { name: emptyCanvasActionMeta('paste').ariaLabel }));
    await user.click(within(panel).getByRole('button', { name: emptyCanvasActionMeta('sample').ariaLabel }));
    await user.click(within(panel).getByRole('button', { name: START_SECTION_COPY.newProject }));
    expect(input.onOpenNewDocumentSetup).toHaveBeenCalledOnce();
    expect(input.onPasteImage).toHaveBeenCalledOnce();
    expect(input.onCreateSample).toHaveBeenCalledOnce();
    expect(input.onNewProject).toHaveBeenCalledOnce();
    await user.click(moreButton());
    for (const name of names) expect(screen.queryByText(name)).toBeNull();
  });
});

describe('a sample tile answers the click at once', () => {
  it('marks the photo tile busy in the same click, before anything has loaded, and holds the other tile', () => {
    const { fetch } = pendingFetch();
    renderEntry();
    expect(tile('photo').dataset.busy).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(tile('photo'));
    expect(tile('photo').dataset.busy).toBe('true');
    expect(tile('photo').getAttribute('aria-busy')).toBe('true');
    expect(tile('photo').textContent).toBe(FIRST_RUN_COPY.samplePhotoOpening);
    expect(screen.getByRole('status').textContent).toBe(START_SECTION_COPY.sampleLoading);
    expect(openFileByMode).not.toHaveBeenCalled();
    // Busy and held tiles stay focusable: aria-disabled, never natively disabled.
    expect(tile('photo').hasAttribute('disabled')).toBe(false);
    expect(tile('project').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(tile('project'));
    fireEvent.click(tile('photo'));
    expect(createSampleProductFiles).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('marks the project tile busy in the same click and holds the photo tile', async () => {
    let finish = (_: File[]) => {};
    createSampleProductFiles.mockReturnValue(new Promise<File[]>((resolve) => { finish = resolve; }));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { input } = renderEntry();
    fireEvent.click(tile('project'));
    expect(tile('project').dataset.busy).toBe('true');
    expect(tile('project').textContent).toBe(FIRST_RUN_COPY.trySamplesBusy);
    expect(tile('photo').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(tile('photo'));
    expect(tile('photo').dataset.busy).toBeUndefined();
    expect(openFileByMode).not.toHaveBeenCalled();
    const files = [new File(['a'], 'Mug.jpg', { type: 'image/jpeg' })];
    await act(async () => { finish(files); await Promise.resolve(); });
    await waitFor(() => expect(requestDropProject).toHaveBeenCalledOnce());
    expect(input.onSampleProject).toHaveBeenCalledOnce();
    expect(requestDropProject.mock.calls[0][0]).toMatchObject({ files, handles: [null], folderName: 'Sample products' });
    await waitFor(() => expect(tile('project').dataset.busy).toBeUndefined());
    expect(tile('photo').getAttribute('aria-disabled')).toBe('false');
  });

  it('opens the same sample photo as before and holds its thumbnail for the editor', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) });
    vi.stubGlobal('fetch', fetch);
    openFileByMode.mockResolvedValue({ opened: true });
    const warm = vi.fn();
    const unregister = registerEditorEntryWarmup(warm);
    try {
      const user = userEvent.setup();
      renderEntry();
      expect(fetch).not.toHaveBeenCalled();
      await user.hover(tile('photo'));
      expect(warm).toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledOnce();
      await user.click(tile('photo'));
      expect(fetch).toHaveBeenCalledOnce();
      await waitFor(() => expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Citrus still life.jpg', type: 'image/jpeg' }), 'open'));
      expect(getHubOpenTransitionFrame()).toEqual({ src: expect.stringContaining('sample-citrus.jpg'), width: 640, height: 400 });
    } finally {
      unregister();
    }
  });

  it('says so, frees both tiles and keeps focus on the photo tile when the sample cannot be read', async () => {
    const { finish } = pendingFetch();
    const user = userEvent.setup();
    renderEntry();
    await user.click(tile('photo'));
    expect(document.activeElement).toBe(tile('photo'));
    tile('photo').blur();
    finish({ ok: false });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.sampleFailure, 'error'));
    await waitFor(() => expect(tile('photo').dataset.busy).toBeUndefined());
    expect(tile('project').getAttribute('aria-disabled')).toBe('false');
    expect(document.activeElement).toBe(tile('photo'));
    expect(getHubOpenTransitionFrame()).toBeNull();
    expect(openFileByMode).not.toHaveBeenCalled();
  });

  it('releases an unconsumed warmed sample bitmap when Start unmounts without opening it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) }));
    const { unmount } = renderEntry();
    await userEvent.setup().hover(tile('photo'));
    await waitFor(() => expect(warmImageOpen).toHaveBeenCalledOnce());
    const warmedFile = warmImageOpen.mock.calls[0]![0];
    unmount();
    await waitFor(() => expect(releaseWarmedImageOpen).toHaveBeenCalledExactlyOnceWith(warmedFile));
  });
});

describe('More drawer reveal', () => {
  const stubScroll = (reduced = false) => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    return scrollIntoView;
  };
  afterEach(() => { delete (Element.prototype as Partial<Element>).scrollIntoView; });

  it('scrolls the opened drawer into view smoothly after a click, and not when it closes', async () => {
    const scrollIntoView = stubScroll();
    renderEntry();
    await userEvent.setup().click(moreButton());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('empty-start-more-options'));
    await userEvent.setup().click(moreButton());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('jumps instead of animating under reduced motion', async () => {
    const scrollIntoView = stubScroll(true);
    renderEntry();
    await userEvent.setup().click(moreButton());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'auto' });
  });

  it('never scrolls on first render when the remembered state is open', () => {
    const scrollIntoView = stubScroll();
    renderEntry({ moreOpen: true });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
