// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta, emptyCanvasSampleTourItems, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { TooltipProvider } from '@/ui/primitives';
import { StartSection, type StartSectionProps } from './StartSection';
import { folderImportMeta } from './StartSection';
import { START_SECTION_COPY } from './startSectionCopy';

vi.mock('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog', () => ({
  MarketplaceBatchDialog: ({ onClose }: { onClose(): void }) => createElement('div', { role: 'dialog', 'aria-label': START_SECTION_COPY.marketplace },
    createElement('button', { onClick: onClose }, START_SECTION_COPY.marketplace)),
}));

afterEach(cleanup);

/** Title Case: every word of a card label starts with a capital. */
const TITLE_CASE_LABEL = /^[A-Z][^\s]*(?: [A-Z][^\s]*)*$/;

/** The visible label of a Start card: its first leaf span, ignoring subtitle wrappers. */
function visibleLabel(button: Element): string {
  const spans = [...button.querySelectorAll('span')];

  return spans.find((span) => span.childElementCount === 0)?.textContent?.trim() ?? '';
}

function props(overrides: Partial<StartSectionProps> = {}): StartSectionProps {
  return {
    experienceMode: 'essentials', newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: emptyCanvasSampleTourItems(),
    showMoreStartOptions: false, quickCanvasRequest: { width: 1600, height: 1000, dpi: 72, fill: 'transparent' }, projectCount: 0,
    onToggleMoreStartOptions: vi.fn(), onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(),
    onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), onOpenProjects: vi.fn(), ...overrides,
  };
}

function renderStart(input = props()) {
  return {
    input,
    ...render(createElement(TooltipProvider, null, createElement(StartSection, input))),
  };
}

describe('folderImportMeta', () => {
  it('offers real folder import only when directory picking is available', () => {
    expect(folderImportMeta(true)).toEqual({
      actionLabel: 'Import Folder',
      ariaLabel: 'Import a folder of images',
      subtitle: 'Open supported images in a folder',
      tooltip: importFolderTooltip(),
    });
  });

  it('describes the multi-file-picker fallback without promising folder traversal', () => {
    const fallback = folderImportMeta(false);

    expect(fallback.actionLabel).toBe('Select Multiple Images');
    expect(fallback.ariaLabel).toBe('Select multiple images');
    expect(fallback.subtitle).toContain('multi-file picker');
    expect(fallback.tooltip).toContain('multi-file picker');
    expect(`${fallback.subtitle} ${fallback.tooltip}`.toLowerCase()).not.toContain('folder');
  });
});

