// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { askMessageMark } from './askSessionMessages';
import type { AskDraft, AskInputMeta, AskMessage } from './askPresentationTypes';
import type { AskEngineOpenRoute } from './askEngineOpenRoute';
import { resetAskAreaState } from './area/askAreaState';

afterEach(() => { cleanup(); resetAskAreaState(); });

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}

const base = creativeAssignmentViewFixtureV1();
const hintFor = (words: string, revision: number): CreativeAssignmentViewV1 => ({ ...base, viewRevision: revision, currentDraft: null, refusal: 'unsupported',
  execution: 'idle', reply: { kind: 'hint', reason: 'not-understood', text: describeImageEngineFallback(words) ?? 'Not drafted.' } });

type Sent = { input: CreativeAssignmentInputV1; meta: AskInputMeta | null };
type HarnessProps = Readonly<{ words: string; sent: Sent[]; answer: (text: string, revision: number) => Promise<CreativeAssignmentViewV1> | CreativeAssignmentViewV1;
  connected?: boolean; onOpenEngineDoor?: () => void; onSendToEngine?: (text: string) => void; onOpenEngine?: (text: string) => void;
  engineOpenRoute?: (text: string) => AskEngineOpenRoute; onReply?: (text: string, drafted: boolean) => void }>;

/** Stands in for the host: records each submit or steer as a message with the mark Ask gave it; a `then` step adds none. */
function Harness({ words, sent, answer, connected = false, onOpenEngineDoor, onSendToEngine, onOpenEngine, engineOpenRoute, onReply: heard }: HarnessProps) {
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  const meta = useRef<AskInputMeta | null>(null);
  const onReply = useCallback((text: string, drafted: boolean) => {
    heard?.(text, drafted);
    setMessages(current => {
      const index = current.map(message => message.role).lastIndexOf('user');
      return index < 0 || current[index]!.reply !== undefined ? current
        : current.map((message, at) => at === index ? { ...message, reply: text, replyDrafted: drafted } : message);
    });
  }, [heard]);
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onReply, onOpenEngineDoor,
    ...(connected ? { onSendToEngine, onOpenEngine, engineConnected: true } : {}), ...(engineOpenRoute ? { engineOpenRoute } : {}),
    onInputMeta: value => { meta.current = value; },
    onInput: input => {
      if (input.type !== 'submit' && input.type !== 'steer') return;
      const mark = meta.current;
      meta.current = null;
      sent.push({ input, meta: mark });
      if (!mark?.then) setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text,
        ...(mark ? { via: mark.via, label: mark.label } : {}) }]);
      setDraft({ text: '', context: null });
      void Promise.resolve(answer(input.text, sent.length + 1)).then(setView);
    } })} />;
}

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => {}); };
const send = async (container: HTMLElement) => {
  fireEvent.click(container.querySelector('form button[type="submit"]')!);
  await settle();
};

