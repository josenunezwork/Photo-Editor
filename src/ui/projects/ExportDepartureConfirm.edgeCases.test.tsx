// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportDepartureConfirm } from './ExportDepartureConfirm';
import { guardExportDeparture } from './exportDepartureGuard';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ExportDepartureConfirm edge cases (racing departures and unmount)', () => {
  // DEFECT D9a: When a second guardExportDeparture(proceed2, onCancel2) call arrives while an
  // earlier confirmation dialog is already open (pendingRef.current !== null),
  // ExportDepartureConfirm.tsx:55-57 overwrites pendingRef.current without calling the displaced
  // first caller's onCancel1. For example, if the user clicked Reload on the app-update toast
  // (whose onCancel re-offers the update toast) and another guarded departure triggers before
  // they answer, the first onCancel is permanently lost.
  it.fails('calls the first caller onCancel when a second departure request replaces a pending confirmation', async () => {
    const onProceed1 = vi.fn();
    const onCancel1 = vi.fn();
    const onProceed2 = vi.fn();
    const onCancel2 = vi.fn();

    render(<ExportDepartureConfirm onStop={vi.fn()} running />);

    act(() => {
      guardExportDeparture(onProceed1, onCancel1);
    });
    await screen.findByRole('alertdialog');

    // A second guarded departure triggers while the first confirmation is still open.
    act(() => {
      guardExportDeparture(onProceed2, onCancel2);
    });

    // The displaced first caller must be notified via onCancel so it can restore its UI (e.g. update toast).
    expect(onCancel1).toHaveBeenCalledTimes(1);
    expect(onProceed1).not.toHaveBeenCalled();
    expect(onCancel2).not.toHaveBeenCalled();
  });

  // DEFECT D9b: When ExportDepartureConfirm unmounts while a departure confirmation is still
  // pending (pendingRef.current !== null), its useEffect cleanup unregisters the guard and
  // removes listeners without invoking pendingRef.current.onCancel?.(). Any caller waiting on
  // proceed/onCancel (such as ServiceWorkerUpdateBanner re-offering the update toast) is left
  // stranded.
  it.fails('invokes pending onCancel when ExportDepartureConfirm unmounts while a confirmation is open', async () => {
    const onProceed = vi.fn();
    const onCancel = vi.fn();

    const view = render(<ExportDepartureConfirm onStop={vi.fn()} running />);

    act(() => {
      guardExportDeparture(onProceed, onCancel);
    });
    await screen.findByRole('alertdialog');

    view.unmount();

    expect(onProceed).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('notifies onCancel when the export finishes on its own while the confirmation dialog is open', async () => {
    const onProceed = vi.fn();
    const onCancel = vi.fn();
    const onStop = vi.fn();

    const view = render(<ExportDepartureConfirm onStop={onStop} running />);

    act(() => {
      guardExportDeparture(onProceed, onCancel);
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(PROJECT_BATCH_EXPORT_COPY.departure.title);

    await act(async () => {
      view.rerender(<ExportDepartureConfirm onStop={onStop} running={false} />);
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onProceed).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
