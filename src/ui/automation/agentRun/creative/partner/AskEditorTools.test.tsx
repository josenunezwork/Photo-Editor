// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { copySpotHealRegion } from '@/lib/automation/generalImage/markedSpotHeal';
import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { addLayer, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { makeSpotFixture, SPOT_FIXTURE_POINTS } from '@/test/markedSpotHealFixture';
import { markAskSpot } from '@/ui/canvas/agent/askSpotPointPort';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { AskEditorTools } from './AskEditorTools';
import { ASK_STEP_COPY } from './askStepCopy';
import { ASK_COPY } from './askCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const store = () => useEditorStore.getState();
afterEach(() => { cleanup(); store().setDocument(null); vi.restoreAllMocks(); });
const command = (overrides: Partial<PaletteCommand> = {}): PaletteCommand => ({
  id: 'rotate', title: 'Rotate Layer 90° CCW', group: 'Layer', enabled: true, run: vi.fn(), ...overrides,
});
function experience(commands: PaletteCommand[], overrides: Partial<AskExperienceProps> = {}) {
  const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
  return <AskExperience view={view} draft={{ text: '', context: null }} messages={[{ id: 'request', role: 'user', text: 'rotate left' }]}
    onDraftChange={vi.fn()} onInput={vi.fn()} onKeep={vi.fn()} presentation="column" activeBody="conversation"
    onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()}
    editorCommands={commands} getEditorCommands={() => commands} {...overrides} />;
}