describe('an engine-only request with no engine', () => {
  const words = 'Replace the background with a sunny beach';
  const sentence = 'A new scene needs the image engine. Here I can do a plain white or a blurred background.';

  it('is answered once, in full, with the offers under it, and nothing is sent in the person’s name', async () => {
    const sent: Sent[] = [], onOpenEngineDoor = vi.fn();
    const mounted = render(<Harness words={words} sent={sent} onOpenEngineDoor={onOpenEngineDoor} answer={(_text, revision) => hintFor(words, revision)} />);
    await send(mounted.container);
    await settle();
    expect(sent).toEqual([{ input: expect.objectContaining({ text: words }), meta: null }]);
    const reply = document.querySelector<HTMLElement>('[data-ask-engine-needed] [data-ask-reply]')!;
    expect(reply.textContent).toBe(sentence);
    expect(reply.className).not.toContain('line-clamp');
    expect(document.querySelectorAll('[data-ask-reply]')).toHaveLength(1);
    expect([...document.querySelectorAll('[data-ask-offer]')].map(chip => chip.textContent)).toEqual(['White Background', 'Blur Background']);
    fireEvent.click(screen.getByRole('button', { name: ASK_OFFER_COPY.turnOnEngine }));
    expect(onOpenEngineDoor).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it('sends a picked offer once, marked as picked with its label', async () => {
    const sent: Sent[] = [];
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const mounted = render(<Harness words={words} sent={sent} answer={(text, revision) => text === words ? hintFor(words, revision)
      : { ...checked, viewRevision: revision, reply: { kind: 'draft', text: 'White background', parts: [] } }} />);
    await send(mounted.container);
    fireEvent.click(document.querySelector('[data-ask-offer="0"]')!);
    await settle();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ input: expect.objectContaining({ type: 'submit', text: 'Make the background white' }), meta: { via: 'picked', label: 'White Background' } });
    // The reply to the pick says what it is, with no "On-device version:" prefix; the offers are gone with the old answer.
    expect(document.querySelector('[data-ask-reply]')?.textContent).toBe('White background.');
    expect(document.querySelector('[data-ask-offer]')).toBeNull();
    await settle();
    expect(sent).toHaveLength(2);
  });

  it('offers Send to Engine once the engine turns on, and sends nothing until it is clicked', async () => {
    const sent: Sent[] = [], onSendToEngine = vi.fn(), onOpenEngine = vi.fn();
    const answer = (_text: string, revision: number) => hintFor(words, revision);
    const mounted = render(<Harness words={words} sent={sent} answer={answer} onOpenEngineDoor={vi.fn()} />);
    await send(mounted.container);
    expect(screen.getByRole('button', { name: ASK_OFFER_COPY.turnOnEngine })).toBeTruthy();
    mounted.rerender(<Harness words={words} sent={sent} answer={answer} onOpenEngineDoor={vi.fn()} connected onSendToEngine={onSendToEngine} onOpenEngine={onOpenEngine} />);
    await settle();
    const primary = screen.getByRole('button', { name: ASK_OFFER_COPY.sendToEngine });
    expect(screen.queryByRole('button', { name: ASK_OFFER_COPY.turnOnEngine })).toBeNull();
    expect(onSendToEngine).not.toHaveBeenCalled();
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    fireEvent.click(primary);
    expect(onSendToEngine).toHaveBeenCalledTimes(1);
    expect(onSendToEngine).toHaveBeenCalledWith(words);
  });

  it('offers Review in Engine when the engine is connected without tab setup yet, opening the Send card instead of Turn On Engine', async () => {
    const sent: Sent[] = [], onOpenEngine = vi.fn(), onOpenEngineDoor = vi.fn();
    const answer = (_text: string, revision: number) => hintFor(words, revision);
    const mounted = render(<Harness words={words} sent={sent} answer={answer} onOpenEngineDoor={onOpenEngineDoor} />);
    await send(mounted.container);
    expect(screen.getByRole('button', { name: ASK_OFFER_COPY.turnOnEngine })).toBeTruthy();
    mounted.rerender(<Harness words={words} sent={sent} answer={answer} onOpenEngineDoor={onOpenEngineDoor} connected onOpenEngine={onOpenEngine} />);
    await settle();
    const primary = screen.getByRole('button', { name: ASK_OFFER_COPY.reviewInEngine });
    expect(primary.getAttribute('data-ask-engine-primary')).toBe('review');
    expect(screen.queryByRole('button', { name: ASK_OFFER_COPY.turnOnEngine })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_OFFER_COPY.sendToEngine })).toBeNull();
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    fireEvent.click(primary);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).toHaveBeenCalledWith(words);
    expect(onOpenEngineDoor).not.toHaveBeenCalled();
  });

  // r21 engine-open-label: the same button and handler, named from the host's route for these words.
  it.each([
    ['express', ASK_OFFER_COPY.sendToEngine, ASK_OFFER_COPY.reviewInEngine],
    ['review', ASK_OFFER_COPY.reviewInEngine, ASK_OFFER_COPY.sendToEngine],
  ] as const)('names the review slot by the host route %s and presses the same onOpenEngine', async (route, label, other) => {
    const sent: Sent[] = [], onOpenEngine = vi.fn(), engineOpenRoute = vi.fn(() => route);
    const answer = (_text: string, revision: number) => hintFor(words, revision);
    const mounted = render(<Harness words={words} sent={sent} answer={answer} />);
    await send(mounted.container);
    mounted.rerender(<Harness words={words} sent={sent} answer={answer} connected onOpenEngine={onOpenEngine} engineOpenRoute={engineOpenRoute} />);
    await settle();
    const primary = screen.getByRole('button', { name: label });
    expect(primary.getAttribute('data-ask-engine-primary')).toBe('review');
    expect(screen.queryByRole('button', { name: other })).toBeNull();
    expect(engineOpenRoute).toHaveBeenCalledWith(words);
    fireEvent.click(primary);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).toHaveBeenCalledWith(words);
    expect(sent).toHaveLength(1);
  });

  it('rides a light offer’s side on the same pick as a steer that adds no row', async () => {
    const light = 'Add soft morning light from left and realistic cast shadow';
    const sent: Sent[] = [];
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const mounted = render(<Harness words={light} sent={sent} answer={(text, revision) => text === light ? hintFor(light, revision)
      : { ...checked, viewRevision: revision, reply: { kind: 'draft', text: 'Warmer and brighter', parts: [] } }} />);
    await send(mounted.container);
    expect(document.querySelector('[data-ask-engine-needed] [data-ask-reply]')?.textContent)
      .toBe('New light and shadows need the image engine. Here I can warm and brighten it from the left.');
    fireEvent.click(screen.getByRole('button', { name: 'Light from the Left' }));
    await settle();
    expect(sent.map(entry => [entry.input.type, 'text' in entry.input ? entry.input.text : null, entry.meta])).toEqual([
      [sent[0]!.input.type, light, null],
      ['submit', 'Make it warmer and brighter', { via: 'picked', label: 'Light from the Left' }],
      ['steer', 'Only the left side', { via: 'picked', label: 'Light from the Left', then: true }],
    ]);
  });
});

