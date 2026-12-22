import { useLibraryStore } from '@/state/libraryStore';
import { ASK_SET_REVIEW_COPY as SET_COPY } from './askSetReviewCopy';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { clearAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { AskConversation, AskReply, askSpokenDurationMs } from './AskConversation';
import { AskExperience } from './AskExperience';
import { ASK_TURN_COPY_CONFIRM_MS } from './AskTurnActions';
import { askTurnKey } from './askTurnFate';
import { ASK_STEP_COPY } from './askStepCopy';
import { ASK_OPEN_PHOTO_COPY } from './askOpenPhotoCopy';
import { ASK_COPY, ASK_SUPPORT_COPY, askWithdrawLabel } from './askCopy';
import { AskDocumentConversations } from './host/askDocumentConversations';

afterEach(cleanup);

/** One clause the runtime could not serve; it stays listed until it is explicitly withdrawn. */
async function withUnmetClause(overrides: Partial<CreativeAssignmentViewV1> = {}): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'clause-unsupported', wording: 'Give it a vintage film look',
    support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
  return { ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, unmet] }, ...overrides };
}

describe('Ask conversation unmet-clause card', () => {
  it('lists what the draft has not done before the follow-ups, with no Draft Steps ledger', async () => {
    const view = await withUnmetClause();
    const { container } = render(<AskConversation view={view} followUps={<button type="button">Review</button>} />);
    const open = screen.getByRole('region', { name: ASK_STEP_COPY.notDone });
    expect(within(open).getByText('Give it a vintage film look')).not.toBeNull();
    expect(open.compareDocumentPosition(screen.getByRole('button', { name: 'Review' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // What the draft did do is the stack's Draft rows; it is not listed a second time, and nothing is "Still to Address".
    expect(container.querySelector('[data-ask-draft-steps]')).toBeNull();
    expect(container.textContent).not.toContain(ASK_COPY.draftSteps);
    expect(container.textContent).not.toContain(ASK_COPY.remaining);
  });

  it('lets go of what was asked before “start over”, and lists it again only when it is asked again', async () => {
    const view = await withUnmetClause();
    const asked = { id: 'm1', role: 'user' as const, text: 'Give it a vintage film look' };
    const reset = { id: 'm2', role: 'user' as const, text: 'start over' };
    const { rerender } = render(<AskConversation view={view} messages={[asked, reset]} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
    rerender(<AskConversation view={view} messages={[asked, reset, { ...asked, id: 'm3' }]} />);
    expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).not.toBeNull();
  });

  it('lists no open parts for a kept graph the photo no longer presents as a draft', async () => {
    // After a Keep the graph stays as `currentDraft` while the photo shows the document; a later refused request moves
    // publication off `committed`, and the kept work must not read as an open draft.
    const view = await withUnmetClause();
    const rendered = render(<AskConversation view={{ ...view, presentation: 'live-document', publication: 'none' }} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
    rendered.rerender(<AskConversation view={view} />);
    expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).not.toBeNull();
  });

  it('says an earlier refused request once on the next draft: in Not Done, and in the record again once that lets it go', async () => {
    const view = await withUnmetClause();
    const messages = [
      { id: 'm1', role: 'user' as const, text: 'Please give it a vintage film look', reply: 'I can’t do that here yet.', replyDrafted: false, requestOrdinal: 1 },
      { id: 'm2', role: 'user' as const, text: 'Add a red balloon', reply: 'I can’t do that here yet.', replyDrafted: false, requestOrdinal: 2 },
      { id: 'm3', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer.', replyDrafted: true, unkept: true, requestOrdinal: 3 },
    ];
    const { container, rerender } = render(<AskConversation view={view} messages={messages} />);
    const rows = () => [...container.querySelectorAll('[data-ask-step-stack] [data-ask-step-primary]')].map(row => row.textContent);
    expect(within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByText('Give it a vintage film look')).not.toBeNull();
    // A refused request the list does not carry keeps its row.
    expect(rows()).toEqual(['Add a red balloon']);
    rerender(<AskConversation view={{ ...view, brief: { ...view.brief!, clauses: view.brief!.clauses.slice(0, -1) } }} messages={messages.filter(message => message.id !== 'm2')} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
    expect(rows()).toEqual(['Please give it a vintage film look']);
  });

  it('keeps an unmet clause visible, with its support named for screen readers', async () => {
    const view = await withUnmetClause();
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_STEP_COPY.notDone });
    expect(within(card).getByRole('heading', { name: ASK_STEP_COPY.notDone })).not.toBeNull();
    expect(within(card).getByText('Give it a vintage film look')).not.toBeNull();
    expect(within(card).getByText(ASK_SUPPORT_COPY.unsupported)).not.toBeNull();
    // The second line says the next step in plain words, not an internal support state.
    expect(ASK_SUPPORT_COPY).toEqual({ executable: '', 'needs-target': 'Brush the part to change', 'needs-clarification': 'Needs your answer',
      guided: 'Use the editor’s tool for this', unsupported: 'Can’t do this yet', 'already-satisfied': 'Already done' });
  });

  it('heads the open parts the same way when the runtime reported a partial result: no Partial Draft heading', async () => {
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: ['branch-1'], clauseIds: ['clause-unsupported'], delegatedResolutionAllowed: false };
    const view = await withUnmetClause({ decision });
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_STEP_COPY.notDone });
    expect(within(card).queryByRole('heading', { name: ASK_COPY.partial })).toBeNull();
  });

  it('clears the unmet-clause card on Keep and Discard', async () => {
    const draftWithUnmet = await withUnmetClause();
    const rendered = render(<AskConversation view={draftWithUnmet} />);
    expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).not.toBeNull();

    const kept = await withUnmetClause({ publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-kept', code: 'committed' } });
    rendered.rerender(<AskConversation view={kept} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();

    const discarded = await withUnmetClause({ currentDraft: null, publication: 'none', publicationReview: null, displayedFrame: null,
      presentation: 'live-document' });
    rendered.rerender(<AskConversation view={discarded} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
  });

  it('never lists steering words or served requests in Still to Address', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const steeringMore = { ...checked.brief!.clauses[0]!, clauseId: 'clause-more', wording: 'more',
      support: 'needs-clarification' as const, assessment: 'unserved' as const, operation: null };
    const steeringLess = { ...checked.brief!.clauses[0]!, clauseId: 'clause-less', wording: 'not that much',
      support: 'needs-clarification' as const, assessment: 'unserved' as const, operation: null };
    const served = { ...checked.brief!.clauses[0]!, clauseId: 'clause-served', wording: 'sharpen the eyes',
      support: 'needs-target' as const, assessment: 'unserved' as const, operation: null };
    const view: CreativeAssignmentViewV1 = {
      ...checked,
      brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, steeringMore, steeringLess, served] },
    };
    render(<AskConversation view={view} messages={[
      { id: 'm1', role: 'user', text: 'make it brighter and warmer', replyDrafted: true },
      { id: 'm2', role: 'user', text: 'more', replyDrafted: true },
      { id: 'm3', role: 'user', text: 'not that much', replyDrafted: true },
      { id: 'm4', role: 'user', text: 'sharpen the eyes', replyDrafted: true },
    ]} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
  });
});

describe('Ask conversation clause withdrawal', () => {
  it('offers one Withdraw per unmet clause, named for that clause, and sends only its id', async () => {
    const view = await withUnmetClause();
    const onWithdrawClause = vi.fn();
    render(<AskConversation view={view} onWithdrawClause={onWithdrawClause} />);
    const withdraw = screen.getByRole('button', { name: askWithdrawLabel('Give it a vintage film look') });
    // The visible label opens the accessible name, so speaking what is on screen reaches it.
    expect(withdraw.textContent).toBe(ASK_COPY.withdraw);
    expect(askWithdrawLabel('Give it a vintage film look').startsWith(ASK_COPY.withdraw)).toBe(true);
    fireEvent.click(withdraw);
    expect(onWithdrawClause).toHaveBeenCalledExactlyOnceWith({ type: 'withdraw-clause',
      clauseId: 'clause-unsupported', context: view.inputContext });
  });

  it('never offers to withdraw work the assignment actually made', async () => {
    // A clause whose support is executable owns an operation and may already be kept; the card
    // may still list it when its assessment is unserved, but Undo — not withdrawal — owns it.
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const attempted = { ...checked.brief!.clauses[0]!, wording: 'Make it warmer', assessment: 'unserved' as const };
    const view: CreativeAssignmentViewV1 = { ...checked, brief: { ...checked.brief!, clauses: [attempted] } };
    render(<AskConversation view={view} onWithdrawClause={vi.fn()} />);
    expect(within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByText('Make it warmer')).not.toBeNull();
    expect(screen.queryByRole('button', { name: askWithdrawLabel('Make it warmer') })).toBeNull();
  });

  it('renders no control at all rather than an inert one when the runtime cannot take the input', async () => {
    const view = await withUnmetClause();
    // No handler bound: the card lists the clause and offers nothing that could only refuse.
    const rendered = render(<AskConversation view={view} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.withdraw })).toBeNull();
    // Bound but currently unavailable: the control is present and says so by being disabled.
    rendered.rerender(<AskConversation view={{ ...view, actions: { ...view.actions, 'withdraw-clause': { enabled: false, reason: 'busy' } } }}
      onWithdrawClause={vi.fn()} />);
    expect((screen.getByRole('button', { name: askWithdrawLabel('Give it a vintage film look') }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Ask conversation first-run body', () => {
  it('renders nothing before a first request, then the brief or the messages once there is one', async () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const rendered = render(<AskConversation view={view} />);
    // ASK6: the first screen is the box. The primer, including that nothing changes until Keep, lives in More Options.
    expect(rendered.container.firstElementChild?.textContent).toBe('');
    expect(screen.queryByText(ASK_OPEN_PHOTO_COPY.invite)).toBeNull();

    const briefed = await creativeAssignmentCheckedViewFixtureV1();
    rendered.rerender(<AskConversation view={briefed} />);
    expect(screen.getByText(briefed.brief!.originalText)).not.toBeNull();

    rendered.rerender(<AskConversation view={view} messages={[{ id: 'message-1', role: 'user', text: 'Make it warmer' }]} />);
    expect(screen.getByText('Make it warmer')).not.toBeNull();
  });
});


describe('Ask compact transcript', () => {
  it('shows the turn in progress whole as a bubble, and an earlier turn as one row that opens to all of its words', () => {
    const words = 'A long request '.repeat(30);
    const { container } = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: words, reply: 'First reply' },
      { id: 'two', role: 'user', text: 'Latest request', reply: 'Latest reply' },
    ]} reply="Latest reply" />);
    // E1-3: the request in progress is a raised bubble, never a bordered box.
    expect(screen.getByText('Latest request').className).toContain('bg-panel-raised');
    expect(screen.getByText('Latest request').closest('li')!.className).not.toContain('border');
    expect(screen.getAllByText('Latest reply')).toHaveLength(1);
    // The earlier turn is one row with no bubble; opening it shows the exact words and the whole reply.
    const row = container.querySelector<HTMLElement>('[data-ask-row-id="one"]')!;
    expect(row.querySelector('[data-ask-turn-bubble]')).toBeNull();
    expect(row.querySelector('[data-ask-step-open]')).toBeNull();
    fireEvent.click(within(row).getByRole('button'));
    expect(row.querySelector('[data-ask-step-words]')!.textContent).toBe(`“${words}”`);
    expect(row.querySelector('[data-ask-step-reply]')!.textContent).toBe('First reply.');
    expect(container.innerHTML).not.toContain('line-clamp');
  });

  it('names an earlier drafted turn as the bar did, with no closing period, and keeps a hint a sentence once opened', () => {
    const { container } = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true },
      { id: 'two', role: 'user', text: 'add a balloon', reply: 'Needs the engine', replyDrafted: false },
      { id: 'three', role: 'user', text: 'Latest request', reply: 'Latest reply' },
    ]} reply="Latest reply" />);
    expect(screen.getByText('Blurred, 7.2 px').getAttribute('data-ask-step-primary')).toBe('true');
    expect(screen.queryByText('Blurred, 7.2 px.')).toBeNull();
    const hint = container.querySelector<HTMLElement>('[data-ask-row-id="two"]')!;
    expect(hint.querySelector('[data-ask-step-primary]')!.textContent).toBe('add a balloon');
    expect(hint.querySelector('[data-ask-step-state]')!.textContent).toBe(ASK_STEP_COPY.state['no-change']);
    fireEvent.click(within(hint).getByRole('button'));
    expect(within(hint).getByText('Needs the engine.')).toBeTruthy();
  });

  it('marks discarded exchanges without claiming their reply still applies', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'Discard this', reply: 'Old draft', discarded: true },
    ]} reply="Old draft" />);
    expect(screen.getByText(ASK_STEP_COPY.state['not-kept'])).toBeTruthy();
    expect(screen.queryByText('Old draft')).toBeNull();
  });

  it('does not show an unmet card when no work was drafted', async () => {
    render(<AskConversation view={await withUnmetClause({ currentDraft: null, publication: 'none' })} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
  });
});

