// @vitest-environment jsdom
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ENGINE_FAILURE_COPY } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import type { AskDraft, AskMessage } from './askPresentationTypes';
import { ASK_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
// The paused line's failure card is imported on demand too.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody(), import('@/ui/automation/agentRun/generalImage/EngineProblemFixRow')]));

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

type Held = Readonly<{ goal: string; express: boolean; onOpen: () => void }>;
type Harness = Readonly<{ hold: boolean; open: (text: string) => void; express?: boolean }>;
/**
 * Stands in for the host: Ask's automatic hand-offs (`onAutoOpenEngine`, `onReviewDeclinedRemoval`) reach `hold`, which
 * either makes the hand-off (`open`) or holds it as `enginePaused`, whose click makes the same hand-off.
 */
function useHost({ hold, open, express = false }: Harness) {
  const [held, setHeld] = useState<Held | null>(null);
  const handOff = (text: string) => {
    if (hold) setHeld({ goal: text, express, onOpen: () => { setHeld(null); open(text); } });
    else open(text);
  };
  return { held, handOff };
}

/** The auto hand-off harness from AskExperience.test.tsx ('leaves an engine that is offered…'). */
function Offered({ hold, open, onOpenEngine = vi.fn(), express }: Harness & { onOpenEngine?: (text: string) => void }) {
  const host = useHost({ hold, open, express });
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, onAutoOpenEngine: host.handOff, enginePaused: host.held, onInput: input => {
    if (input.type !== 'submit' && input.type !== 'steer') return;
    setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
    setDraft({ text: '', context: null });
    setView(hintFor(2));
  } })} />;
}

/** A removal the device declines is handed to the engine's review on its own. */
const removal = 'Remove the red promotional text';
function DeclinedRemoval({ hold, open, onOpenEngine = vi.fn() }: Harness & { onOpenEngine?: (text: string) => void }) {
  const host = useHost({ hold, open });
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: removal, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, onReviewDeclinedRemoval: host.handOff, enginePaused: host.held, onInput: input => {
    if (input.type !== 'submit' && input.type !== 'steer') return;
    setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
    setDraft({ text: '', context: null });
    setView({ ...base, viewRevision: 2, brief: null, currentDraft: null, refusal: 'mark-removal-not-isolated', execution: 'idle' });
  } })} />;
}

/** The editor-tools harness: the words match an editor command and a remembered setup offers Send to Image Engine. */
function ToolsOffered({ held, onOpenEngine = vi.fn() }: { held: Held | null; onOpenEngine?: (text: string) => void }) {
  const tools = 'rotate left';
  const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
  const [draft, setDraft] = useState<AskDraft>({ text: tools, context: base.inputContext });
  const [messages, setMessages] = useState<readonly AskMessage[]>([]);
  const editorCommands = [{ id: 'rotate', title: 'Rotate Layer 90° CCW', group: 'Layer', enabled: true, run: vi.fn() }];
  return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, onSendToEngine: vi.fn(), enginePaused: held,
    editorCommands, onInput: input => {
      if (input.type !== 'submit' && input.type !== 'steer') return;
      setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
      setDraft({ text: '', context: null });
      setView({ ...base, viewRevision: 2, brief: null, currentDraft: null, refusal: 'unsupported', execution: 'idle', reply: { kind: 'hint', reason: 'not-understood', text: 'Not drafted.' } });
    } })} />;
}

