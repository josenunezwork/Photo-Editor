import { useLibraryStore } from '@/state/libraryStore';
import { ASK_SET_REVIEW_COPY as SET_COPY } from './askSetCopy';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskConversation, askSpokenDurationMs } from './AskConversation';
import { askTurnKey } from './askTurnFate';
import { ASK_TURN_ACTIONS_COPY } from './askTurnActionsCopy';
import { ASK_OPEN_PHOTO_COPY } from './askOpenPhotoCopy';
import { ASK_COPY, ASK_SUPPORT_COPY, askWithdrawLabel } from './askCopy';

afterEach(cleanup);

/** One clause the runtime could not serve; it stays listed until it is explicitly withdrawn. */
async function withUnmetClause(overrides: Partial<CreativeAssignmentViewV1> = {}): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'clause-unsupported', wording: 'Give it a vintage film look',
    support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
  return { ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, unmet] }, ...overrides };
}

describe('Ask conversation unmet-clause card', () => {
  it('shows the actual draft stack in order before the steps still to address and their actions', async () => {
    const view = await withUnmetClause();
    const draft = view.currentDraft!;
    const [exposure, warmth, region] = draft.graph.operations;
    const executable = view.brief!.clauses[0]!;
    const clauses = [
      { ...executable, clauseId: 'exposure', wording: 'brighten it', operation: { kind: 'exposure' as const, exposureMilliEv: 250 } },
      executable,
      view.brief!.clauses[1]!,
    ];
    render(<AskConversation view={{
      ...view, brief: { ...view.brief!, clauses },
      currentDraft: { ...draft, graph: { ...draft.graph, operationOrder: 'request', operations: [warmth!, exposure!, region!] } },
    }} followUps={<button type="button">Review</button>} />);
    const steps = screen.getByRole('region', { name: ASK_COPY.draftSteps });
    const remaining = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(steps).getAllByRole('listitem').map(step => step.textContent)).toEqual([executable.wording, 'brighten it']);
    expect(steps.compareDocumentPosition(remaining) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(remaining.compareDocumentPosition(screen.getByRole('button', { name: 'Review' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves out a step that "Undo that" set to zero, since it is no longer on the photo', async () => {
    const view = await withUnmetClause();
    const draft = view.currentDraft!;
    const [exposure, warmth, region] = draft.graph.operations;
    const executable = view.brief!.clauses[0]!;
    const clauses = [
      { ...executable, clauseId: 'exposure', wording: 'brighten it', operation: { kind: 'exposure' as const, exposureMilliEv: 250 } },
      executable,
      view.brief!.clauses[1]!,
    ];
    const undone = { ...exposure!, exposureMilliEv: 0 } as typeof exposure;
    render(<AskConversation view={{
      ...view, brief: { ...view.brief!, clauses },
      currentDraft: { ...draft, graph: { ...draft.graph, operationOrder: 'request', operations: [warmth!, undone!, region!] } },
    }} />);
    const steps = screen.getByRole('region', { name: ASK_COPY.draftSteps });
    expect(within(steps).getAllByRole('listitem').map(step => step.textContent)).toEqual([executable.wording]);
  });

  it('lists no draft steps for a kept graph the photo no longer presents as a draft', async () => {
    // After a Keep the graph stays as `currentDraft` while the photo shows the document; a later refused request moves
    // publication off `committed`, and the kept requests must not read as Draft Steps.
    const view = await withUnmetClause();
    const draft = view.currentDraft!;
    const [exposure, warmth, region] = draft.graph.operations;
    const executable = view.brief!.clauses[0]!;
    const clauses = [{ ...executable, clauseId: 'exposure', wording: 'brighten it', operation: { kind: 'exposure' as const, exposureMilliEv: 250 } }, executable];
    const graph = { ...draft.graph, operationOrder: 'request' as const, operations: [warmth!, exposure!, region!] };
    const rendered = render(<AskConversation view={{ ...view, brief: { ...view.brief!, clauses }, currentDraft: { ...draft, graph },
      presentation: 'live-document', publication: 'none' }} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.draftSteps })).toBeNull();
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
    rendered.rerender(<AskConversation view={{ ...view, brief: { ...view.brief!, clauses }, currentDraft: { ...draft, graph } }} />);
    expect(screen.getByRole('region', { name: ASK_COPY.draftSteps })).not.toBeNull();
  });

  it('names what is still to address when the runtime did not report a partial result', async () => {
    // The R70 shape: a complete checked draft for this request, with one clause carried in from
    // an earlier submission still listed. The result is not partial, so the card must not say so.
    const view = await withUnmetClause();
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.remaining })).not.toBeNull();
    expect(within(card).queryByRole('heading', { name: ASK_COPY.partial })).toBeNull();
    // The clause itself is untouched: visible, with its unmet support named.
    expect(within(card).getByText('Give it a vintage film look')).not.toBeNull();
    expect(within(card).getByText(ASK_SUPPORT_COPY.unsupported)).not.toBeNull();
  });

  it('says Partial Draft when the runtime reported the partial disposition for this request', async () => {
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: ['branch-1'], clauseIds: ['clause-unsupported'], delegatedResolutionAllowed: false };
    const view = await withUnmetClause({ decision });
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
    expect(within(card).queryByRole('heading', { name: ASK_COPY.remaining })).toBeNull();
  });

  it('clears the unmet-clause card on Keep and Discard', async () => {
    const draftWithUnmet = await withUnmetClause();
    const rendered = render(<AskConversation view={draftWithUnmet} />);
    expect(screen.getByRole('region', { name: ASK_COPY.remaining })).not.toBeNull();

    const kept = await withUnmetClause({ publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-kept', code: 'committed' } });
    rendered.rerender(<AskConversation view={kept} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();

    const discarded = await withUnmetClause({ currentDraft: null, publication: 'none', publicationReview: null, displayedFrame: null,
      presentation: 'live-document' });
    rendered.rerender(<AskConversation view={discarded} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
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
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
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
    expect(within(screen.getByRole('region', { name: ASK_COPY.remaining })).getByText('Make it warmer')).not.toBeNull();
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
  it('retains complete accessible words and replies; every request is a bubble and only the latest is shown whole', () => {
    const words = 'A long request '.repeat(30);
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: words, reply: 'First reply' },
      { id: 'two', role: 'user', text: 'Latest request', reply: 'Latest reply' },
    ]} reply="Latest reply" />);
    const requests = screen.getAllByRole('listitem');
    // E1-3: no request is a bordered box; each is a raised bubble, and older ones are clamped.
    expect(requests[0]!.className).not.toContain('border');
    expect(requests[1]!.className).not.toContain('border');
    expect(screen.getByText('Latest request').className).toContain('bg-panel-raised');
    expect(screen.getByText(words.trim()).getAttribute('title')).toBe(words);
    expect(screen.getByText(words.trim()).className).toContain('line-clamp-2');
    expect(screen.getByText('First reply.').className).toContain('line-clamp-2');
    expect(screen.getAllByText('Latest reply')).toHaveLength(1);
  });

  it('names an earlier drafted turn as the bar did, with no closing period, and keeps a hint a sentence', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'blur it', reply: 'Blurred, 7.2 px', replyDrafted: true },
      { id: 'two', role: 'user', text: 'add a balloon', reply: 'Needs the engine', replyDrafted: false },
      { id: 'three', role: 'user', text: 'Latest request', reply: 'Latest reply' },
    ]} reply="Latest reply" />);
    expect(screen.getByText('Blurred, 7.2 px').getAttribute('title')).toBe('Blurred, 7.2 px');
    expect(screen.queryByText('Blurred, 7.2 px.')).toBeNull();
    expect(screen.getByText('Needs the engine.')).toBeTruthy();
  });

  it('marks discarded exchanges without claiming their reply still applies', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'Discard this', reply: 'Old draft', discarded: true },
    ]} reply="Old draft" />);
    expect(screen.getByText(ASK_COPY.discarded)).toBeTruthy();
    expect(screen.queryByText('Old draft')).toBeNull();
  });

  it('does not show an unmet card when no work was drafted', async () => {
    render(<AskConversation view={await withUnmetClause({ currentDraft: null, publication: 'none' })} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
  });
});

