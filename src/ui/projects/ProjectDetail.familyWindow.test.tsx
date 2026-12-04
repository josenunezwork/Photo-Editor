// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/library/projectPhotoNames', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/projectPhotoNames')>();
  return {
    ...actual,
    renameProjectPhotos: vi.fn(async (request, undo = false) => {
      const current = useLibraryStore.getState().projects.find(entry => entry.id === request.projectId);
      if (!current) return { status: 'missing' as const };
      const updated = actual.renamedProject(current, request, undo);
      return updated ? { status: 'changed' as const, project: updated } : { status: 'unchanged' as const, project: current };
    }),
  };
});

const controls = vi.hoisted(() => ({
  gate: null as Promise<void> | null,
  flatReveal: vi.fn(),
}));
vi.mock('./ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => null }));
vi.mock('./families-lazy/projectFamilyScan', () => ({
  cachedProductShape: () => null,
  scanProjectFamilyShapes: vi.fn(async () => new Map()),
}));
vi.mock('./families-lazy/ProjectProductFamiliesGrid', async importOriginal => {
  const actual = await importOriginal<typeof import('./families-lazy/ProjectProductFamiliesGrid')>();
  return { ...actual, ProjectProductFamiliesGrid: (props: import('./families-lazy/ProjectProductFamiliesGrid').ProjectProductFamiliesGridProps) => {
    if (controls.gate) throw controls.gate;
    return <actual.ProjectProductFamiliesGrid {...props} />;
  } };
});
vi.mock('./useProjectGridInteraction', async importOriginal => {
  const actual = await importOriginal<typeof import('./useProjectGridInteraction')>();
  return { ...actual, useProjectGridInteraction: (...args: Parameters<typeof actual.useProjectGridInteraction>) => {
    const grid = actual.useProjectGridInteraction(...args);
    return { ...grid, revealPhoto: (...revealArgs: Parameters<typeof grid.revealPhoto>) => {
      controls.flatReveal(...revealArgs);
      return grid.revealPhoto(...revealArgs);
    } };
  } };
});

import { ProjectDetail } from './ProjectDetail';
import { writeProjectGridView } from './projectGridViewState';
import * as geometry from './families-lazy/productFamilyWindow';

const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`);
const pane = () => document.querySelector<HTMLElement>('[data-project-detail]')!;

beforeEach(() => {
  localStorage.clear();
  controls.gate = null;
  controls.flatReveal.mockClear();
  useEditorStore.setState({ hubOpen: true });
  useProjectTriageStore.setState({ view: null });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const body = this.hasAttribute('data-product-family-body');
    const top = body ? 400 - (this.closest<HTMLElement>('[data-project-detail]')?.scrollTop ?? 0) : 0;
    const height = this.hasAttribute('data-product-family-tile') ? 184 : this.hasAttribute('data-project-detail') ? 720 : 0;
    return { x: 0, y: top, top, bottom: top + height, left: 0, right: 1024, width: 1024, height, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(720);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1024);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function photos(prefix = 'ref'): LibraryDocumentRef[] {
  return Array.from({ length: 1000 }, (_, index) => ({
    id: `${prefix}-${index}`, title: `Product ${index}`, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, addedAt: 1000 - index, source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
    productFamily: { kind: 'family', id: 'all', label: 'All products' },
  }));
}
function LiveProjectDetail() {
  const project = useLibraryStore(state => state.projects[0]!);
  return <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={project} />;
}
function mount() {
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos() };
  writeProjectGridView(project.id, { groupByProduct: true, expanded: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    hubSearchHitRefId: null, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><LiveProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return project;
}
async function ready() { await waitFor(() => expect(target('ref-0')).not.toBeNull()); }
async function hit(id: string) {
  await act(async () => { useLibraryStore.setState({ hubSearchHitRefId: id }); });
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
}

describe('grouped ProjectDetail search window', () => {
  it('h1 reveals and focuses an offscreen hit without the flat reveal path', async () => {
    const reveals = vi.spyOn(geometry, 'productFamilyRevealOffset');
    mount(); await ready();
    expect(target('ref-999')).toBeNull();
    await hit('ref-999');
    expect(target('ref-999')).not.toBeNull();
    expect(document.activeElement).toBe(target('ref-999'));
    expect(controls.flatReveal).not.toHaveBeenCalled();
    expect(reveals).toHaveBeenCalledTimes(1);
    console.info('FAMWINDOW_STORE_REVEALS', reveals.mock.calls.length);
  });

  it.each(['Product 0', 'no such photo'])('h2 clears title filter %s before revealing the hit', async filter => {
    mount(); await ready();
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: filter } });
    expect(target('ref-999')).toBeNull();
    if (filter === 'no such photo') expect(document.querySelector('[data-project-families-grid]')).toBeNull();
    await hit('ref-999');
    await waitFor(() => expect(document.activeElement).toBe(target('ref-999')));
    expect(target('ref-999')).not.toBeNull();
    expect((document.querySelector('[data-project-photo-title]') as HTMLInputElement).value).toBe('');
    expect(controls.flatReveal).not.toHaveBeenCalled();
  });

  it('h3 reveals exactly once after a late lazy mount', async () => {
    let release = null as (() => void) | null;
    controls.gate = new Promise(resolve => { release = resolve; });
    const reveals = vi.spyOn(geometry, 'productFamilyRevealOffset');
    mount();
    await hit('ref-999');
    expect(target('ref-999')).toBeNull();
    await act(async () => { controls.gate = null; release!(); });
    await waitFor(() => expect(target('ref-999')).not.toBeNull());
    expect(document.activeElement).toBe(target('ref-999'));
    expect(reveals).toHaveBeenCalledTimes(1);
    expect(controls.flatReveal).not.toHaveBeenCalled();
  });

  it.each(['removed', 'other-project-photo'])('h4 ignores non-member %s without a reveal or throw', async id => {
    const reveals = vi.spyOn(geometry, 'productFamilyRevealOffset');
    mount(); await ready();
    const before = pane().scrollTop;
    await hit(id);
    expect(pane().scrollTop).toBe(before);
    expect(reveals).not.toHaveBeenCalled();
    expect(controls.flatReveal).not.toHaveBeenCalled();
  });

  it('h5 drops a pending old-project hit on project switch', async () => {
    let release = null as (() => void) | null;
    controls.gate = new Promise(resolve => { release = resolve; });
    const reveals = vi.spyOn(geometry, 'productFamilyRevealOffset');
    const project = mount();
    await hit('ref-999');
    writeProjectGridView('other', { groupByProduct: true, expanded: true });
    await act(async () => {
      useLibraryStore.setState({ projects: [{ ...project, id: 'other', documents: photos('other') }], hubProjectId: 'other' });
      controls.gate = null; release!();
    });
    await waitFor(() => expect(target('other-0')).not.toBeNull());
    expect(target('ref-999')).toBeNull();
    expect(reveals).not.toHaveBeenCalled();
    expect(controls.flatReveal).not.toHaveBeenCalled();
  });
});