it('keeps an unserved request card hidden when an older draft changes strength', async () => {
  const view = await withUnmetClause({ reply: { kind: 'draft', text: 'Warmer', parts: [] } });
  render(<AskConversation view={view} messages={[{ id: 'hint', role: 'user', text: 'Add a balloon', reply: 'Needs the engine', replyDrafted: false }]} />);
  expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
});

it('keeps a request reply inside its exchange when button outcomes follow it', () => {
  render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
    { id: 'skip', role: 'user', text: 'Skip #9', reply: 'Skipped #9.' },
    { id: 'keep', role: 'assistant', text: 'Kept 1 photo.' },
    { id: 'undo', role: 'assistant', text: 'Reverted #1 only.' },
  ]} reply="Skipped #9." />);
  const entries = screen.getAllByRole('listitem');
  expect(within(entries[0]!).getByText('Skipped #9.')).toBeTruthy();
  expect(within(entries[1]!).getByText('Kept 1 photo.')).toBeTruthy();
  expect(within(entries[2]!).getByText('Reverted #1 only.')).toBeTruthy();
  expect(screen.getAllByText('Skipped #9.')).toHaveLength(1);
});

it('offers an explicit saved-version route on a kept-result message, including after a transcript remount', () => {
  const before = useLibraryStore.getState().projects;
  useLibraryStore.setState({ projects: [{ id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Saved product', addedAt: 1, thumbnail: null, width: 4000, height: 3000, layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'saved' } }] }] });
  const onReviewSavedPhoto = vi.fn();
  const savedPhotos = [{ projectId: 'project', photoId: 'photo' }];
  const mounted = render(<AskConversation view={creativeAssignmentViewFixtureV1()} onReviewSavedPhoto={onReviewSavedPhoto}
    messages={[{ id: 'kept', role: 'assistant', text: SET_COPY.replyKeptSet(1, 1), savedPhotos }]} />);
  fireEvent.click(screen.getByText(SET_COPY.savedPhotos(1)));
  fireEvent.click(screen.getByRole('button', { name: SET_COPY.savedPhotoVersions('Saved product') }));
  expect(onReviewSavedPhoto).toHaveBeenCalledExactlyOnceWith(savedPhotos[0]);
  mounted.unmount();
  useLibraryStore.setState({ projects: before });
});

describe('the light after Keep', () => {
  const stage = () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace';
    workspace.getBoundingClientRect = () => ({ left: 100, top: 100, width: 800, height: 600, right: 900, bottom: 700, x: 100, y: 100, toJSON: () => ({}) });
    const history = document.createElement('button'); history.dataset.askPanelRailButton = 'history';
    history.getBoundingClientRect = () => ({ left: 1392, top: 185, width: 44, height: 44, right: 1436, bottom: 229, x: 1392, y: 185, toJSON: () => ({}) });
    document.body.append(workspace, history);
    return () => { workspace.remove(); history.remove(); document.querySelectorAll('.energy-drain, .energy-landing').forEach(element => element.remove()); };
  };

  it('leaves the photo for the History button once, when a Keep is seen, and not for a receipt that was already there', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const clear = stage();
    try {
      const shown = render(<AskConversation view={view} reply="Warmer, +38%." replyKind="reply" />);
      expect(document.querySelector('.energy-drain')).toBeNull();
      shown.rerender(<AskConversation view={view} reply="Kept." replyKind="kept" />);
      const flight = document.querySelector<HTMLElement>('.energy-drain')!;
      expect([flight.style.left, flight.style.top]).toEqual(['500px', '400px']);
      expect(document.querySelectorAll('.energy-landing')).toHaveLength(1);
      shown.rerender(<AskConversation view={view} reply="Kept." replyKind="kept" replyDetail="Warmer" />);
      expect(document.querySelectorAll('.energy-drain')).toHaveLength(1);
      shown.unmount();
      document.querySelectorAll('.energy-drain, .energy-landing').forEach(element => element.remove());
      render(<AskConversation view={view} reply="Kept." replyKind="kept" />);
      expect(document.querySelector('.energy-drain')).toBeNull();
    } finally { clear(); }
  });
});

describe('the spoken reveal', () => {
  const view = creativeAssignmentViewFixtureV1();
  const messages = [{ id: 'm1', role: 'user' as const, text: 'Make it warmer', requestOrdinal: 1 }];
  const reduce = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const spy = () => {
    const animate = vi.fn(function animate(this: HTMLElement) { return { cancel: () => undefined, onfinish: null } as unknown as Animation; });
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    return animate;
  };
  afterEach(() => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate; });

  it('times the sweep at a 120 ms base plus 16 ms a word, held inside 120 to 320 ms', () => {
    expect(askSpokenDurationMs('Warmer.')).toBe(136);
    expect(askSpokenDurationMs('One two three four five six seven eight nine ten')).toBe(280);
    expect(askSpokenDurationMs(Array.from({ length: 60 }, () => 'word').join(' '))).toBe(320);
  });

  it('sweeps a reply that arrives while Ask is open, and leaves the sentence as one text node', () => {
    reduce(false);
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={messages} reply={null} />);
    expect(animate.mock.calls.filter(call => (call as unknown as [Keyframe[]])[0][0]?.maskImage)).toHaveLength(0);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38%." />);
    const line = document.querySelector<HTMLElement>('[data-ask-reply="true"]')!;
    expect(line.textContent).toBe('Warmer, +38%.');
    expect(line.childNodes).toHaveLength(1);
    const sweeps = animate.mock.contexts.flatMap((context, index) => (animate.mock.calls[index] as unknown as [Keyframe[]])[0][0]?.maskImage ? [context] : []);
    expect(sweeps).toEqual([line]);
  });

  it('shows a reply that was already there when the thread opened without playing it', () => {
    reduce(false);
    const animate = spy();
    render(<AskConversation view={view} messages={messages} reply="Warmer, +38%." />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Warmer, +38%.');
    expect(animate).not.toHaveBeenCalled();
  });

  it('is still under reduced motion: the line is there and nothing animates', () => {
    reduce(true);
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={messages} reply={null} working={{ line: 'Reading…', action: null }} />);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38%." />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Warmer, +38%.');
    expect(animate).not.toHaveBeenCalled();
  });

  it('crossfades a working sentence into the next, leaving the old one behind only while it fades', () => {
    reduce(false);
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={messages} working={{ line: 'Reading your request', action: null }} />);
    expect(document.querySelector('[data-ask-working-leaving]')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={messages} working={{ line: 'Drafting the change', action: null }} />);
    const ghost = document.querySelector('[data-ask-working-leaving]')!;
    expect(ghost.textContent).toBe('Reading your request');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(animate.mock.calls.some(call => JSON.stringify((call as unknown as [Keyframe[]])[0]) === JSON.stringify([{ opacity: 1 }, { opacity: 0 }]))).toBe(true);
    expect(screen.getByText('Drafting the change')).not.toBeNull();
  });
});

