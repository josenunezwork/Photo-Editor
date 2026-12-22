// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { askPhotoConversationKey, readAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { askProjectConversationKey, readAskProjectConversation, writeAskProjectConversation } from './askProjectConversations';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

const effects = vi.hoisted(() => ({ createSession: vi.fn() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {} } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function idleSession() {
  const view = creativeAssignmentViewFixtureV1({ brief: null });
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null,
    dispatch,
  };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  const session: CreativePartnerCanvasSessionV1 = {
    client,
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } },
    }),
    provider: {
      getView: () => provider,
      subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn(),
    },
    protection: {
      getView: () => protection,
      subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
  return { session, dispatch };
}

const PROJECT = 'reopen-project';
const storedKey = (photo: string) => askPhotoConversationKey(PROJECT, 1, photo);
const steps = () => [...document.querySelectorAll('li[data-ask-step] [data-ask-step-primary]')].map(row => row.textContent);
const box = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer]')!;
let dispatch: ReturnType<typeof idleSession>['dispatch'];
let mug: Document, lamp: Document;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const ref = (id: string) => ({ id, title: id, width: 12, height: 12, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `${id}-tiles` } });
  useLibraryStore.setState({ projects: [{ id: PROJECT, name: 'Shop', createdAt: 1, updatedAt: 1, documents: [ref('mug'), ref('lamp')] }], hubProjectId: null });
  mug = createBlankDocument(12, 12, 'Mug');
  lamp = createBlankDocument(12, 12, 'Lamp');
  rememberProjectDocumentLink(mug.id, { projectId: PROJECT, refId: 'mug' });
  rememberProjectDocumentLink(lamp.id, { projectId: PROJECT, refId: 'lamp' });
  writeAskPhotoConversation(storedKey('mug'), [{ id: 'ask-message-1', role: 'user', text: 'Make it warmer', reply: 'Warmer' }, { id: 'ask-message-2', role: 'user', text: 'Blur the table', reply: 'Blurred' }]);
  writeAskPhotoConversation(storedKey('lamp'), [{ id: 'ask-message-1', role: 'user', text: 'Crop it square', reply: 'Cropped' }]);
  const idle = idleSession();
  dispatch = idle.dispatch;
  effects.createSession.mockResolvedValue(idle.session);
});
afterEach(() => {
  cleanup();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  vi.restoreAllMocks();
});

const tabs = useDocumentTabsStore.getState().tabs;
afterEach(() => { useDocumentTabsStore.setState({ tabs }); });

async function open(document: Document | null) {
  useEditorStore.setState({ document });
  renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  await waitFor(() => expect(box()).not.toBeNull());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
}

it('follows the photo: each photo reopens on its own steps', async () => {
  await open(mug);
  expect(steps()).toEqual(['Make it warmer', 'Blur the table']);
  act(() => { useEditorStore.setState({ document: lamp }); });
  await waitFor(() => expect(steps()).toEqual(['Crop it square']));
  act(() => { useEditorStore.setState({ document: mug }); });
  await waitFor(() => expect(steps()).toEqual(['Make it warmer', 'Blur the table']));
});

it('puts an earlier step\'s words in the box with one click and sends nothing', async () => {
  await open(mug);
  dispatch.mockClear();
  await waitFor(() => expect(document.querySelector('[data-ask-step-reuse]')!.getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(document.querySelector('[data-ask-step-reuse]')!);
  expect(box().value).toBe('Make it warmer');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(dispatch).not.toHaveBeenCalled();
  expect(steps()).toEqual(['Make it warmer', 'Blur the table']);
});

it('clears this photo\'s steps, on this device too, and puts them back with Undo', async () => {
  await open(mug);
  const before = readAskPhotoConversation(storedKey('mug'));
  fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.clearName }));
  expect(steps()).toEqual([]);
  expect(readAskPhotoConversation(storedKey('mug'))).toEqual([]);
  expect(readAskPhotoConversation(storedKey('lamp'))).toHaveLength(1);
  expect(screen.getByText(ASK_STEP_COPY.cleared)).toBeTruthy();
  fireEvent.click(document.querySelector('[data-ask-cleared-undo]')!);
  expect(steps()).toEqual(['Make it warmer', 'Blur the table']);
  expect(readAskPhotoConversation(storedKey('mug'))).toEqual(before);
  expect(screen.queryByText(ASK_STEP_COPY.cleared)).toBeNull();
  expect(document.activeElement).toBe(box());
});

it('offers Undo after Start Fresh in a project, and puts the stored lines back exactly', async () => {
  useLibraryStore.setState({ hubProjectId: PROJECT });
  const key = askProjectConversationKey(PROJECT, 1);
  const lines = [{ id: 'p', role: 'user' as const, text: 'Project words', reply: 'Noted' }, { id: 'k', role: 'assistant' as const, text: 'Warmer', keptPhotoId: 'mug' }];
  writeAskProjectConversation(key, lines);
  await open(null);
  const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
  options.open = true;
  fireEvent(options, new Event('toggle'));
  fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }));
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.getByText(ASK_STEP_COPY.conversationCleared)).toBeTruthy();
  fireEvent.click(document.querySelector('[data-ask-cleared-undo]')!);
  expect(readAskProjectConversation(key)).toEqual(lines);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(lines);
});
