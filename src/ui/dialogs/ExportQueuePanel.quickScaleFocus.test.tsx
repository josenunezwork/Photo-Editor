// @vitest-environment jsdom
// A quick-add or Add size press that refuses the button's next press keeps focus on it:
// the refusal is aria-disabled, never the native disabled that drops focus out of the dialog.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { exportScaleLabel, MAX_EXPORT_QUEUE_ITEMS } from '@/lib/export/workspace';

import { ExportQueuePanel } from './ExportQueuePanel';
import { EXPORT_WORKSPACE_COPY as COPY } from './exportWorkspaceCopy';
import type { ExportQueueAction, ExportQueueDraft } from './exportWorkspaceModel';
import { projectExportQueue } from './exportWorkspaceModel';

afterEach(cleanup);

function Harness({ scales, onEdit }: { scales: number[]; onEdit: (action: ExportQueueAction) => void }) {
  const [queue, setQueue] = useState<ExportQueueDraft>(() => ({
    activeId: 1, items: scales.map((scale, index) => ({ id: index + 1, included: true, scale, suffix: '' })), nextId: scales.length + 1,
  }));
  const rows = projectExportQueue(queue.items, 'photo', 'png', 100, 100);
  return <TooltipProvider><ExportQueuePanel deepColor={false} documentId="d" error={null} limits={null} open queue={queue} rows={rows}
    onEdit={(action) => {
      onEdit(action);
      if (action.type === 'add') {
        setQueue((current) => ({ ...current, items: [...current.items, { id: current.nextId, included: true, scale: action.scale, suffix: '' }], nextId: current.nextId + 1 }));
      }
    }}
    scaleInputRef={createRef()} source={{ width: 100, height: 100, unavailableReason: '' }} /></TooltipProvider>;
}

async function pressTwiceKeepsFocus(button: HTMLButtonElement, onEdit: ReturnType<typeof vi.fn>) {
  const user = userEvent.setup();
  button.focus();
  await user.click(button);
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(button.isConnected).toBe(true);
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button);
  await user.click(button);
  await user.keyboard('{Enter}');
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(button);
}

describe('ExportQueuePanel refused add buttons keep focus', () => {
  it('quick-add 2× stays focused and inert once 2× is in the queue', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} scales={[1]} />);
    const button = screen.getByRole('button', { name: exportScaleLabel(2) }) as HTMLButtonElement;
    await pressTwiceKeepsFocus(button, onEdit);
    expect(onEdit).toHaveBeenCalledWith({ type: 'add', scale: 2 });
    expect(button.getAttribute('aria-description')).toBe(COPY.duplicateScale);
    expect(button.title).toBe(COPY.duplicateScale);
  });

  it('Add size stays focused and inert once the queue is full', async () => {
    const onEdit = vi.fn();
    const scales = Array.from({ length: MAX_EXPORT_QUEUE_ITEMS - 1 }, (_, index) => 0.25 + index * 0.25);
    render(<Harness onEdit={onEdit} scales={scales} />);
    const button = screen.getByRole('button', { name: COPY.addSize }) as HTMLButtonElement;
    await pressTwiceKeepsFocus(button, onEdit);
    expect(button.getAttribute('aria-label')).toBe(COPY.addSize + '. ' + COPY.queueFull);
  });
});