describe('the mark on each reply', () => {
  const view = creativeAssignmentViewFixtureV1();
  const request = [{ id: 'm1', role: 'user' as const, text: 'Make it warmer', requestOrdinal: 1 }];
  type Animated = { animate?: unknown };
  const spy = () => {
    const animate = vi.fn(function animate(this: Element) { return { cancel: () => undefined, onfinish: null } as unknown as Animation; });
    (Element.prototype as Animated).animate = animate;
    return animate;
  };
  const drawn = (animate: ReturnType<typeof spy>) => animate.mock.contexts.filter(context => (context as Element).closest('[data-ask-turn-glyph]'));
  afterEach(() => { vi.unstubAllGlobals(); delete (Element.prototype as Animated).animate; });

  it('puts the kept mark before "Kept." and the undone mark before "Undone.", and none before a plain reply', () => {
    const shown = render(<AskConversation view={view} messages={request} reply="Warmer, +38%." />);
    expect(document.querySelector('[data-ask-turn-glyph]')).toBeNull();
    for (const kind of ['kept', 'undone'] as const) {
      shown.rerender(<AskConversation view={view} messages={request} reply={kind === 'kept' ? 'Kept.' : ASK_COPY.replyUndone} replyKind={kind} />);
      const line = document.querySelector<HTMLElement>('[data-ask-reply="true"]')!;
      const marks = document.querySelectorAll('[data-ask-thread-row="reply"] [data-ask-turn-glyph]');
      expect([...marks].map(mark => mark.getAttribute('data-ask-turn-glyph'))).toEqual([kind]);
      expect(marks[0]!.nextElementSibling).toBe(line);
      expect(marks[0]!.getAttribute('aria-hidden')).toBe('true');
      // The row the panel scrolls into view is still the line's own parent.
      expect(line.parentElement!.getAttribute('data-ask-thread-row')).toBe('reply');
      expect(line.getAttribute('data-ask-kept-receipt')).toBe(kind === 'kept' ? 'true' : null);
      expect(line.childNodes).toHaveLength(1);
    }
  });

  it('draws the mark for a Keep seen from here, and leaves a receipt already on screen still', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={request} reply="Warmer, +38%." />);
    shown.rerender(<AskConversation view={view} messages={request} reply="Kept." replyKind="kept" />);
    expect(document.querySelector('[data-ask-turn-glyph="kept"]')!.getAttribute('data-drawn')).toBe('true');
    expect(drawn(animate).length).toBeGreaterThan(0);
    shown.unmount();
    animate.mockClear();
    render(<AskConversation view={view} messages={request} reply="Kept." replyKind="kept" />);
    expect(document.querySelector('[data-ask-turn-glyph="kept"]')!.getAttribute('data-drawn')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  /** Puts one Ask Keep for these words in History's Undo (or Redo) stack, as a Keep and its Undo would. */
  const keepInHistory = async (stack: 'undoStack' | 'redoStack', words: readonly string[], turns: readonly string[] = []) => {
    const { useEditorStore } = await import('@/state/editorStore');
    const { rememberAskKeepReceipt } = await import('./host/askDocumentConversations');
    const before = useEditorStore.getState().history;
    const command = { label: 'Keep' } as unknown as (typeof before.undoStack)[number];
    rememberAskKeepReceipt(command, { restorable: null, requests: words, turns });
    useEditorStore.setState({ history: { ...before, [stack]: [command] } });
    return () => useEditorStore.setState({ history: before });
  };

  it('gives each earlier turn one row with the state its own fate says, and heads the stack once a step is kept', async () => {
    const restore = await keepInHistory('undoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    onTestFinished(restore);
    render(<AskConversation view={view} messages={[
      { id: 'kept', role: 'user', text: 'Make it warmer', reply: 'Warmer, +38%', replyDrafted: true, unkept: false },
      { id: 'draft', role: 'user', text: 'Blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true },
      { id: 'gone', role: 'user', text: 'Crop it', reply: 'Cropped', replyDrafted: true, unkept: false, discarded: true },
      { id: 'saved', role: 'user', text: 'From last week', reply: 'Brighter' },
      { id: 'hint', role: 'user', text: 'Make it nicer', reply: 'Nothing to change', replyDrafted: false },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-ask-step-stack] [data-ask-step]')];
    expect(rows.map(row => row.dataset.askStep)).toEqual(['kept', 'draft', 'not-kept', 'earlier', 'no-change']);
    expect(rows.map(row => row.querySelector('[data-ask-turn-glyph]')!.getAttribute('data-ask-turn-glyph'))).toEqual(['kept', 'draft', 'discarded', 'said', 'said']);
    expect(rows.map(row => row.querySelector('[data-ask-step-primary]')!.textContent)).toEqual(['Warmer, +38%', 'Blurred, 7.2 px', 'Crop it', 'From last week', 'Make it nicer']);
    expect(rows.map(row => row.querySelector('[data-ask-step-state]')?.textContent ?? '')).toEqual(['Kept', 'Draft', 'Discarded', '', 'No change']);
    expect(screen.getByText('Warmer, +38%').className).toContain('text-primary');
    expect(screen.getByText('Crop it').className).toContain('text-muted');
    expect(screen.getByRole('heading', { name: ASK_STEP_COPY.heading })).toBeTruthy();
    // Each row is one 24 px line, and the latest request is not in the stack.
    for (const row of rows) expect(row.firstElementChild!.className).toContain('h-6');
    expect(document.querySelector('[data-ask-step-stack] [data-ask-row-id="latest"]')).toBeNull();
    expect(document.querySelector('[data-ask-now] [data-ask-row-id="latest"] [data-ask-turn-bubble]')).not.toBeNull();
    expect(document.querySelectorAll('[data-ask-turn-glyph][data-drawn]')).toHaveLength(0);
  });

  it('keeps a row\'s state when later turns arrive: the mark is the turn\'s own, never its position', async () => {
    const restore = await keepInHistory('undoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    onTestFinished(restore);
    const kept = { id: 'kept', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer, +38%', replyDrafted: true, unkept: false };
    const later = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `later-${index}`, role: 'user' as const, text: `Request ${index}` }));
    const shown = render(<AskConversation view={view} messages={[kept, ...later(1)]} reply={null} />);
    const state = () => document.querySelector('[data-ask-row-id="kept"]')!.getAttribute('data-ask-step');
    expect(state()).toBe('kept');
    shown.rerender(<AskConversation view={view} messages={[kept, ...later(3)]} reply={null} />);
    expect(state()).toBe('kept');
  });

  it('heads the stack only once it holds a kept step', () => {
    render(<AskConversation view={view} messages={[
      { id: 'hint', role: 'user', text: 'Make it nicer', reply: 'Nothing to change', replyDrafted: false },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    expect(screen.queryByRole('heading', { name: ASK_STEP_COPY.heading })).toBeNull();
  });

  it('folds neighbouring tries that left nothing into one line that opens in place', () => {
    render(<AskConversation view={view} messages={[
      { id: 'a', role: 'user', text: 'Crop it', reply: 'Cropped', replyDrafted: true, discarded: true },
      { id: 'b', role: 'user', text: 'Crop tighter', reply: 'Cropped', replyDrafted: true, discarded: true },
      { id: 'c', role: 'user', text: 'Crop wide', reply: 'Cropped', replyDrafted: true, discarded: true },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    expect(document.querySelectorAll('[data-ask-step]')).toHaveLength(0);
    const fold = screen.getByRole('button', { name: ASK_STEP_COPY.foldNotKept(3) });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect([...document.querySelectorAll('[data-ask-step-fold] [data-ask-step]')].map(row => row.getAttribute('data-ask-row-id'))).toEqual(['a', 'b', 'c']);
  });

  it('opens one row at a time', () => {
    render(<AskConversation view={view} messages={[
      { id: 'one', role: 'user', text: 'Blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true },
      { id: 'two', role: 'user', text: 'Warm it', reply: 'Warmer, +38%', replyDrafted: true, unkept: true },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    const toggles = [...document.querySelectorAll<HTMLElement>('[data-ask-step-toggle]')];
    fireEvent.click(toggles[0]!);
    expect(document.querySelectorAll('[data-ask-step-open]')).toHaveLength(1);
    fireEvent.click(toggles[1]!);
    expect(document.querySelectorAll('[data-ask-step-open]')).toHaveLength(1);
    expect(document.querySelector('[data-ask-row-id="two"] [data-ask-step-open]')).not.toBeNull();
    fireEvent.click(toggles[1]!);
    expect(document.querySelectorAll('[data-ask-step-open]')).toHaveLength(0);
  });

  it('mounts a caller\'s action at a row\'s right edge, outside the row\'s own button', () => {
    render(<AskConversation view={view} rowAction={turn => turn.id === 'one' ? <button type="button">Undo</button> : null} messages={[
      { id: 'one', role: 'user', text: 'Blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.closest('[data-ask-row-id]')!.getAttribute('data-ask-row-id')).toBe('one');
    expect(undo.closest('[data-ask-step-toggle]')).toBeNull();
  });

  it('opens History from a kept turn\'s mark without touching History', async () => {
    const { useAgentWorkspaceStore } = await import('@/lib/shell/agentWorkspaceLayout');
    const { useEditorStore } = await import('@/state/editorStore');
    const editor = useEditorStore.getState();
    const focusPanel = vi.spyOn(editor, 'focusPanel').mockImplementation(() => undefined);
    const requestPanelDockFocus = vi.spyOn(editor, 'requestPanelDockFocus').mockImplementation(() => undefined);
    useAgentWorkspaceStore.setState({ askDockExpanded: false });
    const restore = await keepInHistory('undoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    const history = useEditorStore.getState().history;
    try {
      render(<AskConversation view={view} messages={[
        { id: 'kept', role: 'user', text: 'Make it warmer', reply: 'Warmer, +38%', replyDrafted: true, unkept: false },
        { id: 'latest', role: 'user', text: 'Latest request' },
      ]} reply={null} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show in History' }));
      expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(true);
      expect(focusPanel).toHaveBeenCalledWith('history');
      expect(requestPanelDockFocus).toHaveBeenCalledWith('history');
      expect(useEditorStore.getState().history).toBe(history);
    } finally { focusPanel.mockRestore(); requestPanelDockFocus.mockRestore(); useAgentWorkspaceStore.setState({ askDockExpanded: false }); restore(); }
  });

  it('never marks a turn Kept once its Keep was undone and the draft did not come back', async () => {
    const turns = [
      { id: 'kept', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer, +38%', replyDrafted: true, unkept: false },
      { id: 'latest', role: 'user' as const, text: 'Latest request' },
    ];
    // Undone plainly: the Keep waits in Redo, the turn's flags still read kept.
    const restore = await keepInHistory('redoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    const shown = render(<AskConversation view={view} messages={turns} reply={null} />);
    expect(document.querySelector<HTMLElement>('[data-ask-row-id="kept"]')!.dataset.askStep).toBe('undone');
    expect(document.querySelector('[data-ask-row-id="kept"] [data-ask-step-state]')!.textContent).toBe(ASK_STEP_COPY.state.undone);
    expect(screen.getByRole('img', { name: 'Undone' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show in History' })).toBeNull();
    expect(screen.getByText('Warmer, +38%').className).toContain('text-secondary');
    shown.unmount();
    restore();
    // Redo cleared too: nothing can say the Keep stands, so the turn carries no Kept mark.
    render(<AskConversation view={view} messages={turns} reply={null} />);
    expect(document.querySelector<HTMLElement>('[data-ask-row-id="kept"]')!.dataset.askStep).toBe('earlier');
    expect(document.querySelector('[data-ask-row-id="kept"] [data-ask-step-state]')).toBeNull();
    expect(document.querySelector('[data-ask-turn-glyph="kept"]')).toBeNull();
  });

  it('draws no Earlier divider when new rows join a reopened thread', () => {
    const saved = [{ id: 'old', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer' }];
    const shown = render(<AskConversation view={view} messages={saved} reply="Warmer." />);
    shown.rerender(<AskConversation view={view} messages={[...saved, { id: 'new', role: 'user', text: 'Blur it' }, { id: 'newer', role: 'user', text: 'More' }]} reply={null} />);
    expect(screen.queryByRole('separator')).toBeNull();
    expect(document.querySelector('[data-ask-earlier-divider]')).toBeNull();
  });

});

describe('the outcome row mark', () => {
  const view = creativeAssignmentViewFixtureV1();
  const messages = [{ id: 'm1', role: 'user' as const, text: 'Add a balloon' }];
  const line = 'I can’t make part of this change yet. Open Ideas to see what works on this photo.';

  it('puts a still mark before the words, hidden from screen readers, and leaves the words as they were', () => {
    render(<AskConversation view={view} messages={messages} outcome={{ line, action: null, retry: false }} />);
    const row = document.querySelector('[data-ask-outcome="true"]')!;
    const mark = row.querySelector('[data-ask-outcome-mark]')!;
    expect(mark.getAttribute('data-ask-outcome-mark')).toBe('cannot');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(row.textContent).toBe(line);
    const sentence = row.querySelector('p')!;
    expect(sentence.textContent).toBe(line);
    expect(sentence.firstElementChild?.getAttribute('data-ask-outcome-seat')).toBe('still');
    expect(sentence.className).toContain('text-primary');
  });

  it('keeps the still mark when Try Again is pressed (only a real run shows working), without stopping the press', () => {
    const onRetry = vi.fn();
    render(<AskConversation view={view} messages={messages} outcome={{ line: 'Something went wrong while preparing this edit. Try again.',
      action: <button type="button" data-ask-outcome-retry="true" onClick={onRetry}>{ASK_COPY.tryAgain}</button>, retry: true }} />);
    const row = document.querySelector('[data-ask-outcome="true"]')!;
    expect(row.querySelector('[data-ask-outcome-mark]')?.getAttribute('data-ask-outcome-mark')).toBe('retry');
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.tryAgain }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(row.querySelector('[data-ask-outcome-seat]')?.getAttribute('data-ask-outcome-seat')).toBe('still');
    expect(row.querySelector('[data-ask-outcome-seat] [data-energy-mark="working"]')).toBeNull();
  });
});

describe('Ask conversation: Ask Again in an opened row', () => {
  const requests = [
    { id: 'r1', role: 'user' as const, text: 'Make it warmer' },
    { id: 'a1', role: 'assistant' as const, text: 'Warmer, +38%.' },
    { id: 'r2', role: 'user' as const, text: 'Brighten the sky' },
  ];
  const open = (rowId: string) => fireEvent.click(document.querySelector(`[data-ask-row-id="${rowId}"] [data-ask-step-toggle]`)!);
  const again = (rowId: string) => document.querySelector(`[data-ask-row-id="${rowId}"] [data-ask-turn-again]`);

  it('offers the action only once a row is open, and reuses that request through the given path', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-turn-again]')).toBeNull();
    open('r1');
    expect(again('r1')!.textContent).toBe(ASK_STEP_COPY.askAgain);
    fireEvent.click(again('r1')!);
    expect(onUseRequestAsDraft).toHaveBeenCalledWith('r1', again('r1'));
    // A note from Ask has no words of the person's to ask again; the turn in progress has no hover control.
    open('a1');
    expect(again('a1')).toBeNull();
    expect(again('r2')).toBeNull();
  });

  it('is not rendered where no reuse path is bound', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} />);
    open('r1');
    expect(document.querySelector('[data-ask-turn-again]')).toBeNull();
  });

  it('takes More Options\' review path, named for it, while the box holds unsent words', () => {
    const onUseRequestAsDraft = vi.fn();
    const onReviewRequestReplacement = vi.fn();
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={onUseRequestAsDraft}
      onReviewRequestReplacement={onReviewRequestReplacement} />);
    open('r1');
    const button = again('r1')!;
    expect(button.getAttribute('aria-label')).toBe(ASK_STEP_COPY.askAgainReview);
    fireEvent.click(button);
    expect(onReviewRequestReplacement).toHaveBeenCalledWith('r1', button);
    expect(onUseRequestAsDraft).not.toHaveBeenCalled();
  });

  it('offers Copy on an opened earlier step row and copies its exact prompt', async () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    onTestFinished(() => {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    });
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={vi.fn()} />);
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-copy]')).toBeNull();
    open('r1');
    const copy = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-copy]')!;
    expect(copy).not.toBeNull();
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Make it warmer');
    await waitFor(() => {
      expect(copy.textContent).toBe(ASK_STEP_COPY.copied);
    });
  });
});

describe('Ask conversation: Ask Again and Copy on a settled latest turn', () => {
  const stubClipboard = () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    onTestFinished(() => {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    });
    return writeText;
  };

  it('offers Ask Again and Copy on a settled latest user turn, wiring Ask Again and replacement review plus Copy', async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const writeText = stubClipboard();
    const onUseRequestAsDraft = vi.fn();
    const onReviewRequestReplacement = vi.fn();
    const keptTurn = [{ id: 'r1', role: 'user' as const, text: 'Warm up the table and keep the label neutral', reply: 'Warmer', replyDrafted: true, unkept: false }];
    const rendered = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={keptTurn}
      reply="Kept." replyKind="kept" onUseRequestAsDraft={onUseRequestAsDraft} />);

    const againButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-again]')!;
    const copyButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-copy]')!;
    expect(againButton).not.toBeNull();
    expect(copyButton).not.toBeNull();
    fireEvent.click(againButton);
    expect(onUseRequestAsDraft).toHaveBeenCalledWith('r1', againButton);

    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Warm up the table and keep the label neutral');
    expect(copyButton.textContent).toBe(ASK_STEP_COPY.copied);
    act(() => { vi.advanceTimersByTime(ASK_TURN_COPY_CONFIRM_MS); });
    expect(copyButton.textContent).toBe(ASK_STEP_COPY.copy);

    // When the box holds unsent words, Ask Again takes the replacement-review path with its label.
    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={keptTurn}
      reply="Kept." replyKind="kept" onUseRequestAsDraft={onUseRequestAsDraft}
      onReviewRequestReplacement={onReviewRequestReplacement} />);
    const reviewButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-again]')!;
    expect(reviewButton.getAttribute('aria-label')).toBe(ASK_STEP_COPY.askAgainReview);
    fireEvent.click(reviewButton);
    expect(onReviewRequestReplacement).toHaveBeenCalledWith('r1', reviewButton);

    // Refused reuse keeps the button focusable and inert.
    onReviewRequestReplacement.mockClear();
    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={keptTurn}
      reply="Kept." replyKind="kept" onUseRequestAsDraft={onUseRequestAsDraft}
      onReviewRequestReplacement={onReviewRequestReplacement}
      requestDraftDisabledReason="Finish typing first." requestDraftReasonId="reuse-reason" />);
    const disabledButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-again]')!;
    expect(disabledButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(disabledButton);
    expect(onReviewRequestReplacement).not.toHaveBeenCalled();
  });

  it('keeps Ask Again and Copy in place but shows them only on hover or focus of their request', () => {
    stubClipboard();
    const turn = [{ id: 'r1', role: 'user' as const, text: 'Make it warmer' }];
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={turn}
      outcome={{ line: 'Needs the image engine.', action: null, retry: false }} onUseRequestAsDraft={vi.fn()} />);
    const row = document.querySelector<HTMLElement>('[data-ask-row-id="r1"] [data-ask-latest-actions]')!;
    const classes = row.className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100']));
    // Height stays reserved (no hidden/display toggle), and the li is the group that reveals it.
    expect(classes).not.toContain('hidden');
    expect(row.closest('li')!.classList.contains('group')).toBe(true);
    expect(row.querySelector('[data-ask-turn-again]')).not.toBeNull();
  });

  it('offers Ask Again and Copy after a refusal outcome, and hides them while working, waiting, acknowledged, or unkept draft', () => {
    stubClipboard();
    const onUseRequestAsDraft = vi.fn();
    const baseTurn = [{ id: 'r1', role: 'user' as const, text: 'Remove the price sticker' }];
    const rendered = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={baseTurn}
      outcome={{ line: 'Needs the image engine.', action: null, retry: false }} onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-again]')).not.toBeNull();
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-copy]')).not.toBeNull();

    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={baseTurn}
      working={{ line: 'Reading your request', action: null }} onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-latest-actions]')).toBeNull();

    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={baseTurn}
      waiting={{ sentence: 'Click the product.', onCancel: vi.fn() }} onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-latest-actions]')).toBeNull();

    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[]}
      acknowledged={{ id: 'ack-1', text: 'Make it warmer' }} onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-latest-actions]')).toBeNull();

    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()}
      messages={[{ id: 'r1', role: 'user', text: 'Make it warmer', reply: 'Warmer', replyDrafted: true, unkept: true }]}
      reply="Warmer." onUseRequestAsDraft={onUseRequestAsDraft} />);
    expect(document.querySelector('[data-ask-latest-actions]')).toBeNull();
  });

  it('drops Ask Again, keeps Copy, while the outcome carries its own retry chip', () => {
    stubClipboard();
    const turn = [{ id: 'r1', role: 'user' as const, text: 'Make it warmer' }];
    const line = 'Something went wrong while preparing this edit. Try again.';
    const chip = <button type="button" data-ask-outcome-retry="true">{ASK_COPY.tryAgain}</button>;
    const rendered = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={turn}
      outcome={{ line, action: chip, retry: true }} onUseRequestAsDraft={vi.fn()} />);
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-again]')).toBeNull();
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-copy]')).not.toBeNull();
    expect(document.querySelectorAll('[data-ask-outcome-retry]')).toHaveLength(1);
    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={turn}
      outcome={{ line, action: null, retry: false }} onUseRequestAsDraft={vi.fn()} />);
    expect(document.querySelector('[data-ask-row-id="r1"] [data-ask-turn-again]')).not.toBeNull();
  });

  it('marks a single-turn restored thread with the earlier-session notice, without duplicating it for multi-turn threads', () => {
    const singleKey = JSON.stringify(['project', 1, 'photo-single-restored']);
    const multiKey = JSON.stringify(['project', 1, 'photo-multi-restored']);
    writeAskPhotoConversation(singleKey, [{ id: 'ask-message-1', role: 'user', text: 'Make it brighter', reply: 'Brighter' }]);
    writeAskPhotoConversation(multiKey, [
      { id: 'ask-message-1', role: 'user', text: 'Make it brighter', reply: 'Brighter' },
      { id: 'ask-message-2', role: 'user', text: 'Make it warmer', reply: 'Warmer' },
    ]);
    onTestFinished(() => {
      clearAskPhotoConversation(singleKey);
      clearAskPhotoConversation(multiKey);
    });
    const store = new AskDocumentConversations();
    const singleRestored = store.visit('photo-single-restored', singleKey).messages;
    const multiRestored = store.visit('photo-multi-restored', multiKey).messages;

    const rendered = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={singleRestored}
      onUseRequestAsDraft={vi.fn()} />);
    expect(screen.getAllByText(ASK_STEP_COPY.earlierSession)).toHaveLength(1);
    expect(document.querySelector('[data-ask-step-earlier="true"]')).not.toBeNull();
    expect(document.querySelector('[data-ask-row-id="ask-message-1"] [data-ask-step-reuse]')).not.toBeNull();

    rendered.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={multiRestored}
      onUseRequestAsDraft={vi.fn()} />);
    expect(screen.getAllByText(ASK_STEP_COPY.earlierSession)).toHaveLength(1);
  });

  it('fills the request box without sending when clicking Ask Again on the latest settled turn in AskExperience', () => {
    const onInput = vi.fn();
    const onDraftChange = vi.fn();
    const keptTurn = [{ id: 'r1', role: 'user' as const, text: 'Warm up the table and keep the label neutral', reply: 'Warmer', replyDrafted: true, unkept: false }];
    const onUseRequestAsDraft = vi.fn((messageId: string) => {
      const match = keptTurn.find(entry => entry.id === messageId);
      if (!match) return { code: 'refused' as const, reason: 'unavailable' as const };
      onDraftChange({ text: match.text, context: null });
      return { code: 'staged' as const };
    });
    render(<AskExperience
      view={creativeAssignmentViewFixtureV1({ publication: 'committed', presentation: 'live-document' })}
      messages={keptTurn}
      draft={{ text: '', context: null }}
      onDraftChange={onDraftChange}
      onInput={onInput}
      onKeep={vi.fn()}
      onUseRequestAsDraft={onUseRequestAsDraft}
      presentation="column"
      activeBody="conversation"
      onBodyChange={vi.fn()}
      onShowEditorPanels={vi.fn()}
      onRequestReview={vi.fn()} />);

    const againButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="r1"] [data-ask-turn-again]')!;
    expect(againButton).not.toBeNull();
    fireEvent.click(againButton);
    expect(onUseRequestAsDraft).toHaveBeenCalledExactlyOnceWith('r1');
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: 'Warm up the table and keep the label neutral', context: null });
    expect(onInput).not.toHaveBeenCalled();
  });
});

