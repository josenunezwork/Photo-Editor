// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_SET_REVIEW_COPY as SET_COPY } from './askSetReviewCopy';
import { ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_REFUSAL_COPY, ASK_THREAD_COPY } from './askCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { clearAskMarkedArea, resetAskAreaState, setAskMarkedArea } from './area/askAreaState';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const request = { id: 'first', role: 'user' as const, text: 'make the background white' };
const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn() };
function input(view: AskExperienceProps['view']): AskExperienceProps {
  return { view, photo, messages: [request], draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(),
    onKeep: vi.fn(), presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn() };
}
afterEach(() => { cleanup(); document.getElementById('canvas-workspace')?.remove(); });


/**
 * The checked fixture with its draft trimmed to one operation: a draft of two or more is named by its parts on the bar
 * (askDraftParts), so the naming these tests are about (description, request words) shows on a one-operation draft.
 */
async function singleOperationDraftFixture(): Promise<Awaited<ReturnType<typeof creativeAssignmentCheckedViewFixtureV1>>> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const draft = checked.currentDraft!;
  return { ...checked, currentDraft: { ...draft, graph: { ...draft.graph, operations: draft.graph.operations.slice(0, 1) } } };
}
it('hands keyboard focus back to the composer when Keep or Undo replaces its button', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const props = { ...input(checked), onKeep: vi.fn() };
  const mounted = render(<AskExperience {...props} />);
  const composer = screen.getByRole('textbox');
  const keep = document.querySelector<HTMLButtonElement>('[data-ask-keep="bar"]')!;
  keep.focus();
  fireEvent.click(keep, { detail: 0 });
  expect(document.activeElement).toBe(composer);
  expect(props.onKeep).toHaveBeenCalledOnce();

  const kept = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null,
    decision: null, presentation: 'live-document' as const, publication: 'committed' as const };
  const onUndo = vi.fn();
  mounted.rerender(<AskExperience {...props} view={kept} keptUndo={{ available: true, undone: false, onUndo }} />);
  const undo = screen.getAllByRole('button', { name: ASK_COPY.undoKeep }).find(button => button.dataset['askKeptUndo'] === 'true')!;
  undo.focus();
  fireEvent.click(undo, { detail: 0 });
  expect(document.activeElement).toBe(composer);
  expect(onUndo).toHaveBeenCalledOnce();
});

it.each(['capacity', 'unsupported'] as const)('keeps the successful draft description after %s and gives the new request its own retained reply', async refusal => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await singleOperationDraftFixture();
  const description = 'The successful draft';
  const view = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const onReply = vi.fn();
  const props = { ...input(view), onReply };
  const mounted = render(<AskExperience {...props} />);
  // The bar's per-cents carry no space.
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description.replace(' %', '%'));
  const failure = { ...view, reply: null, refusal, viewRevision: view.viewRevision + 1 };
  mounted.rerender(<AskExperience {...props} view={failure} messages={[request, { id: 'failed', role: 'user', text: 'make it fill the frame', replyDrafted: false }]} />);
  // The bar's per-cents carry no space.
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description.replace(' %', '%'));
  const line = ASK_COPY.requestNotApplied(refusal === 'unsupported' ? ASK_THREAD_COPY.cannot : ASK_REFUSAL_COPY[refusal]);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(line);
  expect(onReply).toHaveBeenLastCalledWith(line, false);
  expect((document.querySelector('[data-ask-keep="bar"]') as HTMLButtonElement).disabled).toBe(false);
  mounted.unmount();
  render(<AskExperience {...props} view={failure} messages={[
    { ...request, reply: description, replyDrafted: true },
    { id: 'failed', role: 'user', text: 'make it fill the frame', replyDrafted: false },
  ]} />);
  // The bar's per-cents carry no space.
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description.replace(' %', '%'));
});

it('answers the latest failure even when an earlier request retains an editor tool suggestion', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const crop = { id: 'tool-options:crop:square', title: 'Crop: Square (1:1)', group: 'Tool Options', enabled: true, run: vi.fn() };
  const clause = { ...checked.brief!.clauses[0]!, wording: 'crop to square', support: 'guided' as const };
  const view = { ...checked, brief: { ...checked.brief!, clauses: [clause] }, reply: null, refusal: 'capacity' as const };
  render(<AskExperience {...input(view)} editorCommands={[crop]} getEditorCommands={() => [crop]}
    messages={[request, { id: 'latest', role: 'user', text: 'make it cinematic', replyDrafted: false }]} />);
  expect(screen.getByRole('button', { name: crop.title })).toBeTruthy();
  const line = ASK_COPY.requestNotApplied(ASK_REFUSAL_COPY.capacity);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(line);
  expect(screen.getByRole('status').textContent).toBe(line);
});

