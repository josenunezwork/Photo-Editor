// @vitest-environment jsdom
import { targetReviewFilterLabel } from './targetReviewCopy';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import * as projectDocuments from '@/lib/library/projectDocuments';
import { AutomationJobTargetResults } from './AutomationJobTargetResultsPanel';
import { TARGET_RESULTS_REVIEW_COPY as COPY } from './targetResultsLabels';
import { TARGET_REVIEW_COPY } from './targetReviewCopy';
import { TargetResultsTable } from './TargetResultsTable';

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init?: PointerEventInit) {
    super(type, init);
    this.pointerId = init?.pointerId ?? 0;
  }
}
vi.stubGlobal('PointerEvent', TestPointerEvent);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('exposes the loaded investigation as a named focus destination containing its review controls', async () => {
  render(<AutomationJobTargetResults
    review={{ jobId: 'job-1', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'job-1', updatedAt: 1, rows: [] } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  const investigation = await screen.findByRole('group', { name: COPY.findAndFilter });
  expect(investigation.getAttribute('tabindex')).toBe('-1');
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  expect(document.activeElement).toBe(investigation);
  const search = within(investigation).getByRole('searchbox', { name: TARGET_REVIEW_COPY.search });
  await user.tab();
  expect(document.activeElement).toBe(search);
  expect(within(investigation).getByRole('combobox', { name: TARGET_REVIEW_COPY.filter })).toBeTruthy();
});

it('uses the full window for result review', () => {
  render(<AutomationJobTargetResults review={{ jobId: 'job', loading: false, error: null, result: null }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.className).toContain('inset-0');
  expect(dialog.className).toContain('h-[100dvh]');
  expect(dialog.className).not.toContain('sm:inset-auto');
  // The shared dialog animation shifts by half its own size, which would fly an edge-to-edge surface in from a corner.
  expect(dialog.className).not.toContain('animate-dialog-in');
});

it('renders a before/after results grid, flags failures visually, and opens a large draggable split compare', async () => {
  let blobCounter = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:preview-${(++blobCounter).toString()}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  const previews = new Map<number, BatchResultPreviewRecord>([
    [
      0,
      {
        id: 'job-2:0',
        jobId: 'job-2',
        ordinal: 0,
        beforeBlob: new Blob(['before-0'], { type: 'image/png' }),
        afterBlob: new Blob(['after-0'], { type: 'image/png' }),
        width: 4000,
        height: 3000,
        updatedAt: 10,
        byteLength: 16,
      },
    ],
  ]);

  render(
    <AutomationJobTargetResults
      feedback={null}
      onClose={vi.fn()}
      onDownload={vi.fn()}
      onDownloadMatching={vi.fn(async () => undefined)}
      onRefresh={vi.fn()}
      onRestoreFocus={vi.fn()}
      review={{
        jobId: 'job-2',
        loading: false,
        error: null,
        previews,
        result: {
          status: 'available',
          snapshot: {
            jobId: 'job-2',
            updatedAt: 10,
            rows: [
              {
                ordinal: 0,
                name: 'shoe-front',
                evidence: 'matched',
                status: 'succeeded',
                downloadRequestCount: 2,
                reason: null,
              },
              {
                ordinal: 1,
                name: 'broken-bottle',
                evidence: 'matched',
                status: 'uncertain',
                downloadRequestCount: 0,
                reason: 'Read permission denied during batch step.',
              },
            ],
          },
        },
      }}
      stale={false}
    />,
  );

  expect(document.querySelector('[data-batch-target-attention-banner]')).not.toBeNull();
  const failedCard = document.querySelector('[data-batch-target-card="1"]');
  expect(failedCard?.getAttribute('data-batch-target-flagged')).toBe('true');
  // No row names this text: the card says so neutrally, and the comparison it opens keeps it under Details.
  expect(screen.getByText(/^Something stopped this photo/u)).toBeTruthy();

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.compareCardAction('shoe-front') }));

  const compareDialog = document.querySelector('[data-batch-target-compare-dialog]');
  expect(compareDialog).not.toBeNull();
  const slider = within(compareDialog as HTMLElement).getByRole('slider', {
    name: COPY.splitSliderLabel,
  });
  for (let step = 0; step < 25; step += 1) fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  const clip = compareDialog?.querySelector('[data-batch-compare-before-clip]') as HTMLElement | null;
  expect(clip?.style.clipPath).toContain('75.00%');

  await user.click(
    within(compareDialog as HTMLElement).getByRole('button', { name: COPY.nextTarget }),
  );
  expect(
    within(compareDialog as HTMLElement).getByText('Read permission denied during batch step.'),
  ).toBeTruthy();
});

