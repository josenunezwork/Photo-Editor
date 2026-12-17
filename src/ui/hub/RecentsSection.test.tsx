// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';
import { RecentsSection } from './RecentsSection';
import { RECENTS_SECTION_COPY as COPY } from './recentsSectionCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
});

it('shows the action for each recent file before the user hovers or opens it', () => {
  const source = { id: 'source', name: 'Shop.jpg', kind: 'image', timestamp: 1 } as const;
  const download = { id: 'download', name: 'Shop.gimpshop', kind: 'project', timestamp: 2 } as const;
  const onOpenRecent = vi.fn();
  render(<TooltipProvider><RecentsSection recentPreview={[download, source]}
    recentAssets={{ source: { id: 'source', handle: { name: source.name } as FileSystemFileHandle, updatedAt: 1 } }}
    onOpenRecent={onOpenRecent} onOpenFilePicker={vi.fn()} /></TooltipProvider>);

  const choose = screen.getByRole('button', { name: 'Choose Shop.gimpshop again' });
  const reopen = screen.getByRole('button', { name: COPY.reopenLabel(source.name) });
  expect(within(choose).getByText('Choose file again')).toBeTruthy();
  expect(within(reopen).getByText(COPY.reopenAction)).toBeTruthy();
  expect(screen.getByText('If a file needs to be chosen again, find it in the file picker.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Pick / })).toBeNull();
  expect(screen.queryByText(/Pick |picked again/)).toBeNull();
  fireEvent.click(choose);
  fireEvent.click(reopen);
  expect(onOpenRecent.mock.calls).toEqual([[download], [source]]);
});

it('says open rather than pick in the unavailable-folder tooltip copy', () => {
  expect(PROJECTS_SECTION_COPY.importFolderUnavailable).toBe(
    'This browser can’t open a folder. Create a project and choose Add Photos to import files.',
  );
  expect(PROJECTS_SECTION_COPY.importFolderUnavailable).not.toMatch(/\bpick\b/i);
});

it('uses the shared empty state with one primary that opens the photo picker', () => {
  const onOpenFilePicker = vi.fn();
  const { container } = render(<TooltipProvider><RecentsSection recentPreview={[]} recentAssets={{}}
    onOpenRecent={vi.fn()} onOpenFilePicker={onOpenFilePicker} /></TooltipProvider>);
  expect(screen.getByRole('heading', { name: COPY.emptyTitle })).toBeTruthy();
  expect(container.querySelector('[data-recents-empty] :not(button).border')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.startAction }));
  expect(onOpenFilePicker).toHaveBeenCalledTimes(1);
});

it('drops the file-picker hint and labels saved project files Open on desktop', () => {
  installPlatformHost(desktopHost);
  const source = { id: 'source', name: 'Shop.jpg', kind: 'image', timestamp: 1 } as const;
  const savedProject = { id: 'saved', name: 'Shop.gimpshop', kind: 'project', timestamp: 2 } as const;
  const onOpenRecent = vi.fn();
  render(<TooltipProvider><RecentsSection recentPreview={[savedProject, source]}
    recentAssets={{ source: { id: 'source', handle: { name: source.name } as FileSystemFileHandle, updatedAt: 1 } }}
    onOpenRecent={onOpenRecent} onOpenFilePicker={vi.fn()} /></TooltipProvider>);

  const open = screen.getByRole('button', { name: 'Open Shop.gimpshop' });
  const reopen = screen.getByRole('button', { name: COPY.reopenLabel(source.name) });
  expect(within(open).getByText('Open')).toBeTruthy();
  expect(within(reopen).getByText(COPY.reopenAction)).toBeTruthy();
  expect(screen.queryByText(/file picker/i)).toBeNull();
  expect(screen.queryByText(/Choose file again|Pick file again/)).toBeNull();
  const heading = screen.getByText(COPY.activityHeading);
  expect(heading.parentElement?.children).toHaveLength(1);
  fireEvent.click(open);
  fireEvent.click(reopen);
  expect(onOpenRecent.mock.calls).toEqual([[savedProject], [source]]);
});
