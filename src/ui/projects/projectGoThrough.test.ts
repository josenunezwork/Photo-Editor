import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import {
  clearProjectGoThrough,
  goThroughProjectShopReady,
  isInProjectGoThrough,
  rememberProjectGoThrough,
} from './projectGoThrough';
import { nextProjectPhoto } from '@/ui/automation/agentRun/creative/partner/host/nextProjectPhoto';
import { finishPhotoInProjectGoThrough, stepProjectGoThrough } from '@/ui/automation/agentRun/creative/partner/host/projectGoThroughSteps';
import { rememberProjectShownOrder } from './projectShownOrder';

const shopReadyMock = vi.hoisted(() => ({ requestShopReady: vi.fn() }));
vi.mock('@/lib/shell/shopReadyState', () => ({ requestShopReady: shopReadyMock.requestShopReady }));

function ref(id: string, addedAt: number): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt,
    revisionAtAdd: 0,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
  };
}

function makeProject(id = 'p1', createdAt = 100): LibraryProject {
  return {
    id,
    name: 'Shop',
    createdAt,
    updatedAt: createdAt,
    documents: [ref('a', 5), ref('b', 4), ref('c', 3), ref('d', 2), ref('e', 1)],
  };
}

afterEach(() => {
  clearProjectGoThrough();
  clearProjectDocumentLinks();
  shopReadyMock.requestShopReady.mockClear();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ document: null, dirty: false, hubOpen: false });
});

