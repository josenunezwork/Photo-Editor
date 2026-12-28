import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { describeNearestOnDeviceV1, NEAREST_ON_DEVICE_COPY } from '@/lib/automation/agent/creativePartner/nearestOnDeviceReply';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentHintV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { askNoChangeReply, decideAskEnginePrompt, isNonPhotoRequest, isProjectEngineOnlyWish, readAskToolOffer, replyWithoutAnEdit, usableAskSetRequest } from './askEnginePrompt';
import { ASK_UNREADABLE_REPLY, isUnreadableAskWords } from './askUnreadWords';
import { offerThatAnswersAll } from './useAskToolOffer';

describe('askUnreadWords and non-edit replies', () => {
  it.each(['asdf qwer', 'asd qwe', 'asfd qewr', 'asdf123', 'asdf 😊', 'asdf', 'qwer', 'zxcv', 'zzzz', 'bcdfg', '😊', '👍🔥', '???', '...'])(
    'treats unreadable or symbol-only input %j as a non-photo turn that never prompts the image engine',
    text => {
      expect(isUnreadableAskWords(text)).toBe(true);
      expect(isNonPhotoRequest(text)).toBe(true);
      expect(replyWithoutAnEdit(text)).toBe(ASK_UNREADABLE_REPLY);
      expect(decideAskEnginePrompt({
        canConnect: true,
        requestText: text,
        hasDraft: false,
        hasTools: false,
        onDeviceCannot: true,
        alreadyPrompted: false,
      })).toEqual({ kind: 'none' });
    },
  );

  it.each([
    '',
    '   ',
    'make it brighter',
    'make them all look the same',
    'a bit more',
    'put a fjord behind it',
    'remove the logo',
    'srgb',
    'cmyk',
    'ntsc',
    'xmps',
    'dng',
    'https',
    'were',
    'tree',
    'true',
    '4:5',
    '1080x1080',
    '4k',
    'mp4',
    '#2',
    '明るくして',
  ])('never treats empty or readable words %j as unreadable gibberish', text => {
    expect(isUnreadableAskWords(text)).toBe(false);
  });

  it('answers questions without swallowing single-photo nearest-tool orders or plain wishes', () => {
    expect(askNoChangeReply('what can you do?', true)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askCapabilities);
    expect(askNoChangeReply('what can you do?', false)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askCapabilities);
    expect(askNoChangeReply('do you upload my photos?', true)).not.toBeNull();
    // Single-photo orders, reports, why-questions and inspection questions stay on the session path.
    for (const keptOnSession of ['delete this layer', 'export this photo', 'open history', 'hide the sidebar', 'turn on dark mode', 'put it in a folder', 'why is it so dark?', 'what did you change?']) {
      expect(askNoChangeReply(keptOnSession, false), keptOnSession).toBeNull();
    }
    // Plain wishes are never swallowed.
    expect(askNoChangeReply('make them all look the same', true)).toBeNull();
    expect(askNoChangeReply('make it brighter', false)).toBeNull();
    expect(askNoChangeReply('a bit more', false)).toBeNull();
  });

  it('distinguishes genuine engine-only project wishes from unrecognized non-edit words', () => {
    for (const nonEdit of ['blargle florp', 'foo bar', 'asdf qwer', 'asd qwe', '😊', 'what can you do?']) {
      expect(isProjectEngineOnlyWish(nonEdit), nonEdit).toBe(false);
    }
    for (const edit of ['remove the price sticker', 'remove the logo', 'replace the background with a beach', 'make them ready for Amazon', 'translate the labels to French', 'background less busy', 'oil painting', 'cinematic grading']) {
      expect(isProjectEngineOnlyWish(edit), edit).toBe(true);
    }
    for (const framedNonEdit of ['make all of them blargle florp', 'all of them asdf qwer', 'make all photos foo bar']) {
      const compiled = readAskSetRequest(framedNonEdit, { hasOpenDocument: false, availableSetCount: 6 });
      expect(usableAskSetRequest(compiled, framedNonEdit, () => false), framedNonEdit).toBeNull();
    }
    for (const framedEdit of ['put them on a marble counter', 'make them ready for Amazon', 'make all photos remove the price sticker']) {
      const compiled = readAskSetRequest(framedEdit, { hasOpenDocument: false, availableSetCount: 6 });
      expect(usableAskSetRequest(compiled, framedEdit, () => false), framedEdit).not.toBeNull();
    }
  });

  it('routes natural multi-photo batch saves to Convert Photos while keeping single-photo saves and specific Ask explanations intact', () => {
    for (const batchPhrase of [
      'save all open photos',
      'save my photos small enough to email',
      'save all 12 photos as jpg',
      'save all photos without the place where they were taken',
      'save all open photos small enough to email without location',
      'resize all open photos to 1600 pixels wide',
      'resize all photos to 1600 pixels wide',
    ]) {
      expect(sureToolIdForAsk(batchPhrase), batchPhrase).toBe('editor.file.convert-photos');
    }
    expect(sureToolIdForAsk('save 1 photo small enough to email')).toBeNull();
    expect(sureToolIdForAsk('make a page of six photos to print on a4')).toBeNull();

    const noPlace = 'save all photos without the place where they were taken';
    expect(usableAskSetRequest(readAskSetRequest(noPlace, { hasOpenDocument: true, availableSetCount: 6 }), noPlace, () => false)).toBeNull();
    const batchResize = 'resize all open photos to 1600 pixels wide';
    const rawResize = readAskSetRequest(batchResize, { hasOpenDocument: true, availableSetCount: 6 });
    expect(rawResize).not.toBeNull();
    expect(usableAskSetRequest(rawResize, batchResize, () => false)).toBeNull();

    const cmd = (id: string, title: string, group: string): PaletteCommand => ({ id, title, group, enabled: true, run: () => undefined });
    const commands = [
      cmd('editor.file.convert-photos', 'Convert Photos', 'File'),
      cmd('editor.image.vignette', 'Vignette', 'Image'),
      cmd('editor.image.sky', 'Sky', 'Filter'),
    ];
    const genericNotUnderstood = { currentDraft: null, decision: null, refusal: null, reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood } } as never;
    expect(offerThatAnswersAll(genericNotUnderstood, null, commands, noPlace, null)?.commands.map(c => c.id)).toEqual(['editor.file.convert-photos']);
    expect(offerThatAnswersAll({ currentDraft: null, decision: null, refusal: null, reply: null } as never, ASK_UNREADABLE_REPLY, commands, batchResize, null)?.commands.map(c => c.id)).toEqual(['editor.file.convert-photos']);
    const needsAreaSky = { currentDraft: null, decision: null, refusal: 'needs-target', reply: { kind: 'hint', reason: 'needs-area', text: 'Which part?' } } as never;
    expect(offerThatAnswersAll(needsAreaSky, null, commands, 'replace the gray sky with a clear blue sky', null)?.commands.map(c => c.id)).toEqual(['editor.image.sky']);

    const specificExplanation = { currentDraft: null, decision: null, refusal: null, reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.vignetteWholePhoto } } as never;
    expect(offerThatAnswersAll(specificExplanation, null, commands, 'vignette', null)).toBeNull();
  });

  it('routes seller privacy redaction, yellow lamp light, listing batch saves, and multi-photo collages without hijacking into set review or Healing Brush', () => {
    const cmd = (id: string, title: string, group: string): PaletteCommand => ({ id, title, group, enabled: true, run: () => undefined });
    const commands = [
      cmd('editor.edit.hide-private-details', 'Hide Private Details', 'Edit'),
      cmd('editor.image.auto-white-balance', 'Auto White Balance', 'Image'),
      cmd('editor.file.convert-photos', 'Convert Photos', 'File'),
      cmd('editor.file.join-panorama', 'Join into a Panorama', 'File'),
      cmd('editor.layer.toggle-layer', 'Hide Layer', 'Layer'),
      cmd('tool:crop', 'Crop', 'Tools'),
      cmd('editor.image.rotate-90-ccw', 'Rotate 90° Counterclockwise', 'Image'),
    ];
    const hideWords = 'hide the name and street address on the letter so nobody can bring them back';
    const yellowWords = 'fix the yellow lamp light so this bag is its true blue color';
    const listingWords = 'save all of these small enough for a listing, longest side 1600 pixels, under 500 KB, numbered';
    const collageWords = 'put these four shoe photos in one picture with even gaps';

    expect(sureToolIdForAsk(hideWords)).toBe('editor.edit.hide-private-details');
    for (const addr of [
      'hide the return address on the letter so nobody can bring it back',
      'hide my home address on the letter',
      'blur the mailing address on the envelope',
      'redact the shipping address',
    ]) {
      expect(sureToolIdForAsk(addr), addr).toBe('editor.edit.hide-private-details');
    }
    expect(sureToolIdForAsk(yellowWords)).toBe('editor.image.auto-white-balance');
    expect(sureToolIdForAsk(listingWords)).toBe('editor.file.convert-photos');
    expect(readAskSetRequest(collageWords, { hasOpenDocument: true, availableSetCount: 4 })).toBeNull();
    expect(readAskSetRequest(listingWords, { hasOpenDocument: true, availableSetCount: 4 })).toBeNull();

    // Compound requests, named layers, and non-privacy/non-color-cast prompts must not be hijacked.
    for (const notSure of [
      'hide the name and make it brighter',
      'blur the faces and crop to square',
      'fix the yellow lamp light and crop it square',
      'save all open photos small and rotate them left',
      'hide the name layer',
      'blur the street behind me',
      'blur the plate on the table',
      'hide the plate in the background',
      'remove the orange light from the background',
      'remove the blue light on the wall',
      'remove the man beside the lamp and remove the sign',
    ]) {
      expect(sureToolIdForAsk(notSure), notSure).toBeNull();
    }
    // Named layer "Name" beats Hide Private Details for "hide the name layer".
    const prevDoc = useEditorStore.getState().document;
    try {
      useEditorStore.getState().setDocument(createDocument({
        name: 'Doc', width: 100, height: 100,
        layers: [createRasterLayer({ id: 'bg', name: 'Photo', width: 100, height: 100 }), createRasterLayer({ id: 'n1', name: 'Name', width: 100, height: 100 })],
      }));
      const layerOffer = readAskToolOffer(commands, ['hide the name layer'], 'hide the name layer', false, null);
      expect(layerOffer.commands.map(c => c.id)).toEqual(['editor.layer.toggle-layer@layer:n1']);
    } finally {
      useEditorStore.getState().setDocument(prevDoc);
    }

    // "convert all open photos to black and white / grayscale / sepia" stays on the multi-photo set path.
    for (const bwSet of [
      'convert all open photos to black and white',
      'convert these photos to grayscale',
      'convert all photos to sepia',
      'convert the whole project to black and white',
    ]) {
      expect(readAskSetRequest(bwSet, { hasOpenDocument: true, availableSetCount: 4 }), bwSet).not.toBeNull();
    }

    // Multi-photo collage explains Photo Collage in the File menu without offering wrong tools or the paid engine, even after an earlier turn.
    expect(describeNearestOnDeviceV1(collageWords)).toBe(NEAREST_ON_DEVICE_COPY.collage);
    const prevOffered = { id: 'editor.edit.hide-private-details', title: 'Hide Private Details', group: 'Edit', words: hideWords };
    expect(readAskToolOffer(commands, [collageWords], collageWords, false, prevOffered).commands).toEqual([]);
    expect(decideAskEnginePrompt({
      canConnect: true,
      requestText: collageWords,
      hasDraft: false,
      hasTools: false,
      onDeviceCannot: true,
      alreadyPrompted: false,
    })).toEqual({ kind: 'none' });

    const needsArea = { currentDraft: null, decision: null, refusal: 'needs-target', reply: { kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea } } as never;
    expect(offerThatAnswersAll(needsArea, null, commands, hideWords, null)?.commands.map(c => c.id)).toEqual(['editor.edit.hide-private-details']);
    expect(offerThatAnswersAll(needsArea, null, commands, 'hide the return address on the letter', null)?.commands.map(c => c.id)).toEqual(['editor.edit.hide-private-details']);
    const asksBack = { currentDraft: null, decision: { kind: 'clarification', clauseIds: [] }, refusal: 'needs-clarification', reply: null } as never;
    expect(offerThatAnswersAll(asksBack, null, commands, yellowWords, null)?.commands.map(c => c.id)).toEqual(['editor.image.auto-white-balance']);
    const listingHint = describeCreativeAssignmentHintV1({
      unserved: [{ wording: listingWords, support: 'unsupported' }],
      conversation: null,
      requestText: listingWords,
    });
    expect(listingHint?.text).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestExport);
    expect(offerThatAnswersAll({ currentDraft: null, decision: null, refusal: 'unsupported', reply: listingHint } as never, listingHint?.text ?? null, commands, listingWords, null)?.commands.map(c => c.id)).toEqual(['editor.file.convert-photos']);
  });
});
