// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { asksForNewPicture, asksForNewSurroundings, markMeaning, movesAThing } from '@/lib/automation/generalImage/newPictureRequest';
import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { ASK_COPY } from './askCopy';
import { askToolsFor, isNonPhotoRequest } from './askEnginePrompt';
import { askOnDeviceHasOwnWayV1, askOnDeviceServesV1 } from './askOnDevice';
import { readAskPictureWords } from './askPictureWords';
import { useAskEngineTurnBox } from './useAskEngineTurnBox';

// The card, the part that is sent and the engine all follow this. A thing read as a limit comes back cut at the stroke, and paid for.
it.each([
  ['this-one', ['paint this wall light blue', 'make that chair red', 'make the whole wall blue', 'make her dress blue', 'close this door', 'Make the background a beach. That is done. The floor too.',
    'make the display in the shop window red', 'move this to the left', 'move the lamp in the living room to the left', 'paint the drop ceiling in the kitchen white', 'put the mug by a mountain lake', 'show it in a cafe', 'I want it on a wooden table',
    'move the marked lamp to the left', 'put the lamp where the vase is', 'put the chairs around the table']],
  ['limit', ['make this blue', 'make this light blue', 'make this corner green', 'make this area look old', 'make the whole photo look like winter', 'put this area in shadow']],
  ['take-out', ['remove this man', 'take this lamp away', 'make that sign disappear', 'remove the tv set in the living room', 'take the vase off the counter']],
  ['background', ['make the background a beach', 'I want a beach background', 'change the plain white background to a beach', 'use a forest as the background']],
  ['put-here', ['put a vase in the background', 'replace the background people with trees', 'put flowers on the counter', 'place candles on the table in the living room', 'replace the tv set in the living room with a painting',
    'move the lamp here', 'put the lamp in the marked area']],
  // Only the photo's own thing gone somewhere else altogether leaves a mark nothing to say.
  ['new-scene', ['put the mug in a kitchen scene', 'place it on a marble countertop', 'show it on a beach']],
] as const)('reads a stroke beside the words as %s', (meaning, sentences) => {
  expect(sentences.map(words => [words, asksForNewPicture(words), markMeaning(words)])).toEqual(sentences.map(words => [words, true, meaning]));
});

// A marked thing that moves is shown at both of its places. For any other words a change away from the mark is left out.
it('reads which words move a thing', () => {
  const moves = ['move this lamp to the left', 'put this lamp on the table', 'Shift the chair a little to the right', 'bring him to the front', 'can you move it closer to the window?', 'could you place the vase on the shelf?', 'make it darker. move it up',
    'I want it on a beach', 'make it float in the clouds', 'bring the woman forward', 'put the vase on the black and white rug', 'move this part to the left', 'put the lamp in this area'];
  expect([...moves, 'put a cat here', 'bring a chair', 'remove this lamp', 'make this blue', 'add flowers on the table', 'replace the lamp with a vase', 'put her hair in a bun', 'put the lights on', 'Put this area in shadow', 'set it to red', 'put the wall in brick'].filter(movesAThing)).toEqual(moves);
});

// A cut-out is sent on white. Read as a new place, all of the reply is shown; as anything else, none of what lies around the thing.
it('reads which words give a cut-out new surroundings', () => {
  const places = ['put the mug by a mountain lake', 'place it on a wooden table', 'put it in front of a window', 'stand her in front of the eiffel tower', 'put it in space', 'put him on the moon', 'I want the mug on a wooden table', 'make it stand on a rock',
    'make the bag look like it is on a marble counter', 'put a beach behind it', 'add mountains behind the mug', 'put trees in the background', 'surround it with flowers', 'make the mug red and put it on a beach', 'put the mug on top of a wooden box', 'put her on a horse',
    'put the shirt on a model', 'place the vase on a windowsill with morning light', 'make the background a beach. make the mug red'];
  const others = ['put a cat beside the mug', 'remove the handle', 'move the mug to the left', 'put the lid on the mug', 'put it in the corner', 'put it at an angle', 'put her in a red dress', 'put her hair in a bun', 'make her look at a phone', 'put it on its side',
    'put a hat on him', 'make the mug blue', 'make him smile', 'add a shadow behind it', 'move the mug behind the plant', 'move it to the top'];
  expect([...places, ...others].filter(words => asksForNewSurroundings(words, true))).toEqual(places);
  // In a photo that is solid the lake may be there already, and only what the words change is shown.
  expect(asksForNewSurroundings('put the mug by a mountain lake', false)).toBe(false);
  expect(asksForNewSurroundings('put the mug in a kitchen scene', false)).toBe(true);
});