describe('the left-over photos a person goes through', () => {
  it('follows the shown order without a go-through list, and prefers the go-through list over shown order when active', () => {
    const project = makeProject();
    rememberProjectShownOrder(project, project.documents);
    expect(nextProjectPhoto(project, 'a')?.id).toBe('b');

    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!, project.documents[4]!]);
    // The project page rewrites shown order whenever a photo is opened; the go-through list must stay intact.
    rememberProjectShownOrder(project, project.documents);
    expect(nextProjectPhoto(project, 'a')?.id).toBe('c');
    expect(nextProjectPhoto(project, 'c')?.id).toBe('e');
    // The last photo of the list has no next photo rather than jumping into finished grid photos.
    expect(nextProjectPhoto(project, 'e')).toBeNull();
  });

  it('keeps unsaved open photos ahead of the go-through list', () => {
    const project = makeProject();
    rememberProjectShownOrder(project, project.documents);
    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!, project.documents[4]!]);

    const openDoc = createBlankDocument(1000, 1000, 'b');
    rememberProjectDocumentLink(openDoc.id, projectDocumentLink(project.id, project.documents[1]!, openDoc.revision, project.createdAt));
    useDocumentTabsStore.setState({
      activeTabId: 'tab-other',
      tabs: [{ ...createEmptyDocumentTab('tab-b'), kind: 'document', dirty: true, session: { document: openDoc } as never }],
    });

    expect(nextProjectPhoto(project, 'a')?.id).toBe('b');
  });

  it('ends on its last photo, on a new run, and when opening a photo outside the list', () => {
    const project = makeProject();
    rememberProjectShownOrder(project, project.documents);

    // Ends when saving the last photo.
    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!]);
    stepProjectGoThrough(project, 'a', 'c').settle(true);
    expect(isInProjectGoThrough(project, 'a')).toBe(false);
    expect(isInProjectGoThrough(project, 'c')).toBe(true);
    expect(nextProjectPhoto(project, 'c')).toBeNull();
    finishPhotoInProjectGoThrough(project, 'c');
    expect(isInProjectGoThrough(project, 'c')).toBe(false);
    expect(nextProjectPhoto(project, 'c')?.id).toBe('d');

    // Ends when opening a photo outside the list.
    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!]);
    const outside = createBlankDocument(1000, 1000, 'b');
    useEditorStore.setState({ document: outside, hubOpen: false });
    rememberProjectDocumentLink(outside.id, projectDocumentLink(project.id, project.documents[1]!, outside.revision, project.createdAt));
    expect(isInProjectGoThrough(project, 'a')).toBe(false);
    expect(nextProjectPhoto(project, 'a')?.id).toBe('b');

    // Ends on a new run.
    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!]);
    clearProjectGoThrough();
    expect(isInProjectGoThrough(project, 'a')).toBe(false);
  });

  it('requests Make Shop-Ready only when goThroughProjectShopReady succeeds, and clears the list if opening fails', async () => {
    const project = makeProject();
    const list = [project.documents[0]!, project.documents[2]!];

    const failed = await goThroughProjectShopReady(project, list[0]!, list, async () => false);
    expect(failed).toBe(false);
    expect(shopReadyMock.requestShopReady).not.toHaveBeenCalled();
    expect(isInProjectGoThrough(project, 'a')).toBe(false);

    const opened = await goThroughProjectShopReady(project, list[0]!, list, async () => true);
    expect(opened).toBe(true);
    expect(shopReadyMock.requestShopReady).toHaveBeenCalledTimes(1);
    expect(isInProjectGoThrough(project, 'a')).toBe(true);
  });

  it('keeps the go-through list while a tab transition opens the next photo before linking it', () => {
    vi.useFakeTimers();
    try {
      const project = makeProject();
      rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!]);
      const nextDoc = createBlankDocument(1000, 1000, 'c');

      useDocumentTabsStore.setState({ transitioning: true });
      useEditorStore.setState({ document: nextDoc, hubOpen: false });
      vi.runAllTimers();
      expect(isInProjectGoThrough(project, 'c')).toBe(true);

      rememberProjectDocumentLink(nextDoc.id, projectDocumentLink(project.id, project.documents[2]!, nextDoc.revision, project.createdAt));
      useDocumentTabsStore.setState({ transitioning: false });
      vi.runAllTimers();
      expect(isInProjectGoThrough(project, 'c')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not auto-run Make Shop-Ready over an already-open unsaved photo and keeps the list during Hub open', async () => {
    const project = makeProject();
    const openDoc = createBlankDocument(1000, 1000, 'a');
    const priorDoc = createBlankDocument(1000, 1000, 'b');
    useEditorStore.setState({ document: priorDoc, dirty: false, hubOpen: true });
    rememberProjectDocumentLink(priorDoc.id, projectDocumentLink(project.id, project.documents[1]!, priorDoc.revision, project.createdAt));
    rememberProjectDocumentLink(openDoc.id, projectDocumentLink(project.id, project.documents[0]!, openDoc.revision, project.createdAt));
    useDocumentTabsStore.setState({
      activeTabId: 'tab-b',
      tabs: [
        { ...createEmptyDocumentTab('tab-b'), kind: 'document', dirty: false, session: { document: priorDoc } as never },
        { ...createEmptyDocumentTab('tab-a'), kind: 'document', dirty: true, session: { document: openDoc } as never },
      ],
    });

    const list = [project.documents[0]!, project.documents[2]!];
    const opened = await goThroughProjectShopReady(project, list[0]!, list, async () => {
      // A link update while Hub is still open (with an unrelated prior document in editorStore) must not clear goThrough.
      rememberProjectDocumentLink(priorDoc.id, projectDocumentLink(project.id, project.documents[1]!, priorDoc.revision, project.createdAt));
      useEditorStore.setState({ document: openDoc, dirty: true, hubOpen: false });
      useDocumentTabsStore.setState({ activeTabId: 'tab-a' });
      return true;
    });
    expect(opened).toBe(true);
    expect(isInProjectGoThrough(project, 'a')).toBe(true);
    expect(shopReadyMock.requestShopReady).not.toHaveBeenCalled();
  });

  it('preserves go-through across an unsaved same-project detour and reverts if stepping fails', () => {
    const project = makeProject();
    rememberProjectShownOrder(project, project.documents);
    rememberProjectGoThrough(project, [project.documents[0]!, project.documents[2]!, project.documents[4]!]);

    const detourDoc = createBlankDocument(1000, 1000, 'b');
    rememberProjectDocumentLink(detourDoc.id, projectDocumentLink(project.id, project.documents[1]!, detourDoc.revision, project.createdAt));

    // Failed step restores the full go-through list.
    const failedStep = stepProjectGoThrough(project, 'a', 'b');
    expect(failedStep.inGoThrough).toBe(false);
    failedStep.settle(false);
    expect(isInProjectGoThrough(project, 'a')).toBe(true);

    // Successful detour to unsaved open 'b' keeps ['c', 'e'] alive and resumes at 'c'.
    const step = stepProjectGoThrough(project, 'a', 'b');
    useEditorStore.setState({ document: detourDoc, dirty: true, hubOpen: false });
    step.settle(true);
    expect(isInProjectGoThrough(project, 'a')).toBe(false);
    expect(isInProjectGoThrough(project, 'c')).toBe(true);
    expect(nextProjectPhoto(project, 'b')?.id).toBe('c');

    // Manually leaving the detour photo for an unrelated photo clears the list.
    const unrelatedDoc = createBlankDocument(1000, 1000, 'd');
    useEditorStore.setState({ document: unrelatedDoc, dirty: false, hubOpen: false });
    rememberProjectDocumentLink(unrelatedDoc.id, projectDocumentLink(project.id, project.documents[3]!, unrelatedDoc.revision, project.createdAt));
    expect(isInProjectGoThrough(project, 'c')).toBe(false);
  });
});
