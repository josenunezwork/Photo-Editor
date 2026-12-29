import { askPhotoConversationKey, readAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { describe, expect, it, vi } from 'vitest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  AskDocumentConversations,
  askPhotoReuseRequest,
  bindActiveAskDocumentConversations,
  bindAskPhotoLook,
  collapseAskPhotoRequests,
  formatAskOperationsAsWords,
  peekReusablePhotoLook,
  replayAskPhotoRequests,
} from './askDocumentConversations';

describe('Ask photo conversations', () => {
  it('pages only words, restoring each photo’s conversation, composer and draft sequence independently', () => {
    const store = new AskDocumentConversations();
    const a = store.visit('a');
    a.text = 'a little less'; a.pending = ['make it warmer']; a.sequence = [...a.pending];
    a.messages = [{ id: 'a-1', role: 'user', text: a.pending[0]! }];
    const b = store.visit('b');
    expect(b).toMatchObject({ text: '', pending: [], messages: [] });
    expect(store.previousPhotoId()).toBe('a');
    b.sequence = ['fix the lighting'];
    expect(store.visit('a')).toBe(a);
    expect(a.text).toBe('a little less');
    expect(a.pending).toEqual(['make it warmer']);
    expect(store.previousPhotoId()).toBe('b');
  });

  it('forgets a closed photo even when recovery later restores its document id', () => {
    const store = new AskDocumentConversations();
    const opened = store.visit('a');
    opened.pending = ['make it warmer'];
    opened.keptUndo.offer = { documentId: 'a', layerId: 'layer-1', command: new WeakRef({ label: 'Keep', do: () => {}, undo: () => {} }) };
    store.visit('b'); store.closeExcept(new Set(['b']));
    expect(opened.keptUndo.offer).toBeNull();
    expect(store.previousPhotoId()).toBeNull();
    expect(store.visit('a')).toMatchObject({ messages: [], pending: [], sequence: [], keptUndo: { offer: null } });
    expect(new AskDocumentConversations().visit('b').pending).toEqual([]);
  });

  it.each(['same for the other photo', 'same for this one', 'do the same here', 'apply that to this one', 'same edit', 'same as before', 'copy the look from the last photo'])('recognizes “%s” before engine routing', words => {
    expect(askPhotoReuseRequest(words)).toBe('previous');
    expect(askPhotoReuseRequest(` ${words.toUpperCase()}! `)).toBe('previous');
  });

  it('distinguishes the explicit set request from an ordinary edit', () => {
    expect(askPhotoReuseRequest('apply this to all open photos')).toBe('all');
    expect(askPhotoReuseRequest('same for all open photos')).toBe('all');
    expect(askPhotoReuseRequest('same for all the open photos')).toBe('all');
    expect(askPhotoReuseRequest('do the same to the other photos')).toBe('others');
    expect(askPhotoReuseRequest('same for the others')).toBe('others');
    expect(askPhotoReuseRequest('put this price sign and logo on all my other photos')).toBe('others');
    expect(askPhotoReuseRequest('put a mug on the other photos')).toBeNull();
    expect(askPhotoReuseRequest('same for all the others')).toBe('others');
    expect(askPhotoReuseRequest('same adjustments for the others')).toBe('others');
    expect(askPhotoReuseRequest('same treatment for the others')).toBe('others');
    expect(askPhotoReuseRequest('Do the same to the others.')).toBe('others');
    expect(askPhotoReuseRequest('apply that to the others')).toBe('others');
    expect(askPhotoReuseRequest('do the same to the others and remove a person')).toBeNull();
    expect(askPhotoReuseRequest('make it warmer')).toBeNull();
    expect(askPhotoReuseRequest('do the same here and remove a person')).toBeNull();
  });

  it.each([
    'do the same to the next photo',
    'apply this to the next photo',
    'apply the same edit to the next image',
    'next photo, same edit',
    'same edit on the next photo',
  ])('recognizes next-photo reuse “%s”', words => {
    expect(askPhotoReuseRequest(words)).toBe('next');
    expect(askPhotoReuseRequest(` ${words.toUpperCase()}! `)).toBe('next');
  });

  it('exposes only the source-bound visible draft or the live command still in that photo’s Undo stack', () => {
    const store = new AskDocumentConversations();
    const a = createBlankDocument(4, 4, 'Catalogue A');
    const b = createBlankDocument(4, 4, 'Catalogue B');
    const operations = [{ kind: 'exposure', exposureMilliEv: 350 }] as const;
    bindActiveAskDocumentConversations(store);
    try {
      useEditorStore.getState().setDocument(a);
      const conversation = store.visit(a.id);
      conversation.draftLook = bindAskPhotoLook(a, 'draft', ['brighten it'], operations, true);
      expect(peekReusablePhotoLook(a.id, null, a)).toMatchObject({ sourceDocumentId: a.id, sourceName: a.name, requests: ['brighten it'], operations, portable: true });
      conversation.draftLook = null;
      conversation.sequence = ['brighten it'];
      expect(peekReusablePhotoLook(a.id, null, a)).toBeNull();
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Keep', a, { ...a, width: 3 }, () => {}, () => {});
      const kept = useEditorStore.getState().document!;
      const command = useEditorStore.getState().history.undoStack.at(-1)!;
      conversation.keptLooks.set(command, bindAskPhotoLook(kept, 'kept', ['brighten it'], operations, true)!);
      expect(peekReusablePhotoLook(a.id, null, kept)?.kind).toBe('kept');
      store.visit(b.id);
      expect(store.reusableLook(b, [], null)).toBeNull();
      expect(store.reusableLook(kept, [command], null)?.sourceName).toBe(a.name);
      useEditorStore.getState().undo();
      expect(peekReusablePhotoLook(a.id, null, a)).toBeNull();
      store.closeExcept(new Set([b.id]));
      expect(store.reusableLook(kept, [command], null)).toBeNull();
    } finally {
      bindActiveAskDocumentConversations(null);
      useEditorStore.getState().setDocument(null);
    }
  });

  it('collapses undone steps and background blurs superseded by an opaque background replacement', () => {
    expect(collapseAskPhotoRequests([
      'make it brighter and warmer',
      'it looks flat',
      'blur the background a little',
      'make the background white',
      'remove the blue cast',
      'undo that',
    ])).toEqual([
      'make it brighter and warmer',
      'it looks flat',
      'make the background white',
    ]);
    expect(collapseAskPhotoRequests(['make it warmer', 'remove the blue cast', 'undo that'])).toEqual(['make it warmer']);
  });
});

