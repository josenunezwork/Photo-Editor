// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, preloadAskOpenSurfaces } from './AskExperience';
import type { AskExperienceHostProps, AskExperienceProps, AskMessage, AskPhotoPorts } from './askPresentationTypes';

beforeAll(() => preloadAskOpenSurfaces());

let workspace: HTMLDivElement;
const ports = (): AskPhotoPorts => ({ audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => null) });

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState({ document: null })); useEditorStore.getState().clearHistory(); });

const warm = { instanceId: 'kept-warm', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 230, tintPermille: 0 } as const;
const contrast = { instanceId: 'new-contrast', scope: { kind: 'whole-photo' }, kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 } as const;

async function draftOf(operations: CreativeAssignmentGraphV1['operations'], reply: string, revision: number): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const draft = { ...checked.currentDraft!, graph: { ...checked.currentDraft!.graph, operations, regions: [] } };
  return { ...checked, viewRevision: revision, currentDraft: draft, reply: { kind: 'draft', text: reply, parts: [] }, strength: null,
    announcement: { id: `draft-${revision}`, code: 'draft-ready' } };
}
const committed = (view: CreativeAssignmentViewV1): CreativeAssignmentViewV1 => ({ ...view, viewRevision: view.viewRevision + 1, publication: 'committed',
  publicationReview: null, displayedFrame: null, presentation: 'live-document', announcement: { id: `kept-${view.viewRevision}`, code: 'committed' } });

/** The canvas's Keep: one History command, labelled as the canvas labels an Ask Keep. */
function keepFor(view: () => CreativeAssignmentViewV1) {
  return vi.fn(async () => {
    const state = useEditorStore.getState(), before = state.document!;
    const layer = createRasterLayer({ name: 'Ask edit', width: before.width, height: before.height });
    state.commitDocumentChange(creativeAssignmentHistoryLabelV1(view().currentDraft!.graph), before, { ...before, layers: [...before.layers, layer], activeLayerId: layer.id });
  });
}

describe('the kept line names the change this Keep made', () => {
  it('a draft built on an earlier Keep is named by its own change, never by the kept one still in its graph', async () => {
    let view = await draftOf([warm], 'Warmer, +23 %', 10);
    const onKeep = keepFor(() => view);
    let messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'warmer', requestOrdinal: 1, reply: 'Warmer, +23 %', replyDrafted: true, unkept: true }];
    const props = (keptUndo: AskExperienceProps['keptUndo'] = null): AskExperienceProps => ({ view, draft: { text: '', context: null }, onDraftChange: vi.fn(),
      onInput: vi.fn(() => ({ code: 'accepted' as const })), onKeep, presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(),
      onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), keptUndo });
    const rendered = render(<AskExperience {...props()} />);
    await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!); });
    expect(onKeep).toHaveBeenCalledTimes(1);
    const keptUndo = { available: true, onUndo: vi.fn() };
    view = committed(view);
    messages = [{ ...messages[0]!, unkept: false }];
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent).toBe('Warmer +23%');
    // The next request drafts on top of the kept graph: the warming is still in it, the new change is contrast.
    messages = [...messages, { id: 'm2', role: 'user', text: 'Increase contrast', requestOrdinal: 2, reply: 'More contrast, +10 %', replyDrafted: true, unkept: true }];
    view = await draftOf([warm, contrast], 'More contrast, +10 %', 20);
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    view = committed(view);
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent).toBe('More contrast +10%');
  });

  it('less of a change that was kept is named as less, with the value it leaves', async () => {
    let view = await draftOf([{ ...contrast, contrastPermille: 180 }], 'More contrast, +18 %', 10);
    const onKeep = keepFor(() => view);
    let messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'more contrast', requestOrdinal: 1, reply: 'More contrast, +18 %', replyDrafted: true, unkept: true }];
    const props = (keptUndo: AskExperienceProps['keptUndo'] = null): AskExperienceProps => ({ view, draft: { text: '', context: null }, onDraftChange: vi.fn(),
      onInput: vi.fn(() => ({ code: 'accepted' as const })), onKeep, presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(),
      onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), keptUndo });
    const rendered = render(<AskExperience {...props()} />);
    await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!); });
    const keptUndo = { available: true, onUndo: vi.fn() };
    view = committed(view);
    messages = [{ ...messages[0]!, unkept: false }, { id: 'm2', role: 'user', text: 'a bit less contrast', requestOrdinal: 2, reply: 'A bit less contrast', replyDrafted: true, unkept: true }];
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    view = await draftOf([{ ...contrast, contrastPermille: 90 }], 'A bit less contrast', 20);
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    view = committed(view);
    rendered.rerender(<AskExperience {...props(keptUndo)} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent).toBe('Less contrast +9%');
  });

  it('a Keep that Keep again put back, made by another route than this Keep, still has a name on its kept line', async () => {
    let view = await draftOf([warm], 'Warmer, +23 %', 10);
    const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'warmer', requestOrdinal: 1, reply: 'Warmer, +23 %', replyDrafted: true }];
    const props = (keptUndo: AskExperienceProps['keptUndo'] = null): AskExperienceProps => ({ view, draft: { text: '', context: null }, onDraftChange: vi.fn(),
      onInput: vi.fn(() => ({ code: 'accepted' as const })), onKeep: vi.fn(), presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(),
      onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), keptUndo });
    const rendered = render(<AskExperience {...props()} />);
    // The Keep lands in History without this panel's Keep (as an engine Keep does); then Keep again puts it back.
    await act(async () => { await keepFor(() => view)(); });
    view = committed(view);
    rendered.rerender(<AskExperience {...props({ available: true, onUndo: vi.fn(), redone: true })} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')?.textContent).toBe('Warmer +23%');
  });

  it('joins where the turn ran to the kept note only under that turn, never under a Keep a Redo put back', async () => {
    let view = await draftOf([warm], 'Warmer, +23 %', 10);
    const line = 'On this device · nothing sent';
    const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'warmer', requestOrdinal: 1, reply: 'Warmer, +23 %', replyDrafted: true }];
    const props = (keptUndo: AskExperienceProps['keptUndo'], shown = messages): AskExperienceHostProps => ({ view, draft: { text: '', context: null }, onDraftChange: vi.fn(),
      onInput: vi.fn(() => ({ code: 'accepted' as const })), onKeep: vi.fn(), presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(),
      onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages: shown, photo: ports(), keptUndo, turnRoute: { requestId: 'm1', line } });
    const rendered = render(<AskExperience {...props(null)} />);
    await act(async () => { await keepFor(() => view)(); });
    view = committed(view);
    const joined = () => [...document.querySelectorAll('p span[data-ask-turn-route]')].map(span => span.textContent);
    rendered.rerender(<AskExperience {...props({ available: true, onUndo: vi.fn() })} />);
    expect(joined()).toEqual([line]);
    // Redo can put back another turn's Keep, the image engine's included, while this device turn is still the latest.
    rendered.rerender(<AskExperience {...props({ available: true, onUndo: vi.fn(), redone: true })} />);
    expect(joined()).toEqual([]);
    rendered.rerender(<AskExperience {...props({ available: true, onUndo: vi.fn() }, [{ ...messages[0]!, discarded: true }])} />);
    expect(joined()).toEqual([]);
  });
});
