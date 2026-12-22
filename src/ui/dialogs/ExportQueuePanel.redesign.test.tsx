// @vitest-environment jsdom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportQueuePanel } from './ExportQueuePanel';
import { EXPORT_WORKSPACE_COPY as COPY } from './exportWorkspaceCopy';
import { editExportQueue, projectExportQueue, type ExportQueueAction, type ExportQueueDraft } from './exportWorkspaceModel';

afterEach(cleanup);

function makeQueue(overrides: Partial<ExportQueueDraft> = {}): ExportQueueDraft {
  return {
    activeId: 2,
    items: [
      { id: 1, included: true, scale: 1, suffix: '-1x' },
      { id: 2, included: true, scale: 0.5, suffix: '-0.5x' },
      { id: 3, included: false, scale: 2, suffix: '-2x' },
    ],
    nextId: 4,
    ...overrides,
  };
}

function renderQueuePanel({
  queue = makeQueue(),
  deepColor = false,
  error = null as string | null,
  simple = false,
  widthSetLauncher,
  onEdit = vi.fn(),
}: {
  queue?: ExportQueueDraft;
  deepColor?: boolean;
  error?: string | null;
  simple?: boolean;
  widthSetLauncher?: ReactNode;
  onEdit?: (action: ExportQueueAction) => void;
} = {}) {
  const rows = projectExportQueue(queue.items, 'photo', 'jpeg', 960, 720);
  const view = render(
    <TooltipProvider>
      <div role="dialog">
        <ExportQueuePanel
          deepColor={deepColor}
          documentId="doc-1"
          error={error}
          onEdit={onEdit}
          limits={null}
          open
          queue={queue}
          rows={rows}
          scaleInputRef={createRef()}
          simple={simple}
          source={{ width: 960, height: 720, unavailableReason: '' }}
          widthSetLauncher={widthSetLauncher}
        />
      </div>
    </TooltipProvider>,
  );
  return { onEdit, ...view };
}

function StatefulHarness({ initialQueue }: { initialQueue: ExportQueueDraft }) {
  const [queue, setQueue] = useState(initialQueue);
  const rows = projectExportQueue(queue.items, 'photo', 'jpeg', 960, 720);
  return (
    <TooltipProvider>
      <div role="dialog">
        <ExportQueuePanel
          deepColor={false}
          documentId="doc-1"
          error={null}
          onEdit={(action) => setQueue((current) => editExportQueue(current, action))}
          limits={null}
          open
          queue={queue}
          rows={rows}
          scaleInputRef={createRef()}
          source={{ width: 960, height: 720, unavailableReason: '' }}
        />
      </div>
    </TooltipProvider>
  );
}

// The quiet unit suffix ("px") is the one deliberate 10 px label, shared by every number field.
const withoutUnitSuffix = (html: string) => html.replace(/<span[^>]*data-number-unit[^>]*>.*?<\/span>/g, '');

