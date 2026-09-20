// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { SeriesMemoryPanel } from './SeriesMemoryPanel';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

afterEach(cleanup);
const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: null, sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: 'b'.repeat(64), createdAt: 1 };

describe('saved project example presentation', () => {
  it('shows provenance counts and requires explicit separate use or deletion', () => {
    const onUse = vi.fn(); const onDelete = vi.fn();
    render(<SeriesMemoryPanel projectId="project" examples={[example]} projection={{ property: 'temperature', supportingSources: 2, contradictingSources: 1, exampleIds: ['example'] }} previewUrls={{ example: 'blob:preview' }} onUse={onUse} onDelete={onDelete} />);
    expect(screen.getByText(copy.support(2))).toBeTruthy();
    expect(screen.getByText(copy.contradiction(1))).toBeTruthy();
    expect(onUse).not.toHaveBeenCalled();
    const identity = copy.savedExample(1, new Date(example.createdAt).toLocaleString(), copy.recordedTemperature(0.18));
    expect(screen.getByText(identity)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.useSavedExample(identity) }));
    expect(onUse).toHaveBeenCalledExactlyOnceWith('example');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: copy.deleteSavedExample(identity) }));
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('example');
  });
  it('does not expose another project or permit using missing image bytes', () => {
    const onUse = vi.fn();
    const { rerender } = render(<SeriesMemoryPanel projectId="other" examples={[example]} projection={null} previewUrls={{ example: 'blob:preview' }} onUse={onUse} onDelete={vi.fn()} />);
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<SeriesMemoryPanel projectId="project" examples={[example]} projection={null} previewUrls={{}} onUse={onUse} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Use Saved Temperature:/ }));
    expect(onUse).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Delete Example:/ })).toBeTruthy();
  });

  it('returns focus to the next saved example when a deleted row leaves the list', async () => {
    const next = { ...example, id: 'next', createdAt: 2 };
    const onDelete = vi.fn();
    const rendered = render(<SeriesMemoryPanel projectId="project" examples={[example, next]} projection={null}
      previewUrls={{ example: 'blob:preview', next: 'blob:next' }} onUse={vi.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: /Delete Example: Example 1/ }));
    rendered.rerender(<SeriesMemoryPanel projectId="project" examples={[next]} projection={null}
      previewUrls={{ next: 'blob:next' }} onUse={vi.fn()} onDelete={onDelete} />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /Use Saved Temperature: Example 1/ })));
  });
});