it('drops an earlier request’s tool once the latest request has drafted its own change', async () => {
  const checked = await singleOperationDraftFixture();
  const exportWeb = { id: 'editor.file.export-as', title: 'Export for Web…', group: 'File', enabled: true, run: vi.fn() };
  const clause = { ...checked.brief!.clauses[0]!, wording: 'export for a marketplace', support: 'unsupported' as const };
  const view = { ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, clause] } };
  const { rerender } = render(<AskExperience {...input({ ...view, reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestExport }, refusal: 'unsupported' })}
    editorCommands={[exportWeb]} getEditorCommands={() => [exportWeb]} messages={[request, { id: 'export', role: 'user', text: clause.wording, replyDrafted: false }]} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestExport);
  expect(screen.getByRole('button', { name: exportWeb.title })).toBeTruthy();
  rerender(<AskExperience {...input({ ...view, reply: { kind: 'draft', text: 'Sharper, +90%', parts: [] } })} editorCommands={[exportWeb]} getEditorCommands={() => [exportWeb]}
    messages={[request, { id: 'export', role: 'user', text: clause.wording, replyDrafted: false }, { id: 'sharp', role: 'user', text: 'make it sharper', replyDrafted: true, reply: 'Sharper, +90%' }]} />);
  expect(screen.queryByRole('button', { name: exportWeb.title })).toBeNull();
});

