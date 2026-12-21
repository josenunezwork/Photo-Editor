// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformFoldersSection, type PlatformHost } from '@/lib/platform/host/platformHost';
import { emptyCanvasActionMeta, emptyCanvasSampleTourItems, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { TooltipProvider } from '@/ui/primitives';
import { START_MORE_OPTIONS_STORAGE_KEY, StartSection, type StartSectionProps } from './StartSection';
import { folderImportMeta } from './StartSection';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { START_SECTION_COPY } from './startSectionCopy';
import { clearPendingDropProjects, getPendingDropProjectCount, subscribeDropProjectRequest, takeDropProjectRequest } from './hubDropProject';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>(),
  useOptionalCanvasActions: vi.fn(() => null),
}));

vi.mock('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog', () => ({
  MarketplaceBatchDialog: ({ onClose }: { onClose(): void }) => createElement('div', { role: 'dialog', 'aria-label': START_SECTION_COPY.marketplaceAction },
    createElement('button', { onClick: onClose }, START_SECTION_COPY.marketplaceAction)),
}));

const initialEditor = useEditorStore.getState();
const initialLibrary = useLibraryStore.getState();

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  clearPendingDropProjects();
  installPlatformHost(webPlatformHost);
  vi.mocked(useOptionalCanvasActions).mockReturnValue(null);
  vi.unstubAllGlobals();
  useEditorStore.setState(initialEditor);
  useLibraryStore.setState(initialLibrary);
});

/** Title Case: every word of a card label starts with a capital. */
const TITLE_CASE_LABEL = /^[A-Z][^\s]*(?: [A-Z][^\s]*)*$/;
const QUICK_CANVAS = 'Create a quick 1600 by 1000 pixel transparent canvas';

/** The visible label of a Start card: its first leaf span with text, ignoring subtitle wrappers. */
function visibleLabel(button: Element): string {
  const spans = [...button.querySelectorAll('span')];

  return spans.find((span) => span.childElementCount === 0)?.textContent?.trim() ?? '';
}

function props(overrides: Partial<StartSectionProps> = {}): StartSectionProps {
  return {
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: emptyCanvasSampleTourItems(),
    quickCanvasRequest: { width: 1600, height: 1000, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(), onImportFolderAsProject: vi.fn(),
    onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), onOpenProjects: vi.fn(), ...overrides,
  };
}

function renderStart(input = props()) {
  return {
    input,
    ...render(createElement(TooltipProvider, null, createElement(StartSection, input))),
  };
}

function moreOptions(container: HTMLElement): HTMLElement {
  const panel = container.querySelector<HTMLElement>('#empty-start-more-options');
  if (!panel) throw new Error('More starting options panel is missing');
  return panel;
}

function disclosure(): HTMLElement {
  return screen.getByRole('button', { name: FIRST_RUN_COPY.more });
}

