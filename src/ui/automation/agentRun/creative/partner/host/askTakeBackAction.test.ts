import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OP_PRESETS } from '@/engine/ops/presets';
import { createBlankDocument } from '@/model/Document';
import { forgetPressedCommands, rememberMadeStep, rememberPressedCommand } from '@/lib/command/commandFollowUp';
import { ASK_TAKE_BACK_COPY } from '@/lib/command/steps/takeBackFollowUp';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { pushCommand } from '@/state/history';
import { decideAskEnginePrompt } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { askTurnSummary } from '@/ui/automation/agentRun/creative/partner/askTurnSummary';
import { askRequestParts } from '@/ui/automation/agentRun/creative/partner/askRequestParts';
import { recordAskKeepCommand } from './askDocumentConversations';
import { goBackInHistory, hasDraftOnPhoto, runAskTakeBackAction, tryAskTakeBackTurn } from './askTakeBackAction';

const store = () => useEditorStore.getState();

afterEach(() => {
  forgetPressedCommands();
  store().setDocument(null);
});

describe('askTakeBackAction', () => {
  it('never reads the second half of an undo as something to add', () => {
    expect(askRequestParts('undo the warmth and vignette')).toBeNull();
    expect(askRequestParts('warm golden hour glow with a soft vignette')).not.toBeNull();
    expect(ASK_TAKE_BACK_COPY.withMissing('Took back Make it warmer.', ['vignette', 'grain'])).toBe('Took back Make it warmer. There was no vignette or grain to undo.');
  });

  it('takes back a button step via History Undo, says what was taken back, and offers Undo History when multiple steps exist', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');
    expect(store().history.undoStack).toHaveLength(1);

    const single = runAskTakeBackAction({
      text: 'no wait, the blue was right',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(single).toEqual({
      kind: 'history-undo',
      reply: 'Took back Black & White.',
      showUndoHistory: false,
    });
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(1);

    // Redo restores it, add a second step, then take back: Undo History stands beside the reply.
    store().redo();
    store().addEffectToActiveLayer('sepia');
    expect(store().history.undoStack).toHaveLength(2);
    const multi = runAskTakeBackAction({
      text: 'the first one was nicer',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(multi).toEqual({
      kind: 'history-undo',
      reply: 'Took back Sepia.',
      showUndoHistory: true,
    });
    expect(store().history.undoStack).toHaveLength(1);
  });

  it('answers "undo that" over a step made by hand above a Keep, takes neither, and leaves a Keep on top to its own Undo', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('sepia');
    recordAskKeepCommand(store().history.undoStack.at(-1)!);
    // The photo's own memory of a Keep holds this visit's too.
    const say = () => runAskTakeBackAction({ text: 'undo that', hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: false, hasEarlierKeep: true });
    expect(say()).toBeNull();
    store().addEffectToActiveLayer('vignette');
    expect(say()).toEqual({ kind: 'plain-reply', reply: 'Nothing was undone. The newest step, Vignette, was made by hand after the Keep. Choose Edit > Undo to take it back, or pick a step in History.' });
    expect(store().history.undoStack).toHaveLength(2);
  });

  it('takes back a named step only when the one that must stay is not above it', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('vignette');
    store().addEffectToActiveLayer('sepia');
    const say = (text: string) => runAskTakeBackAction({ text, hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: false, hasEarlierKeep: false });
    expect(say('undo the vignette but keep the sepia')).toEqual({ kind: 'plain-reply',
      reply: 'Nothing was undone. Sepia came after Vignette, and Undo goes back in order, so it would go too. To lose only Vignette, go back to before it in History, then do Sepia again.' });
    // A thing in the photo is no step: Ask does not promise that it stays.
    expect(say('undo the sepia but keep the face')).toBeNull();
    expect(store().history.undoStack).toHaveLength(2);
    expect(say('undo the sepia but keep the vignette')).toMatchObject({ kind: 'history-undo', reply: 'Took back Sepia.' });
    expect(store().history.undoStack).toHaveLength(1);
  });

  it('takes a kept draft for no open one once a button has changed the photo after it', () => {
    const view = { currentDraft: {}, publication: 'none', sourceStatus: 'changed' };
    expect(hasDraftOnPhoto(view, [{ id: 'm1', role: 'user', text: 'make it warmer', unkept: false }])).toBe(false);
    expect(hasDraftOnPhoto(view, [{ id: 'm1', role: 'user', text: 'make it warmer', unkept: true }])).toBe(true);
    expect(hasDraftOnPhoto({ ...view, sourceStatus: 'current' }, [])).toBe(true);
  });

  it('goes back to a step under others only by its own press, and never once the photo has changed since', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    const input = { text: 'put the stranger back', hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: false, hasEarlierKeep: false };
    const steps = () => store().history.undoStack.length;
    store().addEffectToActiveLayer('black-white');
    expect(runAskTakeBackAction(input)).toBeNull();
    rememberMadeStep(store().history.undoStack.at(-1)!, 'take the stranger out', { turnKey: 'one', wishes: 1 }, 'stranger');
    store().addEffectToActiveLayer('sepia');
    const asked = runAskTakeBackAction(input);
    expect(asked).toMatchObject({ kind: 'go-back', atOnce: false, reply: 'Going back to the stranger also takes back Sepia.' });
    expect(steps()).toBe(2);
    if (asked?.kind !== 'go-back') return;
    const settled = vi.fn();
    store().addEffectToActiveLayer('vignette');
    goBackInHistory(asked.goBack, settled);
    expect(settled).toHaveBeenLastCalledWith(false);
    expect(steps()).toBe(3);
    store().undo();
    goBackInHistory(asked.goBack, settled);
    expect(settled).toHaveBeenLastCalledWith(true);
    expect(steps()).toBe(0);
    expect(store().history.redoStack).toHaveLength(3);
  });

  it('takes one named wish out of a draft of several, and says when no step changed the background', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    const ask = (openDraftPendingSteps: readonly string[], text = 'put the old background back') =>
      runAskTakeBackAction({ text, hasOpenDraft: openDraftPendingSteps.length > 0, openDraftPendingSteps, keptUndoAvailable: false, hasEarlierKeep: false });
    expect(ask(['make the background blue', 'make it warmer'])).toMatchObject({ kind: 'redraft', requests: ['make it warmer'] });
    expect(ask(['make it warmer', 'make the background blue'])).toMatchObject({ kind: 'redraft', requests: ['make it warmer'] });
    expect(ask(['make the background blue'])).toMatchObject({ kind: 'drop-draft' });
    // "A bit more" spoke of the background: without it the words would mean something else.
    expect(ask(['make the background blue', 'a bit more'])).toBeNull();
    for (const steps of [[], ['make it warmer']]) expect(ask(steps)).toMatchObject({ kind: 'plain-reply' });
    expect(ask([], 'put the white background back')).toBeNull();
    expect(store().history.undoStack).toHaveLength(0);
  });

  it('drops an open draft without touching History, handles two-wish take-back, and reports failure if dismiss is refused', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');
    expect(store().history.undoStack).toHaveLength(1);

    const dropped = runAskTakeBackAction({
      text: 'I liked it before',
      hasOpenDraft: true,
      openDraftPendingSteps: ['make it warmer'],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(dropped).toEqual({ kind: 'drop-draft', reply: ASK_TAKE_BACK_COPY.droppedDraft });
    expect(store().history.undoStack).toHaveLength(1);

    // Dropping a draft preserves Bring Back (`recordTurn(true)`) and reports 'dropped-draft'; refusal reports 'no-change'.
    const recordTurn = vi.fn();
    const attachReply = vi.fn();
    expect(tryAskTakeBackTurn(
      { text: 'I liked it before', hasOpenDraft: true, openDraftPendingSteps: ['make it warmer'], keptUndoAvailable: false, hasEarlierKeep: false },
      { isMounted: () => true, dropDraft: () => true, redraft: () => undefined, startKeepUndo: () => null, onKeepUndone: () => undefined, setFailure: () => undefined, recordTurn, attachReply },
    )).toBe(true);
    expect(recordTurn).toHaveBeenCalledWith(true);
    expect(attachReply).toHaveBeenCalledWith(ASK_TAKE_BACK_COPY.droppedDraft, false, 'dropped-draft');

    attachReply.mockClear();
    expect(tryAskTakeBackTurn(
      { text: 'I liked it before', hasOpenDraft: true, openDraftPendingSteps: ['make it warmer'], keptUndoAvailable: false, hasEarlierKeep: false },
      { isMounted: () => true, dropDraft: () => false, redraft: () => undefined, startKeepUndo: () => null, onKeepUndone: () => undefined, setFailure: () => undefined, recordTurn: () => undefined, attachReply },
    )).toBe(true);
    expect(attachReply).toHaveBeenCalledWith(ASK_TAKE_BACK_COPY.dropDraftFailed, false, 'no-change');

    const twoWishDraft = runAskTakeBackAction({
      text: 'Undo that, but keep the cake brighter',
      hasOpenDraft: true,
      openDraftPendingSteps: ['make it warmer'],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(twoWishDraft).toEqual({
      kind: 'drop-draft',
      reply: 'Dropped the draft. Still open: keep the cake brighter.',
    });

    const twoWishButton = runAskTakeBackAction({
      text: 'Undo that, but keep the cake brighter',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(twoWishButton).toEqual({
      kind: 'history-undo',
      reply: 'Took back Black & White. Still open: keep the cake brighter.',
      showUndoHistory: false,
    });
    expect(store().history.undoStack).toHaveLength(0);
  });

  it('leaves "too much" after an offered button to the button when it has an amount, said in figures or in words', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    const after = (words: string) => runAskTakeBackAction({
      text: 'way too much, bring it back a bit', hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: false, hasEarlierKeep: false,
      lastPressed: { id: 'editor.filter.brightness-contrast', title: 'Brightness-Contrast', group: 'Filter', words, offeredUnder: 'message' },
    });
    expect(after('a third brighter')).toBeNull();
    expect(after('brightness 33%')).toBeNull();
    expect(after('flip it')).toMatchObject({ kind: 'plain-reply' });
  });

  it('delegates live Ask/Engine Keep take-back through keptUndo.undoOutcome and never falsely claims Undo on a spilled refusal', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');

    const keepOutcome = runAskTakeBackAction({
      text: 'no wait, the blue was right',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: true,
      hasEarlierKeep: false,
    });
    expect(keepOutcome).toEqual({ kind: 'undo-keep', name: 'Black & White', showUndoHistory: false, keepOpen: null });
    // Direct store.undo() was NOT called; the host's keptUndo.undoOutcome() owns it.
    expect(store().history.undoStack).toHaveLength(1);

    const onKeepUndone = vi.fn();
    const attachReply = vi.fn();
    expect(tryAskTakeBackTurn(
      { text: 'no wait, the blue was right', hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: true, hasEarlierKeep: false },
      {
        isMounted: () => true,
        dropDraft: () => false, redraft: () => undefined,
        startKeepUndo: () => ({ code: 'undone', preimage: store().document, payload: undefined }),
        onKeepUndone,
        setFailure: () => undefined,
        recordTurn: () => undefined,
        attachReply,
      },
    )).toBe(true);
    expect(onKeepUndone).toHaveBeenCalledTimes(1);
    expect(attachReply).toHaveBeenCalledWith('Took back Black & White.', false, 'changed');

    // A spilled command that refuses hydration must never report "Took back ...".
    store().clearHistory();
    useEditorStore.setState(({ history }) => ({
      history: pushCommand(history, {
        label: 'Add Black & White',
        do: () => undefined,
        undo: () => undefined,
        spill: {
          canSpill: () => false,
          residentMemoryBytes: () => 0,
          needsHydration: () => true,
          beginSpill: async () => false,
          hydrate: async () => false,
        },
      }),
    }));
    const spilled = runAskTakeBackAction({
      text: 'no wait, the blue was right',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(spilled).toEqual({ kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed });
    expect(store().history.undoStack).toHaveLength(1);
  });

  it('halves the newest effect (even when another is selected), chains cleanly, supports Look presets, and ignores stale Ask buttons', () => {
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();

    const empty = runAskTakeBackAction({
      text: 'change it back',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(empty).toEqual({ kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.nothingToTakeBack });

    const calm = runAskTakeBackAction({ text: 'never mind', hasOpenDraft: false, openDraftPendingSteps: [], keptUndoAvailable: false, hasEarlierKeep: false });
    expect(calm).toEqual({ kind: 'plain-reply', reply: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.leftAsIs });

    // Remember a numeric Ask button, then add Black & White + Vignette and select Black & White.
    rememberPressedCommand({ id: 'editor.filter.gaussian-blur', title: 'Gaussian Blur', group: 'Filter', enabled: true, run: () => undefined }, 'gaussian blur 40 px');
    store().addEffectToActiveLayer('black-white');
    const bwId = store().document!.layers[0]!.effects.at(-1)!.id;
    store().addEffectToActiveLayer('vignette');
    const vigId = store().document!.layers[0]!.effects.at(-1)!.id;
    useEditorStore.setState({ selectedEffectId: bwId });

    // "too much" must halve Vignette (the newest History step), NOT Black & White, and ignore stale Gaussian Blur.
    const firstHalf = runAskTakeBackAction({
      text: 'too much, she looks like a ghost now',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(firstHalf).toEqual({ kind: 'halve-effect', reply: 'Lowered Vignette to 50%.' });
    expect(store().document?.layers[0]?.effects.find(e => e.id === bwId)?.opacity ?? 1).toBeCloseTo(1, 2);
    expect(store().document?.layers[0]?.effects.find(e => e.id === vigId)?.opacity).toBeCloseTo(0.5, 2);

    // Second "too much" keeps clean effect name ("Vignette", not "Change Vignette opacity").
    const secondHalf = runAskTakeBackAction({
      text: 'too much',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(secondHalf).toEqual({ kind: 'halve-effect', reply: 'Lowered Vignette to 25%.' });
    expect(store().document?.layers[0]?.effects.find(e => e.id === vigId)?.opacity).toBeCloseTo(0.25, 2);
    store().undo();
    expect(store().document?.layers[0]?.effects.find(e => e.id === vigId)?.opacity).toBeCloseTo(0.5, 2);
    store().redo();
    expect(store().document?.layers[0]?.effects.find(e => e.id === vigId)?.opacity).toBeCloseTo(0.25, 2);

    // Look preset support ("Apply ...").
    const preset = OP_PRESETS.find(entry => entry.nodes.length >= 2) ?? OP_PRESETS[0]!;
    store().applyPresetDefinition(preset);
    const beforeOpacities = store().document!.layers[0]!.effects.slice(-preset.nodes.length).map(node => node.opacity ?? 1);
    const lookHalf = runAskTakeBackAction({
      text: 'too much',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(lookHalf).toEqual({ kind: 'halve-effect', reply: `Lowered ${preset.label} to 50%.` });
    const afterOpacities = store().document!.layers[0]!.effects.slice(-preset.nodes.length).map(node => node.opacity ?? 1);
    afterOpacities.forEach((value, idx) => expect(value).toBeCloseTo(beforeOpacities[idx]! * 0.5, 2));

    // A step with no strength (Flip Horizontal) is never taken back by "too much".
    useEditorStore.setState(({ history }) => ({
      history: pushCommand(history, { label: 'Flip Horizontal', do: () => undefined, undo: () => undefined }),
    }));
    const depth = store().history.undoStack.length;
    const noStrength = runAskTakeBackAction({
      text: 'too much',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });
    expect(noStrength).toEqual({ kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.noStrengthToLower });
    expect(store().history.undoStack).toHaveLength(depth);
  });

  it('settles an open brush stroke, opacity slider, effect slider, or mask draft before undoing and names that step', () => {
    const askUndo = () => runAskTakeBackAction({
      text: 'undo that',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    });

    // History [older] + open brush stroke: settles and undoes the stroke, naming it instead of claiming failure.
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');
    const older = store().history.undoStack[0]!;
    let unregister = () => {};
    unregister = registerPendingRasterCommit(() => {
      unregister();
      store().commitCompletedResourceCommand('Brush stroke', () => {}, () => {});
    });
    const strokeUndo = askUndo();
    expect(strokeUndo).toEqual({ kind: 'history-undo', reply: 'Took back Brush stroke.', showUndoHistory: true });
    expect(store().history.undoStack).toEqual([older]);
    expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Brush stroke']);

    // Empty History + open brush stroke: still settles and undoes the stroke.
    store().clearHistory();
    unregister = registerPendingRasterCommit(() => {
      unregister();
      store().commitCompletedResourceCommand('Brush stroke', () => {}, () => {});
    });
    expect(askUndo()).toEqual({ kind: 'history-undo', reply: 'Took back Brush stroke.', showUndoHistory: false });
    expect(store().history.undoStack).toEqual([]);
    expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Brush stroke']);

    // Open layer opacity slider draft on top of History [older].
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');
    const layerId = store().document!.layers[0]!.id;
    const opacity = store().beginLayerOpacityChange(layerId);
    if (opacity.status !== 'started') throw new Error('Expected opacity draft');
    store().previewLayerOpacity(opacity.token, 0.45);
    const opacityUndo = askUndo();
    expect(opacityUndo).toMatchObject({ kind: 'history-undo', showUndoHistory: true });
    expect(opacityUndo?.kind === 'history-undo' ? opacityUndo.reply : '').toMatch(/opacity/iu);
    expect(store().document!.layers[0]!.opacity).toBe(1);
    expect(store().history.undoStack).toHaveLength(1);
    expect(store().history.redoStack).toHaveLength(1);

    // Open effect parameter slider draft on top of History [older].
    const effectId = store().document!.layers[0]!.effects[0]!.id;
    const effect = store().beginEffectParamChange(layerId, effectId, 'opacity');
    if (effect.status !== 'started') throw new Error('Expected effect draft');
    store().previewEffectOpacity(effect.token, 0.3);
    const effectUndo = askUndo();
    expect(effectUndo).toMatchObject({ kind: 'history-undo', showUndoHistory: true });
    expect(effectUndo?.kind === 'history-undo' ? effectUndo.reply : '').toMatch(/Black & White/u);
    expect(store().document!.layers[0]!.effects[0]!.opacity ?? 1).toBe(1);

    // Open mask properties draft on top of History [older].
    const withMask = {
      ...store().document!,
      layers: store().document!.layers.map((layer) => ({ ...layer, hasMask: true, maskProperties: { feather: 0, density: 1 } })),
    };
    store().setDocument(withMask);
    store().clearHistory();
    store().addEffectToActiveLayer('sepia');
    const mask = store().beginMaskPropertiesDraft(layerId);
    if (mask.status !== 'started') throw new Error('Expected mask draft');
    store().previewMaskPropertiesDraft(mask.token, { feather: 12 });
    const maskUndo = askUndo();
    expect(maskUndo).toMatchObject({ kind: 'history-undo', showUndoHistory: true });
    expect(maskUndo?.kind === 'history-undo' ? maskUndo.reply : '').toMatch(/mask/iu);
    expect(store().document!.layers[0]!.maskProperties?.feather).toBe(0);
    expect(store().history.undoStack).toHaveLength(1);
    // Named take-back with an open stroke above it asks before also undoing the stroke.
    store().setDocument(createBlankDocument(40, 30, 'Photo'));
    store().clearHistory();
    store().addEffectToActiveLayer('black-white');
    rememberMadeStep(store().history.undoStack[0]!, 'take the stranger out', { turnKey: 's1', wishes: 1 }, 'stranger');
    unregister = registerPendingRasterCommit(() => {
      unregister();
      store().commitCompletedResourceCommand('Brush stroke', () => {}, () => {});
    });
    expect(runAskTakeBackAction({
      text: 'put the stranger back',
      hasOpenDraft: false,
      openDraftPendingSteps: [],
      keptUndoAvailable: false,
      hasEarlierKeep: false,
    })).toMatchObject({ kind: 'go-back', atOnce: false, reply: 'Going back to the stranger also takes back Brush stroke.' });
    expect(store().history.undoStack).toHaveLength(2);
  });

  it('keeps place/steering follow-ups out of decideAskEnginePrompt and gives completed take-backs an accurate step summary', () => {
    for (const phrase of [
      'now the sky too', 'just the legs', 'only a hint of it', 'not so blurry', 'softer', 'take the vignette off again', 'undo only the crop',
    ]) {
      expect(decideAskEnginePrompt({
        canConnect: true,
        requestText: phrase,
        hasDraft: false,
        hasTools: false,
        onDeviceCannot: true,
        alreadyPrompted: false,
      })).toEqual({ kind: 'none' });
    }

    const emptyKeeps = { standing: new Set<string>(), undone: new Set<string>() };
    const changedStep = askTurnSummary(
      { id: 'm1', role: 'user', text: 'no wait, the blue was right', reply: 'Took back Black & White.', replyDrafted: false, takeBack: 'changed' },
      emptyKeeps,
    );
    expect(changedStep.tone).toBe('earlier');
    expect(changedStep.muted).toBe(false);
    expect(changedStep.meta).toBe('');
    expect(changedStep.primary).toBe('Took back Black & White');

    const droppedStep = askTurnSummary(
      { id: 'm1b', role: 'user', text: 'I liked it before', reply: ASK_TAKE_BACK_COPY.droppedDraft, replyDrafted: false, takeBack: 'dropped-draft' },
      emptyKeeps,
    );
    expect(droppedStep.tone).toBe('earlier');
    expect(droppedStep.muted).toBe(false);
    expect(droppedStep.primary).toBe('Dropped the draft');

    const noChangeStep = askTurnSummary(
      { id: 'm2', role: 'user', text: 'change it back', reply: ASK_TAKE_BACK_COPY.nothingToTakeBack, replyDrafted: false, takeBack: 'no-change' },
      emptyKeeps,
    );
    expect(noChangeStep.tone).toBe('no-change');
    expect(noChangeStep.muted).toBe(true);
  });
});
