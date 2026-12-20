// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectExportDeliveryKind } from '@/lib/library/batchExport';
import { ExportDepartureConfirm } from './ExportDepartureConfirm';
import { guardExportDeparture } from './exportDepartureGuard';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';

const copy = PROJECT_BATCH_EXPORT_COPY.departure;

function Page({ running, delivery, onStop, onLeave, onCancel }: { running: boolean; delivery?: ProjectExportDeliveryKind; onStop: () => void; onLeave: () => void; onCancel?: () => void }) {
  const [stopped, setStopped] = useState(false);
  return (
    <div>
      <button onClick={() => guardExportDeparture(onLeave, onCancel)} type="button">All projects</button>
      <span data-testid="state">{stopped ? 'stopped' : 'ok'}</span>
      <ExportDepartureConfirm delivery={delivery} onStop={() => { setStopped(true); onStop(); }} running={running} />
    </div>
  );
}

afterEach(cleanup);

describe('ExportDepartureConfirm', () => {
  it('asks only while an export is running, with Keep Exporting focused', async () => {
    const onLeave = vi.fn();
    render(<Page onLeave={onLeave} onStop={vi.fn()} running />);
    fireEvent.click(screen.getByText('All projects'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(copy.title);
    expect(within(dialog).getByRole('list', { name: copy.title }).textContent).toContain('Photos already exported');
    expect(onLeave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: copy.keep }));
  });

  it('leaves at once with no question when nothing is running', () => {
    const onLeave = vi.fn();
    const onStop = vi.fn();
    render(<Page onLeave={onLeave} onStop={onStop} running={false} />);
    fireEvent.click(screen.getByText('All projects'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('Keep Exporting closes the question, stops nothing, does not leave, and notifies onCancel', async () => {
    const onLeave = vi.fn();
    const onStop = vi.fn();
    const onCancel = vi.fn();
    render(<Page onCancel={onCancel} onLeave={onLeave} onStop={onStop} running />);
    fireEvent.click(screen.getByText('All projects'));
    fireEvent.click(await screen.findByRole('button', { name: copy.keep }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Stop and Leave cancels once, leaves once, and does not notify onCancel', async () => {
    const order: string[] = [];
    const onCancel = vi.fn();
    render(<Page onCancel={onCancel} onLeave={() => order.push('leave')} onStop={() => order.push('stop')} running />);
    fireEvent.click(screen.getByText('All projects'));
    fireEvent.click(await screen.findByRole('button', { name: copy.stop }));
    expect(order).toEqual(['stop', 'leave']);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('drops the question without leaving when the export settles while it is open', async () => {
    const onLeave = vi.fn();
    const onStop = vi.fn();
    const view = render(<Page onLeave={onLeave} onStop={onStop} running />);
    fireEvent.click(screen.getByText('All projects'));
    await screen.findByRole('alertdialog');
    await act(async () => { view.rerender(<Page onLeave={onLeave} onStop={onStop} running={false} />); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('All projects'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('warns that no ZIP file is saved when leaving a running ZIP export', async () => {
    render(<Page delivery="zip" onLeave={vi.fn()} onStop={vi.fn()} running />);
    fireEvent.click(screen.getByText('All projects'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(copy.zipBody);
    const facts = within(dialog).getByRole('list', { name: copy.title }).textContent ?? '';
    expect(facts).toContain('The ZIP is discarded');
    expect(facts).toContain('Photos saved');
    expect(facts).toContain('None');
    expect(facts).not.toContain('Kept');
  });

  it('registers a beforeunload warning while running and removes it once settled', () => {
    const view = render(<Page delivery="zip" onLeave={vi.fn()} onStop={vi.fn()} running />);
    const whileRunning = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(whileRunning);
    expect(whileRunning.defaultPrevented).toBe(true);

    view.rerender(<Page delivery="zip" onLeave={vi.fn()} onStop={vi.fn()} running={false} />);
    const afterSettled = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterSettled);
    expect(afterSettled.defaultPrevented).toBe(false);
  });

  it('lets the unload go once the desktop quit sheet was answered, and refuses again if that quit is withdrawn', () => {
    render(<Page delivery="folder" onLeave={vi.fn()} onStop={vi.fn()} running />);
    window.dispatchEvent(new Event('gimpshop-desktop-quit-answered'));
    const answered = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(answered);
    expect(answered.defaultPrevented).toBe(false);

    window.dispatchEvent(new Event('gimpshop-desktop-quit-withdrawn'));
    const withdrawn = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(withdrawn);
    expect(withdrawn.defaultPrevented).toBe(true);
  });

  it('disarms beforeunload on unmount while running and re-arms cleanly across running cycles', () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    const view = render(<Page delivery="folder" onLeave={vi.fn()} onStop={vi.fn()} running />);
    expect(fireBeforeUnload()).toBe(true);

    view.rerender(<Page delivery="folder" onLeave={vi.fn()} onStop={vi.fn()} running={false} />);
    expect(fireBeforeUnload()).toBe(false);

    view.rerender(<Page delivery="folder" onLeave={vi.fn()} onStop={vi.fn()} running />);
    expect(fireBeforeUnload()).toBe(true);

    view.unmount();
    expect(fireBeforeUnload()).toBe(false);
  });
});
