// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { StartSection } from './StartSection';

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => null }));
afterEach(() => { cleanup(); localStorage.clear(); });

it('keeps the scrollbar gutter whether or not More is open, so opening it moves nothing sideways', () => {
  const { container } = render(<TooltipProvider><StartSection newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
    pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')} sampleTourItems={[]} quickCanvasRequest={{ width: 1600, height: 1000, dpi: 72, fill: 'transparent' }}
    onOpenNewDocumentSetup={vi.fn()} onOpenFilePicker={vi.fn()} onImportFolder={vi.fn()} onPasteImage={vi.fn()} onCreateSample={vi.fn()}
    onCreateNewDocument={vi.fn()} onOpenSampleTour={vi.fn()}
    onImportFolderAsProject={vi.fn()} onOpenProjects={vi.fn()} /></TooltipProvider>);
  const scroller = container.querySelector<HTMLElement>('[data-start-scroll="true"]')!;
  expect(scroller.classList.contains('overflow-y-auto')).toBe(true);
  expect(scroller.classList.contains('[scrollbar-gutter:stable]')).toBe(true);
  expect(scroller.dataset.activityClearance).toBe('true');
  // One 16 px side gutter, the same as Projects, Recents and the continue strip.
  expect(scroller.classList.contains('px-4')).toBe(true);
  expect(scroller.className).not.toMatch(/sm:px-10|(^|\s)px-6/);
  fireEvent.click(screen.getByRole('button', { name: FIRST_RUN_COPY.more }));
  expect(container.querySelector('[data-start-scroll="true"]')).toBe(scroller);
  expect(scroller.classList.contains('[scrollbar-gutter:stable]')).toBe(true);
});
