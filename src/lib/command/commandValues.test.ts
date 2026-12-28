import { afterEach, describe, expect, it, vi } from 'vitest';
import { askedValuesFor, clearAskedValues, handOverAskedValues } from './askedValues';
import type { PaletteCommand } from './commandPaletteCore';
import { commandForFigures, readCommandValues } from './commandValues';
import { splitWishes } from './steps/splitWishes';
import { readPlace } from './values/places';
import { asTyped, readSaidWords } from './values/spokenWords';
import { readColor } from './values/tableValues';

const command = (id: string, title: string): PaletteCommand => ({ id, title, group: 'Image', enabled: true, run: () => undefined });
const size = command('editor.image.image-size', 'Image Size'), canvas = command('editor.image.canvas-size', 'Canvas Size');
const file = command('editor.file.export-as', 'Export As'), portrait = command('tool-options:crop:4-5', 'Crop: 4:5');
const all = [size, canvas, file, portrait];
const photo = { width: 4000, height: 3000, dpi: 254 };
const read = (entry: PaletteCommand, words: string) => readCommandValues(entry, words, photo, all);

describe('the figures of a sentence', () => {
  it('keep names typed with capitals as words to write, with how they look, and leave things alone', () => {
    const wish = 'put Happy Birthday in the middle, big and white';
    expect(readSaidWords(wish, 'Add Text Layer').words).toBe('Happy Birthday');
    expect(splitWishes(wish)).toEqual(['put happy birthday in the middle, big and white']);
    expect(readSaidWords('put Layer 2 on top', 'Add Text Layer').words).toBeUndefined();
    expect(splitWishes('make it bright, and white')).toHaveLength(2);
  });

  it('fill a size without ever stretching the photo', () => {
    expect(read(size, 'shrink it to 640 by 480')?.window).toMatchObject({ width: 640, height: 480 });
    expect(read(size, 'make the picture 20 cm wide')?.window).toMatchObject({ width: 2000, height: 1500, unit: 'cm' });
    const stretched = read(size, 'resize to 1080 x 1350');
    expect(stretched?.window).toMatchObject({ width: 1080, height: 810 });
    expect(stretched?.beside).toBe(portrait);
  });

  it('are left out and said when they do not fit, not bent', () => {
    const tooLarge = read(size, '90000 wide');
    expect(tooLarge?.window).toBeUndefined();
    expect(tooLarge?.note).toBeTruthy();
    expect(read(file, 'make a small one for e-mail')?.export).toMatchObject({ format: 'jpeg', longEdge: 2048 });
    expect(read(file, 'a png for email, 1200 wide')?.export).toMatchObject({ format: 'png', longEdge: 1200 });
    const enlarged = read(file, 'export a png 9000 wide');
    expect(enlarged?.export).toMatchObject({ format: 'png', longEdge: undefined });
    expect(enlarged?.note).toBeTruthy();
  });

  it('set a layer’s opacity, angle and blend mode', () => {
    const layer = (id: string, words: string, specs: NonNullable<Parameters<typeof readCommandValues>[4]>['specs']) => readCommandValues(command(id, 'Layer'), words, photo, all, { specs });
    const opacity = (words: string) => layer('editor.layer.set-opacity', words, [{ kind: 'number', name: 'percent' }])?.parameters?.percent;
    expect(['opacity 40', 'make this layer 60% transparent', 'let it be half see-through'].map(opacity)).toEqual([40, 40, 50]);
    expect(opacity('opacity 400')).toBeUndefined();
    const turn = (words: string) => layer('editor.layer.turn-layer', words, [{ kind: 'number', name: 'degrees' }]);
    expect(turn('tilt the logo 12 degrees to the left')).toMatchObject({ parameters: { degrees: -12 }, label: 'to 12° left' });
    const mode = (words: string) => layer('editor.layer.set-blend-mode', words, [{ kind: 'enum', name: 'mode', options: ['light', 'soft-light', 'color', 'color-burn'] }])?.parameters?.mode;
    expect(['put it on soft light', 'color burn please', 'blend it better'].map(mode)).toEqual(['soft-light', 'color-burn', undefined]);
  });

  it('go into the values a command declares, within their limits, and what is left out is said', () => {
    const rectangle = command('editor.select.rectangle', 'Rectangle');
    const blur = (words: string) => readCommandValues(command('editor.filter.gaussian-blur', 'Gaussian Blur'), words, photo, [...all, rectangle],
      { specs: [{ kind: 'number', name: 'stdDevX', unit: 'px', min: 0, max: 300, default: 5 }, { kind: 'number', name: 'stdDevY', unit: 'px', min: 0, max: 300, default: 5 }], staysInSelection: true });
    expect(blur('gaussian blur, twelve and a half pixels')?.parameters).toEqual({ stdDevX: 12.5, stdDevY: 12.5 });
    for (const words of ['gaussian blur 900 px', 'gaussian blur 40%']) {
      expect(blur(words)?.parameters).toBeUndefined();
      expect(blur(words)?.note).toBeTruthy();
    }
    expect(blur('blur the top third by 40 px')).toMatchObject({ parameters: { stdDevX: 40 }, besideValues: { parameters: { x: 0, y: 0, width: 4000, height: 1000 } } });
    const turned = read(command('tool-options:crop:straighten', 'Straighten'), 'rotate it three and a half degrees, only the sky');
    expect(turned).toMatchObject({ turn: 3.5, note: 'Left out: only the sky.' });
  });

  it('go the way that is asked for, not the way the photo is', () => {
    const brightness = (words: string) => readCommandValues(command('editor.image.brightness-contrast', 'Brightness/Contrast'), words, photo, all,
      { specs: [{ kind: 'number', name: 'brightness', min: -1, max: 1, default: 0 }, { kind: 'number', name: 'contrast', min: -1, max: 1, default: 0 }] })?.parameters?.brightness;
    expect(['the bike is too dark, can you make it lighter', 'the shot is too bright, make it darker', 'make it darker'].map(brightness)).toEqual([0.2, -0.2, -0.2]);
  });

  it('choose the command: ratios Crop, sizes Image Size, space around it Canvas Size', () => {
    expect(commandForFigures(all, '4 by 5')).toBe(portrait);
    expect(commandForFigures(all, '1200 wide')).toBe(size);
    expect(commandForFigures(all, 'add 200 pixels of space on every side')).toBe(canvas);
    expect(commandForFigures(all, 'add 3 red apples')).toBeNull();
  });

  it('ignores bare photo counts without dropping real settings like print copies', () => {
    const panorama = command('editor.file.join-panorama', 'Join into a Panorama');
    const collage = command('editor.file.new-from-photos', 'New Collage from Photos');
    const print = command('editor.file.print', 'Print');
    const convert = command('editor.file.convert-photos', 'Convert Photos');
    expect(read(panorama, 'join 2 photos into a panorama')).toBeNull();
    expect(read(collage, 'make a page of 6 photos to print on a4')).toBeNull();
    expect(read(print, 'print 2 copies')).toEqual({ said: {}, note: 'Set 2 there.' });
    expect(read(convert, 'save all of these small enough for a listing, longest side 1600 pixels, under 500 KB, numbered')).toEqual({ said: {}, note: 'Set 1600 px and 500 KB there.' });
  });

  it('ignores numbers inside written text payloads while preserving explicit size numbers', () => {
    const addText = command('editor.layer.add-text-layer', 'Add Text Layer');
    const changeWords = command('editor.edit.change-words-in-photo', 'Change Words in Photo');
    const changeText = command('editor.layer.change-text', 'Change Text');
    const addBadge = command('editor.layer.add-badge', 'Add Badge');
    expect(read(addText, 'put 14 Oak Lane in small letters at the bottom')).toBeNull();
    expect(read(addText, 'put 14 Oak Lane in size 24 at the bottom')).toEqual({ said: {}, note: 'Set 24 there.' });
    expect(read(changeWords, 'change the sign to 14 Oak Lane')).toBeNull();
    expect(read(changeText, 'change text to 14 Oak Lane')).toBeNull();
    expect(read(addBadge, 'add badge 14')).toBeNull();
  });
});

