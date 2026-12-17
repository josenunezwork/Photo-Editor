// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/ui/projects/SyncControls', () => ({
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
vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => null }));
// ProjectDetail lazy-loads the look proposal, which needs the automation coordinator this harness does not mount.
// Whether that import resolves inside a test depended on runner speed (red on Linux CI only), so render it as nothing.
vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ui/projects/catalogue-flow/CatalogueLookProposal')>()), CatalogueLookProposal: () => null,
}));
vi.mock('@/ui/projects/families-lazy/projectFamilyScan', () => ({
  cachedProductShape: () => null,
  scanProjectFamilyShapes: vi.fn(async () => new Map()),
}));
vi.mock('@/ui/projects/families-lazy/ProjectProductFamiliesGrid', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/families-lazy/ProjectProductFamiliesGrid')>();
  return { ...actual, ProjectProductFamiliesGrid: (props: import('@/ui/projects/families-lazy/ProjectProductFamiliesGrid').ProjectProductFamiliesGridProps) => {
    if (controls.gate) throw controls.gate;
    return <actual.ProjectProductFamiliesGrid {...props} />;
  } };
});
vi.mock('@/ui/projects/useProjectGridInteraction', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/useProjectGridInteraction')>();
  return { ...actual, useProjectGridInteraction: (...args: Parameters<typeof actual.useProjectGridInteraction>) => {
    const grid = actual.useProjectGridInteraction(...args);
    return { ...grid, revealPhoto: (...revealArgs: Parameters<typeof grid.revealPhoto>) => {
      controls.flatReveal(...revealArgs);
      return grid.revealPhoto(...revealArgs);
    } };
  } };
});

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { ProjectHub } from './ProjectHub';
import { resetHubModuleState } from './hubTestIsolation';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

import { ProjectDetail } from '@/ui/projects/ProjectDetail';
import { writeProjectGridView } from '@/ui/projects/projectGridViewState';
import * as geometry from '@/ui/projects/families-lazy/productFamilyWindow';

const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`);

beforeEach(() => {
  resetHubModuleState();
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
function mount(grouped = true) {
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos() };
  writeProjectGridView(project.id, { groupByProduct: grouped, expanded: true });
  useLibraryStore.setState({ hydrated: true, projects: [project], hubSection: 'projects', hubProjectId: project.id,
    hubSearchHitRefId: null, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><ProjectHub
    projectsSlot={<LiveProjectDetail />} continueTabs={[]} onActivateTab={async () => false} hasLiveDocument={false}
    newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
    pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')}
    sampleTourItems={[]} quickCanvasRequest={{ width: 100, height: 100, dpi: 72, fill: 'transparent' }}
    onOpenNewDocumentSetup={() => undefined} onOpenFilePicker={() => undefined} onImportFolder={() => undefined}
    onPasteImage={() => undefined} onCreateSample={() => undefined} onCreateNewDocument={() => undefined}
    onOpenSampleTour={() => undefined} recentPreview={[]} recentAssets={{}} onOpenRecent={() => undefined}
  /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return project;
}
async function ready() { await waitFor(() => expect(target('ref-0')).not.toBeNull()); }
async function activate(query: string, mouse = false) {
  const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
  search.focus();
  fireEvent.change(search, { target: { value: query } });
  if (mouse) fireEvent.mouseDown(screen.getByRole('option'), { button: 0 });
  else fireEvent.keyDown(search, { key: 'Enter' });
  // Drain both Hub handoff frames, not just the grid's earlier layout effect.
  for (let frame = 0; frame < 3; frame += 1) {
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  }
}

describe('Hub search family focus handoff', () => {
  it.each([false, true])('keeps the offscreen photo focused after actual Hub activation (mouse %s)', async mouse => {
    const reveals = vi.spyOn(geometry, 'productFamilyRevealOffset');
    const closest = vi.spyOn(Element.prototype, 'closest');
    mount(); await ready();
    expect(target('ref-999')).toBeNull();
    await activate('Product 999', mouse);
    expect(useLibraryStore.getState().hubSearchHitRefId).toBe('ref-999');
    expect(target('ref-999')).not.toBeNull();
    expect(document.activeElement).toBe(target('ref-999'));
    expect(reveals).toHaveBeenCalledTimes(1);
    expect(controls.flatReveal).not.toHaveBeenCalled();
    const handoffs = closest.mock.calls.filter((args, index) => args[0] === '[data-project-families-grid]'
      && closest.mock.contexts[index] === target('ref-999')).length;
    expect(handoffs).toBe(1);
    console.info('FAMWINDOW_HUB_REVEALS', reveals.mock.calls.length, 'FAMWINDOW_HUB_FOCUS_HANDOFFS', handoffs);
  });

  it.each(['Product 0', 'no such photo'])('keeps focus after clearing filter %s', async filter => {
    mount(); await ready();
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: filter } });
    await activate('Product 999');
    expect(document.activeElement).toBe(target('ref-999'));
    expect((document.querySelector('[data-project-photo-title]') as HTMLInputElement).value).toBe('');
  });

  it('retains the Back handoff for a project search result', async () => {
    mount(); await ready();
    await activate('Catalogue');
    expect(document.activeElement).toBe(document.querySelector('[data-project-detail-back]'));
    expect(useLibraryStore.getState().hubSearchHitRefId).toBeNull();
  });

  it('retains the existing flat-mode Back handoff', async () => {
    mount(false); await ready();
    await activate('Product 0');
    expect(document.activeElement).toBe(document.querySelector('[data-project-detail-back]'));
    expect(useLibraryStore.getState().hubSearchHitRefId).toBe('ref-0');
  });

  it('lets a late grouped mount reveal the hit after the Hub handoff', async () => {
    let release = null as (() => void) | null;
    controls.gate = new Promise(resolve => { release = resolve; });
    mount();
    await activate('Product 999');
    expect(target('ref-999')).toBeNull();
    await act(async () => { controls.gate = null; release!(); });
    await waitFor(() => expect(target('ref-999')).not.toBeNull());
    expect(document.activeElement).toBe(target('ref-999'));
  });
});
