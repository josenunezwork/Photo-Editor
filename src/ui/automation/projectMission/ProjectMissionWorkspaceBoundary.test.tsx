// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ProjectMissionLoadBoundary } from './ProjectMissionWorkspaceBoundary';

function Thrower({ error }: { readonly error: Error | null }) {
  if (error) throw error;
  return <p>Local mission matcher loaded.</p>;
}

describe('ProjectMissionLoadBoundary', () => {
  it('contains a first-use module failure, preserves the parent, and supports retry or back', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const onRetry = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = render(<>
      <p>AI Treatment remains available.</p>
      <ProjectMissionLoadBoundary onBack={onBack} onRetry={onRetry} retryKey={0}>
        <Thrower error={new TypeError('Failed to fetch dynamically imported module')} />
      </ProjectMissionLoadBoundary>
    </>);
    expect(screen.getByText('AI Treatment remains available.')).not.toBeNull();
    expect(screen.getByRole('status').textContent).toContain('No match set was frozen, no provider was contacted, and no document or job was changed.');
    const retry = screen.getByRole('button', { name: 'Try Batch Treatment Again' });
    expect(document.activeElement).toBe(retry);
    await user.click(retry);
    await user.click(screen.getByRole('button', { name: 'Back to AI Treatment' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onBack).toHaveBeenCalledOnce();
    view.rerender(<ProjectMissionLoadBoundary onBack={onBack} onRetry={onRetry} retryKey={1}><Thrower error={null} /></ProjectMissionLoadBoundary>);
    expect(screen.getByText('Local mission matcher loaded.')).not.toBeNull();
    consoleError.mockRestore();
  });

  it('rethrows an ordinary render fault to the application boundary', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<ProjectMissionLoadBoundary onBack={vi.fn()} onRetry={vi.fn()} retryKey={0}><Thrower error={new Error('ordinary mission defect')} /></ProjectMissionLoadBoundary>)).toThrow('ordinary mission defect');
    consoleError.mockRestore();
  });
});