it('recompiles a reused request sequence using the current photo’s own measurements', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const compiled: CreativeAssignmentGraphV1[] = [];
  const dispatches: string[][] = [];
  for (const brightness of [45, 145]) {
    let graph: CreativeAssignmentGraphV1 = { ...checked.currentDraft!.graph, operations: [], regions: [], protection: null };
    let view = { ...checked, brief: null, currentDraft: null, inputContext: null } as typeof checked;
    const words: string[] = [];
    const rgba = new Uint8Array(32 * 32 * 4);
    for (let offset = 0; offset < rgba.length; offset += 4) { rgba.fill(brightness, offset, offset + 3); rgba[offset + 3] = 255; }
    const photoStatistics = analysePhotoStatistics(rgba)!;
    const dispatch = vi.fn<CreativePartnerCanvasSessionV1['client']['dispatch']>(input => {
      if (input.type !== 'submit' && input.type !== 'steer') throw new Error('Only ordinary requests may replay.');
      words.push(input.type);
      if (words.length === 1) expect(input.context).toBeNull();
      const result = interpretCreativeAssignmentLocallyV1({ attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: words.length }, brief: { ...creativeAssignmentBriefFixtureV1(), intentRevision: words.length, clauses: [] },
        graph, currentDraft: null, scope: { kind: 'whole-photo' }, text: input.text, photoStatistics });
      if (result.code !== 'interpreted') throw new Error(result.reason);
      graph = result.graph;
      view = { ...checked, currentDraft: { ...checked.currentDraft!, graph } };
      return { code: 'accepted' };
    });
    const session = { client: { getView: () => view, dispatch, subscribe: () => () => {} } } as unknown as CreativePartnerCanvasSessionV1;
    expect(await replayAskPhotoRequests(session, ['fix the lighting', 'make it warmer'], new AbortController().signal, () => true)).toBe(true);
    compiled.push(graph); dispatches.push(words);
  }
  expect(dispatches).toEqual([['submit', 'steer'], ['submit', 'steer']]);
  const exposure = (graph: CreativeAssignmentGraphV1) => graph.operations.find(op => op.kind === 'exposure');
  expect(exposure(compiled[0]!)).toBeDefined();
  expect(exposure(compiled[0]!)).not.toEqual(exposure(compiled[1]!));
});

it('cancels queued follow-ups when the photo switches, without publishing anything', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const abort = new AbortController();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const unsubscribe = vi.fn();
  const session = { client: { getView: () => ({ ...checked, execution: 'rendering' }), dispatch, subscribe: () => unsubscribe } } as unknown as CreativePartnerCanvasSessionV1;
  const replay = replayAskPhotoRequests(session, ['make it warmer', 'more contrast'], abort.signal, () => true);
  abort.abort();
  expect(await replay).toBe(false);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('restores the photo’s chosen strength after recompiling its request sequence', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const session = { client: { getView: () => checked, dispatch, subscribe: () => () => {} } } as unknown as CreativePartnerCanvasSessionV1;
  expect(await replayAskPhotoRequests(session, ['make it warmer'], new AbortController().signal, () => true, undefined, 75)).toBe(true);
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'set-strength', percent: 75, context: checked.inputContext });
});