// Left unread, the first ones opened the planner's card, at many times the price of one picture. The others cost nothing on the device.
it.each([
  [true, ['make the background a beach', 'make him bald', 'make the floor marble', 'the sofa should be blue', 'have her smile', 'I want a cat on the sofa', "I don't want him in the picture", 'get the car out of the picture',
    'the car should go', 'turn off the tv', 'fix her hair', 'add 3 xmas trees', 'can you take this out?', 'beach background please', 'switch the background to a city street']],
  [false, ['make the background a lighter gray', 'make the walls upright', 'make her teeth whiter', 'make all the photos match', 'I want a warmer look', "I don't want the photo darker", 'lower the highlights', 'remove the color cast',
    'change the format to png', 'set the opacity to 50%', 'add a white border', 'show the grid', 'move the layer up', 'select background', 'white backdrop', 'replace the background with this image']],
] as const)('takes the words for a wish only a new picture can show: %s', (asks, sentences) => {
  expect(sentences.filter(words => asksForNewPicture(words) !== asks)).toEqual([]);
});

/** As Send reads them: a paid picture is only offered for what this device neither does nor asks one more word about. */
const opensTheCard = (words: string) => asksForNewPicture(words) && !askOnDeviceHasOwnWayV1(words) && !isNonPhotoRequest(words)
  && !askOnDeviceServesV1(words, { documentId: 'photo', width: 2496, height: 1664 }, null, null, false);

it.each([
  ['something goes', true, ['remove the lamp', 'Remove the man in the back', 'can you take the lamp out?', 'get rid of the cables', 'erase the people on the beach', 'take the picture off the wall', 'I want the lamp gone', 'make the sign disappear',
    'remove this', 'can we remove the man?']],
  ['something comes', true, ['add a vase on the table', 'put flowers on the counter', 'could we have flowers on the table?', 'give her a red hat', 'throw a blanket over the sofa', 'Add a blue balloon', 'replace the sofa with a bench', 'another lamp on the table',
    'a new sofa', 'some flowers in the vase']],
  ['something changes', true, ['make the wall blue', 'can the wall be blue?', 'can you make the wall blue?', 'make this corner green', 'make the wall a different colour', 'Change the wall color to light gray', 'make the red car blue', 'Make the shelf look older',
    'make him smile', 'open the door', 'close the curtains', 'turn the light on', 'turn off the lights in the kitchen', 'move the lamp to the left', 'change the sofa to leather', 'turn it into a painting', 'make it look like a rainy day', 'make the background a beach',
    'put it on a beach', 'place it on a marble countertop', 'put the mug in a kitchen scene', 'move it to a beach', 'I want it on a wooden table', 'make it float in the clouds']],
  ['a thing in the photo shares its name with one of the app\'s', true, ['take the mask off his face', 'put a face mask on her', 'remove the folder from the desk', 'put a file cabinet in the corner', 'add a layer of snow', 'remove the lamp, I need it for my project',
    'remove the picture on the wall', 'you removed the wrong lamp, remove the other one', 'remove the steps', 'hide the solar panels', 'take off the mask', 'fill the selection with grass']],
  ['colour and light', false, ['take the color out', 'take out the color', 'take some color out', 'take the yellow out', 'make the red darker', 'make the blue brighter', 'set the brightness in the room', 'set the light warmer', 'change the mood to something darker',
    'make the shadows blue', 'make the highlights orange', 'make everything a bit blue', 'put more color in it', 'put some warmth in it', 'give it some color', 'add some blue to the shadows', 'fill in the shadows', 'make the wall less yellow', 'paint it darker',
    'lose the yellow', 'swap the colors', 'Give this a warm vintage look', 'Put a curve on the shadows', 'Show the house on the lawn a bit brighter']],
  ['a question', false, ['do you delete my photos?', 'Good morning, do you delete my photos?', 'Good afternoon, do you delete my photos?', 'Excuse me, do you delete my photos?', 'did you remove the lamp?', 'can it remove people?', 'can this app remove people?', 'should the wall be blue?', 'should I remove the lamp?', 'how do I remove the lamp?', 'how much does it cost to remove a person?',
    'what happens if I remove this?', 'why did the wall change?', 'would a red sofa look better?', 'will you delete my photo?', 'have you removed the lamp?', 'tell me how to remove the lamp']],
  ['a report', false, ['you removed the wrong lamp', 'Good morning, you removed the wrong lamp', 'Hi there, you removed the wrong lamp', 'it changed my face', 'the lamp is gone', 'I did not ask to remove the lamp']],
  ['an order to the app', false, ['delete this layer', 'Good morning, delete this layer', 'Good morning, show me the original', 'add a new layer', 'put it on a new layer', 'give the layer a name', 'remove the selection', 'turn the selection into a mask', 'add a mask', 'delete the mask', 'draw a mask around the woman', 'delete this chat',
    'open the settings', 'change the settings to dark mode', 'put it in a folder', 'put this in a folder', 'add it to my folder', 'delete the folder', 'open the folder', 'delete this project', 'add it to the project', 'put this photo in my project',
    'replace the background in all project photos with a beach', 'delete this file', 'change the file name to sofa', 'delete this photo', 'add another image', 'remove the last change', 'change the theme to dark', 'add guides at the center',
    'show it in a new window', 'move it to a new layer', 'I want it in a folder', 'send it to a friend', 'hang on a second']],
  ['a thing goes nowhere', false, ['I want it in a square', 'I want it in a different color', 'make it at a higher quality', 'I need it in a minute', "I'd like it at a lower price"]],
] as const)('offers a paid picture where %s: %s', (_what, opens, sentences) => {
  expect(sentences.filter(words => opensTheCard(words) !== opens)).toEqual([]);
});