it('never records a request’s point-at-the-photo prompt as Ask’s reply', async () => {
  const words = 'make the background white';
  const onReply = vi.fn();
  const view: CreativeAssignmentViewV1 = { ...base, brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, wording: words, support: 'needs-target' }] },
    currentDraft: null, refusal: null, execution: 'idle', reply: { kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea } };
  render(<AskExperience {...props({ view, onReply, messages: [{ id: 'one', role: 'user', text: words }] })} />);
  await settle();
  expect(onReply).not.toHaveBeenCalled();
  // Control: a reply that is an answer is still recorded.
  cleanup();
  render(<AskExperience {...props({ view: { ...view, reply: { kind: 'hint', reason: 'not-understood', text: 'I didn’t follow that.' } }, onReply,
    messages: [{ id: 'one', role: 'user', text: words }] })} />);
  await settle();
  expect(onReply).toHaveBeenCalled();
});

it('marks a Next step’s words as picked, with the step’s label', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onInput = vi.fn(), onInputMeta = vi.fn();
  render(<AskExperience {...props({ view: { ...checked, publication: 'committed' }, onInput, onInputMeta,
    messages: [{ id: 'one', role: 'user', text: 'make it warmer', replyDrafted: true, unkept: false }] })} />);
  const chip = document.querySelector<HTMLButtonElement>('[data-ask-next-word]');
  expect(chip).not.toBeNull();
  fireEvent.click(chip!);
  expect(onInput).toHaveBeenCalledTimes(1);
  // AskNextWords hands over only the words, so the row is labelled with them (follow-up: pass the chip's own label).
  expect(onInputMeta).toHaveBeenCalledWith({ via: 'picked', label: onInput.mock.calls[0]![0].text });
});

it('gives the host the mark to record: a pick keeps its label, typed words none, a `then` step no row', () => {
  expect(askMessageMark({ via: 'picked', label: 'White Background' })).toEqual({ via: 'picked', label: 'White Background' });
  expect(askMessageMark(null)).toEqual({});
  expect(askMessageMark({ via: 'picked', label: 'Light from the Left', then: true })).toBeNull();
});
