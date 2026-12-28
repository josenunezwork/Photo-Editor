import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { askNoChangeReply, decideAskEnginePrompt, isNonPhotoRequest, isProjectEngineOnlyWish, replyWithoutAnEdit, usableAskSetRequest } from './askEnginePrompt';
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
});
