// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { existingSampleProject } from './hubSampleExisting';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubSampleProject } from './HubSampleProject';

const { requestDropProject, createSampleProductFiles, showToast } = vi.hoisted(() => ({
  requestDropProject: vi.fn(),
  createSampleProductFiles: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock('./hubDropProject', () => ({ requestDropProject }));
vi.mock('./hubSampleProducts', async original => ({ ...(await original<typeof import('./hubSampleProducts')>()), createSampleProductFiles }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ showToast, openFileList: vi.fn() }) }));

beforeEach(() => { vi.clearAllMocks(); useLibraryStore.setState({ projects: [], hubProjectId: null }); });
afterEach(cleanup);

const sampleProject = (change: Partial<LibraryProject> = {}, titles = ['Ceramic mug', 'Honey jar.jpg']) => ({
  id: 'sample', name: 'Sample products', createdAt: 1, updatedAt: 1, documents: titles.map((title, index) => ({ id: `d${index}`, title })), ...change,
}) as unknown as LibraryProject;

describe('Try a sample project', () => {
  it('opens the sample project this device already has instead of making a second one', async () => {
    useLibraryStore.setState({ projects: [sampleProject()] });
    const beforeRequest = vi.fn();
    render(<TooltipProvider><HubSampleProject beforeRequest={beforeRequest} variant="tile" /></TooltipProvider>);
    await userEvent.setup().click(screen.getByRole('button', { name: FIRST_RUN_COPY.sampleProject }));
    expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'projects', hubProjectId: 'sample' });
    expect(createSampleProductFiles).not.toHaveBeenCalled();
    expect(requestDropProject).not.toHaveBeenCalled();
    for (const hint of [FIRST_RUN_COPY.trySamplesHint, FIRST_RUN_COPY.trySamplesOpenHint]) expect(hint).toContain('drawn on this device');
  });

  it('does not take a person’s own, renamed, deleted or archived project for the sample', () => {
    expect(existingSampleProject([sampleProject()])?.id).toBe('sample');
    for (const other of [sampleProject({ name: 'Spring' }), sampleProject({ deletedAt: 2 }), sampleProject({ archivedAt: 2 }),
      sampleProject({}, []), sampleProject({}, ['Ceramic mug', 'My photo'])]) expect(existingSampleProject([other])).toBeNull();
  });

  it('shows the same words as its accessible name', () => {
    render(<TooltipProvider><HubSampleProject beforeRequest={vi.fn()} /></TooltipProvider>);
    const button = screen.getByRole('button', { name: FIRST_RUN_COPY.trySamples });
    expect(button.getAttribute('aria-label')).toBe(FIRST_RUN_COPY.trySamples);
    expect(button.textContent).toBe(FIRST_RUN_COPY.trySamples);
    expect(FIRST_RUN_COPY.trySamples).toBe('Try a Sample Project');
  });

  it('names the one sample project the same way on Start, in Projects and while busy', () => {
    expect(FIRST_RUN_COPY).toMatchObject({
      sampleRow: 'Try a sample',
      samplePhoto: 'Sample photo',
      sampleProject: 'Sample project · 6 photos',
      trySamples: 'Try a Sample Project',
      trySamplesBusy: 'Making the sample project…',
    });
  });

  it('makes a project from the drawn sample photos through the ordinary drop path', async () => {
    const files = [new File(['a'], 'Mug.jpg', { type: 'image/jpeg' }), new File(['b'], 'Jar.jpg', { type: 'image/jpeg' })];
    createSampleProductFiles.mockResolvedValue(files);
    const beforeRequest = vi.fn();
    render(<TooltipProvider><HubSampleProject beforeRequest={beforeRequest} /></TooltipProvider>);
    expect(createSampleProductFiles).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: FIRST_RUN_COPY.trySamples }));
    await waitFor(() => expect(requestDropProject).toHaveBeenCalledOnce());
    expect(beforeRequest).toHaveBeenCalledOnce();
    const request = requestDropProject.mock.calls[0][0];
    // Last first: the project shows its newest photo first, so the page opens in the tile's order.
    expect(request.files.map((file: File) => file.name)).toEqual(['Jar.jpg', 'Mug.jpg']);
    expect(request.handles).toEqual([null, null]);
    expect(request.folderName).toBe('Sample products');
  });

  it('says so and stays usable when the samples cannot be drawn', async () => {
    createSampleProductFiles.mockRejectedValue(new Error('no canvas'));
    render(<TooltipProvider><HubSampleProject beforeRequest={vi.fn()} /></TooltipProvider>);
    const button = screen.getByRole('button', { name: FIRST_RUN_COPY.trySamples });
    await userEvent.setup().click(button);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(FIRST_RUN_COPY.trySamplesFailed, 'error'));
    expect(FIRST_RUN_COPY.trySamplesFailed).toMatch(/because/i);
    expect(FIRST_RUN_COPY.trySamplesFailed).toMatch(/folder of your own/);
    expect(requestDropProject).not.toHaveBeenCalled();
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
  });
});
