import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { publishAskWorkspaceDraft, useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useAgentWorkspaceStore, openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import { publishProjectContextHandoffV1, useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import { CREATIVE_PARTNER_HOST_COPY as HOST_COPY } from './creativePartnerHostCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

const actions = vi.hoisted(() => ({ createCreativePartnerSession: vi.fn(), openFilePicker: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));

afterEach(() => {
  cleanup();
  useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  vi.clearAllMocks();
  useEditorStore.setState({ document: null });
  useAgentWorkspaceStore.setState({ surface: 'legacy', editorPanelsVisible: false, open: false });
});

function unboundView(): CreativeAssignmentViewV1 {
  const view = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
  return { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'needs-source' }, steer: { enabled: false, reason: 'needs-source' } } };
}

function sessionFixture() {
  const view = unboundView();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>(async () => ({ code: 'admitted' }));
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    context: { getConsumed: () => null, install: vi.fn(() => false), invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null },
    demonstration: createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false, assignment: { client: { getView: () => view, subscribe: () => () => undefined, dispatch }, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    client: { getView: () => view, subscribe: () => () => undefined, dispatch },
    admitSource, keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    createRegionReview: vi.fn(() => null), markRegion: vi.fn(async () => false), cancelRegionReview: vi.fn(),
    dispose: vi.fn(),
  };
  actions.createCreativePartnerSession.mockResolvedValue(session);
  return { session, dispatch, admitSource };
}

describe('Ask production workspace host', () => {
  it('keeps one composer and its words across body and presentation changes', async () => {
    const { session } = sessionFixture();
    const props = { active: true, onLegacy: vi.fn() };
    const mounted = render(<CreativePartnerWorkspaceHost {...props} presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Keep this unsent direction' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.context }));
    expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel })).toBe(composer);
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="editor-panels" />);
    expect(document.querySelector('[data-ask-composer="true"]')).toBe(composer);
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="sheet-review" />);
    expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel })).toBe(composer);
    expect((composer as HTMLTextAreaElement).value).toBe('Keep this unsent direction');
    expect(session.dispose).not.toHaveBeenCalled();
    expect(actions.createCreativePartnerSession).toHaveBeenCalledTimes(1);
  });

  it('consumes an Ask-only draft once on activation without admission or execution', async () => {
    const { dispatch, admitSource } = sessionFixture();
    expect(publishAskWorkspaceDraft('A softer portrait')).toBe('published');
    const mounted = render(<CreativePartnerWorkspaceHost active={false} presentation="column" onLegacy={vi.fn()} />);
    expect(useAskWorkspaceDraftStore.getState().pending?.text).toBe('A softer portrait');
    mounted.rerender(<CreativePartnerWorkspaceHost active presentation="column" onLegacy={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect((composer as HTMLTextAreaElement).value).toBe('A softer portrait');
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    expect(publishAskWorkspaceDraft('Replace it')).toBe('occupied');
    expect(dispatch).not.toHaveBeenCalled(); expect(admitSource).not.toHaveBeenCalled();
    mounted.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" onLegacy={vi.fn()} />);
    expect(publishAskWorkspaceDraft('Replace hidden words')).toBe('occupied');
    mounted.unmount();
    expect(useAskWorkspaceDraftStore.getState().composerOccupied).toBe(false);
  });

  it('retains a queued project selection while words are unsent and claims only on the explicit review click', async () => {
    const { session, dispatch, admitSource } = sessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" onLegacy={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Keep my current words' } });
    act(() => { publishProjectContextHandoffV1({ projectId: 'review-project', projectRevision: 1, records: [], briefRevision: null }, 'edit-context'); });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.context }));
    expect((screen.getByRole('button', { name: HOST_COPY.reviewProjectContext }) as HTMLButtonElement).disabled).toBe(true);
    expect(useProjectContextHandoffStore.getState().pending?.projectId).toBe('review-project');
    expect(useProjectContextHandoffStore.getState().assignmentOccupied).toBe(true);
    fireEvent.change(composer, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: HOST_COPY.reviewProjectContext }));
    expect(useProjectContextHandoffStore.getState().pending).toBeNull();
    expect(session.context.install).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled(); expect(admitSource).not.toHaveBeenCalled();
  });

  it('refuses legacy navigation during native publication and exits through the same safe disposer afterward', async () => {
    const { session } = sessionFixture();
    const onLegacy = vi.fn();
    useAgentWorkspaceStore.setState({ surface: 'ask', open: true });
    render(<CreativePartnerWorkspaceHost active presentation="column" onLegacy={onLegacy} />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    const original = session.client.getView();
    const getView = vi.spyOn(session.client, 'getView');
    getView.mockReturnValue({ ...original, publication: 'committing' });
    act(openAgentWorkspace);
    expect(useAgentWorkspaceStore.getState().surface).toBe('ask');
    expect(session.dispose).not.toHaveBeenCalled(); expect(onLegacy).not.toHaveBeenCalled();
    getView.mockReturnValue({ ...original, publication: 'uncertain' });
    act(openAgentWorkspace);
    expect(session.dispose).not.toHaveBeenCalled();
    getView.mockReturnValue(original);
    act(openAgentWorkspace);
    expect(session.dispose).toHaveBeenCalledOnce(); expect(onLegacy).toHaveBeenCalledOnce();
    expect(useAgentWorkspaceStore.getState().surface).toBe('legacy');
  });

  it('does no source admission on open or file change and admits once on an explicit request', async () => {
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: null });
    render(<CreativePartnerWorkspaceHost active presentation="column" onLegacy={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    expect(admitSource).not.toHaveBeenCalled();
    const document = createBlankDocument(9, 5, 'Portrait');
    act(() => useEditorStore.setState({ document }));
    expect(admitSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    expect(admitSource).toHaveBeenCalledExactlyOnceWith(document);
    expect(dispatch).toHaveBeenCalledWith({ type: 'submit', text: 'Warmer overall', context: null });
    expect((composer as HTMLTextAreaElement).value).toBe('');
  });

  it('retains newer typing while source admission is pending and rejects duplicate admission', async () => {
    const { dispatch, admitSource } = sessionFixture();
    let finish!: (result: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" onLegacy={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    const submit = screen.getByRole('button', { name: ASK_COPY.submit });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.change(composer, { target: { value: 'Warmer overall, and brighter' } });
    await act(async () => { finish({ code: 'admitted' }); });
    expect(admitSource).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect((composer as HTMLTextAreaElement).value).toBe('Warmer overall, and brighter');
  });
});