function renderHub() {
  const input: ProjectHubProps = {
    ...props(),
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
  const actions = { openFileList: vi.fn(), showToast: vi.fn() } satisfies Pick<CanvasActions, 'openFileList' | 'showToast'>;
  vi.mocked(useOptionalCanvasActions).mockReturnValue(actions as unknown as CanvasActions);
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({ hydrated: true, hubAdaptiveLandingPending: false, projects: [], hubSection: 'start', hubProjectId: 'previous' });
  render(createElement(TooltipProvider, null, createElement(ProjectHub, input)));
  return { input, actions };
}

function projectFolderButton(): HTMLElement {
  return screen.getByRole('button', { name: START_SECTION_COPY.importFolderAsProject });
}

describe('folderImportMeta', () => {
  it('offers real folder import only when directory picking is available', () => {
    expect(folderImportMeta(true)).toEqual({
      actionLabel: START_SECTION_COPY.openFolderInTabs,
      ariaLabel: START_SECTION_COPY.openFolderInTabsAria,
      tooltip: importFolderTooltip(),
    });
  });

  it('describes the multi-file-picker fallback without promising folder traversal', () => {
    const fallback = folderImportMeta(false);

    expect(fallback.actionLabel).toBe('Select Multiple Images');
    expect(fallback.ariaLabel).toBe('Select multiple images');
    expect(fallback.tooltip).toContain('multi-file picker');
    expect(fallback.tooltip.toLowerCase()).not.toContain('folder');
  });
});

describe('StartSection', () => {
  it('shows project folder import outside collapsed More', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const { input, container } = renderStart();
    const button = projectFolderButton();
    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(moreOptions(container).contains(button)).toBe(false);
    const samples = screen.getByRole('region', { name: FIRST_RUN_COPY.sampleRow });
    expect(button.compareDocumentPosition(samples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.setup().click(button);
    expect(input.onImportFolderAsProject).toHaveBeenCalledOnce();
    expect(input.onImportFolder).not.toHaveBeenCalled();
  });

  it('leads with Choose… as the only primary action, the folder import quiet beside it, and New Project, Paste and Canvas under More', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const { input, container } = renderStart();
    expect(screen.getByRole('heading', { name: FIRST_RUN_COPY.dropHere })).toBeTruthy();
    const entry = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    const user = userEvent.setup();
    const choose = within(entry).getByRole('button', { name: FIRST_RUN_COPY.choose });
    expect([...container.querySelectorAll('.bg-action')]).toEqual([choose]);
    expect(entry.contains(projectFolderButton())).toBe(true);
    expect(choose.compareDocumentPosition(projectFolderButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: START_SECTION_COPY.newProject })).toBeNull();
    await user.click(choose);
    await user.click(disclosure());
    const more = moreOptions(container);
    await user.click(within(more).getByRole('button', { name: START_SECTION_COPY.newProject }));
    await user.click(within(more).getByRole('button', { name: input.pasteMeta.ariaLabel }));
    await user.click(within(more).getByRole('button', { name: input.newMeta.ariaLabel }));
    expect(input.onOpenFilePicker).toHaveBeenCalledTimes(1);
    expect(input.onOpenProjects).toHaveBeenCalledTimes(1);
    expect(input.onPasteImage).toHaveBeenCalledTimes(1);
    expect(input.onOpenNewDocumentSetup).toHaveBeenCalledTimes(1);
  });

  it('activates project folder import once per keyboard activation', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const { input } = renderStart();
    const button = projectFolderButton();
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: FIRST_RUN_COPY.choose }));
    await user.tab();
    expect(document.activeElement).toBe(button);
    await user.keyboard('{Enter}');
    expect(input.onImportFolderAsProject).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(input.onImportFolderAsProject).toHaveBeenCalledTimes(2);
    expect(input.onImportFolder).not.toHaveBeenCalled();
  });

  it('hides project folder import without a directory picker and keeps the fallback', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    const { input } = renderStart();
    expect(screen.queryByText(START_SECTION_COPY.importFolderAsProject)).toBeNull();
    const user = userEvent.setup();
    await user.click(disclosure());
    await user.click(screen.getByRole('button', { name: 'Select multiple images' }));
    expect(input.onImportFolder).toHaveBeenCalledOnce();
    expect(input.onImportFolderAsProject).not.toHaveBeenCalled();
  });

  it('shows Import Folder… beside Choose on desktop hosts with folders even without showDirectoryPicker', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    const desktopHost: PlatformHost = Object.freeze({
      ...webPlatformHost,
      folders: {} as PlatformFoldersSection,
    });
    installPlatformHost(desktopHost);

    const { input, container } = renderStart();
    const entry = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    const choose = within(entry).getByRole('button', { name: FIRST_RUN_COPY.choose });
    const importButton = within(entry).getByRole('button', { name: START_SECTION_COPY.importFolderAsProject });
    expect(choose.compareDocumentPosition(importButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const user = userEvent.setup();
    await user.click(importButton);
    expect(input.onImportFolderAsProject).toHaveBeenCalledOnce();
    expect(input.onImportFolder).not.toHaveBeenCalled();

    await user.click(disclosure());
    const more = moreOptions(container);
    expect(visibleLabel(within(more).getByRole('button', { name: 'Select multiple images' }))).toBe('Select Multiple Images');
  });

  it('keeps Open Folder in Tabs on the old callback', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const { input, container } = renderStart();
    const user = userEvent.setup();
    await user.click(disclosure());
    const button = within(moreOptions(container)).getByRole('button', { name: START_SECTION_COPY.openFolderInTabsAria });
    expect(visibleLabel(button)).toBe(START_SECTION_COPY.openFolderInTabs);
    await user.click(button);
    expect(input.onImportFolder).toHaveBeenCalledOnce();
    expect(input.onImportFolderAsProject).not.toHaveBeenCalled();
  });

  it('queues Start folder import after navigating to Projects', async () => {
    const file = new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' });
    const handle = { kind: 'file', name: file.name, getFile: async () => file };
    const directory = { name: 'Campaign', async *values() { yield handle; } };
    let resolvePicker = null as ((picked: typeof directory) => void) | null;
    const picked = new Promise<typeof directory>((resolve) => { resolvePicker = resolve; });
    const picker = vi.fn(() => picked);
    vi.stubGlobal('showDirectoryPicker', picker);
    const { input, actions } = renderHub();
    const queued = vi.fn(() => {
      const { hubSection, hubProjectId } = useLibraryStore.getState();
      return { hubSection, hubProjectId, count: getPendingDropProjectCount() };
    });
    const unsubscribe = subscribeDropProjectRequest(queued);
    try {
      fireEvent.click(projectFolderButton());
      expect(picker).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
      expect(useLibraryStore.getState().hubSection).toBe('start');
      await act(async () => {
        resolvePicker?.(directory);
        await vi.waitFor(() => expect(queued).toHaveBeenCalledOnce());
      });
      expect(queued).toHaveReturnedWith({ hubSection: 'projects', hubProjectId: null, count: 1 });
      expect(takeDropProjectRequest()).toMatchObject({ files: [file], handles: [handle], folderName: directory.name });
      expect(input.onImportFolder).not.toHaveBeenCalled();
      expect(actions.openFileList).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('keeps Start and focus after a cancelled folder import', async () => {
    const picker = vi.fn().mockRejectedValue(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    vi.stubGlobal('showDirectoryPicker', picker);
    const { actions } = renderHub();
    const button = projectFolderButton();
    button.focus();
    await act(async () => fireEvent.click(button));
    expect(picker).toHaveBeenCalledOnce();
    expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'start', hubProjectId: 'previous' });
    expect(getPendingDropProjectCount()).toBe(0);
    expect(actions.showToast).not.toHaveBeenCalled();
    expect(projectFolderButton()).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('puts the drop target first, with one prominent Choose… and no folder import when no folder picker exists', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    const { container, input } = renderStart();
    expect(screen.getByRole('heading', { name: FIRST_RUN_COPY.dropHere })).toBeTruthy();
    const entry = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    expect([...container.querySelectorAll('h2 ~ *')][0].contains(entry)).toBe(true);
    expect(entry.textContent).toContain(FIRST_RUN_COPY.dropDetail);
    const choose = within(entry).getByRole('button', { name: FIRST_RUN_COPY.choose });
    expect(choose.className).toContain('bg-action');
    expect(container.querySelectorAll('.bg-action')).toHaveLength(1);
    expect(within(entry).getAllByRole('button')).toEqual([choose]);
    await userEvent.setup().click(choose);
    expect(input.onOpenFilePicker).toHaveBeenCalledTimes(1);
  });

  it('offers one sample row, a photo and a project, and keeps the layered sample under More', async () => {
    const { input, container } = renderStart(props({ onSampleProject: vi.fn() }));
    const samples = screen.getAllByRole('region', { name: FIRST_RUN_COPY.sampleRow });
    expect(samples).toHaveLength(1);
    expect(within(samples[0]).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([FIRST_RUN_COPY.samplePhoto, FIRST_RUN_COPY.sampleProject]);
    expect(samples[0].querySelectorAll('img')).toHaveLength(1);
    expect(screen.queryByText(START_SECTION_COPY.sampleHeading)).toBeNull();
    expect(screen.queryByRole('button', { name: FIRST_RUN_COPY.trySamples })).toBeNull();
    expect(screen.queryByRole('button', { name: input.sampleMeta.ariaLabel })).toBeNull();
    const user = userEvent.setup();
    await user.click(disclosure());
    const layered = within(moreOptions(container)).getByRole('button', { name: input.sampleMeta.ariaLabel });
    expect(visibleLabel(layered)).toBe(SAMPLE_QUICK_OPEN_LABEL);
    await user.click(layered);
    expect(input.onCreateSample).toHaveBeenCalledTimes(1);
  });

  it('keeps More starting options closed by default and holds the other ways to begin inside it', () => {
    const { container } = renderStart();
    const panel = moreOptions(container);

    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(disclosure().getAttribute('aria-controls')).toBe('empty-start-more-options');
    expect(panel.className).toContain('hidden');
    for (const name of ['Select multiple images', QUICK_CANVAS, START_SECTION_COPY.marketplaceAction, START_SECTION_COPY.imageSizes]) {
      expect(within(panel).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(panel).getByRole('button', { name: 'Open layered sample and focus editable text controls' })).toBeTruthy();
  });

  it('sorts every way to start into four titled groups, with icons on the catalogue tools and no right-hand captions', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const { container } = renderStart();
    await userEvent.setup().click(disclosure());
    const panel = moreOptions(container);
    const groups = [...panel.querySelectorAll<HTMLElement>('section[aria-label]')];
    expect(groups.map((group) => group.querySelector('h3')!.textContent)).toEqual(['Projects', 'Without a project', 'Catalogue tools', 'Samples']);
    const labels = (group: HTMLElement) => [...group.querySelectorAll('button')].map((button) => (button.getAttribute('aria-label') ?? button.textContent));
    expect(groups[0]!.textContent).toContain(START_SECTION_COPY.newProject);
    // Open Folder in Tabs makes no project, so it sits with the ways to start without one, not under Projects.
    expect(groups[0]!.textContent).not.toContain(START_SECTION_COPY.openFolderInTabs);
    // The button row holds three controls; Quick Canvas is the first preset card.
    const rowButtons = [...groups[1]!.querySelector('div.flex')!.querySelectorAll('button')];
    expect(rowButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open New Document setup to choose canvas size, DPI, and fill',
      'Paste an image from the clipboard',
      START_SECTION_COPY.openFolderInTabsAria,
    ]);
    expect(rowButtons.map((button) => button.textContent)).toEqual(['New Canvas', 'Paste Image', START_SECTION_COPY.openFolderInTabs]);
    const cards = [...groups[1]!.querySelectorAll('div.grid > button')];
    expect(cards.map((card) => [...card.querySelectorAll('span')].map((span) => span.textContent))).toEqual([
      ['Quick Canvas', '1600 × 1000'],
      ['HD', '1920 × 1080'],
      ['Letter', '8.5 × 11 in · 300 DPI'],
      ['Square', '2048 × 2048'],
    ]);
    expect(groups[1]!.querySelector('div.grid')!.className).toContain('grid-cols-2');
    expect(groups[1]!.textContent).not.toContain('Letter Print');
    const catalogue = [...groups[2]!.querySelectorAll('button')];
    expect(catalogue.map((button) => button.textContent)).toEqual(['Make Marketplace-Ready Images…', 'Prepare Image Sizes…']);
    expect(catalogue.map((button) => button.querySelector('svg')?.getAttribute('class') ?? '')).toEqual([
      expect.stringContaining('lucide-store'), expect.stringContaining('lucide-ruler'),
    ]);
    expect(groups[3]!.textContent).toContain(SAMPLE_QUICK_OPEN_LABEL);
    expect(within(groups[3]!).getAllByRole('listitem')).toHaveLength(3);
    expect(labels(groups[3]!)[0]).toBeTruthy();
    expect(panel.textContent).not.toContain('Opens editable');
    expect(panel.textContent).not.toContain('Sample tour');
    expect(panel.textContent).not.toMatch(/Transparent background(?!\))/);
  });

  it('opens and closes More starting options and remembers the choice in both directions', async () => {
    const first = renderStart();
    const user = userEvent.setup();

    await user.click(disclosure());
    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    expect(moreOptions(first.container).className).not.toContain('hidden');
    expect(localStorage.getItem(START_MORE_OPTIONS_STORAGE_KEY)).toBe('true');
    cleanup();

    const reopened = renderStart();
    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    expect(moreOptions(reopened.container).className).not.toContain('hidden');
    await user.click(disclosure());
    expect(localStorage.getItem(START_MORE_OPTIONS_STORAGE_KEY)).toBe('false');
    cleanup();

    const closed = renderStart();
    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(moreOptions(closed.container).className).toContain('hidden');
  });

  it('reads storage that throws as closed and still follows the click', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      renderStart();
      expect(disclosure().getAttribute('aria-expanded')).toBe('false');
      await userEvent.setup().click(disclosure());
      expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('keeps every action inside More starting options wired once it is open', async () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    const { input } = renderStart();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Select multiple images' }));
    const quickCanvas = screen.getByRole('button', { name: QUICK_CANVAS });
    expect(quickCanvas.textContent).toBe('Quick Canvas1600 × 1000');
    await user.click(quickCanvas);
    await user.click(screen.getByRole('button', { name: 'Open layered sample and focus editable text controls' }));
    expect(input.onImportFolder).toHaveBeenCalledTimes(1);
    expect(input.onCreateNewDocument).toHaveBeenCalledExactlyOnceWith(input.quickCanvasRequest);
    expect(input.onOpenSampleTour).toHaveBeenCalledWith(input.sampleTourItems[0]);
    expect(screen.getByRole('button', { name: 'Create HD canvas, 1920 × 1080 px · 72 DPI · Transparent background' })).toBeTruthy();
  });

  it('lets every sample-tour card show its whole explanation', () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    const { container, input } = renderStart();

    expect(input.sampleTourItems.length).toBeGreaterThan(0);
    input.sampleTourItems.forEach((item) => {
      const card = container.querySelector(`[aria-label="${item.actionLabel}"]`);
      const body = [...(card?.querySelectorAll('span') ?? [])].find((span) => span.textContent === item.body);

      expect(body?.textContent).toBe(item.body);
      expect(body?.className).not.toContain('line-clamp');
    });
  });

  it('creates the direct Letter print preset at its stated 300 DPI', async () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    const { input } = renderStart();

    const preset = screen.getByRole('button', { name: 'Create Letter Print canvas, Letter · 8.5 × 11 in · 300 DPI · 2550 × 3300 px · Transparent background' });
    expect(preset.textContent).toBe('Letter8.5 × 11 in · 300 DPI');
    await userEvent.setup().click(preset);
    expect(input.onCreateNewDocument).toHaveBeenCalledWith({ width: 2550, height: 3300, dpi: 300, fill: 'transparent' });
  });

  it('opens the marketplace dialog only after its More starting options action is clicked', async () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    renderStart();
    expect(screen.queryByRole('dialog', { name: START_SECTION_COPY.marketplaceAction })).toBeNull();
    const button = screen.getByRole('button', { name: START_SECTION_COPY.marketplaceAction });
    expect(visibleLabel(button)).toMatch(TITLE_CASE_LABEL);
    await userEvent.setup().click(button);
    expect(await screen.findByRole('dialog', { name: START_SECTION_COPY.marketplaceAction })).toBeTruthy();
  });

  it('uses the single New Project action under More to open project creation', async () => {
    const { container, input } = renderStart();
    expect(container.querySelector('[data-start-projects-cta]')).toBeNull();
    const user = userEvent.setup();
    await user.click(disclosure());
    await user.click(screen.getByRole('button', { name: START_SECTION_COPY.newProject }));
    expect(input.onOpenProjects).toHaveBeenCalledTimes(1);
  });
});