const send = async (container: HTMLElement) => {
  fireEvent.click(container.querySelector('form button[type="submit"]')!);
  for (let i = 0; i < 6; i += 1) await act(async () => {});
};
const occurrences = (text: string) => (document.body.textContent ?? '').split(text).length - 1;
/** Text a sighted person sees: the live region's screen-reader-only copy is left out. */
function visibleOccurrences(text: string) {
  const clone = document.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.sr-only, [hidden]').forEach(node => node.remove());
  return (clone.textContent ?? '').split(text).length - 1;
}
/** The one paused answer: its line once, Ask's own engine sentence gone, one Engine… button. Returns that button. */
function expectOnePausedAnswer() {
  expect(visibleOccurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
  expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
  expect(occurrences(ASK_COPY.engineReply)).toBe(0);
  expect(occurrences('Healing Brush or Clone, or')).toBe(0);
  // The paused hand-off is the engine failure card: without a door its Engine… makes the held hand-off.
  const buttons = screen.getAllByRole('button', { name: ENGINE_FAILURE_COPY.actions.engine });
  expect(buttons).toHaveLength(1);
  return buttons[0]!;
}

describe('Ask routes the same paused or not; a held hand-off is one line and one button (fix round 3)', () => {
  it('Ask\'s own open after a send goes through onAutoOpenEngine once, never onOpenEngine', async () => {
    const open = vi.fn();
    const onOpenEngine = vi.fn();
    const mounted = render(<Offered hold={false} open={open} onOpenEngine={onOpenEngine} />);
    await send(mounted.container);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(words);
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.engineReply);
    expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
  });

  it('without onAutoOpenEngine, the automatic open falls back to onOpenEngine (other hosts unchanged)', async () => {
    const onOpenEngine = vi.fn();
    function Plain() {
      const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
      const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
      const [messages, setMessages] = useState<readonly AskMessage[]>([]);
      return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, onInput: input => {
        if (input.type !== 'submit' && input.type !== 'steer') return;
        setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
        setDraft({ text: '', context: null });
        setView(hintFor(2));
      } })} />;
    }
    const mounted = render(<Plain />);
    await send(mounted.container);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
  });

  for (const express of [false, true]) {
    it(`held auto-open (express ${String(express)}): one paused line, one button carrying the flag; its click makes the same hand-off`, async () => {
      const open = vi.fn();
      const onOpenEngine = vi.fn();
      const mounted = render(<Offered hold open={open} onOpenEngine={onOpenEngine} express={express} />);
      await send(mounted.container);
      expect(open).not.toHaveBeenCalled();
      const button = expectOnePausedAnswer();
      expect(button.closest('[data-ask-engine-paused]')?.getAttribute('data-express')).toBe(String(express));
      fireEvent.click(button);
      for (let i = 0; i < 3; i += 1) await act(async () => {});
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(words);
      expect(onOpenEngine).not.toHaveBeenCalled();
      // Once made, Ask's own engine sentence and button come back, and nothing opens a second time.
      expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
      expect(open).toHaveBeenCalledTimes(1);
    });
  }

  it('a declined removal reaches its hand-off the same way paused or not; held, its click makes it with the words', async () => {
    const open = vi.fn();
    const mounted = render(<DeclinedRemoval hold open={open} />);
    await send(mounted.container);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(expectOnePausedAnswer());
    expect(open).toHaveBeenCalledWith(removal);

    cleanup();
    const unheld = vi.fn();
    const control = render(<DeclinedRemoval hold={false} open={unheld} />);
    await send(control.container);
    expect(unheld).toHaveBeenCalledTimes(1);
    expect(unheld).toHaveBeenCalledWith(removal);
    expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
  });

  it('editor tools offered with a held hand-off: the paused line replaces the engine sentence, once', async () => {
    const onOpen = vi.fn();
    const onOpenEngine = vi.fn();
    const mounted = render(<ToolsOffered held={{ goal: 'rotate left', express: true, onOpen }} onOpenEngine={onOpenEngine} />);
    await send(mounted.container);
    fireEvent.click(expectOnePausedAnswer());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpenEngine).not.toHaveBeenCalled();
  });

  it('editor tools offered, nothing held: the engine sentence stays (control)', async () => {
    const mounted = render(<ToolsOffered held={null} />);
    await send(mounted.container);
    expect(occurrences(ASK_COPY.engineReply)).toBeGreaterThan(0);
    expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(0);
  });
});
