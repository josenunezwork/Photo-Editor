import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import {
  creativeAssignmentGraphsLookAlikeV1,
  interpretCreativeAssignmentLocallyV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { isNonPhotoRequest, replyWithoutAnEdit } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { stripConversationalEdgesV1 } from './requestNormalizer';

function interpretRequest(text: string) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: creativeAssignmentAttemptFixtureV1(),
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
  });
  expect(result.code, text).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}

describe('stripConversationalEdgesV1', () => {
  it.each([
    ['Make it warmer. Thank you so much!', 'make it warmer'],
    ['Make it warmer.Thanks!', 'make it warmer'],
    ['Make it warmer. Thank you for your help!', 'make it warmer'],
    ['Good morning! Please make it warmer', 'make it warmer'],
    ['Hi there, make it a bit brighter, thanks a lot', 'make it a bit brighter'],
    ['make it brighter and have a nice day', 'make it brighter'],
    ['Could you please remove the background? Many thanks in advance', 'remove the background'],
    ['Thanks! Now a bit cooler', 'a bit cooler'],
    ['Good afternoon, brighten the shadows, much appreciated', 'brighten the shadows'],
    ['Good evening, add a vignette, when you have time', 'add a vignette'],
    ['Good day! Crop to square, well done', 'crop to square'],
    ['Hello there, make it cooler, thanks a million', 'make it cooler'],
    ['Hey there, more contrast, thank you again', 'more contrast'],
    ['Hi again, reduce the noise, thanks again', 'reduce the noise'],
    ['Dear all, straighten the photo, thank you in advance', 'straighten the photo'],
    ['Excuse me, make it sharper, if you can', 'make it sharper'],
    ['Many thanks, blur the background, if possible', 'blur the background'],
    ['Make it warmer, have a good day', 'make it warmer'],
    ['Make it warmer, have a great day', 'make it warmer'],
    ['Make it warmer, good job', 'make it warmer'],
    ['Make it warmer, great job', 'make it warmer'],
    ['Make it warmer, you are great', 'make it warmer'],
    ["Make it warmer, you're great", 'make it warmer'],
    ['Make it warmer, bye', 'make it warmer'],
    ['Make it warmer, goodbye', 'make it warmer'],
    ['Hello', ''],
    ['Thank you so much!', ''],
    ['You are great', ''],
    ['Many thanks in advance', ''],
    // Words meant to be written and literal card/note/sign phrases stay whole.
    ['add the text "Thank you so much"', 'add the text "thank you so much"'],
    ['add the text "Thank you so much", thanks a lot', 'add the text "thank you so much"'],
    ['write "hello", thanks', 'write "hello"'],
    ['write thank you', 'write thank you'],
    ['Please write thank you', 'write thank you'],
    ['add a sign saying thank you', 'add a sign saying thank you'],
    ['make it say thank you', 'make it say thank you'],
    ['add a title thank you', 'add a title thank you'],
    ['add a caption thank you', 'add a caption thank you'],
    ['add a text layer, thanks a lot', 'add a text layer'],
    ['type have a nice day', 'type have a nice day'],
    ['add text well done', 'add text well done'],
    ['add the words good job', 'add the words good job'],
    ['put the words many thanks', 'put the words many thanks'],
    ['say goodbye', 'say goodbye'],
    ['saying thanks a lot', 'saying thanks a lot'],
    ['caption well done', 'caption well done'],
    ['title good job', 'title good job'],
    ['put "Thank you so much"', 'put "thank you so much"'],
    ['a thank you card', 'a thank you card'],
    ['thank you card', 'thank you card'],
    ['thank you note', 'thank you note'],
    ['thank you letter', 'thank you letter'],
    ['thank you text', 'thank you text'],
    ['thank you message', 'thank you message'],
    ['good morning sign', 'good morning sign'],
    // General leading fillers still strip before card/text/sign; multi-word thanks stays attached to approvals.
    ['i want text on the photo', 'text on the photo'],
    ['now text looks blurry', 'text looks blurry'],
    ['also text is blurry', 'text is blurry'],
    ['so sign is crooked', 'sign is crooked'],
    ['ok card is too dark', 'card is too dark'],
    ['thanks, that looks great', 'thanks, that looks great'],
    ['thanks a lot, that looks great', 'thanks a lot, that looks great'],
    ['thank you so much, that looks great', 'thank you so much, that looks great'],
    ['thank you very much, that looks great', 'thank you very much, that looks great'],
    // Inch marks and decade apostrophes do not block trailing polite stripping.
    ['make it 12" wide, thanks', 'make it 12" wide'],
    ['make it 12" wide, thank you so much', 'make it 12" wide'],
    ["make it look like the '90s, thanks", "make it look like the '90s"],
    ["give it a '70s vintage look, thanks a lot", "give it a '70s vintage look"],
  ] as const)('normalizes %s -> %s', (input, expected) => {
    expect(stripConversationalEdgesV1(input)).toBe(expected);
  });

  it('gives the same compiled draft for twenty ordinary wishes with polite edges', () => {
    const wishes = [
      'make it warmer',
      'make it cooler',
      'make it brighter',
      'make it darker',
      'more contrast',
      'less contrast',
      'make it sharper',
      'reduce the noise',
      'open the shadows',
      'recover the highlights',
      'black and white',
      'golden hour',
      'noir',
      'cinematic',
      'vintage',
      'pastel',
      'add a vignette',
      'add film grain',
      'crop to a square',
      'make it pop',
    ];
    for (const wish of wishes) {
      const bare = interpretRequest(wish);
      for (const wrapped of [`Good morning, ${wish}, thank you so much`, `Good morning! ${wish}. Thank you so much!`]) {
        const polite = interpretRequest(wrapped);
        expect(creativeAssignmentGraphsLookAlikeV1(bare.graph, polite.graph), wrapped).toBe(true);
        expect(polite.brief.clauses.map(clause => clause.support), wrapped).toEqual(bare.brief.clauses.map(clause => clause.support));
      }
    }
  });

  it('keeps everyday-word rewrites identical with sentence-ended and no-comma polite tails', () => {
    const everydayWishes = [
      'brighten the dark corners',
      'make it look like a movie',
      'make the lights glow',
      'high contrast',
      'more detail',
      'soft',
      'make the food more yummy',
    ];
    for (const wish of everydayWishes) {
      const bare = interpretRequest(wish);
      for (const wrapped of [`${wish}. Thank you so much!`, `${wish} thanks a lot`, `Good morning! ${wish}. Thank you so much!`, `Good morning! Please ${wish}. Thank you so much!`]) {
        const polite = interpretRequest(wrapped);
        expect(creativeAssignmentGraphsLookAlikeV1(bare.graph, polite.graph), wrapped).toBe(true);
        expect(polite.brief.clauses.map(clause => clause.support), wrapped).toEqual(bare.brief.clauses.map(clause => clause.support));
      }
    }
    for (const wish of ['make it brighter but not too bright', "it's too yellow, could you fix that"]) {
      const bare = interpretRequest(wish);
      const polite = interpretRequest(`Good morning! ${wish}. Thank you so much!`);
      expect(creativeAssignmentGraphsLookAlikeV1(bare.graph, polite.graph), wish).toBe(true);
    }
  });
});