it('restores only the stable project photo’s words after a fresh workspace and an empty-photo visit', () => {
  const key = askPhotoConversationKey('portrait-project', 1, 'portrait-ref');
  void writeAskPhotoConversation(key, [{ id: 'r', role: 'user', text: 'make it warmer', reply: 'Warmed', unkept: true }]);
  const mounted = new AskDocumentConversations();
  mounted.visit('');
  const opened = mounted.visit('new-document-id', key);
  expect(opened.messages).toEqual([{ id: 'r', role: 'user', text: 'make it warmer', reply: 'Warmed', restored: true }]);
  // The mark is this page's own: writing the thread back stores the words alone, as before.
  void writeAskPhotoConversation(key, opened.messages);
  expect(JSON.stringify(readAskPhotoConversation(key))).not.toContain('restored');
  expect(opened.pending).toEqual([]);
  expect(opened.keptUndo.offer).toBeNull();
  expect(new AskDocumentConversations().visit('another-document-id', key).messages).toEqual(opened.messages);
  expect(new AskDocumentConversations().visit('another-document-id').messages).toEqual([]);
});

it('falls back to exact concrete operation deltas when relative words hit "Already bright enough" on a bright backdrop', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const brightRgba = new Uint8Array(32 * 32 * 4);
  for (let offset = 0; offset < brightRgba.length; offset += 4) {
    brightRgba.fill(245, offset, offset + 3);
    brightRgba[offset + 3] = 255;
  }
  const brightStats = analysePhotoStatistics(brightRgba)!;
  let graph: CreativeAssignmentGraphV1 = { ...checked.currentDraft!.graph, operations: [], regions: [], protection: null };
  let view = { ...checked, brief: null, currentDraft: null, inputContext: null } as typeof checked;
  const submitted: string[] = [];
  const dispatch = vi.fn<CreativePartnerCanvasSessionV1['client']['dispatch']>(input => {
    if (input.type !== 'submit' && input.type !== 'steer') throw new Error('Unexpected input');
    submitted.push(input.text);
    const result = interpretCreativeAssignmentLocallyV1({
      attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: submitted.length },
      brief: { ...creativeAssignmentBriefFixtureV1(), intentRevision: submitted.length, clauses: [] },
      graph,
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: input.text,
      photoStatistics: brightStats,
    });
    if (result.code !== 'interpreted') throw new Error(result.reason);
    graph = result.graph;
    const hasOps = result.graph.operations.length > 0;
    view = { ...checked, brief: result.brief, currentDraft: hasOps ? { ...checked.currentDraft!, graph } : null };
    return { code: 'accepted' };
  });
  const session = { client: { getView: () => view, dispatch, subscribe: () => () => {} } } as unknown as CreativePartnerCanvasSessionV1;

  // Without fallback operations, "brighten it" returns already-satisfied (no draft).
  expect(await replayAskPhotoRequests(session, ['brighten it'], new AbortController().signal, () => true)).toBe(false);
  expect(graph.operations).toEqual([]);

  // With the concrete +0.35 EV operation from the prior photo, replay falls back to explicit deltas and drafts cleanly.
  submitted.length = 0;
  view = { ...checked, brief: null, currentDraft: null, inputContext: null } as typeof checked;
  expect(
    await replayAskPhotoRequests(
      session,
      ['brighten it'],
      new AbortController().signal,
      () => true,
      undefined,
      null,
      [{ kind: 'exposure', exposureMilliEv: 350 }],
    ),
  ).toBe(true);
  expect(submitted).toEqual(['brighten it', 'exposure +0.35 ev']);
  expect(graph.operations.find(op => op.kind === 'exposure')).toMatchObject({ kind: 'exposure', exposureMilliEv: 350 });

  // Multi-operation formatting (including two-field operations) replays cleanly through the local interpreter.
  const formatted = formatAskOperationsAsWords([
    { kind: 'exposure', exposureMilliEv: -290 },
    { kind: 'temperature', temperaturePermille: 120, tintPermille: -40 },
    { kind: 'shadows-highlights', shadowsPermille: 200, highlightsPermille: -150 },
  ]);
  expect(formatted.length).toBe(2);
  graph = { ...checked.currentDraft!.graph, operations: [], regions: [], protection: null };
  view = { ...checked, brief: null, currentDraft: null, inputContext: null } as typeof checked;
  expect(
    await replayAskPhotoRequests(
      session,
      [],
      new AbortController().signal,
      () => true,
      undefined,
      null,
      [
        { kind: 'exposure', exposureMilliEv: -290 },
        { kind: 'temperature', temperaturePermille: 120, tintPermille: -40 },
        { kind: 'shadows-highlights', shadowsPermille: 200, highlightsPermille: -150 },
      ],
    ),
  ).toBe(true);
  expect(graph.operations.find(op => op.kind === 'exposure')).toMatchObject({ kind: 'exposure' });
  expect(graph.operations.find(op => op.kind === 'temperature')).toMatchObject({
    kind: 'temperature',
    temperaturePermille: 120,
    tintPermille: -40,
  });
  expect(graph.operations.find(op => op.kind === 'shadows-highlights')).toMatchObject({
    kind: 'shadows-highlights',
    shadowsPermille: 200,
    highlightsPermille: -150,
  });
});