describe('ExportQueuePanel dialogParts redesign', () => {
  it('uses >= 11 px typography, zero legacy bg-input wells, and accent-surface selection', () => {
    const { container } = renderQueuePanel({ error: 'Check duplicate file names.' });
    const html = container.innerHTML;
    expect(withoutUnitSuffix(html)).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
    expect(html).not.toContain('bg-input');

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[1]?.getAttribute('data-export-row-selected')).toBe('true');
    expect(rows[1]?.className).toContain('bg-accent-surface');
    expect(rows[1]?.className).not.toContain('bg-active');
    expect(rows[0]?.getAttribute('data-export-row-selected')).toBeNull();

    const suffix = screen.getByRole('textbox', { name: 'File suffix for export size 1' });
    expect(suffix.className).toContain('bg-control-fill');
    expect(suffix.className).not.toContain('bg-input');
  });

  it('keeps simple mode at >= 11 px typography without legacy recessed wells', () => {
    const { container } = renderQueuePanel({ simple: true, error: 'Duplicate scale.' });
    expect(withoutUnitSuffix(container.innerHTML)).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
    expect(container.innerHTML).not.toContain('bg-input');
  });

  it('places rare bulk actions in the More menu and dispatches Include All', async () => {
    const user = userEvent.setup();
    const { onEdit } = renderQueuePanel();

    expect(screen.queryByRole('button', { name: COPY.includeAll })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More size actions' }));

    const includeAll = await screen.findByRole('menuitem', { name: COPY.includeAll });
    await user.click(includeAll);
    expect(onEdit).toHaveBeenCalledWith({ type: 'include-all' });
  });

  it('supports Include only selected and Remove unchecked from the More menu', async () => {
    const user = userEvent.setup();
    render(<StatefulHarness initialQueue={makeQueue()} />);

    // Remove unchecked removes the single unchecked row (id 3, 200%).
    await user.click(screen.getByRole('button', { name: 'More size actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove unchecked' }));
    expect(screen.getByRole('list', { name: COPY.queueLabel }).getAttribute('data-export-size-count')).toBe('2');

    // Include only selected leaves only the active row (id 2, 50%) checked.
    await user.click(screen.getByRole('button', { name: 'More size actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Include only selected' }));
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes.map((box) => box.checked)).toEqual([false, true]);
  });

  it('disables More menu mutations when 16-bit TIFF locks the queue or when removing unchecked would leave zero sizes', async () => {
    const user = userEvent.setup();
    renderQueuePanel({ deepColor: true });

    await user.click(screen.getByRole('button', { name: 'More size actions' }));
    expect((await screen.findByRole('menuitem', { name: new RegExp(COPY.includeAll) })).getAttribute('data-disabled')).toBe('');
    expect((await screen.findByRole('menuitem', { name: /Include only selected/ })).getAttribute('data-disabled')).toBe('');
    expect((await screen.findByRole('menuitem', { name: /Remove unchecked/ })).getAttribute('data-disabled')).toBe('');

    cleanup();
    // All rows unchecked: Remove unchecked must stay disabled so at least one size remains.
    renderQueuePanel({
      queue: makeQueue({
        items: [
          { id: 1, included: false, scale: 1, suffix: '-1x' },
          { id: 2, included: false, scale: 0.5, suffix: '-0.5x' },
        ],
      }),
    });
    await user.click(screen.getByRole('button', { name: 'More size actions' }));
    expect((await screen.findByRole('menuitem', { name: /Remove unchecked/ })).getAttribute('data-disabled')).toBe('');
  });

  it('keeps widthSetLauncher directly reachable without opening More', async () => {
    const user = userEvent.setup();
    const onLaunch = vi.fn();
    renderQueuePanel({
      widthSetLauncher: <button onClick={onLaunch} type="button">Prepare Widths…</button>,
    });

    await user.click(screen.getByRole('button', { name: 'Prepare Widths…' }));
    expect(onLaunch).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the nearest remaining row edit button when removing a focused row', async () => {
    const user = userEvent.setup();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { container } = render(<StatefulHarness initialQueue={makeQueue()} />);

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    const rows = screen.getAllByRole('listitem');
    vi.spyOn(dialog, 'getClientRects').mockReturnValue([{ width: 400, height: 400 }] as unknown as DOMRectList);
    for (const btn of Array.from(container.querySelectorAll('button'))) {
      vi.spyOn(btn, 'getClientRects').mockReturnValue([{ width: 40, height: 24 }] as unknown as DOMRectList);
    }

    const removeSecond = screen.getByRole('button', { name: /^Remove export size 2/u });
    expect(rows).toHaveLength(3);
    removeSecond.focus();
    await user.click(removeSecond);

    const nextTarget = container.querySelector<HTMLButtonElement>('[data-export-edit-id="3"]');
    expect(nextTarget).not.toBeNull();
    expect(document.activeElement).toBe(nextTarget);
  });
});