describe('polite-only non-photo handling', () => {
  it.each([
    ['Hello', 'Hello. Describe a change, or click the photo.'],
    ['Hi there!', 'Hello. Describe a change, or click the photo.'],
    ['Good morning!', 'Hello. Describe a change, or click the photo.'],
    ['Good day!', 'Hello. Describe a change, or click the photo.'],
    ['Good evening', 'Hello. Describe a change, or click the photo.'],
    ['Excuse me', 'Hello. Describe a change, or click the photo.'],
    ['Thank you so much!', 'You’re welcome. What would you like to change next?'],
    ['Thank you for your help!', 'You’re welcome. What would you like to change next?'],
    ['Thanks for everything!', 'You’re welcome. What would you like to change next?'],
    ['Thanks a lot', 'You’re welcome. What would you like to change next?'],
    ['Many thanks in advance', 'You’re welcome. What would you like to change next?'],
    ['Much appreciated', 'You’re welcome. What would you like to change next?'],
    ['You are great', 'You’re welcome. What would you like to change next?'],
    ['You’re great!', 'You’re welcome. What would you like to change next?'],
    ['Good job!', 'You’re welcome. What would you like to change next?'],
    ['Well done', 'You’re welcome. What would you like to change next?'],
    ['Have a nice day', ASK_COPY.photoEditsOnly],
    ['Have a good day', ASK_COPY.photoEditsOnly],
    ['Have a great day', ASK_COPY.photoEditsOnly],
    ['Goodbye', ASK_COPY.photoEditsOnly],
    ['When you have time', ASK_COPY.photoEditsOnly],
    ['If possible', ASK_COPY.photoEditsOnly],
    ['If you can', ASK_COPY.photoEditsOnly],
    ['Sorry to bother you', ASK_COPY.photoEditsOnly],
    ['Pardon me', ASK_COPY.photoEditsOnly],
    ['What is the weather today?', ASK_COPY.photoEditsOnly],
  ] as const)('treats %s as non-photo and replies appropriately', (words, expectedReply) => {
    expect(isNonPhotoRequest(words)).toBe(true);
    expect(replyWithoutAnEdit(words)).toBe(expectedReply);
  });

  it.each([
    'ok',
    'okay',
    'now',
    'please',
    'pls',
    'plz',
    'try',
    'and',
    'but',
    'so',
    '',
    'Good morning! Please make it warmer',
    'Make it warmer. Thank you so much!',
    'Thanks! Now a bit cooler',
    'add the text "Thank you so much"',
    'write thank you',
    'a thank you card',
    'thank you card',
  ])('does not treat %s as a non-photo request', words => {
    expect(isNonPhotoRequest(words)).toBe(false);
  });
});