describe('Ask conversation: answering an open part from the change list', () => {
  it('puts an open row\'s words in the box through the given path, and disables the rows with the refusal as title', async () => {
    const view = await withUnmetClause();
    const onUseWordsAsDraft = vi.fn();
    const shown = render(<AskConversation view={view} onUseWordsAsDraft={onUseWordsAsDraft} />);
    const row = document.querySelector<HTMLButtonElement>('[data-ask-change-answer]')!;
    fireEvent.click(row);
    expect(onUseWordsAsDraft).toHaveBeenCalledWith('Give it a vintage film look', row);
    const refusal = 'Send or clear your words before using an earlier request.';
    shown.rerender(<AskConversation view={view} onUseWordsAsDraft={onUseWordsAsDraft} wordsDraftDisabledReason={refusal} />);
    const disabled = document.querySelector<HTMLButtonElement>('[data-ask-change-answer]')!;
    expect(disabled.disabled).toBe(true);
    expect(disabled.title).toBe(refusal);
  });
});

describe('Ask conversation: Ask’s own lines carry no visible caption', () => {
  it('names an Ask line "Ask" for screen readers only', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[{ id: 'u1', role: 'user', text: 'warmer' }, { id: 'a1', role: 'assistant', text: 'Made it warmer.' }]} />);
    const caption = screen.getByText(ASK_COPY.assistant);
    expect(caption.className.split(/\s+/u)).toContain('sr-only');
    expect(caption.className.split(/\s+/u)).not.toContain('mb-1');
  });
});

describe('Ask conversation: the kept row names the change once', () => {
  it('reads the mark, the change at 13 px primary, Kept. for screen readers only, then Undo', () => {
    render(<AskReply line="Kept." kind="kept" detail="Warmer +26%" action={<button type="button">Undo</button>} />);
    const row = document.querySelector('[data-ask-thread-row="reply"]')!;
    const summary = row.querySelector<HTMLElement>('[data-ask-kept-summary="true"]')!;
    const line = row.querySelector<HTMLElement>('[data-ask-reply="true"]')!;
    expect(summary.textContent).toBe('Warmer +26%');
    expect(summary.className.split(/\s+/u)).toEqual(expect.arrayContaining(['text-[13px]', 'text-primary']));
    expect(line.textContent).toBe('Kept.');
    expect(line.getAttribute('data-ask-kept-receipt')).toBe('true');
    expect(line.className).toBe('sr-only');
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(summary.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps Kept. visible when no change is named', () => {
    render(<AskReply line="Kept." kind="kept" />);
    expect(document.querySelector('[data-ask-reply="true"]')!.className).not.toContain('sr-only');
    expect(document.querySelector('[data-ask-kept-summary]')).toBeNull();
  });
});