it('keeps an unserved request card hidden when an older draft changes strength', async () => {
  const view = await withUnmetClause({ reply: { kind: 'draft', text: 'Warmer', parts: [] } });
  render(<AskConversation view={view} messages={[{ id: 'hint', role: 'user', text: 'Add a balloon', reply: 'Needs the engine', replyDrafted: false }]} />);
  expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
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
      const shown = render(<AskConversation view={view} reply="Warmer, +38 %." replyKind="reply" />);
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
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38 %." />);
    const line = document.querySelector<HTMLElement>('[data-ask-reply="true"]')!;
    expect(line.textContent).toBe('Warmer, +38 %.');
    expect(line.childNodes).toHaveLength(1);
    const sweeps = animate.mock.contexts.flatMap((context, index) => (animate.mock.calls[index] as unknown as [Keyframe[]])[0][0]?.maskImage ? [context] : []);
    expect(sweeps).toEqual([line]);
  });

  it('shows a reply that was already there when the thread opened without playing it', () => {
    reduce(false);
    const animate = spy();
    render(<AskConversation view={view} messages={messages} reply="Warmer, +38 %." />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Warmer, +38 %.');
    expect(animate).not.toHaveBeenCalled();
  });

  it('is still under reduced motion: the line is there and nothing animates', () => {
    reduce(true);
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={messages} reply={null} working={{ line: 'Reading…', action: null }} />);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38 %." />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Warmer, +38 %.');
    expect(animate).not.toHaveBeenCalled();
  });

  it('crossfades a working sentence into the next, leaving the old one behind only while it fades', () => {
    reduce(false);
    const animate = spy();
    const shown = render(<AskConversation view={view} messages={messages} working={{ line: 'Reading your request…', action: null }} />);
    expect(document.querySelector('[data-ask-working-leaving]')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={messages} working={{ line: 'Making your draft…', action: null }} />);
    const ghost = document.querySelector('[data-ask-working-leaving]')!;
    expect(ghost.textContent).toBe('Reading your request…');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(animate.mock.calls.some(call => JSON.stringify((call as unknown as [Keyframe[]])[0]) === JSON.stringify([{ opacity: 1 }, { opacity: 0 }]))).toBe(true);
    expect(screen.getByText('Making your draft…')).not.toBeNull();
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
    const shown = render(<AskConversation view={view} messages={request} reply="Warmer, +38 %." />);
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
    const shown = render(<AskConversation view={view} messages={request} reply="Warmer, +38 %." />);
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

  it('marks each earlier turn with its fate, and reads the kept one a step stronger', async () => {
    const restore = await keepInHistory('undoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    onTestFinished(restore);
    render(<AskConversation view={view} messages={[
      { id: 'kept', role: 'user', text: 'Make it warmer', reply: 'Warmer, +38 %', replyDrafted: true, unkept: false },
      { id: 'draft', role: 'user', text: 'Blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true },
      { id: 'gone', role: 'user', text: 'Crop it', reply: 'Cropped', replyDrafted: true, unkept: false, discarded: true },
      { id: 'hint', role: 'user', text: 'Make it nicer', reply: 'Nothing to change', replyDrafted: false },
      { id: 'saved', role: 'user', text: 'From last week', reply: 'Brighter' },
      { id: 'latest', role: 'user', text: 'Latest request' },
    ]} reply={null} />);
    const fates = [...document.querySelectorAll<HTMLElement>('[data-ask-turn-fate]')];
    expect(fates.map(row => row.dataset.askTurnFate)).toEqual(['kept', 'draft', 'discarded', 'said', 'said']);
    expect(fates.map(row => row.querySelector('[data-ask-turn-glyph]')!.getAttribute('data-ask-turn-glyph'))).toEqual(['kept', 'draft', 'discarded', 'said', 'said']);
    expect(screen.getByText('Warmer, +38 %').className).toContain('text-primary');
    for (const text of ['Blurred, 7.2 px', 'Nothing to change.', 'Brighter.']) expect(screen.getByText(text).className).toContain('text-secondary');
    // Nothing is said by colour alone: the draft mark is named, and Discarded is still written out.
    expect(within(fates[1]!).getByRole('img', { name: 'Draft, not kept' })).toBeTruthy();
    expect(within(fates[2]!).getByText(ASK_COPY.discarded)).toBeTruthy();
    expect(within(fates[3]!).queryByRole('img')).toBeNull();
    expect(document.querySelectorAll('[data-ask-turn-glyph][data-drawn]')).toHaveLength(0);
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
        { id: 'kept', role: 'user', text: 'Make it warmer', reply: 'Warmer, +38 %', replyDrafted: true, unkept: false },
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
      { id: 'kept', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer, +38 %', replyDrafted: true, unkept: false },
      { id: 'latest', role: 'user' as const, text: 'Latest request' },
    ];
    // Undone plainly: the Keep waits in Redo, the turn's flags still read kept.
    const restore = await keepInHistory('redoStack', ['Make it warmer'], [askTurnKey({ id: 'kept', text: 'Make it warmer' })]);
    const shown = render(<AskConversation view={view} messages={turns} reply={null} />);
    expect(document.querySelector<HTMLElement>('[data-ask-turn-fate]')!.dataset.askTurnFate).toBe('undone');
    expect(screen.getByRole('img', { name: 'Kept, then undone' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show in History' })).toBeNull();
    expect(screen.getByText('Warmer, +38 %').className).toContain('text-secondary');
    shown.unmount();
    restore();
    // Redo cleared too: nothing can say the Keep stands, so the turn carries no Kept mark.
    render(<AskConversation view={view} messages={turns} reply={null} />);
    expect(document.querySelector<HTMLElement>('[data-ask-turn-fate]')!.dataset.askTurnFate).toBe('said');
    expect(document.querySelector('[data-ask-turn-glyph="kept"]')).toBeNull();
  });

  it('draws the Earlier divider only once a new row joins a reopened thread, above that row', () => {
    const saved = [{ id: 'old', role: 'user' as const, text: 'Make it warmer', reply: 'Warmer' }];
    const shown = render(<AskConversation view={view} messages={saved} reply="Warmer." />);
    expect(screen.queryByRole('separator')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={[...saved, { id: 'new', role: 'user', text: 'Blur it' }, { id: 'newer', role: 'user', text: 'More' }]} reply={null} />);
    const dividers = screen.getAllByRole('separator', { name: 'Earlier' });
    expect(dividers).toHaveLength(1);
    expect(dividers[0]!.closest('[data-ask-row-id]')!.getAttribute('data-ask-row-id')).toBe('new');
    expect(dividers[0]!.compareDocumentPosition(screen.getByText('Blur it')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws no divider in a thread that began empty, or one whose rows were all replaced', () => {
    const fresh = render(<AskConversation view={view} messages={[]} />);
    fresh.rerender(<AskConversation view={view} messages={request} reply={null} />);
    expect(screen.queryByRole('separator')).toBeNull();
    fresh.unmount();
    const swapped = render(<AskConversation view={view} messages={request} reply={null} />);
    swapped.rerender(<AskConversation view={view} messages={[{ id: 'other-photo', role: 'user', text: 'Crop it' }]} reply={null} />);
    expect(screen.queryByRole('separator')).toBeNull();
  });
});

describe('the outcome row mark', () => {
  const view = creativeAssignmentViewFixtureV1();
  const messages = [{ id: 'm1', role: 'user' as const, text: 'Add a balloon' }];
  const line = 'Ask can’t make part of this change yet. Try a starting point.';

  it('puts a still mark before the words, hidden from screen readers, and leaves the words as they were', () => {
    render(<AskConversation view={view} messages={messages} outcome={{ line, action: null }} />);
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
      action: <button type="button" data-ask-outcome-retry="true" onClick={onRetry}>{ASK_COPY.tryAgain}</button> }} />);
    const row = document.querySelector('[data-ask-outcome="true"]')!;
    expect(row.querySelector('[data-ask-outcome-mark]')?.getAttribute('data-ask-outcome-mark')).toBe('retry');
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.tryAgain }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(row.querySelector('[data-ask-outcome-seat]')?.getAttribute('data-ask-outcome-seat')).toBe('still');
    expect(row.querySelector('[data-ask-outcome-seat] [data-energy-mark="working"]')).toBeNull();
  });
});

describe('Ask conversation: Ask this again on a request bubble', () => {
  const requests = [
    { id: 'r1', role: 'user' as const, text: 'Make it warmer' },
    { id: 'a1', role: 'assistant' as const, text: 'Warmer, +38 %.' },
    { id: 'r2', role: 'user' as const, text: 'Brighten the sky' },
  ];
  const again = (rowId: string) => document.querySelector(`[data-ask-row-id="${rowId}"] [data-ask-turn-again]`);

  it('offers the action on an earlier request and reuses that request through the given path', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={onUseRequestAsDraft}
      working={{ line: 'Reading…', action: null }} />);
    expect(again('a1')).toBeNull();
    fireEvent.click(again('r1')!);
    expect(onUseRequestAsDraft).toHaveBeenCalledWith('r1', again('r1'));
    // The request still running has no words Ask has finished with.
    expect(again('r2')).toBeNull();
  });

  it('offers it on the latest request once it is no longer running, but never on one only acknowledged', () => {
    const shown = render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={vi.fn()} />);
    expect(again('r2')).not.toBeNull();
    shown.rerender(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={vi.fn()} acknowledged={{ id: 'r3', text: 'Crop it square' }} />);
    expect(again('r2')).not.toBeNull();
    expect(again('r3')).toBeNull();
  });

  it('is not rendered where no reuse path is bound', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} />);
    expect(document.querySelector('[data-ask-turn-again]')).toBeNull();
  });

  it('takes More Options\' review path, named for it, while the box holds unsent words', () => {
    const onUseRequestAsDraft = vi.fn();
    const onReviewRequestReplacement = vi.fn();
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={requests} onUseRequestAsDraft={onUseRequestAsDraft}
      onReviewRequestReplacement={onReviewRequestReplacement} />);
    const button = again('r1')!;
    expect(button.getAttribute('aria-label')).toBe(ASK_TURN_ACTIONS_COPY.againReview);
    fireEvent.click(button);
    expect(onReviewRequestReplacement).toHaveBeenCalledWith('r1', button);
    expect(onUseRequestAsDraft).not.toHaveBeenCalled();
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
