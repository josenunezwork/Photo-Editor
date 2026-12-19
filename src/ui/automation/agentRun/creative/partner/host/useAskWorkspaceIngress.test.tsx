// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { publishAskWorkspaceDraft, useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { useAskWorkspaceIngress } from './useAskWorkspaceIngress';

afterEach(() => { cleanup(); useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false }); });
function fixture(intent: 'draft' | 'send') {
  publishAskWorkspaceDraft('make it warmer', intent);
  const view = creativeAssignmentViewFixtureV1();
  const session = { client: { getView: () => view } } as CreativePartnerCanvasSessionV1;
  return { active: true, pending: useAskWorkspaceDraftStore.getState().pending, document: createBlankDocument(8, 8),
    session: null as CreativePartnerCanvasSessionV1 | null, occupied: false, onInput: vi.fn(), onDraft: vi.fn(), ready: session, view };
}
describe('Ask workspace ingress', () => {
  it('waits for the session, consumes once, and submits through the ordinary input without staging words', () => {
    const input = fixture('send');
    const hook = renderHook(props => useAskWorkspaceIngress(props), { initialProps: input });
    expect(input.onInput).not.toHaveBeenCalled();
    expect(useAskWorkspaceDraftStore.getState().pending).not.toBeNull();
    hook.rerender({ ...input, session: input.ready });
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: 'make it warmer', context: input.view.inputContext });
    expect(input.onDraft).not.toHaveBeenCalled();
    hook.rerender({ ...input, session: input.ready });
    expect(input.onInput).toHaveBeenCalledOnce();
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
  });
  it('stages draft intent without a session and never submits', () => {
    const input = fixture('draft');
    renderHook(() => useAskWorkspaceIngress(input));
    expect(input.onDraft).toHaveBeenCalledExactlyOnceWith('make it warmer');
    expect(input.onInput).not.toHaveBeenCalled();
  });
  it('drops a send when the document changes before the session is ready', () => {
    const input = fixture('send');
    const hook = renderHook(props => useAskWorkspaceIngress(props), { initialProps: input });
    hook.rerender({ ...input, document: createBlankDocument(9, 9), session: input.ready });
    expect(input.onInput).not.toHaveBeenCalled();
    expect(input.onDraft).not.toHaveBeenCalled();
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
  });
  it('cannot consume or submit a stale sequence', () => {
    const input = fixture('send');
    const hook = renderHook(props => useAskWorkspaceIngress(props), { initialProps: input });
    act(() => useAskWorkspaceDraftStore.setState({ pending: null }));
    publishAskWorkspaceDraft('new words', 'draft');
    hook.rerender({ ...input, session: input.ready });
    expect(input.onInput).not.toHaveBeenCalled();
    expect(useAskWorkspaceDraftStore.getState().pending?.text).toBe('new words');
  });

  it('leaves engine words for the opened photo’s Ask, then opens the engine there only for that photo', () => {
    const photo = createBlankDocument(8, 8);
    publishAskWorkspaceDraft('replace the background', 'engine', photo.id);
    const pending = useAskWorkspaceDraftStore.getState().pending;
    const onEngine = vi.fn();
    const base = { active: true, pending, document: null, session: null, occupied: true, onInput: vi.fn(), onDraft: vi.fn() };
    // Ask beside the project page has no photo of its own and no engine seat: the words wait.
    renderHook(() => useAskWorkspaceIngress(base));
    expect(useAskWorkspaceDraftStore.getState().pending).toBe(pending);
    // The opened photo's Ask, with words in its own box, opens the engine with them once and never drafts or sends.
    const hook = renderHook(props => useAskWorkspaceIngress(props), { initialProps: { ...base, document: photo, onEngine } });
    expect(onEngine).toHaveBeenCalledExactlyOnceWith('replace the background');
    hook.rerender({ ...base, document: photo, onEngine });
    expect(onEngine).toHaveBeenCalledOnce();
    expect(base.onDraft).not.toHaveBeenCalled();
    expect(base.onInput).not.toHaveBeenCalled();
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
  });
  it('drops engine words when another photo is open', () => {
    publishAskWorkspaceDraft('replace the background', 'engine', 'the-held-photo');
    const onEngine = vi.fn();
    renderHook(() => useAskWorkspaceIngress({ active: true, pending: useAskWorkspaceDraftStore.getState().pending,
      document: createBlankDocument(8, 8), session: null, occupied: false, onInput: vi.fn(), onDraft: vi.fn(), onEngine }));
    expect(onEngine).not.toHaveBeenCalled();
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
  });
});
