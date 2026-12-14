// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import type { AskDraft, AskMessage } from './askPresentationTypes';
import { ASK_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';

// The extension module loads on the click; holding its load open holds Extend busy.
const loading = vi.hoisted(() => { let release = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); return { gate, release: () => release() }; });
const canvasExtension = vi.hoisted(() => ({ extendAskCanvas: vi.fn((): 'extended' | 'unavailable' => 'extended') }));
vi.mock('./askCanvasExtension', async () => { await loading.gate; return canvasExtension; });

afterEach(() => {
  cleanup();
  resetAskAreaState();
});

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}

it('keeps Extend focused and inert while the extension loads; a second click extends once', async () => {
  const words = 'Extend to square and fill naturally';
  const onReconcileSource = vi.fn();
  const canvas = { id: 'editor.image.canvas-size', title: 'Canvas Size', group: 'Image', enabled: true, run: vi.fn() };
  const base = creativeAssignmentViewFixtureV1();
  const hint = { ...base, viewRevision: 2, currentDraft: null, refusal: 'unsupported' as const, execution: 'idle' as const,
    reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: describeImageEngineFallback(words)! } };
  function Harness() {
    const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
    const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
    const [messages, setMessages] = useState<readonly AskMessage[]>([]);
    return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onReconcileSource,
      editorCommands: [canvas], getEditorCommands: () => [canvas],
      onInput: input => {
        if (input.type !== 'submit' && input.type !== 'steer') return;
        setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
        setDraft({ text: '', context: null });
        setView(hint);
      } })} />;
  }
  const mounted = render(<Harness />);
  fireEvent.click(mounted.container.querySelector('form button[type="submit"]')!);
  await act(async () => {});
  const extend = screen.getByRole<HTMLButtonElement>('button', { name: 'Extend to Square' });
  act(() => extend.focus());
  fireEvent.click(extend);
  await waitFor(() => expect(extend.getAttribute('aria-disabled')).toBe('true'));
  expect(extend.disabled).toBe(false);
  expect(document.activeElement).toBe(extend);
  fireEvent.click(extend);
  await act(async () => { loading.release(); });
  await waitFor(() => expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.extended));
  expect(canvasExtension.extendAskCanvas).toHaveBeenCalledTimes(1);
  expect(onReconcileSource).toHaveBeenCalledTimes(1);
});