it('inspects recipe target results at 100% with synchronized pan and native snapshot crop streaming', async () => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn((_blob: Blob) => 'blob:compare-preview'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    ((contextId: string) =>
      contextId === '2d' ? ({ putImageData } as unknown as CanvasRenderingContext2D) : null) as typeof HTMLCanvasElement.prototype.getContext,
  );
  const loadRegion = vi.spyOn(projectDocuments, 'loadProjectDocumentCompositeRegion').mockResolvedValue({
    x: 1600,
    y: 1200,
    sourceWidth: 4000,
    sourceHeight: 3000,
    pixels: { width: 520, height: 420, data: new Uint8Array(520 * 420 * 4) },
  });

  const previews = new Map<number, BatchResultPreviewRecord>([
    [
      0,
      {
        id: 'job-3:0',
        jobId: 'job-3',
        ordinal: 0,
        beforeBlob: new Blob(['before'], { type: 'image/png' }),
        afterBlob: new Blob(['after'], { type: 'image/png' }),
        width: 4000,
        height: 3000,
        updatedAt: 20,
        byteLength: 16,
      },
    ],
  ]);

  render(
    <AutomationJobTargetResults
      feedback={null}
      onClose={vi.fn()}
      onDownload={vi.fn()}
      onDownloadMatching={vi.fn(async () => undefined)}
      onRefresh={vi.fn()}
      onRestoreFocus={vi.fn()}
      review={{
        jobId: 'job-3',
        loading: false,
        error: null,
        previews,
        targetSources: new Map([
          [
            0,
            {
              width: 4000,
              height: 3000,
              beforeTileId: 'tile-before-bottle',
              afterTileId: 'tile-after-bottle',
            },
          ],
        ]),
        result: {
          status: 'available',
          snapshot: {
            jobId: 'job-3',
            updatedAt: 20,
            rows: [
              {
                ordinal: 0,
                name: 'Catalogue Bottle',
                evidence: 'matched',
                status: 'succeeded',
                downloadRequestCount: 2,
                reason: null,
              },
            ],
          },
        },
      }}
      stale={false}
    />,
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.compareCardAction('Catalogue Bottle') }));
  const compareDialog = document.querySelector('[data-batch-target-compare-dialog]') as HTMLElement;
  expect(compareDialog).not.toBeNull();

  await user.click(within(compareDialog).getByRole('button', { name: COPY.compareSideBySide }));
  await user.click(within(compareDialog).getByRole('button', { name: COPY.actualSize }));

  expect(compareDialog.querySelector('[data-batch-compare-zoom-readout]')?.textContent).toBe('100%');

  const beforeStage = compareDialog.querySelector('[data-batch-compare-stage="before"]') as HTMLElement;
  const afterStage = compareDialog.querySelector('[data-batch-compare-stage="after"]') as HTMLElement;
  const beforeLayer = beforeStage.querySelector('[data-batch-compare-layer]') as HTMLElement;
  const afterLayer = afterStage.querySelector('[data-batch-compare-layer]') as HTMLElement;

  expect(beforeLayer.style.width).toBe('4000px');
  expect(afterLayer.style.width).toBe('4000px');
  const initialTransform = beforeLayer.style.transform;
  expect(afterLayer.style.transform).toBe(initialTransform);

  fireEvent.pointerDown(beforeStage, { button: 0, pointerId: 1, clientX: 300, clientY: 200 });
  fireEvent.pointerMove(beforeStage, { pointerId: 1, clientX: 220, clientY: 150 });
  fireEvent.pointerUp(beforeStage, { pointerId: 1, clientX: 220, clientY: 150 });

  expect(beforeLayer.style.transform).not.toBe(initialTransform);
  expect(afterLayer.style.transform).toBe(beforeLayer.style.transform);

  await waitFor(() => {
    expect(loadRegion).toHaveBeenCalledWith('tile-after-bottle', expect.any(Object));
    expect(loadRegion).toHaveBeenCalledWith('tile-before-bottle', expect.any(Object));
  });
  await waitFor(() =>
    expect(compareDialog.getAttribute('data-batch-compare-detail-state')).toBe('ready'),
  );
  expect(putImageData).toHaveBeenCalled();

  await user.click(within(compareDialog).getByRole('button', { name: COPY.fit }));
  expect(compareDialog.querySelector('[data-batch-compare-zoom-readout]')?.textContent).toContain('Fit');

  await user.click(within(compareDialog).getByRole('button', { name: COPY.actualSize }));
  expect(fireEvent.wheel(afterStage, { ctrlKey: true, deltaY: -100 * Math.log(2) })).toBe(false);
  expect(compareDialog.querySelector('[data-batch-compare-zoom-readout]')?.textContent).toBe('200%');
  expect(afterLayer.style.width).toBe(beforeLayer.style.width);
});