it.each(['open the door', 'a new sofa', 'add a layer of snow', 'put it in space', 'now the sofa too'])('offers no tool for the picture wish “%s”: a tool would keep the Send card from opening', words => {
  const commands = [['File', 'Open'], ['File', 'New'], ['Layer', 'New Layer'], ['Layer', 'Duplicate Layer'], ['Image', 'Canvas Size'], ['Image', 'Add Light']]
    .map(([group, title]) => ({ id: title!, group: group!, title: title!, enabled: true, run: vi.fn() }));
  expect(askToolsFor(commands, 'now duplicate this layer so I can try something', '').map(command => command.title)).toEqual(['Duplicate Layer']);
  expect(askToolsFor(commands, words, words)).toEqual([]);
  expect(askToolsFor(commands, 'new layer', words).map(command => command.title)).toEqual(['New Layer']);
});

// The verb is the one of an edit in both; what it acts on is not. The first kind offered to send the photo to Google.
it('offers no picture for words about the app, the account or what is kept of the person', () => {
  const service = ['Is it possible to remove my photo from your servers?', 'please remove my data from google', 'can you remove my card from the billing page', 'can you add more languages', 'could you add a dark mode setting', 'make the app faster',
    'delete all the photos i uploaded to you', 'whats the difference between remove and heal',
    'can i add my own brushes', 'could you add a spanish version', 'is it possible to add a second monitor'];
  const edits = ['is it possible to get rid of the cable', 'would it be possible to change the floor to wood', 'is it possible to add a boat on the lake', 'can we lose the power lines', 'change the language on the sign to French',
    'remove the ad on the bus stop', 'remove the data cable', 'add my name on the birthday cake', 'could you remove the app icons on the phone screen',
    'add a second monitor to the desk', 'remove the second monitor', 'add brushes to the jar', 'add a spanish flag'];
  expect([...service, ...edits].filter(opensTheCard)).toEqual(edits);
});

it('treats polite wishes, story-then-wish and photo nouns as wishes, and plain statements or app orders as no change', () => {
  const wishes = [
    'is it possible to remove the man from the photo?', 'could it have a blue sky?', 'can the model wear sunglasses?', 'what if the background was a beach?',
    'I took this at night but I want it to look like day', 'I forgot to iron my shirt, smooth out the wrinkles',
    'I took this indoors so it should look brighter', 'I left my scarf on the floor, hide it', 'I missed the sunset, I need the sky warmer', 'I kept the blinds closed, show sunlight on the wall',
    'remove the steps', 'hide the solar panels', 'take off the mask', 'replace the picture with a mirror', 'fill the selection with grass',
    'can they wear hats?', 'remove the mask', 'show it on a laptop screen', 'I took this yesterday. Could the sky be blue?', 'is this free? can you remove the lamp?',
  ];
  const noChange = ['I took this at night', 'would a cooler tone work better?', 'hide the layers panel', 'clear all my edit steps', 'show me the original',
    // After a question only what changes a photo is a wish.
    'do you keep my photo? I want it deleted', 'where is my photo? I need it back', 'is my photo safe? can you tell me?', 'is it possible to undo this?', 'what if my photo was deleted?',
    'draw a selection around the man', 'close the filters panel', 'delete the blur step'];
  expect(wishes.filter(asksForNoChange)).toEqual([]);
  expect(noChange.filter(words => !asksForNoChange(words))).toEqual([]);
});

