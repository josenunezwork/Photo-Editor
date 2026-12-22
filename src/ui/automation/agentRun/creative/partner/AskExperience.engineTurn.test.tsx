// @vitest-environment jsdom
// A request the host sent straight to the engine, once its panel has closed: the thread keeps its line, and nothing the
// session holds about an earlier request is said under it.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { readAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { ASK_ENGINE_TURN_COPY } from './askEngineTurnCopy';
import type { AskMessage } from './askPresentationTypes';
import { projectConversationWords } from './host/askProjectConversations';

afterEach(() => { cleanup(); localStorage.clear(); });

const earlier: AskMessage = { id: 'a', role: 'user', text: 'Sing to me', reply: 'No.', replyDrafted: false };
const engineTurn: AskMessage = { id: 'b', role: 'user', text: 'Put it on a beach', reply: ASK_ENGINE_TURN_COPY.line.engine, engine: { on: 'engine', routed: true } };
const props = (overrides: Partial<AskExperienceProps>): AskExperienceProps => ({
  view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
  presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages: [earlier, engineTurn], ...overrides });
const reply = () => document.querySelector('[data-ask-reply]');

describe('a turn the engine took, after its panel closes', () => {
  it('keeps its line and never shows or reopens an earlier refusal under it', () => {
    const onOpenEngine = vi.fn();
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' }), onOpenEngine })} />);
    expect(reply()?.textContent).toBe(ASK_ENGINE_TURN_COPY.line.engine);
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    expect(onOpenEngine).not.toHaveBeenCalled();
  });

  it('is not called Kept for the Keep that settled an earlier turn', () => {
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ publication: 'committed' }), keptUndo: { available: true, onUndo: vi.fn() } })} />);
    expect(reply()?.getAttribute('data-ask-reply-kind')).toBe('reply');
    expect(reply()?.textContent).toBe(ASK_ENGINE_TURN_COPY.line.engine);
  });

  it('stores its words and line as any turn, and nothing new', () => {
    writeAskPhotoConversation('photo', [engineTurn]);
    const words = { id: 'b', role: 'user', text: 'Put it on a beach', reply: ASK_ENGINE_TURN_COPY.line.engine };
    expect(readAskPhotoConversation('photo')).toEqual([words]);
    expect(projectConversationWords([engineTurn])).toEqual([words]);
  });

  it('claims no send, whatever the person did in the panel', () => {
    for (const line of Object.values(ASK_ENGINE_TURN_COPY.line)) expect(line).not.toMatch(/\b(?:sent|sending|charged|paid)\b/iu);
  });
});
