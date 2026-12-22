// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { clearHubOpenTransitionFrame, getHubOpenTransitionFrame, registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubPhotoEntry, type HubPhotoEntryProps } from './HubPhotoEntry';
import { START_SECTION_COPY } from './startSectionCopy';
import { useLibraryStore } from '@/state/libraryStore';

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

describe('Start headings use the house type scale', () => {
  it('shows the sample row heading as a section label and the title at 20 px', () => {
    renderEntry();
    const sample = screen.getByRole('heading', { name: FIRST_RUN_COPY.sampleRow });
    for (const token of DIALOG_SECTION_LABEL_CLASS.split(' ')) expect(sample.classList.contains(token)).toBe(true);
    const title = screen.getByRole('heading', { name: FIRST_RUN_COPY.dropHere });
    expect(title.classList.contains('text-[20px]')).toBe(true);
    expect(title.classList.contains('tracking-tight')).toBe(false);
  });
});

describe('Start has one door', () => {
  it('names the Choose Photos… tooltip in the same words as the button', async () => {
    renderEntry();
    await userEvent.setup().hover(screen.getByRole('button', { name: FIRST_RUN_COPY.choose }));
    expect((await screen.findAllByText('Choose photos or a .gimpshop project from this device')).length).toBeGreaterThan(0);
  });

  it('describes the actions whose names alone do not say what happens', async () => {
    renderEntry();
    const user = userEvent.setup();
    await user.hover(screen.getByRole('button', { name: START_SECTION_COPY.importFolderAsProject }));
    expect((await screen.findAllByText('Make a project from a folder of photos')).length).toBeGreaterThan(0);
    await user.click(moreButton());
    await user.hover(screen.getByRole('button', { name: emptyCanvasActionMeta('paste').ariaLabel }));
    expect((await screen.findAllByText('Open the photo on your clipboard')).length).toBeGreaterThan(0);
  });

  it('says what the app is for above the door until there is a project or a recent file', () => {
    useLibraryStore.setState({ projects: [] });
    const first = renderEntry();
    expect(first.container.querySelector('[data-start-promise]')?.textContent).toBe(FIRST_RUN_COPY.promise);
    first.unmount();
    const withRecent = renderEntry({ recent: <p>Recent</p> });
    expect(withRecent.container.querySelector('[data-start-promise]')).toBeNull();
    withRecent.unmount();
    useLibraryStore.setState({ projects: [{ id: 'p', name: 'Shoes', createdAt: 1, updatedAt: 1, documents: [] }] });
    expect(renderEntry().container.querySelector('[data-start-promise]')).toBeNull();
    useLibraryStore.setState({ projects: [] });
  });

  it('has no "or" inside the drop target, and holds exactly two door buttons', () => {
    const { container } = renderEntry();
    const target = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    expect(target.textContent).toBe(`${FIRST_RUN_COPY.dropHere}${FIRST_RUN_COPY.doorDetail}${FIRST_RUN_COPY.choose}${START_SECTION_COPY.importFolderAsProject}`);
    expect(FIRST_RUN_COPY.choose).toBe('Choose Photos…');
    expect(START_SECTION_COPY.importFolderAsProject).toBe('Import Folder…');
    expect(within(target).getAllByRole('button')).toHaveLength(2);
  });

  it('shows one drop target with exactly one primary action, Choose…, on the existing open action', async () => {
    const { input, container } = renderEntry();
    const target = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    expect(within(target).getByRole('heading', { name: FIRST_RUN_COPY.dropHere })).toBeTruthy();
    expect(target.textContent).toContain('Drop photos hereDrop one photo to open it in the editor. Drop several, or a folder of them, to start a project. Chosen photos each open in a tab.Choose Photos…');
    const choose = within(target).getByRole('button', { name: FIRST_RUN_COPY.choose });
    expect([...container.querySelectorAll('.bg-action')]).toEqual([choose]);
    expect([...container.querySelectorAll('[data-start-primary]')]).toEqual([choose]);
    // The view's one main action takes the large recipe (32 px, 13 px label), and the folder import beside it matches.
    expect(choose.className).toBe(BUTTON_PRIMARY_LARGE);
    expect(within(target).getByRole('button', { name: START_SECTION_COPY.importFolderAsProject }).className).toBe(BUTTON_GHOST_LARGE);
    await userEvent.setup().click(choose);
    expect(input.onOpenFilePicker).toHaveBeenCalledOnce();
  });

  it('draws a not-prominent Choose… in the secondary fill', () => {
    renderEntry({ prominent: false });
    expect(screen.getByRole('button', { name: FIRST_RUN_COPY.choose }).className).toBe(BUTTON_SECONDARY_LARGE);
  });

  it('keeps the folder import beside Choose… as a quiet control, and leaves it out with no folder picker', async () => {
    const { input, unmount } = renderEntry();
    const folder = screen.getByRole('button', { name: START_SECTION_COPY.importFolderAsProject });
    expect(folder.className).not.toContain('bg-action');
    await userEvent.setup().click(folder);
    expect(input.onImportFolderAsProject).toHaveBeenCalledOnce();
    unmount();
    renderEntry({ onImportFolderAsProject: undefined });
    expect(screen.queryByRole('button', { name: START_SECTION_COPY.importFolderAsProject })).toBeNull();
  });

  it('has one sample row with two tiles: one photo and one project', () => {
    renderEntry();
    const rows = screen.getAllByRole('region', { name: FIRST_RUN_COPY.sampleRow });
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByRole('heading', { name: FIRST_RUN_COPY.sampleRow })).toBeTruthy();
    expect(within(rows[0]).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([FIRST_RUN_COPY.samplePhoto, FIRST_RUN_COPY.sampleProject]);
    expect(document.querySelectorAll('[data-sample-tile]')).toHaveLength(2);
    // The old doors are gone: no second sample heading, no separate "Try a Sample Project" button.
    expect(screen.queryByText('Or Try a Sample')).toBeNull();
    expect(screen.queryByRole('button', { name: FIRST_RUN_COPY.trySamples })).toBeNull();
  });

  it('says what each sample opens, on hover', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    renderEntry();
    const user = userEvent.setup();
    await user.hover(tile('photo'));
    expect((await screen.findAllByText('Opens a still life in the editor')).length).toBeGreaterThan(0);
    cleanup();
    renderEntry();
    await user.hover(tile('project'));
    expect((await screen.findAllByText('Makes a project from six product photos drawn on this device')).length).toBeGreaterThan(0);
  });

  it('pictures the six sample products at their own places and sizes', () => {
    renderEntry();
    const products = [...tile('project').querySelectorAll<HTMLElement>('[data-sample-product]')];
    expect(products.map((product) => product.dataset.sampleProduct)).toEqual(['mug', 'bottle', 'box', 'jar', 'tube', 'can']);
    expect(new Set(products.map((product) => `${product.style.left} ${product.style.top} ${product.style.height}`)).size).toBe(6);
  });

  it('groups More under Projects, Without a project and Samples, in that order, with the trigger reading "More ways to start"', async () => {
    renderEntry();
    expect(moreButton().textContent).toBe('More ways to start');
    await userEvent.setup().click(moreButton());
    const panel = document.getElementById(moreButton().getAttribute('aria-controls')!)!;
    const groups = [...panel.querySelectorAll<HTMLElement>('section[aria-label]')];
    expect(groups.map((group) => group.querySelector('h3')!.textContent)).toEqual(['Projects', 'Without a project', 'Samples']);
    const names = (group: HTMLElement) => [...group.querySelectorAll('button')].map((button) => button.textContent);
    expect(names(groups[0]!)).toEqual([START_SECTION_COPY.newProject]);
    expect(names(groups[1]!)).toEqual([emptyCanvasActionMeta('new').label, emptyCanvasActionMeta('paste').label]);
    expect(names(groups[2]!)).toEqual([SAMPLE_QUICK_OPEN_LABEL]);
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

  it('lets the owner hold More open and render its further options inside the same panel', async () => {
    const onMoreOpenChange = vi.fn();
    const { rerender, input } = renderEntry({ moreOpen: false, onMoreOpenChange, moreGroups: { projects: <button type="button">Further</button> } });
    const panel = document.getElementById(moreButton().getAttribute('aria-controls')!)!;
    expect(within(panel).getByText('Further')).toBeTruthy();
    expect(panel.className).toContain('hidden');
    await userEvent.setup().click(moreButton());
    expect(onMoreOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(moreButton().getAttribute('aria-expanded')).toBe('false');
    rerender(<TooltipProvider><HubPhotoEntry {...input} moreOpen /></TooltipProvider>);
    expect(moreButton().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(SAMPLE_QUICK_OPEN_LABEL)).toBeTruthy();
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

  it('grows only where motion is allowed: the instant mark and words do not depend on the transition', () => {
    renderEntry();
    const picture = tile('photo').querySelector('[aria-hidden="true"]')!;
    expect(picture.className).toContain('group-data-[busy=true]:scale-[1.06]');
    expect(picture.className).toContain('group-data-[busy=true]:shadow-[0_0_0_2px_var(--accent)]');
    expect(picture.className).toContain('motion-reduce:transform-none');
    expect(picture.className).toContain('motion-reduce:transition-none');
    // The sample tile transitions transform with its hover brighten and busy ring (hubMotion's sample-tile-hover).
    expect(picture.className).toContain('transition-[filter,transform,box-shadow]');
    expect(picture.className).not.toMatch(/transition-(?:all|colors)|transition\b(?!-)/);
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

describe('Start is one centred column', () => {
  it('centres the door, the sample row and More in one 480 px column, with the More drawer opening in the same column', async () => {
    const { container } = renderEntry();
    const door = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    const samples = container.querySelector<HTMLElement>('[data-start-sample-row="true"]')!;
    const moreSeat = moreButton().parentElement!;
    for (const part of [door, samples, moreSeat]) {
      expect(part.classList.contains('mx-auto'), part.outerHTML.slice(0, 60)).toBe(true);
      expect(part.classList.contains('max-w-[480px]'), part.outerHTML.slice(0, 60)).toBe(true);
    }
    await userEvent.setup().click(moreButton());
    // The opened drawer shares the column's left edge, so every group heading lines up under the toggle.
    const more = container.querySelector<HTMLElement>('[data-start-more-actions="true"]')!;
    const drawer = more.parentElement!;
    expect(drawer.classList.contains('mx-auto')).toBe(true);
    expect(drawer.classList.contains('max-w-[480px]')).toBe(true);
    expect(drawer.classList.contains('motion-safe:animate-fade-in')).toBe(true);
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