// Read as the next request, words keep the picture that waits, so a person who turned it down got it anyway.
describe('words over a picture that waits for Keep', () => {
  it.each([
    'another one', 'Another', 'a different one', 'one more time', 'One more try, please', 'try another one', 'Show me a different version',
    'give me another picture', 'Can I see another one?', 'make a new one', 'no, try again', 'Try it again', 'do it once more', 'redo that', 'different one!', 'give it another try', 'take another shot',
  ])('asks for the same once more: %s', text => {
    expect(readAskPictureWords(text)).toBe('again');
  });

  it.each([
    'another lamp on the table', 'add another one next to it', 'a different wall colour', 'one more chair by the window', 'a new sofa',
    'now the can too', 'make the wall a different colour', 'show the time on the clock', 'take the picture off the wall', 'give her a different hat', 'put a new lamp there',
    'and the plant next to it', 'remove the man in the back', 'the sofa should be blue', 'warmer', 'a bit brighter', 'more contrast', 'black and white', 'white background', 'crop it square', 'straighten it',
    'perfect, now remove the lamp', 'yes, but warmer', 'make it smaller',
    'add a title', 'zoom in a bit', 'make the logo bigger', 'remove the red eyes', 'keep only the bottle', 'put an original coke bottle on the table', 'make the wall blue and leave everything else as it was',
  ])('goes on from the picture: %s', text => {
    expect(readAskPictureWords(text)).toBeNull();
  });

  it.each([
    ['discard', ['get rid of it', 'throw it away', "don't keep it", 'delete this picture', 'remove this picture', 'no', 'go back', 'never mind']],
    ['neither', ['I hate it', "I don't like it", 'you removed the wrong lamp', 'stop', 'wait', 'how much was that?', 'what did you change?', "it's too dark", 'too dark', 'the lamp is still there', 'nothing changed', 'that looks fake', 'put the lamp back',
      'keep the original', 'restore the original', 'change it back to the original', 'put the lamp back where it was', 'remove what you added', 'try something else', 'delete the lamp you added',
      'restore the lamp', 'take the hat off again', 'make her look like herself again', 'let the lamp stay', 'delete this and add a plant', 'make a better one', 'make it less fake',
      'Good morning, do you delete my photos?', 'Good morning, you removed the wrong lamp', 'Hi there, you removed the wrong lamp', 'Good morning, delete this layer', 'Good morning, show me the original',
      'remove this', 'Remove', 'remove something', 'remove the picture', 'fix it', 'make it better', 'like it was before', 'show me the original', 'delete this layer', 'thanks', 'hmm',
      'again but brighter', 'not like that', 'no, the lamp instead', 'try it again with a vase']],
  ] as const)('never keeps a picture for words that turn it down, ask about it or are no edit: %s', (read, sentences) => {
    expect(sentences.filter(words => readAskPictureWords(words) !== read)).toEqual([]);
  });

  it('keeps it only for a further edit, and otherwise says what to do with it first', () => {
    const picture = { keep: vi.fn(async () => true), discard: vi.fn(), again: vi.fn() }, submit = vi.fn(), clear = vi.fn();
    const over = (text: string) => renderHook(({ waits }) => useAskEngineTurnBox({ open: waits, text, canSubmit: true, disabledReason: null, enginePicture: waits ? picture : null, engineStartShown: false,
      onEngineFollowUp: undefined, isComposing: () => false, clear, submit }), { initialProps: { waits: true } });
    for (const words of ['I hate it', 'you removed the wrong lamp', 'how much was that?', 'stop']) {
      const { result: { current: box } } = over(words);
      box.send();
      expect([box.canSubmit, box.reason]).toEqual([false, ASK_COPY.pictureFirst]);
    }
    over('get rid of it').result.current.send();
    expect(picture.discard).toHaveBeenCalledOnce();
    expect(picture.keep).not.toHaveBeenCalled();
    const next = over('now remove the plant');
    next.result.current.send();
    expect(picture.keep).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
    next.rerender({ waits: false });
    expect(submit).toHaveBeenCalledOnce();
  });

  // Sent as a request of their own, they opened the planner's card, at many times the price of the picture asked for.
  it('asks for the same request again where its picture did not come or was discarded', () => {
    const again = vi.fn(), putAway = vi.fn(), finish = vi.fn(), undo = vi.fn(), submit = vi.fn(), clear = vi.fn();
    const send = (text: string, turn: Partial<Parameters<typeof useAskEngineTurnBox>[0]>) => {
      const { result } = renderHook(() => useAskEngineTurnBox({ open: true, text, canSubmit: true, disabledReason: null, engineStartShown: false, onEngineFollowUp: undefined,
        isComposing: () => false, clear, submit, ...turn }));
      expect(result.current.canSubmit).toBe(true);
      result.current.send();
    };
    send('try again', { engineNothingToStart: { putAway, again } });
    send('another one', { engineDiscard: { finish, undo, again, refusal: () => 'not a request' } });
    expect(again).toHaveBeenCalledTimes(2);
    expect(clear).toHaveBeenCalledTimes(2);
    expect([putAway, finish, undo, submit].some(called => called.mock.calls.length > 0)).toBe(false);
    send('take the lamp off the table', { engineNothingToStart: { putAway, again } });
    expect(putAway).toHaveBeenCalledOnce();
    expect(again).toHaveBeenCalledTimes(2);
  });
});