it('gives a skipped photo its reason in plain words, and an unnamed one a Details fold', () => {
  render(<TargetResultsTable rows={[
    { ordinal: 0, name: 'A', evidence: 'matched', status: 'skipped', downloadRequestCount: 0, reason: 'Project source was unavailable.' },
    { ordinal: 1, name: 'B', evidence: 'matched', status: 'uncertain', downloadRequestCount: 0, reason: 'EPIPE 32' },
    { ordinal: 2, name: 'C', evidence: 'matched', status: 'uncertain', downloadRequestCount: 1, reason: 'Canvas actions are not ready.' },
  ]} />);
  expect(screen.getByText('This photo could not be opened. This photo was not changed. Open the project to check.')).toBeTruthy();
  expect(screen.getByText('The editor was not ready. This photo may or may not be finished. Open the project to check.')).toBeTruthy();
  expect(screen.queryByText('Project source was unavailable.')).toBeNull();
  expect(screen.getByText(/^Something stopped this photo/u)).toBeTruthy();
  expect(screen.getByText('EPIPE 32').closest('details')?.open).toBe(false);
});

it('opens skipped photos immediately and retains the selected filter when investigation expands', async () => {
  render(<AutomationJobTargetResults
    review={{ jobId: 'partial', attentionOnly: true, loading: false, error: null,
      result: { status: 'available', snapshot: { jobId: 'partial', updatedAt: 1, rows: [
        { ordinal: 0, name: 'Changed photo', evidence: 'matched', status: 'succeeded', downloadRequestCount: 0, reason: null },
        { ordinal: 1, name: 'Skipped photo', evidence: 'matched', status: 'skipped', downloadRequestCount: 0, reason: 'Needs a check' },
      ] } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  expect(screen.queryByText('Changed photo')).toBeNull();
  expect(screen.getByText('Skipped photo')).toBeTruthy();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.all }));
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  expect((await screen.findByRole('combobox', { name: TARGET_REVIEW_COPY.filter })).textContent).toContain(targetReviewFilterLabel('all'));
  expect(screen.getByText('Changed photo')).toBeTruthy();
});

it('resets Return to All back to all targets even when opened on needs-review and selects matching ordinals in the project', async () => {
  const onSelectMatchingInProject = vi.fn();
  render(<AutomationJobTargetResults
    review={{ jobId: 'partial-reset', attentionOnly: true, loading: false, error: null,
      result: { status: 'available', snapshot: { jobId: 'partial-reset', updatedAt: 1, rows: [
        { ordinal: 0, name: 'Changed photo', evidence: 'matched', status: 'succeeded', downloadRequestCount: 0, reason: null },
        { ordinal: 1, name: 'Skipped photo', evidence: 'matched', status: 'skipped', downloadRequestCount: 0, reason: 'Needs a check' },
        { ordinal: 2, name: 'Failed photo', evidence: 'matched', status: 'uncertain', downloadRequestCount: 0, reason: 'Write failed' },
      ] } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)}
    onSelectMatchingInProject={onSelectMatchingInProject}
    onRestoreFocus={vi.fn()} />);

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  const investigation = await screen.findByRole('group', { name: COPY.findAndFilter });

  expect(within(investigation).getByRole('combobox', { name: TARGET_REVIEW_COPY.filter }).textContent)
    .toContain(targetReviewFilterLabel('needs-review'));
  expect(within(investigation).queryByText('Changed photo')).toBeNull();
  expect(within(investigation).getByLabelText(TARGET_REVIEW_COPY.ordinal).getAttribute('placeholder'))
    .toBe(TARGET_REVIEW_COPY.ordinalPlaceholder);

  await user.click(within(investigation).getByRole('button', { name: TARGET_REVIEW_COPY.selectMatchingInProject }));
  expect(onSelectMatchingInProject).toHaveBeenLastCalledWith([1, 2]);

  const returnToAll = within(investigation).getByRole('button', { name: TARGET_REVIEW_COPY.returnToAll }) as HTMLButtonElement;
  expect(returnToAll.disabled).toBe(false);
  await user.click(returnToAll);

  expect(within(investigation).getByRole('combobox', { name: TARGET_REVIEW_COPY.filter }).textContent)
    .toContain(targetReviewFilterLabel('all'));
  expect(within(investigation).getByText('Changed photo')).toBeTruthy();
  expect(returnToAll.disabled).toBe(true);
});

it('replaces the grid with comparison inside one dialog and closes the whole review once', async () => {
  const onClose = vi.fn();
  render(<AutomationJobTargetResults
    review={{ jobId: 'single', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'single', updatedAt: 1, rows: [
        { ordinal: 0, name: 'Photo', evidence: 'matched', status: 'succeeded', downloadRequestCount: 0, reason: null },
      ] } } }}
    stale={false} feedback={null} onClose={onClose} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.compareCardAction('Photo') }));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: COPY.refresh })).toBeNull();
  await user.click(screen.getByRole('button', { name: COPY.gridView }));
  expect(screen.getByRole('button', { name: COPY.compareCardAction('Photo') })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.compareCardAction('Photo') }));
  await user.click(screen.getByRole('button', { name: COPY.close }));
  expect(onClose).toHaveBeenCalledTimes(1);
  await user.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('names the run, and puts Close before the one primary, Download, in the footer', async () => {
  const onDownload = vi.fn();
  render(<AutomationJobTargetResults
    review={{ jobId: 'named', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'named', updatedAt: 1, rows: [] } } }} runName="Clean background"
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={onDownload}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog.querySelector('header') as HTMLElement).getByText('Clean background')).toBeTruthy();
  const buttons = within(dialog.querySelector('footer') as HTMLElement).getAllByRole('button');
  expect(buttons.map((button) => button.textContent)).toEqual([COPY.refresh, COPY.close, COPY.downloadCaptured]);
  expect(dialog.querySelectorAll('.btn-solid')).toHaveLength(1);
  await userEvent.setup().click(buttons[2] as HTMLElement);
  expect(onDownload).toHaveBeenCalledTimes(1);
});

