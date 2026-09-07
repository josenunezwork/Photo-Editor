// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectContextReturnCard, type ProjectContextReturnCardProps } from './ProjectContextReturnCard';
import { contextManifestFixture } from './contextUiFixtures';
import { CONTEXT_COPY as COPY } from './contextCopy';

afterEach(cleanup);
function props(): ProjectContextReturnCardProps {
  return { projectName: 'Evening Portraits', objective: 'Natural skin', manifest: contextManifestFixture(), savedContext: null,
    availability: { enabled: true }, activeAssignment: false, onPreview: vi.fn(), onEditContext: vi.fn(), onStartFresh: vi.fn(),
    onReturnToActive: vi.fn(), onQueue: vi.fn() };
}
describe('return to saved project context', () => {
  it('opens inert and previews only after an explicit action with the exact manifest', () => {
    const input = props();
    render(<ProjectContextReturnCard {...input} />);
    expect(input.onPreview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.preview }));
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(input.manifest);
    expect(input.onStartFresh).not.toHaveBeenCalled();
  });
  it('preserves another active assignment and offers explicit return or queue', () => {
    const input = props();
    render(<ProjectContextReturnCard {...input} activeAssignment />);
    expect(screen.queryByRole('button', { name: COPY.preview })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.fresh })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.returnActive }));
    fireEvent.click(screen.getByRole('button', { name: COPY.queue }));
    expect(input.onReturnToActive).toHaveBeenCalledOnce();
    expect(input.onQueue).toHaveBeenCalledExactlyOnceWith(input.manifest);
    expect(input.onPreview).not.toHaveBeenCalled();
  });
  it('refuses unavailable references without replacing them with another saved example', () => {
    const input = props();
    render(<ProjectContextReturnCard {...input} manifest={null} />);
    expect(screen.getByText(COPY.unavailable)).not.toBeNull();
    expect((screen.getByRole('button', { name: COPY.preview }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.fresh }));
    expect(input.onStartFresh).toHaveBeenCalledOnce();
    expect(input.onPreview).not.toHaveBeenCalled();
  });
});
