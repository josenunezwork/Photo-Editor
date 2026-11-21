// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_SET_REVIEW_COPY as SET_COPY } from './askSetCopy';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';

const request = { id: 'first', role: 'user' as const, text: 'make the background white' };
const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn() };
function input(view: AskExperienceProps['view']): AskExperienceProps {
  return { view, photo, messages: [request], draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(),
    onKeep: vi.fn(), presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn() };
}
afterEach(() => { cleanup(); document.getElementById('canvas-workspace')?.remove(); });

it.each(['capacity', 'unsupported'] as const)('keeps the successful draft description after %s and gives the new request its own retained reply', async refusal => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const description = 'The successful draft';
  const view = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const onReply = vi.fn();
  const props = { ...input(view), onReply };
  const mounted = render(<AskExperience {...props} />);
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description);
  const failure = { ...view, reply: null, refusal, viewRevision: view.viewRevision + 1 };
  mounted.rerender(<AskExperience {...props} view={failure} messages={[request, { id: 'failed', role: 'user', text: 'make it fill the frame', replyDrafted: false }]} />);
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description);
  const line = ASK_COPY.requestNotApplied(ASK_REFUSAL_COPY[refusal]);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(line);
  expect(onReply).toHaveBeenLastCalledWith(line, false);
  expect((document.querySelector('[data-ask-keep="bar"]') as HTMLButtonElement).disabled).toBe(false);
  mounted.unmount();
  render(<AskExperience {...props} view={failure} messages={[
    { ...request, reply: description, replyDrafted: true },
    { id: 'failed', role: 'user', text: 'make it fill the frame', replyDrafted: false },
  ]} />);
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description);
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

it('names a draft Ask has not described yet with the words that asked for it, never with a later failed request', async () => {
  const canvas = document.createElement('div'); canvas.id = 'canvas-workspace'; document.body.append(canvas);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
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
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const description = 'The successful draft';
  const view = { ...checked, reply: { kind: 'draft' as const, text: description, parts: [] } };
  const mounted = render(<AskExperience {...input(view)} />);
  const hint = 'That is already as warm as it goes.';
  const hinted = { ...view, viewRevision: view.viewRevision + 1, refusal: 'unsupported' as const,
    reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: hint } };
  mounted.rerender(<AskExperience {...input(hinted)} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(hint);
  expect(screen.getByRole('status').textContent).toBe(ASK_REFUSAL_COPY.unsupported);
  expect(document.querySelector('[data-ask-full-draft-name]')?.textContent).toBe(description);
  mounted.rerender(<AskExperience {...input({ ...hinted, reply: null, viewRevision: hinted.viewRevision + 1 })} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.requestNotApplied(ASK_REFUSAL_COPY.unsupported));
});

it('replaces the spoken set preparation status with ready and kept counts for the same request', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const props = { ...input(checked), setReviewOpen: true,
    messages: [{ ...request, reply: SET_COPY.preparingProgress(0, 10), replyDrafted: true }] };
  const mounted = render(<AskExperience {...props} setReviewStatus={SET_COPY.preparingProgress(0, 10)} />);
  expect(screen.getByRole('status').textContent).toBe(SET_COPY.preparingProgress(0, 10));
  const outcome = { total: 10, drafts: 10, eligible: 10, edgeChecks: 0, subjectChoices: 0, scenes: 0, skipped: 0,
    kept: 0, unchanged: 0, unavailable: 0 };
  const ready = SET_COPY.outcomeCounts(outcome);
  const reply = SET_COPY.replyPreparedSet(outcome, '');
  mounted.rerender(<AskExperience {...props} setReviewStatus={ready}
    messages={[{ ...request, reply: reply, replyDrafted: true }]} />);
  expect(screen.getByRole('status').textContent).toBe(ready);
  expect(document.body.textContent).not.toContain(SET_COPY.preparingProgress(0, 10));
  const kept = SET_COPY.outcomeCounts({ ...outcome, drafts: 6, eligible: 6, kept: 4 });
  mounted.rerender(<AskExperience {...props} setReviewStatus={kept}
    messages={[{ ...request, reply: reply, replyDrafted: true },
      { id: 'kept', role: 'assistant', text: SET_COPY.replyKeptSet(4, 10) }]} />);
  expect(screen.getByRole('status').textContent).toBe(kept);
  expect(document.body.textContent).not.toContain(SET_COPY.preparingProgress(0, 10));
});

it('parks a verified individual draft while set review owns publication and restores its Keep on close', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const keep = vi.fn();
  const props = { ...input(checked), onKeep: keep };
  const mounted = render(<AskExperience {...props} />);
  expect(document.querySelector('[data-ask-keep]')).toBeTruthy();
  mounted.rerender(<AskExperience {...props} setReviewOpen />);
  expect(document.querySelector('[data-ask-keep]')).toBeNull();
  fireEvent.keyDown(document.querySelector('[data-ask-header-options] summary')!, { key: 'k' });
  expect(keep).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...props} />);
  const action = document.querySelector('[data-ask-keep]') as HTMLButtonElement;
  expect(action.disabled).toBe(false);
  fireEvent.click(action);
  expect(keep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
});
