// @vitest-environment jsdom
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ENGINE_FAIL_FAST_COPY } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import type { AskDraft, AskMessage } from './askPresentationTypes';
import { ASK_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';

const canvasExtension = vi.hoisted(() => ({ extendAskCanvas: vi.fn((): 'extended' | 'unavailable' => 'extended') }));
vi.mock('./askCanvasExtension', () => canvasExtension);

afterEach(() => {
  cleanup();
  resetAskAreaState();
});

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}

const words = 'Replace the background with a beach at sunset';
const base = creativeAssignmentViewFixtureV1();
const hintFor = (revision: number): CreativeAssignmentViewV1 => ({ ...base, viewRevision: revision, currentDraft: null, refusal: 'unsupported', execution: 'idle',
  reply: { kind: 'hint', reason: 'not-understood', text: describeImageEngineFallback(words) ?? 'Not drafted.' } });

/** The auto hand-off harness from AskExperience.test.tsx ('leaves an engine that is offered…'), with the pause as a prop. */
function Offered({ paused, onOpenEngine }: { paused: boolean | undefined; onOpenEngine: (text: string) => void }) {
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, engineAutoOpenPaused: paused, onInput: input => {
    if (input.type !== 'submit' && input.type !== 'steer') return;
    setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
    setDraft({ text: '', context: null });
    setView(hintFor(2));
  } })} />;
}

const send = async (container: HTMLElement) => {
  fireEvent.click(container.querySelector('form button[type="submit"]')!);
  for (let i = 0; i < 6; i += 1) await act(async () => {});
};
const occurrences = (text: string) => (document.body.textContent ?? '').split(text).length - 1;

describe('Ask stops handing requests to an engine that keeps failing', () => {
  it('while paused, a send does not open the engine; one status line says why and Open in engine retries', async () => {
    const onOpenEngine = vi.fn();
    const mounted = render(<Offered paused onOpenEngine={onOpenEngine} />);
    await send(mounted.container);
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(ENGINE_FAIL_FAST_COPY.paused);
    expect(occurrences(ENGINE_FAIL_FAST_COPY.paused)).toBe(1);
    expect(occurrences(ASK_COPY.engineReply)).toBe(0);
    const buttons = screen.getAllByRole('button', { name: ASK_COPY.openInEngine });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).toHaveBeenCalledWith(words);
  });

  it('while not paused, a send opens the engine once and says the engine can try it', async () => {
    const onOpenEngine = vi.fn();
    const mounted = render(<Offered paused={false} onOpenEngine={onOpenEngine} />);
    await send(mounted.container);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).toHaveBeenCalledWith(words);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.engineReply);
    expect(occurrences(ENGINE_FAIL_FAST_COPY.paused)).toBe(0);
  });

  it('a recovery after the send does not open the engine for the send already made', async () => {
    const onOpenEngine = vi.fn();
    const mounted = render(<Offered paused onOpenEngine={onOpenEngine} />);
    await send(mounted.container);
    mounted.rerender(<Offered paused={false} onOpenEngine={onOpenEngine} />);
    for (let i = 0; i < 3; i += 1) await act(async () => {});
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.engineReply);
  });
});

/** A removal the device declines is handed to the engine's review on its own; the pause holds that back too (fix round 1). */
function DeclinedRemoval({ paused, onReviewDeclinedRemoval }: { paused: boolean; onReviewDeclinedRemoval: (text: string) => void }) {
  const removal = 'Remove the red promotional text';
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: removal, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine: vi.fn(), onReviewDeclinedRemoval, engineAutoOpenPaused: paused, onInput: input => {
    if (input.type !== 'submit' && input.type !== 'steer') return;
    setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
    setDraft({ text: '', context: null });
    setView({ ...base, viewRevision: 2, brief: null, currentDraft: null, refusal: 'mark-removal-not-isolated', execution: 'idle' });
  } })} />;
}

describe('AskExperience declined-removal hand-off while the engine is failing', () => {
  it('does not open the engine review for a declined removal while paused, nor for that send after recovery', async () => {
    const onReviewDeclinedRemoval = vi.fn();
    const mounted = render(<DeclinedRemoval paused onReviewDeclinedRemoval={onReviewDeclinedRemoval} />);
    fireEvent.click(mounted.container.querySelector('form button[type="submit"]')!);
    for (let i = 0; i < 6; i += 1) await act(async () => {});
    expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
    mounted.rerender(<DeclinedRemoval paused={false} onReviewDeclinedRemoval={onReviewDeclinedRemoval} />);
    for (let i = 0; i < 3; i += 1) await act(async () => {});
    expect(onReviewDeclinedRemoval).not.toHaveBeenCalled();
  });

  it('still opens it when not paused (control)', async () => {
    const onReviewDeclinedRemoval = vi.fn();
    const mounted = render(<DeclinedRemoval paused={false} onReviewDeclinedRemoval={onReviewDeclinedRemoval} />);
    fireEvent.click(mounted.container.querySelector('form button[type="submit"]')!);
    for (let i = 0; i < 6; i += 1) await act(async () => {});
    expect(onReviewDeclinedRemoval).toHaveBeenCalledTimes(1);
    expect(onReviewDeclinedRemoval).toHaveBeenCalledWith('Remove the red promotional text');
  });
});