describe('Ask tool handoff', () => {
  it('offers a tool without running it or opening an engine, then runs only on click', () => {
    const tool = command();
    const onOpenEngine = vi.fn();
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const onInput = vi.fn();
    render(experience([tool], { view, onInput, onOpenEngine, draft: { text: 'rotate left', context: view.inputContext } }));
    expect(within(document.querySelector('[data-ask-editor-tools]')!).getByText(ASK_COPY.editorTools)).toBeTruthy();
    expect(tool.run).not.toHaveBeenCalled();
    expect(onOpenEngine).not.toHaveBeenCalled();
    fireEvent.submit(document.querySelector('form')!);
    expect(onInput).toHaveBeenCalledOnce();
    expect(onOpenEngine).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(tool.run).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).not.toHaveBeenCalled();
  });

  it('offers a named selection tool when the planner needs a target, but never invents one for an unnamed area', () => {
    const tool = command({ id: 'editor.select.background', title: 'Background', group: 'Select' });
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'needs-target' });
    const rendered = render(experience([tool], { view, messages: [{ id: 'request', role: 'user', text: 'remove the background' }], slots: { workspaceSwitch: <div data-testid="connection" /> } }));
    expect(screen.getByRole('button', { name: tool.title })).toBeTruthy();
    expect(tool.run).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: tool.title }).compareDocumentPosition(screen.getByTestId('connection')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The engine entry stays mounted after the tool, but a tool offer is the whole answer: it is not
    // shown beside it (`decideAskEnginePrompt`), and stays reachable from More Options.
    expect(screen.getByTestId('connection').closest('[data-ask-engine-entry]')?.hasAttribute('hidden')).toBe(true);
    rendered.rerender(experience([tool], { view, onOpenEngine: vi.fn(), onSendToEngine: vi.fn(), messages: [{ id: 'request', role: 'user', text: 'remove the background' }] }));
    expect(screen.getByRole('button', { name: ASK_COPY.openInEngine })).toBeTruthy();
    rendered.rerender(experience([tool], { view, messages: [{ id: 'request', role: 'user', text: 'make this area warmer' }] }));
    expect(screen.queryByRole('button', { name: tool.title })).toBeNull();
  });

  it('puts tools before an unconnected engine and after a connected engine', () => {
    const tool = command();
    const onOpenEngine = vi.fn();
    const view = render(experience([tool], { onOpenEngine }));
    const toolButton = () => screen.getByRole('button', { name: tool.title });
    const engineButton = () => screen.getByRole('button', { name: ASK_COPY.openInEngine });
    expect(toolButton().compareDocumentPosition(engineButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    view.rerender(experience([tool], { onOpenEngine, onSendToEngine: vi.fn() }));
    expect(engineButton().compareDocumentPosition(toolButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(ASK_COPY.editorToolsAlternative)).toBeTruthy();
    fireEvent.click(engineButton());
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith('rotate left');
    expect(tool.run).not.toHaveBeenCalled();
  });

  it('keeps the partial draft and offers only the unsupported clause', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const clause = { ...checked.brief!.clauses[0]!, clauseId: 'crop', wording: 'rotate left', support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
    const view = { ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, clause] } };
    const tool = command();
    render(experience([tool], { view }));
    expect(screen.getByRole('button', { name: tool.title })).toBeTruthy();
    // The thread's step stack names what the draft has not done (one-thread); it was headed Still to Address.
    expect(within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByText(clause.wording)).toBeTruthy();
    expect(tool.run).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ask-keep]')).toBeTruthy();
  });

  it('never offers tools for a served clause, an unsent request, or vague words', async () => {
    const tool = command();
    const rendered = render(experience([tool], { view: await creativeAssignmentCheckedViewFixtureV1() }));
    expect(screen.queryByRole('button', { name: tool.title })).toBeNull();
    expect(document.querySelector('[data-ask-editor-tools]')).toBeNull();
    rendered.rerender(experience([tool], { view: creativeAssignmentViewFixtureV1({ brief: null }), messages: [] }));
    expect(screen.queryByRole('button', { name: tool.title })).toBeNull();
    rendered.rerender(experience([tool], { messages: [{ id: 'request', role: 'user', text: 'make it look professional' }] }));
    expect(screen.queryByRole('button', { name: tool.title })).toBeNull();
  });

  it('keeps disabled commands and their reasons visible and rechecks live availability on click', () => {
    const tool = command({ enabled: false, disabledReason: 'Layer is locked' });
    const live = command({ enabled: false });
    const rendered = render(experience([tool]));
    expect(screen.getByRole('button', { name: tool.title }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(tool.disabledReason!)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(tool.run).not.toHaveBeenCalled();
    rendered.rerender(experience([command()], { getEditorCommands: () => [live] }));
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(live.run).not.toHaveBeenCalled();
  });

  it('offers Undo only for the exact newest mutation, and never revives it after Redo', () => {
    store().newDocument(40, 30, 'white'); store().clearHistory();
    const tool = command({ run: () => store().rotateLayerByDegrees(undefined, -90) });
    const composerRef = createRef<HTMLTextAreaElement>();
    render(<><textarea ref={composerRef} /><AskEditorTools commands={[tool]} getCommands={() => [tool]} composerRef={composerRef} alternative={false} /></>);
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(store().history.undoStack).toHaveLength(1);
    expect(screen.getByText(ASK_COPY.editorToolApplied(tool.title))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
    expect(store().history.undoStack).toHaveLength(0);
    act(() => store().redo());
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
    act(() => store().addEffectToActiveLayer('exposure'));
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('runs a no-History tool even without a layer, with no invented receipt', () => {
    const tool = command();
    render(<AskEditorTools commands={[tool]} getCommands={() => [tool]} composerRef={createRef()} alternative={false} />);
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(tool.run).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-ask-tool-receipt]')).toBeNull();
  });

  it('supports keyboard activation and returns focus unless the command opens a dialog', async () => {
    const user = userEvent.setup();
    const composerRef = createRef<HTMLTextAreaElement>();
    const tool = command();
    const dialog = command({ id: 'dialog', title: 'Canvas Size', automation: editorCommandAutomationMeta('Image', 'Canvas Size', { requiresInput: true }) });
    render(<><textarea ref={composerRef} /><AskEditorTools commands={[tool, dialog]} getCommands={() => [tool, dialog]} composerRef={composerRef} alternative={false} /></>);
    const buttons = within(document.querySelector('[data-ask-editor-tools]')!).getAllByRole('button');
    buttons[0]!.focus(); await user.keyboard('{Enter}');
    expect(tool.run).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(composerRef.current);
    buttons[1]!.focus(); await user.keyboard(' ');
    expect(dialog.run).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(buttons[1]);
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('deduplicates commands sharing the same visible title such as menu and tool Free Transform', () => {
    const menuTransform = command({ id: 'editor.edit.free-transform', title: 'Free Transform', group: 'Edit' });
    const toolTransform = command({ id: 'tool.transform', title: 'Free Transform', group: 'Tools' });
    const crop = command({ id: 'tool.crop', title: 'Crop', group: 'Tools' });
    const all = [menuTransform, toolTransform, crop];
    render(<AskEditorTools commands={all} getCommands={() => all} composerRef={createRef()} alternative={false} />);
    expect(screen.getAllByRole('button', { name: 'Free Transform' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Crop' })).toBeTruthy();
  });
});


it('arms a submitted spot request once across command-list rerenders and returns to Ask after Keep', async () => {
  const point = SPOT_FIXTURE_POINTS[0]!;
  const { width, height, data } = makeSpotFixture([point]);
  store().setDocument(addLayer(createDocument({ name: 'Photo', width, height }), createRasterLayer({ name: 'Photo', width, height })));
  store().setResourceBridge({ installLayerPixelsChecked: () => true, disposeLayer: () => {} } as unknown as LayerResourceBridge);
  store().setActiveTool('move');
  const tool = command({ id: 'tool:heal', title: 'Healing Brush', run: vi.fn(() => store().setActiveTool('heal')) });
  const composerRef = createRef<HTMLTextAreaElement>();
  const onSpotComplete = vi.fn();
  const rendered = render(<><textarea ref={composerRef} aria-label="Ask" /><AskEditorTools commands={[tool]} getCommands={() => [tool]} composerRef={composerRef} alternative={false} onSpotComplete={onSpotComplete} spotRequestKey="submitted-spot" /></>);
  expect(screen.getByText(ASK_COPY.clickSpot)).toBeTruthy();
  expect(tool.run).toHaveBeenCalledOnce();
  rendered.rerender(<><textarea ref={composerRef} aria-label="Ask" /><AskEditorTools commands={[tool]} getCommands={() => [tool]} composerRef={composerRef} alternative={false} onSpotComplete={onSpotComplete} spotRequestKey="submitted-spot" /></>);
  await act(async () => {
    store().updateToolOptions({ brushSize: 10 });
    markAskSpot(point, {
      renderer: {
        isContextLost: () => false,
        readCompositeRegionPixelsSrgb: (_document, rect) => ({ width: rect.w, height: rect.h, data: copySpotHealRegion(data, width, rect) }),
      },
      preview: request => request.kind === 'show' ? { code: 'shown', leaseToken: 'spot' } : { code: 'cleared' },
      awaitDisplayed: async () => true,
    });
  });
  expect(store().history.undoStack).toHaveLength(0);
  expect(onSpotComplete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keep }));
  expect(store().history.undoStack).toHaveLength(1);
  expect(store().activeTool).toBe('move');
  expect(onSpotComplete).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Ask' }));
  expect(tool.run).toHaveBeenCalledOnce();
  rendered.unmount();
  store().setResourceBridge(null);
});


it('answers a local spot request without the optional engine status', () => {
  const tool = command({ id: 'tool:heal', title: 'Healing Brush' });
  render(experience([tool], { messages: [{ id: 'spot-request', role: 'user', text: 'clean up the dust' }], slots: { engineStatus: <p data-testid="engine-status" /> } }));
  expect(screen.getByRole('button', { name: tool.title })).toBeTruthy();
  expect(screen.queryByTestId('engine-status')).toBeNull();
});


it('keeps a repaired spot on the local path after source refresh clears the unsupported clause', () => {
  const tool = command({ id: 'tool:heal', title: 'Healing Brush' });
  const onOpenEngine = vi.fn();
  render(experience([tool], { view: creativeAssignmentViewFixtureV1({ brief: null }), messages: [{ id: 'spot-request', role: 'user', text: 'remove the spot' }], onOpenEngine, slots: { engineStatus: <p data-testid="engine-status" /> } }));
  expect(screen.queryByTestId('engine-status')).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
  expect(onOpenEngine).not.toHaveBeenCalled();
});
