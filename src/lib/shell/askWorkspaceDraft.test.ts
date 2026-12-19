import { beforeEach, describe, expect, it } from 'vitest';
import { publishAgentWorkspaceGoalDraft, consumeAgentWorkspaceGoalDraft, useAgentWorkspaceGoalDraftStore } from './agentWorkspaceGoalDraft';
import { ASK_WORKSPACE_DRAFT_CHAR_CAP, consumeAskWorkspaceDraft, publishAskWorkspaceDraft, setAskWorkspaceComposerOccupied, useAskWorkspaceDraftStore } from './askWorkspaceDraft';

beforeEach(() => {
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false, nextSequence: 1 });
  useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false });
});

describe('recipient-specific Ask drafts', () => {
  it('consumes once for the exact recipient sequence while legacy drafts remain independent', () => {
    publishAgentWorkspaceGoalDraft('legacy brief');
    expect(publishAskWorkspaceDraft('  warmer, preserve framing  ')).toBe('published');
    const first = useAskWorkspaceDraftStore.getState().pending!;
    expect(consumeAskWorkspaceDraft(first.sequence + 1)).toBeNull();
    expect(consumeAgentWorkspaceGoalDraft()).toBe('legacy brief');
    expect(consumeAskWorkspaceDraft(first.sequence)).toBe('warmer, preserve framing');
    expect(consumeAskWorkspaceDraft(first.sequence)).toBeNull();
    expect(publishAskWorkspaceDraft('cooler')).toBe('published');
    expect(useAskWorkspaceDraftStore.getState().pending!.sequence).toBeGreaterThan(first.sequence);
    expect(consumeAskWorkspaceDraft(first.sequence)).toBeNull();
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
  });

  it('never overwrites an unsent composer or a pending request', () => {
    setAskWorkspaceComposerOccupied(true);
    expect(publishAskWorkspaceDraft('new request')).toBe('occupied');
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    setAskWorkspaceComposerOccupied(false);
    expect(publishAskWorkspaceDraft('first request')).toBe('published');
    const first = useAskWorkspaceDraftStore.getState().pending!;
    expect(publishAskWorkspaceDraft('replacement')).toBe('pending');
    setAskWorkspaceComposerOccupied(true);
    expect(consumeAskWorkspaceDraft(first.sequence)).toBeNull();
    expect(useAskWorkspaceDraftStore.getState().pending).toEqual(first);
    setAskWorkspaceComposerOccupied(false);
    expect(consumeAskWorkspaceDraft(first.sequence)).toBe(first.text);
  });

  it('rejects empty and oversized requests without silently dropping their ending', () => {
    expect(publishAskWorkspaceDraft('  ')).toBe('empty');
    expect(publishAskWorkspaceDraft('x'.repeat(ASK_WORKSPACE_DRAFT_CHAR_CAP + 1))).toBe('too-long');
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    expect(publishAskWorkspaceDraft('x'.repeat(ASK_WORKSPACE_DRAFT_CHAR_CAP))).toBe('published');
  });

  it('carries what the sender asks Ask to do: draft by default, send only when asked', () => {
    expect(publishAskWorkspaceDraft('cooler')).toBe('published');
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'cooler', intent: 'draft' });
    expect(consumeAskWorkspaceDraft(useAskWorkspaceDraftStore.getState().pending!.sequence)).toBe('cooler');
    expect(publishAskWorkspaceDraft('  make it warmer ', 'send')).toBe('published');
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'make it warmer', intent: 'send' });
    // A send obeys the same guards as a draft: it never overwrites unsent words.
    expect(publishAskWorkspaceDraft('brighter', 'send')).toBe('pending');
  });

  it('hands engine words for an opened photo past a box in use, naming that photo', () => {
    setAskWorkspaceComposerOccupied(true);
    expect(publishAskWorkspaceDraft('cooler')).toBe('occupied');
    expect(publishAskWorkspaceDraft(' replace the background ', 'engine', 'photo-1')).toBe('published');
    const pending = useAskWorkspaceDraftStore.getState().pending!;
    expect(pending).toMatchObject({ text: 'replace the background', intent: 'engine', documentId: 'photo-1' });
    expect(consumeAskWorkspaceDraft(pending.sequence)).toBe('replace the background');
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
  });

  it('lets a later request replace engine words no Ask took, and never the other way round', () => {
    expect(publishAskWorkspaceDraft('replace the background', 'engine', 'photo-1')).toBe('published');
    expect(publishAskWorkspaceDraft('cooler')).toBe('published');
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'cooler', intent: 'draft' });
    expect(publishAskWorkspaceDraft('add a beach', 'engine', 'photo-2')).toBe('pending');
    expect(useAskWorkspaceDraftStore.getState().pending?.text).toBe('cooler');
    useAskWorkspaceDraftStore.setState({ pending: null });
    publishAskWorkspaceDraft('first engine words', 'engine', 'photo-1');
    expect(publishAskWorkspaceDraft('newer engine words', 'engine', 'photo-2')).toBe('published');
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'newer engine words', documentId: 'photo-2' });
  });
});