describe('StartSection', () => {
  it('makes Open File the first, sole primary action while retaining New Canvas and import wiring', async () => {
    const { container, input } = renderStart();
    expect(screen.getByRole('heading', { level: 2, name: START_SECTION_COPY.heading })).toBeTruthy();
    expect(screen.getByText(START_SECTION_COPY.body)).toBeTruthy();
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.slice(0, 3).map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open an image or GIMPshop project from disk',
      'Open New Document setup to choose canvas size, DPI, and fill',
      'Select multiple images',
    ]);
    expect(buttons[0]?.className).toContain('bg-action');
    expect(buttons[1]?.className).not.toContain('bg-action');
    expect(buttons[2]?.className).not.toContain('bg-action');
    const user = userEvent.setup();
    await user.click(buttons[0]!);
    await user.click(buttons[1]!);
    await user.click(buttons[2]!);
    expect(input.onOpenFilePicker).toHaveBeenCalledTimes(1);
    expect(input.onOpenNewDocumentSetup).toHaveBeenCalledTimes(1);
    expect(input.onImportFolder).toHaveBeenCalledTimes(1);
  });

  it.each(['essentials', 'pro'] as const)('keeps compact paste, sample, and quick canvas actions wired in %s mode', async (experienceMode) => {
    const input = props({ experienceMode });
    renderStart(input);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: input.pasteMeta.ariaLabel }));
    await user.click(screen.getByRole('button', { name: input.sampleMeta.ariaLabel }));
    await user.click(screen.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }));
    expect(input.onPasteImage).toHaveBeenCalledTimes(1);
    expect(input.onCreateSample).toHaveBeenCalledTimes(1);
    expect(input.onCreateNewDocument).toHaveBeenCalledExactlyOnceWith(input.quickCanvasRequest);
  });

  it('stacks secondary actions below 420 pixels so their visible names and touch targets stay complete', () => {
    const { container } = renderStart();
    const quickCanvas = screen.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' });
    const secondaryRow = quickCanvas.parentElement;
    expect(secondaryRow?.className).toContain('grid-cols-1');
    expect(secondaryRow?.className).toContain('min-[420px]:grid-cols-3');
    expect(quickCanvas.className).toContain('min-h-10');
    expect(quickCanvas.textContent).toContain(START_SECTION_COPY.quickCanvas);
    expect(quickCanvas.textContent).toContain(START_SECTION_COPY.quickCanvasSummary);
    expect(container.querySelector('[aria-label="Paste an image from the clipboard"]')?.textContent).toContain(emptyCanvasActionMeta('paste').label);
  });

  it('gives the six Start cards one Title Case label and one constant for the paste action', () => {
    const { container } = renderStart();
    const labels = [...container.querySelectorAll('button')].slice(0, 6).map(visibleLabel);

    expect(labels).toHaveLength(6);
    labels.forEach((label) => {
      expect(label).toMatch(TITLE_CASE_LABEL);
    });
    expect(labels[3]).toBe(emptyCanvasActionMeta('paste').label);
    expect(labels[4]).toBe(SAMPLE_QUICK_OPEN_LABEL);
    expect(labels[5]).toBe(START_SECTION_COPY.quickCanvas);
  });

  it('lets every sample-tour card show its whole explanation', () => {
    const input = props({ experienceMode: 'pro' });
    const { container } = renderStart(input);

    expect(input.sampleTourItems.length).toBeGreaterThan(0);
    input.sampleTourItems.forEach((item) => {
      const card = container.querySelector(`[aria-label="${item.actionLabel}"]`);
      const body = [...(card?.querySelectorAll('span') ?? [])].find((span) => span.textContent === item.body);

      expect(body?.textContent).toBe(item.body);
      expect(body?.className).not.toContain('line-clamp');
    });
  });

  it('keeps Essentials disclosure closed until requested and leaves Pro tours and presets available', async () => {
    const essentials = renderStart();
    expect(essentials.container.querySelector('#empty-start-more-options')?.className).toContain('hidden');
    const disclosure = screen.getByRole('button', { name: new RegExp(START_SECTION_COPY.moreStartingOptions) });
    expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    await userEvent.setup().click(disclosure);
    expect(essentials.input.onToggleMoreStartOptions).toHaveBeenCalledTimes(1);
    cleanup();
    const pro = renderStart(props({ experienceMode: 'pro' }));
    expect(pro.container.querySelector('#empty-start-more-options')?.className).not.toContain('hidden');
    expect(screen.getByRole('button', { name: 'Open layered sample and focus editable text controls' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create HD canvas, 1920 × 1080 px · 72 DPI · Transparent background' })).toBeTruthy();
  });

  it('creates the direct Letter print preset at its stated 300 DPI', async () => {
    const input = props({ experienceMode: 'pro' });
    renderStart(input);

    const preset = screen.getByRole('button', { name: 'Create Letter Print canvas, Letter · 8.5 × 11 in · 300 DPI · 2550 × 3300 px · Transparent background' });
    expect(preset.textContent).toContain('Letter · 8.5 × 11 in · 300 DPI');
    await userEvent.setup().click(preset);
    expect(input.onCreateNewDocument).toHaveBeenCalledWith({ width: 2550, height: 3300, dpi: 300, fill: 'transparent' });
  });
});


it('opens the marketplace dialog only after its seventh Start action is clicked', async () => {
  renderStart();
  expect(screen.queryByRole('dialog', { name: START_SECTION_COPY.marketplace })).toBeNull();
  const button = screen.getByRole('button', { name: START_SECTION_COPY.marketplace });
  expect(screen.getAllByRole('button').indexOf(button)).toBe(6);
  expect(visibleLabel(button)).toMatch(TITLE_CASE_LABEL);
  await userEvent.setup().click(button);
  expect(await screen.findByRole('dialog', { name: START_SECTION_COPY.marketplace })).toBeTruthy();
});
