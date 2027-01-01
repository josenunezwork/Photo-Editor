import { playRun, showRun } from '../replay';
import { playWishes, showWishes, type WishScene } from '../wish';
import type { Clip, Still, Take } from './types';

const replay = (name: string, before: number, after: number): Take => ({
  scheme: 'dark', models: false, size: { width: 1440, height: 900 }, isPlain: true,
  prepare: (s) => showRun(s.page, name, { before, after }),
  play: (s) => playRun(s, name),
});

const opening: readonly WishScene[] = [
  { run: 'shoe', strong: ['coral, navy and olive', 'all three next to each other'], read: 3300, hold: 1900 },
  { run: 'dog', strong: ['Take the person at the back out', 'the headline Long walks, happy dogs.'], read: 3600, hold: 2900 },
];

export const takes: Record<string, Take> = {
  'run-dog': replay('dog', 1, 1),
  'run-shoe': replay('shoe', 1, 1),
  'run-set': replay('set', 3, 3),
  'run-cards': replay('cards', 3, 3),
  opening: {
    scheme: 'light', models: false, size: { width: 1440, height: 900 }, isPlain: true,
    prepare: (s) => showWishes(s.page, opening),
    play: (s) => playWishes(s, opening),
  },
};

export const stills: Record<string, Still> = {};

const whole = (take: string) => [{ take, from: 'start+0.2', to: 'end' }];

export const clips: Record<string, Clip> = {
  'say-dog': { file: 'clip-say-dog.webp', width: 1280, fps: 12, segments: whole('run-dog') },
  'say-shoe': { file: 'clip-say-shoe.webp', width: 1280, fps: 12, segments: whole('run-shoe') },
  folder: { file: 'clip-folder.webp', width: 1280, fps: 12, segments: whole('run-set') },
  // The opening of the README: two wishes, each with its photo and its picture.
  opening: { file: 'hero-said.webp', width: 1280, fps: 15, quality: 90, segments: whole('opening') },
  cards: { file: 'clip-cards.webp', width: 1280, fps: 12, segments: whole('run-cards') },
};