it.each([
  ['remove the red promotional text', 'text', 'mark-removal-not-isolated', ASK_COPY.markRemovalDeclined],
  ['remove the logo in the corner', 'logo', 'unsupported', ASK_COPY.markRemovalUnavailable],
  ['remove the badge from the product', 'badge', 'unsupported', ASK_COPY.markRemovalScope],
] as const)('hands off “%s” without taking ownership of the previous draft', async (text, target, refusal, describeFailure) => {
  const offerEngine = true;
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await singleOperationDraftFixture();
  const description = 'Sharper, +90%';
  const initial = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const priorRequest = { ...request, text: 'make it sharper', replyDrafted: true, reply: description };
  const failedRequest = { id: 'retouch', role: 'user' as const, text, replyDrafted: false };
  const tools = [
    { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
    { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
  ];
  const onConnectEngine = vi.fn();
  const onKeep = vi.fn();
  const props = { ...input(initial), onConnectEngine, editorCommands: tools, getEditorCommands: () => tools, onKeep };
  const mounted = render(<AskExperience {...props} messages={[priorRequest]} />);
  const clause = { ...checked.brief!.clauses[0]!, wording: text, support: 'unsupported' as const, operation: null };
  const failure = { ...initial, reply: null, refusal,
    brief: { ...checked.brief!, clauses: [clause] }, viewRevision: initial.viewRevision + 1 };
  mounted.rerender(<AskExperience {...props} view={{ ...failure, execution: 'interpreting', refusal: null }} messages={[priorRequest, failedRequest]} />);
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Healing Brush' })).toBeNull();
  mounted.rerender(<AskExperience {...props} view={failure} messages={[priorRequest, failedRequest]} />);
  const line = `${describeFailure(target)} ${ASK_COPY.retouchTools(target, offerEngine)}`;
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(line);
  expect(screen.getByRole('status').textContent).toBe(line);
  // The bar's per-cents carry no space.
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description.replace(' %', '%'));
  expect((document.querySelector('[data-ask-keep="bar"]') as HTMLButtonElement).disabled).toBe(false);
  expect(document.querySelector('[data-ask-keep="panel"]')).toBeNull();
  expect(onConnectEngine).not.toHaveBeenCalled();
  for (const tool of tools) {
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(tool.run).toHaveBeenCalledOnce();
  }
  expect(onKeep).not.toHaveBeenCalled();
  if (offerEngine) {
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
    expect(onConnectEngine).toHaveBeenCalledWith(text);
    mounted.rerender(<AskExperience {...props} onConnectEngine={undefined} engineSetupOpen view={failure} messages={[priorRequest, failedRequest]} />);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(line);
    expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  } else {
    expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  }
  const onUndo = vi.fn();
  const kept = { ...failure, currentDraft: null, displayedFrame: null, publicationReview: null,
    decision: null, presentation: 'live-document' as const, publication: 'committed' as const };
  mounted.rerender(<AskExperience {...props} view={kept} messages={[priorRequest, failedRequest]}
    keptUndo={{ available: true, undone: false, onUndo }} />);
  fireEvent.click(screen.getAllByRole('button', { name: ASK_COPY.undoKeep }).find(button => button.dataset['askKeptUndo'] === 'true')!);
  expect(onUndo).toHaveBeenCalledOnce();

  mounted.rerender(<AskExperience {...props} view={{ ...initial, brief: failure.brief, viewRevision: failure.viewRevision + 1 }}
    messages={[priorRequest, failedRequest, { id: 'next', role: 'user', text: 'brighten it', replyDrafted: true }]} />);
  for (const tool of tools) expect(screen.queryByRole('button', { name: tool.title })).toBeNull();
});

it.each([
  ['Remove this', 'mark'],
  ['Remove this text', 'text'],
] as const)('says why the area the person marked was not repaired for “%s”', (text, _target) => {
  const photoDocument = createBlankDocument(20, 10);
  useEditorStore.setState({ document: photoDocument });
  const mask = new Float32Array(20 * 10).fill(1, 40, 60);
  setAskMarkedArea({ documentId: photoDocument.id, revision: photoDocument.revision, width: 20, height: 10 }, mask);
  try {
    const tools = [
      { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
      { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
    ];
    const failure = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'mark-removal-not-isolated' });
    render(<AskExperience {...input(failure)} editorCommands={tools} getEditorCommands={() => tools}
      messages={[{ id: 'area', role: 'user', text, replyDrafted: false }]} />);
    expect(document.querySelector('[data-ask-reply]')?.textContent)
      .toBe(`${ASK_COPY.markedAreaRemovalDeclined} ${ASK_COPY.areaRetouchTools(false)}`);
    expect(ASK_COPY.markedAreaRemovalDeclined).toMatch(/nothing changed/u);
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
  } finally {
    resetAskAreaState();
    useEditorStore.setState({ document: null });
  }
});

it('names a draft Ask has not described yet with the words that asked for it, never with a later failed request', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await singleOperationDraftFixture();
  const name = () => document.querySelector('[data-ask-full-draft-name]')?.textContent;
  const mounted = render(<AskExperience {...input({ ...checked, reply: null })} />);
  expect(name()).toBe(request.text);
  mounted.unmount();
  // A remount after a later request failed: no stored description, so the draft keeps its own request's words.
  const failed = { id: 'failed', role: 'user' as const, text: 'make it fill the frame' };
  const failure = { ...checked, reply: null, refusal: 'capacity' as const, viewRevision: checked.viewRevision + 1 };
  const remounted = render(<AskExperience {...input(failure)} messages={[request, failed]} />);
  expect(name()).toBe(request.text);
  remounted.rerender(<AskExperience {...input(failure)} messages={[request, { ...failed, replyDrafted: false }]} />);
  expect(name()).toBe(request.text);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.requestNotApplied(ASK_REFUSAL_COPY.capacity));
});

it('says a hint about the draft in view verbatim and keeps the not-applied line for a refusal with no hint', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await singleOperationDraftFixture();
  const description = 'The successful draft';
  const view = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const mounted = render(<AskExperience {...input(view)} />);
  const hint = 'That is already as warm as it goes.';
  const hinted = { ...view, viewRevision: view.viewRevision + 1, refusal: 'unsupported' as const,
    reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: hint } };
  mounted.rerender(<AskExperience {...input(hinted)} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(hint);
  expect(screen.getByRole('status').textContent).toBe(ASK_THREAD_COPY.cannot);
  // The bar's per-cents carry no space.
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description.replace(' %', '%'));
  mounted.rerender(<AskExperience {...input({ ...hinted, reply: null, viewRevision: hinted.viewRevision + 1 })} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.requestNotApplied(ASK_THREAD_COPY.cannot));
});

