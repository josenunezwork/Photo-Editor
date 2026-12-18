// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { GeneralImageTaskEntry as Entry } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

type EntryProps = Parameters<typeof Entry>[0];
const effects = vi.hoisted(() => ({ createSession: vi.fn(), entry: null as null | EntryProps }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: vi.fn(async () => null) } };
  return { useCanvasActions: () => actions };
});
// The host's props to the engine entry are what this file checks; the entry's own receipt has its own tests.
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({
  GeneralImageTaskEntry: (props: EntryProps) => { effects.entry = props; return null; },
}));
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

const EXPORT_ID = 'editor.file.export-as';
function Registered({ commands }: { commands: readonly PaletteCommand[] }) {
  const registry = useEditorCommandRegistry();
  useLayoutEffect(() => registry.registerCommands(commands).release, [registry, commands]);
  return null;
}

function stubSession(view: CreativeAssignmentViewV1) {
  const client = {
    getView: () => view,
    subscribe: () => () => undefined,
    getReviewedRegions: () => null,
    dispatch: vi.fn(() => ({ code: 'accepted' as const })),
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
  effects.createSession.mockResolvedValue(session);
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
  vi.clearAllMocks();
  effects.entry = null;
});

async function mount(commands: readonly PaletteCommand[], view = creativeAssignmentViewFixtureV1({ brief: null })) {
  stubSession(view);
  useEditorStore.setState({ document: createBlankDocument(20, 10, 'Product') });
  const result = render(<EditorCommandRegistryProvider><TooltipProvider>
    <Registered commands={commands} />
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  await waitFor(() => expect(effects.entry).not.toBeNull());
  return result;
}

describe('the engine Kept receipt gets Export from the editor command', () => {
  it('passes Export when the command is enabled and runs the command read at the press', async () => {
    const run = vi.fn();
    await mount([{ id: EXPORT_ID, title: 'Export As…', group: 'File', enabled: true, run }]);
    await waitFor(() => expect(effects.entry?.exportKeptEnabled).toBe(true));
    effects.entry!.onExportKept!();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'disabled', commands: [{ id: EXPORT_ID, title: 'Export As…', group: 'File', enabled: false, run: vi.fn() }] },
    { name: 'missing', commands: [] },
  ])('hides Export and says it could not open when the command is $name', async ({ commands }) => {
    await mount(commands);
    await waitFor(() => expect(effects.entry?.exportKeptEnabled).toBe(false));
    expect(() => effects.entry!.onExportKept!()).toThrow();
    for (const command of commands) expect(command.run).not.toHaveBeenCalled();
  });

  it('hides the receipt\'s Export while Ask\'s own committed Keep row offers it', async () => {
    const run = vi.fn();
    await mount([{ id: EXPORT_ID, title: 'Export As…', group: 'File', enabled: true, run }],
      creativeAssignmentViewFixtureV1({ brief: null, publication: 'committed', sourceStatus: 'current', decision: null }));
    await waitFor(() => expect(effects.entry?.onExportKept).toBeTypeOf('function'));
    expect(effects.entry!.exportKeptEnabled).toBe(false);
  });
});