it('scrolls a long table under a fixed heading row, in the basic view and in Find and Filter', async () => {
  render(<AutomationJobTargetResults
    review={{ jobId: 'long', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'long', updatedAt: 1, rows: Array.from({ length: 60 }, (_, ordinal) => ({
        ordinal, name: `Photo ${ordinal.toString()}`, evidence: 'matched' as const, status: 'succeeded' as const,
        downloadRequestCount: 0, reason: null })) } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const user = userEvent.setup();
  const expectFixedHeadings = () => {
    const table = screen.getByRole('table');
    expect(table.querySelector('thead')?.className).toContain('sticky top-0');
    const region = table.parentElement as HTMLElement;
    expect(region.className).toContain('overflow-auto');
    // Every box between the table and the body may shrink, so the table scrolls and not the whole body.
    for (let box = region.parentElement; box && !box.hasAttribute('data-run-review-body'); box = box.parentElement) {
      expect(box.className).toContain('has-[table]:min-h-0');
    }
  };
  await user.click(screen.getByRole('radio', { name: COPY.tableView }));
  expectFixedHeadings();
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  await screen.findByRole('group', { name: COPY.findAndFilter });
  // Find and Filter keeps the layout already chosen.
  expectFixedHeadings();
});

it('offers page buttons only when there is a second page', async () => {
  const results = (count: number) => <AutomationJobTargetResults
    review={{ jobId: 'pages', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'pages', updatedAt: 1, rows: Array.from({ length: count }, (_, ordinal) => ({
        ordinal, name: `Photo ${ordinal.toString()}`, evidence: 'matched' as const, status: 'succeeded' as const,
        downloadRequestCount: 0, reason: null })) } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />;
  const few = render(results(4));
  expect(screen.queryByRole('button', { name: COPY.next })).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: COPY.findAndFilter }));
  await screen.findByRole('group', { name: COPY.findAndFilter });
  expect(screen.queryByRole('button', { name: COPY.next })).toBeNull();
  few.unmount();
  render(results(500));
  expect(screen.getByRole('button', { name: COPY.next })).toBeTruthy();
});