it('replaces the spoken set preparation status with ready and kept counts for the same request', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const props = { ...input(checked), setReviewOpen: true,
    messages: [{ ...request, reply: SET_COPY.preparingProgress(0, 10), replyDrafted: true }] };
  const mounted = render(<AskExperience {...props} setReviewPreparing setReviewStatus={SET_COPY.preparingProgress(3, 10)} />);
  expect(screen.getByRole('status').textContent).toBe(SET_COPY.preparingProgress(3, 10));
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(SET_COPY.preparingProgress(3, 10));
  const outcome = { total: 10, drafts: 10, eligible: 10, edgeChecks: 0, subjectChoices: 0, scenes: 0, skipped: 0,
    kept: 0, unchanged: 0, unavailable: 0 };
  const ready = SET_COPY.outcomeCounts(outcome);
  const reply = SET_COPY.replyPreparedSet(outcome, '');
  mounted.rerender(<AskExperience {...props} setReviewStatus={ready}
    messages={[{ ...request, reply: reply, replyDrafted: true }]} />);
  expect(screen.getByRole('status').textContent).toBe(ready);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(reply);
  expect(document.body.textContent).not.toContain(SET_COPY.preparingProgress(0, 10));
  const kept = SET_COPY.outcomeCounts({ ...outcome, drafts: 6, eligible: 6, kept: 4 });
  mounted.rerender(<AskExperience {...props} setReviewStatus={kept}
    messages={[{ ...request, reply: reply, replyDrafted: true },
      { id: 'kept', role: 'assistant', text: SET_COPY.replyKeptSet(4, 10) }]} />);
  expect(screen.getByRole('status').textContent).toBe(kept);
  expect(document.body.textContent).not.toContain(SET_COPY.preparingProgress(0, 10));
});

it.each(['column', 'sheet-review'] as const)('parks single-photo Keep during set review in the %s', async presentation => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const view = await creativeAssignmentCheckedViewFixtureV1();
  const onKeep = vi.fn();
  const props = { ...input(view), onKeep, presentation };
  const status = SET_COPY.outcomeCounts({ total: 4, drafts: 4, eligible: 4, edgeChecks: 0,
    subjectChoices: 0, scenes: 0, skipped: 0, kept: 0, unchanged: 0, unavailable: 0 });
  const mounted = render(<AskExperience {...props} />);
  expect(document.querySelector('[data-ask-keep]')).toBeTruthy();
  mounted.rerender(<AskExperience {...props} setReviewOpen setReviewStatus={status} />);
  expect(document.querySelector('[data-ask-keep]')).toBeNull();
  fireEvent.keyDown(document.querySelector('[data-ask-reply]')!, { key: 'k' });
  expect(onKeep).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...props} />);
  const action = document.querySelector<HTMLButtonElement>('[data-ask-keep]')!;
  expect(action.disabled).toBe(false);
  fireEvent.click(action);
  expect(onKeep).toHaveBeenCalledExactlyOnceWith(view.publicationReview);
});

it('describes a failed render as retained only when the previous exact draft still has its Keep review', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const view = { ...checked, reply: null, refusal: 'proof-unavailable' as const, retainedDraftAfterRefusal: true as const };
  const onReply = vi.fn();
  const props = { ...input(view), onReply };
  const mounted = render(<AskExperience {...props} view={{ ...view, publicationReview: null }} />);
  expect(screen.queryByText(ASK_COPY.previousDraftStillReady)).toBeNull();
  expect(onReply).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...props} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.previousDraftStillReady);
  expect(onReply).toHaveBeenCalledExactlyOnceWith(ASK_COPY.previousDraftStillReady, false);
  mounted.rerender(<AskExperience {...props} view={{ ...view, displayedFrame: null, publicationReview: null, presentation: 'live-document' }} />);
  expect(screen.getByRole('status').textContent).toBe(ASK_REFUSAL_COPY['proof-unavailable']);
  expect(screen.queryByText(ASK_COPY.previousDraftStillReady)).toBeNull();
});

