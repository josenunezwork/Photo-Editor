// @vitest-environment jsdom
// Which Ask takes a sentence on a project's page while the new Ask is on: the real host beside the real page. Photo reads and the look before sending are stand-ins.
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { askApp, renderAskHost, resetAskApp } from '@/ui/automation/agentRun/creative/partner/testing/renderAskHost';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

const effects = vi.hoisted(() => ({ createSession: vi.fn(), writersAsked: 0 }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => { effects.writersAsked += 1; return Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]); },
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: async () => null }, applyAskSetFullSize: vi.fn(),
    sampleAskSetDocument: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }) };
  return { useCanvasActions: () => actions, useOptionalCanvasActions: () => actions };
});
vi.mock('@/ui/canvas/ask-face-lazy/projectFiles', () => ({ projectFiles: async () => null }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({ loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }), projectSnapshotStorageHeadroom: async () => Infinity, projectDocumentToFile: vi.fn() }),
}));

const PROJECT: LibraryProject = { id: 'project-w', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: ['photo-1', 'photo-2', 'photo-3'].map(id => ({ id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })) };

function quietSession(): CreativePartnerCanvasSessionV1 {
  const view = creativeAssignmentViewFixtureV1({ brief: null });
  const client = { getView: () => view, subscribe: () => () => undefined, getReviewedRegions: () => null, dispatch: vi.fn(() => ({ code: 'accepted' as const })) };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  return {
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
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: {
      getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
}

const box = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer]')!, line = () => document.querySelector('[data-ask-route-line]')?.textContent ?? '';
const NEW = /Looking at what you have|Opens under your photo/u;

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(() => {
  resetAskApp();
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  effects.createSession.mockResolvedValue(quietSession());
  useProgramBoxWindow.setState({ on: true, isNew: false, open: false, isAlive: false, asked: false, older: false, wish: '', files: null, wantsEarlier: false, unsaid: '' });
  askApp.loadProjects([PROJECT]);
  askApp.openPhoto('Earlier photo');
  askApp.showProjectPage(PROJECT.id);
  askApp.openHubAsk(PROJECT.id);
});
afterEach(() => { cleanup(); useProgramBoxWindow.setState({ on: false }); resetAskApp(); localStorage.clear(); vi.restoreAllMocks(); });

/** Ask beside the page, once it knows that an account is there. */
const beside = async () => {
  effects.writersAsked = 0;
  renderAskHost();
  await waitFor(() => { expect(box()).not.toBeNull(); expect(effects.writersAsked).toBeGreaterThan(0); }, { timeout: 10_000 });
  fireEvent.focus(window);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
};
const type = (words: string) => { fireEvent.change(box(), { target: { value: words } }); };

it('sends everyday work with the photos of a project to the new Ask', { timeout: 60_000 }, async () => {
  await beside();
  for (const words of ['Number the photos from 1 to 20 in the top right corner', 'Write the file name on every photo', 'Rename the files by what they show', 'Make a CSV with name, width and height',
    'Which of these photos are too small for the shop?', 'Tell me which photos have writing on them', 'Make a price list picture from prices.csv', 'Make them black and white but keep the red']) {
    type(words);
    await waitFor(() => expect(line()).toMatch(NEW), { timeout: 4_000 }).catch(() => { throw new Error(`${words}: "${line()}"`); });
  }
  // The press takes the same road as the line said: these photos cannot be read here, and that is what is told.
  type('Make a CSV with name, width and height');
  await waitFor(() => expect(line()).toMatch(/Opens under your photo/u), { timeout: 4_000 });
  fireEvent.keyDown(box(), { key: 'Enter' });
  await waitFor(() => expect(document.body.textContent).toContain('These photos could not be read. Your words are still here.'));
  expect(document.body.textContent).not.toContain(ASK_COPY.photoEditsOnly);
});

it('leaves orders to the app, questions about it and what this Mac does at once with the panel', { timeout: 60_000 }, async () => {
  await beside();
  type('Write the file name on every photo');
  await waitFor(() => expect(line()).toMatch(NEW), { timeout: 4_000 });
  for (const words of ['Rename this project', 'What can you do?', 'Straighten all photos', 'Export all photos', 'Write an email to my customers']) {
    type(words);
    await waitFor(() => expect(line()).not.toMatch(NEW), { timeout: 4_000 }).catch(() => { throw new Error(`${words}: "${line()}"`); });
  }
});

it('says of the photos of a project, too, when a part of the wish could have been done on this Mac', { timeout: 60_000 }, async () => {
  await beside();
  const part = 'This Mac can do only a part of it by itself, so all of it goes to Ask.';
  type('Put each piece on gray, without its stand');
  await waitFor(() => expect(line()).toContain(part), { timeout: 4_000 });
  type('Number the photos from 1 to 20 in the top right corner');
  await waitFor(() => { expect(line()).toMatch(NEW); expect(line()).not.toContain(part); }, { timeout: 4_000 });
});
