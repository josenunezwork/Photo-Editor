// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// Every request reading Ask does while it renders goes through these; counting them counts compiler runs.
const compiler = vi.hoisted(() => ({ runs: 0 }));
vi.mock('@/lib/automation/agent/creativePartner/intentCompiler', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/agent/creativePartner/intentCompiler')>();
  const counted = <A extends unknown[], R>(run: (...args: A) => R) => (...args: A): R => { compiler.runs += 1; return run(...args); };
  return {
    ...actual,
    interpretCreativeAssignmentLocallyV1: counted(actual.interpretCreativeAssignmentLocallyV1),
    creativeAssignmentFollowUpV1: counted(actual.creativeAssignmentFollowUpV1),
    canDraftCreativeAssignmentInRegionV1: counted(actual.canDraftCreativeAssignmentInRegionV1),
  };
});
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {} } };
});
const effects = vi.hoisted(() => ({ createSession: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function idleSession() {
  let view = creativeAssignmentViewFixtureV1({ brief: null });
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
  return {
    session,
    resize: (width: number) => act(() => {
      view = { ...view, viewRevision: view.viewRevision + 1, source: view.source ? { ...view.source, width } : view.source };
      listeners.forEach(listener => listener());
    }),
  };
}

let registerTools: ((ids: readonly string[]) => void) | null = null;
function RegisteredTools() {
  const registry = useEditorCommandRegistry();
  const [ids, setIds] = useState<readonly string[]>(['tool:clone']);
  registerTools = setIds;
  useLayoutEffect(() => registry.registerCommands(ids.map(id => ({ id, title: id, group: 'Tools', enabled: true, run: vi.fn() }))).release, [ids, registry]);
  return null;
}

// Ask works its measured reading out in idle time; the test decides when idle comes.
const idle = { jobs: new Map<number, () => void>(), next: 0 };
function flushIdle() {
  act(() => {
    while (idle.jobs.size > 0) {
      const all = [...idle.jobs.values()];
      idle.jobs.clear();
      for (const run of all) run();
    }
  });
}

let renders = 0;
async function renderAsk() {
  const live = idleSession();
  effects.createSession.mockResolvedValue(live.session);
  const photo = createBlankDocument(1200, 900, 'Drawn');
  useEditorStore.setState({ document: photo });
  render(<EditorCommandRegistryProvider><TooltipProvider>
    <RegisteredTools />
    <Profiler id="ask" onRender={() => { renders += 1; }}>
      <CreativePartnerWorkspaceHost active presentation="column" />
    </Profiler>
  </TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  flushIdle();
  renders = 0;
  compiler.runs = 0;
  return { photo, composer, resize: live.resize };
}

function sweepPointer(moves: number) {
  for (let index = 0; index < moves; index += 1) {
    act(() => { useEditorStore.getState().setCursor({ x: 100 + index, y: 200 + (index % 7) }); });
  }
  act(() => { useEditorStore.getState().setCursor(null); });
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  idle.jobs.clear();
  vi.stubGlobal('requestIdleCallback', (run: () => void) => { idle.jobs.set(++idle.next, run); return idle.next; });
  vi.stubGlobal('cancelIdleCallback', (id: number) => { idle.jobs.delete(id); });
  renders = 0;
  compiler.runs = 0;
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  registerTools = null;
});

it('does not render Ask or read a request again when only the canvas pointer moves', async () => {
  await renderAsk();
  sweepPointer(40);
  expect(renders).toBe(0);
  expect(compiler.runs).toBe(0);
  // A pointer move must not schedule a reading for later either.
  expect(idle.jobs.size).toBe(0);
  flushIdle();
  expect(renders).toBe(0);
  expect(compiler.runs).toBe(0);
});

it('still renders Ask with typed words in the box after a pointer sweep', async () => {
  const { composer } = await renderAsk();
  sweepPointer(10);
  fireEvent.change(composer, { target: { value: 'make it warmer' } });
  expect(renders).toBeGreaterThan(0);
  expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel })).toHaveProperty('value', 'make it warmer');
  renders = 0;
  sweepPointer(10);
  expect(renders).toBe(0);
  flushIdle();
  expect(renders).toBe(0);
});

it('reads the photo again when its admitted source changes', async () => {
  const { resize } = await renderAsk();
  sweepPointer(10);
  expect(compiler.runs).toBe(0);
  flushIdle();
  expect(compiler.runs).toBe(0);
  resize(1600);
  // The render that sees the new source does not read the photo; it asks for a reading in idle time.
  expect(renders).toBeGreaterThan(0);
  expect(compiler.runs).toBe(0);
  expect(idle.jobs.size).toBeGreaterThan(0);
  renders = 0;
  flushIdle();
  expect(compiler.runs).toBeGreaterThan(0);
  // Ask renders again with the settled reading.
  expect(renders).toBeGreaterThan(0);
});

it('follows the menu when it registers a new command list', async () => {
  await renderAsk();
  act(() => { registerTools?.(['tool:clone', 'tool:heal']); });
  expect(renders).toBeGreaterThan(0);
});
