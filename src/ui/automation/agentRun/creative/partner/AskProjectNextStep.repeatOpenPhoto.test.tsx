// @vitest-environment jsdom
// The repeat offer pressed the way the browser run pressed it: under React's StrictMode as the app mounts (main.tsx),
// a held project photo open in its editor tab (hub closed), Ask still carrying that project's scope, an engine fix
// kept on the photo. The press goes through the real chain the host wires (AskProjectNextStep → useDeferredAskSet →
// AskSetRuntime → useAskSetController → GroupEngineCard); only the stored run, the photo reads and the engine
// transport are stand-ins.
import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskProjectNextStep, type AskProjectNextStepSources } from './AskProjectNextStep';
import type { AskSetEngineCostSummary } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import { GROUP_ENGINE_COPY } from './group-engine/groupEngineCopy';
import { useDeferredAskSet } from './useDeferredAskSet';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));
// Any engine connection the press opened would be a send before the card's approval.
const transport = vi.hoisted(() => ({ clients: 0 }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => { transport.clients += 1; return null; },
}));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({ GeneralImageConnectionStatus: () => null }));

const SIZE = 'source-enlargement-required' as const;
const REFS = ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5'];
const project: LibraryProject = {
  id: 'project', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: REFS.map(id => ({
    id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  })),
};
const run = {
  id: 'run', createdAt: 5, plan: {
    kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: project.id },
    projectMethod: { projectCreatedAt: project.createdAt, targets: REFS.map(documentRefId => ({ documentRefId })) },
  },
} as unknown as AutomationJobRecord;
const note = (ordinal: number): ContextNoteV1 => ({
  jobId: 'run', ordinal, holdReason: SIZE, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'keep-size', reason: SIZE, photos: 0, runs: 0 } },
});
const sources: AskProjectNextStepSources = {
  database: { list: async () => ({ jobs: [run] }) } as unknown as NonNullable<AskProjectNextStepSources['database']>,
  notes: () => [{ jobId: 'run', notes: REFS.map((_, ordinal) => note(ordinal)) }],
  decisions: () => [], fixes: () => [],
};
const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'openai', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};
const WORDS = 'Remove the white label band from the jar';

const replies: string[] = [];
function AskNote({ documentId }: { readonly documentId: string }) {
  const { askSet, surface } = useDeferredAskSet({
    actions: { applyAskSetFullSize: vi.fn() } as unknown as CanvasActions, visible: true,
    onReply: text => { replies.push(text); }, engineCost,
  });
  return <>
    <AskProjectNextStep documentId={documentId} kept undone={false} onLeave={() => undefined} sources={sources}
      keptRequest={{ words: WORDS, madeBy: 'engine' }} onRepeat={askSet.repeatKeptFix} perPhotoCostMicros={40_000} />
    {surface}
  </>;
}
const OFFER = 'Try the same on the other 4 photos that need you for size with the image engine';
const card = () => document.querySelector('[data-group-engine-card]');

/** Shows `doc` in the editor as the app does: the active document tab holds it. */
function showInEditor(doc: ReturnType<typeof createBlankDocument>) {
  useEditorStore.setState({ document: doc, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab(`tab-${doc.id}`), kind: 'document', title: doc.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document: doc } }], activeTabId: `tab-${doc.id}` });
}

async function renderAndPress() {
  render(<StrictMode><AskNote documentId={documentId} /></StrictMode>);
  const offer = await screen.findByRole('button', { name: OFFER });
  expect(offer.getAttribute('data-ask-project-repeat')).toBe('needs-consent');
  return offer;
}

let documentId = '';
beforeEach(() => {
  replies.length = 0;
  transport.clients = 0;
  // Ask was opened on the project, then the held photo was opened from Review: Ask keeps the project's scope.
  useAgentWorkspaceStore.setState({ projectScopeId: project.id, hubAskProjectId: null, editorAskBeforeHub: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id, hubSection: 'projects' });
  const doc = createBlankDocument(360, 360, 'Jar 1');
  documentId = doc.id;
  showInEditor(doc);
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1', projectCreatedAt: project.createdAt });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
});
afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  vi.unstubAllGlobals();
});

it('the press shows the group card for the other 4 held photos, with what goes and the most it costs, and sends nothing', { timeout: 30_000 }, async () => {
  const offer = await renderAndPress();
  await userEvent.click(offer);

  await waitFor(() => expect(card()).not.toBeNull(), { timeout: 5_000 });
  expect(card()!.textContent).toContain(GROUP_ENGINE_COPY.heading(4));
  expect(card()!.textContent).toContain(GROUP_ENGINE_COPY.goesTo('openai'));
  expect(card()!.textContent).toContain(GROUP_ENGINE_COPY.upTo('$1.00', 4));
  expect(screen.getByRole('button', { name: GROUP_ENGINE_COPY.approve(4) })).not.toBeNull();
  // A few more turns: a retire that followed the showing would take the card and the reply back ('' erases it).
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
  expect(card()).not.toBeNull();
  expect(replies).toEqual([ASK_SET_REVIEW_COPY.replyNeedsEngine]);
  // Nothing leaves before the card's approval.
  expect(transport.clients).toBe(0);
});

it('a press that cannot start says why in words and leaves the offer pressable', { timeout: 30_000 }, async () => {
  const offer = await renderAndPress();
  // The other photos left the project after the offer was drawn.
  useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.slice(0, 1) }] });
  await userEvent.click(offer);

  await waitFor(() => expect(replies).toEqual([ASK_SET_REVIEW_COPY.replyRepeatNoPhotos]), { timeout: 5_000 });
  await waitFor(() => expect(screen.getByRole('button', { name: OFFER }).getAttribute('aria-disabled')).toBeNull());
  expect(card()).toBeNull();
  expect(transport.clients).toBe(0);
});

it.each([
  ['a photo from no project', null],
  ['another project\'s photo', 'other-project'],
] as const)('the repeat set closes when the editor shows %s, though Ask still carries the project\'s scope', { timeout: 30_000 }, async (_, otherProject) => {
  const offer = await renderAndPress();
  await userEvent.click(offer);
  await waitFor(() => expect(card()).not.toBeNull(), { timeout: 5_000 });

  const other = createBlankDocument(10, 10, 'Other');
  if (otherProject) rememberProjectDocumentLink(other.id, { projectId: otherProject, refId: 'other-ref' });
  act(() => { showInEditor(other); });
  await waitFor(() => expect(card()).toBeNull());
  expect(document.querySelector('[data-ask-set-review]')).toBeNull();
  expect(transport.clients).toBe(0);
});

it.each([
  ['the photo is closed', false],
  ['the editor shows another photo of the same project', true],
] as const)('the repeat set stays when %s, so a group run under way is not lost', { timeout: 30_000 }, async (_, sameProjectPhoto) => {
  const offer = await renderAndPress();
  await userEvent.click(offer);
  await waitFor(() => expect(card()).not.toBeNull(), { timeout: 5_000 });

  if (sameProjectPhoto) {
    const sibling = createBlankDocument(360, 360, 'Jar 3');
    rememberProjectDocumentLink(sibling.id, { projectId: project.id, refId: 'photo-3', projectCreatedAt: project.createdAt });
    act(() => { showInEditor(sibling); });
  } else {
    act(() => {
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    });
  }
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
  expect(card()).not.toBeNull();
  expect(replies).toEqual([ASK_SET_REVIEW_COPY.replyNeedsEngine]);
  expect(transport.clients).toBe(0);
});
