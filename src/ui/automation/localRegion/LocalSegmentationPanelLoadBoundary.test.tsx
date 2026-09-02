// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LocalSegmentationPanelLoadBoundary } from './LocalRegionCleanupWorkspace';

function Thrower({ error }: { readonly error: Error | null }) {
  if (error) throw error;
  return <p>Local segmentation panel loaded.</p>;
}

describe('LocalSegmentationPanelLoadBoundary', () => {
  it('contains a rejected first-use import, preserves manual regions, and remints on retry', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const rejectedImport = new TypeError('Failed to fetch dynamically imported module');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = render(
      <>
        <p>Manual rectangle regions remain available.</p>
        <LocalSegmentationPanelLoadBoundary onRetry={retry} retryKey={0}>
          <Thrower error={rejectedImport} />
        </LocalSegmentationPanelLoadBoundary>
      </>,
    );

    expect(screen.getByText('Manual rectangle regions remain available.')).not.toBeNull();
    expect(screen.getByRole('status').textContent).toContain('No segmentation candidate was generated; no pixels were changed or left this device.');
    await user.click(screen.getByRole('button', { name: 'Try Local Segmentation Again' }));
    expect(retry).toHaveBeenCalledTimes(1);

    view.rerender(
      <>
        <p>Manual rectangle regions remain available.</p>
        <LocalSegmentationPanelLoadBoundary onRetry={retry} retryKey={1}>
          <Thrower error={null} />
        </LocalSegmentationPanelLoadBoundary>
      </>,
    );
    expect(screen.getByText('Manual rectangle regions remain available.')).not.toBeNull();
    expect(screen.getByText('Local segmentation panel loaded.')).not.toBeNull();
    consoleError.mockRestore();
  });

  it('rethrows ordinary render defects rather than mislabeling them as loading failures', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(
      <LocalSegmentationPanelLoadBoundary onRetry={vi.fn()} retryKey={0}>
        <Thrower error={new Error('ordinary component fault')} />
      </LocalSegmentationPanelLoadBoundary>,
    )).toThrow('ordinary component fault');
    consoleError.mockRestore();
  });
});
