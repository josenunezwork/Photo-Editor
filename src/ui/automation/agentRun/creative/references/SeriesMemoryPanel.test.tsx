// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    fireEvent.click(screen.getByRole('button', { name: copy.useExample }));
    expect(onUse).toHaveBeenCalledExactlyOnceWith('example');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: copy.deleteExample }));
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('example');
  });
  it('does not expose another project or permit using missing image bytes', () => {
    const onUse = vi.fn();
    const { rerender } = render(<SeriesMemoryPanel projectId="other" examples={[example]} projection={null} previewUrls={{ example: 'blob:preview' }} onUse={onUse} onDelete={vi.fn()} />);
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<SeriesMemoryPanel projectId="project" examples={[example]} projection={null} previewUrls={{}} onUse={onUse} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: copy.useExample }));
    expect(onUse).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: copy.deleteExample })).toBeTruthy();
  });
});
