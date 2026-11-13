// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta, emptyCanvasSampleTourItems, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { TooltipProvider } from '@/ui/primitives';
import { START_MORE_OPTIONS_STORAGE_KEY, StartSection, type StartSectionProps } from './StartSection';
import { folderImportMeta } from './StartSection';
import { START_SECTION_COPY } from './startSectionCopy';

vi.mock('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog', () => ({
  MarketplaceBatchDialog: ({ onClose }: { onClose(): void }) => createElement('div', { role: 'dialog', 'aria-label': START_SECTION_COPY.marketplace },
    createElement('button', { onClick: onClose }, START_SECTION_COPY.marketplace)),
}));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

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
    quickCanvasRequest: { width: 1600, height: 1000, dpi: 72, fill: 'transparent' }, projectCount: 0,
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(),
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
  return screen.getByRole('button', { name: START_SECTION_COPY.moreStartingOptions });
}

describe('folderImportMeta', () => {
  it('offers real folder import only when directory picking is available', () => {
    expect(folderImportMeta(true)).toEqual({
      actionLabel: 'Import Folder',
      ariaLabel: 'Import a folder of images',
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
  it('opens with the drop area, whose one button is the primary Open File, in at most two lines of text', async () => {
    const { container, input } = renderStart();
    expect(screen.getByRole('heading', { level: 2, name: START_SECTION_COPY.heading })).toBeTruthy();
    const dropArea = container.querySelector<HTMLElement>('[data-hub-drop-hint="true"]')!;
    const firstVisible = [...container.querySelectorAll('h2 ~ *')][0];
    expect(firstVisible).toBe(dropArea);

    const dropButtons = within(dropArea).getAllByRole('button');
    // Named by its visible label, the one name every hub Open File button shares.
    expect(dropButtons.map((button) => button.getAttribute('aria-label'))).toEqual([null]);
    expect(dropButtons.map(visibleLabel)).toEqual(['Open File']);
    expect(dropButtons[0]?.className).toContain('bg-action');
    expect(container.querySelectorAll('.bg-action')).toHaveLength(1);

    const textLines = [...dropArea.children].filter((child) => child.tagName === 'SPAN').map((child) => child.textContent);
    expect(textLines).toEqual([START_SECTION_COPY.dropHeadline, START_SECTION_COPY.dropFormats]);
    expect(dropArea.querySelector('kbd')).toBeNull();

    await userEvent.setup().click(dropButtons[0]!);
    expect(input.onOpenFilePicker).toHaveBeenCalledTimes(1);
  });

  it('offers New Canvas, Paste Image and Open Sample Document as one row of three Title Case actions', async () => {
    const { input } = renderStart();
    const newCanvas = screen.getByRole('button', { name: input.newMeta.ariaLabel });
    const paste = screen.getByRole('button', { name: input.pasteMeta.ariaLabel });
    const sample = screen.getByRole('button', { name: input.sampleMeta.ariaLabel });
    const row = newCanvas.parentElement;

    expect([...row!.children]).toEqual([newCanvas, paste, sample]);
    expect(row?.className).toContain('grid-cols-1');
    expect(row?.className).toContain('min-[420px]:grid-cols-3');
    expect([newCanvas, paste, sample].map(visibleLabel)).toEqual([input.newMeta.label, input.pasteMeta.label, SAMPLE_QUICK_OPEN_LABEL]);
    [newCanvas, paste, sample].forEach((button) => {
      expect(visibleLabel(button)).toMatch(TITLE_CASE_LABEL);
      expect(button.className).toContain('min-h-10');
    });

    const user = userEvent.setup();
    await user.click(newCanvas);
    await user.click(paste);
    await user.click(sample);
    expect(input.onOpenNewDocumentSetup).toHaveBeenCalledTimes(1);
    expect(input.onPasteImage).toHaveBeenCalledTimes(1);
    expect(input.onCreateSample).toHaveBeenCalledTimes(1);
  });

  it('keeps the first screen to five buttons: Open File, the row of three and the disclosure', () => {
    const { container, input } = renderStart(props({ projectCount: 1 }));
    const panel = moreOptions(container);

    expect(screen.getAllByRole('button').filter((button) => !panel.contains(button)).map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
      input.openMeta.label,
      input.newMeta.ariaLabel,
      input.pasteMeta.ariaLabel,
      input.sampleMeta.ariaLabel,
      START_SECTION_COPY.moreStartingOptions,
    ]);
  });

  it('keeps More starting options closed by default and holds the other ways to begin inside it', () => {
    const { container } = renderStart();
    const panel = moreOptions(container);

    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(disclosure().getAttribute('aria-controls')).toBe('empty-start-more-options');
    expect(panel.className).toContain('hidden');
    for (const name of ['Select multiple images', QUICK_CANVAS, START_SECTION_COPY.marketplace, START_SECTION_COPY.imageSizes]) {
      expect(within(panel).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(panel).getByRole('button', { name: 'Open layered sample and focus editable text controls' })).toBeTruthy();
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
    expect(quickCanvas.textContent).toContain(START_SECTION_COPY.quickCanvas);
    expect(quickCanvas.textContent).toContain(START_SECTION_COPY.quickCanvasSummary);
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
    expect(preset.textContent).toContain('Letter · 8.5 × 11 in · 300 DPI');
    await userEvent.setup().click(preset);
    expect(input.onCreateNewDocument).toHaveBeenCalledWith({ width: 2550, height: 3300, dpi: 300, fill: 'transparent' });
  });

  it('opens the marketplace dialog only after its More starting options action is clicked', async () => {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, 'true');
    renderStart();
    expect(screen.queryByRole('dialog', { name: START_SECTION_COPY.marketplace })).toBeNull();
    const button = screen.getByRole('button', { name: START_SECTION_COPY.marketplace });
    expect(visibleLabel(button)).toMatch(TITLE_CASE_LABEL);
    await userEvent.setup().click(button);
    expect(await screen.findByRole('dialog', { name: START_SECTION_COPY.marketplace })).toBeTruthy();
  });

  it('shows the projects line as one quiet row only while the library is empty', async () => {
    const empty = renderStart();
    const row = empty.container.querySelector('[data-start-projects-cta="true"]')!;
    expect(row.textContent).toBe('Projects keep your work organized on this device.Create a project');
    expect(row.className).not.toContain('border');
    await userEvent.setup().click(within(row as HTMLElement).getByRole('button', { name: 'Create a project' }));
    expect(empty.input.onOpenProjects).toHaveBeenCalledTimes(1);
    cleanup();

    const populated = renderStart(props({ projectCount: 2 }));
    expect(populated.container.querySelector('[data-start-projects-cta]')).toBeNull();
  });
});
