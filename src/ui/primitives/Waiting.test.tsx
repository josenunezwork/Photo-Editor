// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { TooltipProvider } from './Tooltip';
import { DialogWait, WAIT_LONG_MS, WAIT_QUIET_MS, WaitRows } from './Waiting';
import { WAITING_COPY } from './waitingCopy';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); document.body.replaceChildren(); delete document.documentElement.dataset.waitHandoff; });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const wait = () => document.querySelector('[data-dialog-wait]');
const never = () => new Promise<never>(() => undefined);
interface SeatProps { open?: boolean; onOpenChange?: (open: boolean) => void }

describe('waiting family', () => {
  it('keeps the CSS delay and the script delay on one number', () => {
    const css = readFileSync('src/theme/energy.css', 'utf8');
    expect(css).toContain('animation: wait-arrive var(--mo-swap) linear var(--mo-wait) backwards;');
    expect(readFileSync('src/theme/motion.css', 'utf8')).toContain(`--mo-wait:${String(WAIT_QUIET_MS)}ms;`);
  });

  it('a lazy dialog shows nothing for a short wait, then its skeleton, then why it is slow', async () => {
    const Seat = retryableSurface<SeatProps>(never, 'Export', 'dialog', { widthClass: 'w-[min(860px,calc(100vw-24px))]', rows: 4 });
    render(<TooltipProvider><Suspense fallback={null}><Seat open onOpenChange={vi.fn()} /></Suspense></TooltipProvider>);
    await pass(WAIT_QUIET_MS - 1);
    expect(wait()).toBeNull();
    await pass(1);
    expect(wait()?.className).toContain('860px');
    expect(wait()?.querySelectorAll('[data-wait-block]')).toHaveLength(4);
    expect(screen.getByRole('status').textContent).toBe('Loading Export…');
    await pass(WAIT_LONG_MS);
    expect(screen.getByRole('status').textContent).toBe(`${WAITING_COPY.longLoad('Export')} ${WAITING_COPY.escCancels}`);
  });

  it('stays blank for a latched dialog that is closed, or whose request is null', async () => {
    const Seat = retryableSurface<SeatProps & { request?: unknown }>(never, 'Export');
    render(<TooltipProvider><Suspense fallback={null}><Seat open={false} onOpenChange={vi.fn()} /></Suspense>
      <Suspense fallback={null}><Seat request={null} /></Suspense></TooltipProvider>);
    await pass(WAIT_LONG_MS);
    expect(wait()).toBeNull();
  });

  it('cancels on Escape without moving focus off the opener', async () => {
    const onClose = vi.fn();
    render(<TooltipProvider><button type="button">Open</button><DialogWait name="Export" onClose={onClose} /></TooltipProvider>);
    const opener = screen.getByText('Open');
    opener.focus();
    await pass(WAIT_QUIET_MS);
    expect(document.activeElement).toBe(opener);
    fireEvent.keyDown(opener, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(wait()).toBeNull();
  });

  it('hands a visible wait straight to the next one and holds the arriving dialog still', async () => {
    const view = (key: string) => <TooltipProvider><DialogWait key={key} name={key} /></TooltipProvider>;
    const { rerender } = render(view('First'));
    await pass(WAIT_QUIET_MS);
    rerender(view('Second'));
    expect(wait()?.getAttribute('data-dialog-wait')).toBe('Second');
    expect(document.documentElement.dataset.waitHandoff).toBe('true');
    await pass(500);
    expect(document.documentElement.dataset.waitHandoff).toBeUndefined();
  });

  it('a panel wait delays its rows, announces once and explains a long wait', async () => {
    const { container } = render(<WaitRows name="projects" rows={2} />);
    expect(container.querySelector('.wait-quiet')?.querySelectorAll('[data-wait-block]')).toHaveLength(2);
    expect(screen.getByRole('status').className).toBe('sr-only');
    await pass(WAIT_LONG_MS);
    expect(screen.getByRole('status').textContent).toBe(WAITING_COPY.longLoad('projects'));
    expect(screen.getByRole('status').className).not.toContain('sr-only');
  });
});

/** Each skeleton's width is written where the lazy surface is declared, so it must match the dialog it stands in for. */
describe('dialog wait shapes', () => {
  it.each([
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/ExportDialog.tsx', 'w-[min(860px,calc(100vw-24px))]'],
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/PreferencesDialog.tsx', 'w-[min(680px,calc(100vw-32px))]'],
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/ShortcutsDialog.tsx', 'w-[min(720px,calc(100vw-24px))]'],
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/LayeredExportDialog.tsx', 'w-[min(560px,calc(100vw-32px))]'],
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/LayerFillChoice.tsx', 'w-[min(480px,calc(100vw-24px))]'],
    ['src/ui/layout/MenuBar.tsx', 'src/ui/dialogs/TextLayerDialog.tsx', 'w-[min(460px,calc(100vw-24px))]'],
    ['src/ui/canvas/CanvasView.tsx', 'src/ui/canvas/overlay/MatchColorDialog.tsx', 'w-[min(400px,calc(100vw-24px))]'],
    ['src/ui/projects/ProjectDetail.tsx', 'src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx', 'w-[min(1120px,calc(100vw-32px))] h-[min(820px,calc(100vh-24px))]'],
    ['src/ui/projects/ProjectDetail.tsx', 'src/ui/projects/duplicates-lazy/ProjectDuplicatesDialog.tsx', 'w-[min(440px,calc(100vw-2rem))]'],
    ['src/ui/projects/useProjectProductListWorkflow.tsx', 'src/ui/projects/organization-lazy/ProjectProductListDialog.tsx', 'w-[min(880px,calc(100vw-2rem))]'],
    ['src/ui/projects/useProjectBatchExportReview.tsx', 'src/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog.tsx', 'w-[min(640px,calc(100vw-2rem))]'],
    ['src/ui/hub/BrandKitsButton.tsx', 'src/ui/hub/BrandKitsDialog.tsx', 'DIALOG_WIDTH_MD'],
  ])('%s holds the width of %s', (seat, dialog, width) => {
    expect(readFileSync(seat, 'utf8')).toContain(width);
    expect(readFileSync(dialog, 'utf8')).toContain(width);
  });
});