it('the words for the photo stay the person\'s own, and a color may be three numbers', () => {
  const message = 'Crop it square and add a caption at the bottom, "June, 1968"', part = splitWishes(message).at(-1)!;
  expect(readSaidWords(asTyped(part, message), 'Add Text Layer').text).toBe('June, 1968');
  expect(readSaidWords('write c. 300 BC in a curly font', 'Add Text Layer').text).toBe('c. 300 BC');
  expect(readColor('make it rgb 200 180 90')?.hex).toBe('#c8b45a');
  expect(readColor('add 3, 4, 5')).toBeNull();
});

it('of two photos side by side, words go to the one that is named', () => {
  expect(['write "Summer 1962" at the bottom of the left photo', 'put a title on the top of the right one', 'write it at the bottom of the photo'].map((words) => readPlace(words)?.anchor)).toEqual(['bottom-left', 'top-right', 'bottom']);
});

describe('values handed to a window', () => {
  afterEach(() => { clearAskedValues(); vi.useRealTimers(); });
  it('reach only that window, for that photo, and not one opened by hand later', () => {
    vi.useFakeTimers();
    handOverAskedValues('photo', { window: 'image-size', width: 640, height: 480, unit: 'px' });
    expect(askedValuesFor('canvas-size', 'photo')).toBeNull();
    expect(askedValuesFor('image-size', 'other')).toBeNull();
    expect(askedValuesFor('image-size', 'photo')).toMatchObject({ width: 640 });
    vi.advanceTimersByTime(60_000);
    expect(askedValuesFor('image-size', 'photo')).toBeNull();
  });
});