it.each([
  ['Remove the stacked red words. Preserve both columns, the parcel doors, and every original numbered tag.', 'unsupported'],
  ['remove the lettering from the product', 'unsupported'],
  ['remove the words on the door', 'unsupported'],
  ['remove the text from the product', 'unsupported'],
  ['remove the red promotional text', 'mark-removal-not-isolated'],
  ['remove the logo in the corner', 'unsupported'],
] as const)('names a mass-noun removal without an article for “%s”', (text, refusal) => {
  const tools = [
    { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
    { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
  ];
  const failure = creativeAssignmentViewFixtureV1({ brief: null, refusal });
  render(<AskExperience {...input(failure)} editorCommands={tools} getEditorCommands={() => tools}
    messages={[{ id: 'mark', role: 'user', text, replyDrafted: false }]} />);
  const reply = document.querySelector('[data-ask-reply]')?.textContent ?? '';
  expect(reply.length).toBeGreaterThan(0);
  expect(reply).not.toMatch(/\ban? (?:text|lettering|words|writing)\b/u);
});

it('says “remove text” for the scope of an unsupported text removal and keeps the article for a countable mark', () => {
  expect(ASK_COPY.markRemovalScope('text')).toContain('I can remove text on this device');
  expect(ASK_COPY.markRemovalScope('lettering')).toContain('I can remove lettering on this device');
  expect(ASK_COPY.markRemovalScope('words')).toContain('I can remove words on this device');
  expect(ASK_COPY.markRemovalScope('logos')).toContain('I can remove logos on this device');
  expect(ASK_COPY.markRemovalScope('logo')).toContain('I can remove a logo on this device');
  expect(ASK_COPY.markRemovalScope('emblem')).toContain('I can remove an emblem on this device');
});

describe('handing an on-device removal decline to the engine review', () => {
  const words = 'Remove the lower-right Mailboxes logo. Preserve the lock and its reflections.';
  const declined = (refusal: 'mark-removal-not-isolated' | 'unsupported', revision = 2) =>
    ({ ...creativeAssignmentViewFixtureV1({ brief: null, refusal }), viewRevision: revision });

  it.each(['mark-removal-not-isolated', 'unsupported'] as const)('opens the review once per request after a %s decline', refusal => {
    const onReviewDeclinedRemoval = vi.fn();
    const props = { ...input(creativeAssignmentViewFixtureV1({ brief: null })), onReviewDeclinedRemoval };
    const mounted = render(<AskExperience {...props} messages={[]} />);
    const message = { id: 'logo', role: 'user' as const, text: words };
    mounted.rerender(<AskExperience {...props} view={{ ...declined(refusal), execution: 'interpreting' }} messages={[message]} />);
    expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
    mounted.rerender(<AskExperience {...props} view={declined(refusal)} messages={[message]} />);
    expect(onReviewDeclinedRemoval).toHaveBeenCalledExactlyOnceWith(words);
    mounted.rerender(<AskExperience {...props} view={declined(refusal, 3)} messages={[{ ...message, replyDrafted: false }]} />);
    mounted.rerender(<AskExperience {...props} onReviewDeclinedRemoval={vi.fn()} view={declined(refusal, 4)} messages={[{ ...message, replyDrafted: false }]} />);
    expect(onReviewDeclinedRemoval).toHaveBeenCalledOnce();
  });

  it('does not reopen a decline that was already in the thread when Ask mounted', () => {
    const onReviewDeclinedRemoval = vi.fn();
    render(<AskExperience {...input(declined('mark-removal-not-isolated'))} onReviewDeclinedRemoval={onReviewDeclinedRemoval}
      messages={[{ id: 'logo', role: 'user', text: words, replyDrafted: false }]} />);
    expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
  });

  it.each(['Remove this', 'Remove this text'])('opens review once after “%s” declines with a brushed area', text => {
    const photoDocument = createBlankDocument(20, 10);
    useEditorStore.setState({ document: photoDocument });
    setAskMarkedArea({ ...photoDocument, documentId: photoDocument.id }, new Float32Array(200).fill(0.8, 40, 60));
    const onReviewDeclinedRemoval = vi.fn();
    const onSendToEngine = vi.fn();
    const props = { ...input(creativeAssignmentViewFixtureV1({ brief: null })), onReviewDeclinedRemoval, onSendToEngine };
    try {
      const mounted = render(<AskExperience {...props} messages={[]} />);
      const message = { id: 'brushed', role: 'user' as const, text };
      mounted.rerender(<AskExperience {...props} view={{ ...declined('mark-removal-not-isolated'), execution: 'interpreting' }} messages={[message]} />);
      expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
      expect(onSendToEngine).not.toHaveBeenCalled();
      mounted.rerender(<AskExperience {...props} view={declined('mark-removal-not-isolated')} messages={[message]} />);
      expect(onSendToEngine).not.toHaveBeenCalled();
      expect(onReviewDeclinedRemoval).toHaveBeenCalledExactlyOnceWith(text);
      mounted.rerender(<AskExperience {...props} view={declined('mark-removal-not-isolated', 3)} messages={[message]} />);
      expect(onSendToEngine).not.toHaveBeenCalled();
      expect(onReviewDeclinedRemoval).toHaveBeenCalledOnce();
    } finally {
      cleanup();
      resetAskAreaState();
      useEditorStore.setState({ document: null });
    }
  });

  it.each(['cleared', 'stale'] as const)('does not open review if the request’s brush is %s at decline', area => {
    const photoDocument = createBlankDocument(20, 10);
    useEditorStore.setState({ document: photoDocument });
    setAskMarkedArea({ ...photoDocument, documentId: photoDocument.id }, new Float32Array(200).fill(0.8, 40, 60));
    const onReviewDeclinedRemoval = vi.fn();
    const onSendToEngine = vi.fn();
    const props = { ...input(creativeAssignmentViewFixtureV1({ brief: null })), onReviewDeclinedRemoval, onSendToEngine };
    try {
      const mounted = render(<AskExperience {...props} messages={[]} />);
      // A named mark still parses after the brush disappears, so the area check must guard the handoff.
      const message = { id: 'brushed', role: 'user' as const, text: 'Remove this text' };
      mounted.rerender(<AskExperience {...props} view={{ ...declined('mark-removal-not-isolated'), execution: 'interpreting' }} messages={[message]} />);
      act(() => {
        if (area === 'cleared') clearAskMarkedArea(photoDocument);
        else useEditorStore.setState({ document: { ...photoDocument, width: photoDocument.width + 1, revision: photoDocument.revision + 1 } });
      });
      mounted.rerender(<AskExperience {...props} view={declined('mark-removal-not-isolated')} messages={[message]} />);
      expect(onSendToEngine).not.toHaveBeenCalled();
      expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
    } finally {
      cleanup();
      resetAskAreaState();
      useEditorStore.setState({ document: null });
    }
  });

  it('does not hand off a decline once a newer request has replaced it', async () => {
    const onReviewDeclinedRemoval = vi.fn();
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const props = { ...input(creativeAssignmentViewFixtureV1({ brief: null })), onReviewDeclinedRemoval };
    const mounted = render(<AskExperience {...props} messages={[]} />);
    const first = { id: 'logo', role: 'user' as const, text: words };
    const newer = { id: 'logo-2', role: 'user' as const, text: 'Remove the lower-right Mailboxes logo. Keep the brass name plate and its edges.' };
    mounted.rerender(<AskExperience {...props} view={{ ...declined('mark-removal-not-isolated'), execution: 'interpreting' }} messages={[first]} />);
    mounted.rerender(<AskExperience {...props} view={{ ...declined('mark-removal-not-isolated', 3), execution: 'interpreting' }} messages={[first, newer]} />);
    // The first request's decline settles after the newer request was sent: it answers words that are no longer the latest.
    const stale = { ...declined('mark-removal-not-isolated', 4), brief: { ...checked.brief!, originalText: words } };
    mounted.rerender(<AskExperience {...props} view={stale} messages={[first, newer]} />);
    // The newer request drafts.
    mounted.rerender(<AskExperience {...props} view={{ ...checked, viewRevision: 5, brief: { ...checked.brief!, originalText: newer.text } }} messages={[first, newer]} />);
    expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
  });

  it('keeps the decline card when no engine is paired or offered', () => {
    const tools = [
      { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
      { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
    ];
    const props = { ...input(creativeAssignmentViewFixtureV1({ brief: null })), editorCommands: tools, getEditorCommands: () => tools };
    const mounted = render(<AskExperience {...props} messages={[]} />);
    mounted.rerender(<AskExperience {...props} view={declined('mark-removal-not-isolated')} messages={[{ id: 'logo', role: 'user', text: words }]} />);
    expect(document.querySelector('[data-ask-reply]')?.textContent)
      .toBe(`${ASK_COPY.markRemovalDeclined('logo')} ${ASK_COPY.retouchTools('logo', false)}`);
  });
});

it('stops announcing a draft description once that draft is discarded', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const description = 'Cropped to the marked area.';
  const view = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const asked = { ...request, reply: description, replyDrafted: true };
  const mounted = render(<AskExperience {...input(view)} messages={[asked]} />);
  expect(screen.getByRole('status').textContent).toBe(description);
  const discarded = { ...view, currentDraft: null, displayedFrame: null, publicationReview: null, decision: null,
    presentation: 'live-document' as const, viewRevision: view.viewRevision + 1 };
  mounted.rerender(<AskExperience {...input(discarded)} messages={[{ ...asked, discarded: true }]} />);
  expect(screen.getByRole('status').textContent).not.toBe(description);
  // The view keeps its last announcement; with the draft gone, "ready to review" would send the person looking for it.
  mounted.rerender(<AskExperience {...input({ ...discarded, announcement: { id: 'ready', code: 'draft-ready' } })} messages={[{ ...asked, discarded: true }]} />);
  expect(screen.queryByText(ASK_ANNOUNCEMENT_COPY['draft-ready'])).toBeNull();
});
