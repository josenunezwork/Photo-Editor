import { playRun, showRun } from '../replay';
import type { Clip, Still, Take } from './types';

const replay = (name: string, before: number, after: number): Take => ({
  scheme: 'dark', models: false, size: { width: 1440, height: 900 }, isPlain: true,
  prepare: (s) => showRun(s.page, name, { before, after }),
  play: (s) => playRun(s, name),
});

export const takes: Record<string, Take> = {
  'run-dog': replay('dog', 1, 1),
  'run-shoe': replay('shoe', 1, 1),
  'run-set': replay('set', 3, 3),
  'run-cards': replay('cards', 3, 3),
};

export const stills: Record<string, Still> = {};

const whole = (take: string) => [{ take, from: 'start+0.2', to: 'end' }];
const most = (take: string) => ({ take, from: 'start+0.3', to: 'made+1.9' });

export const clips: Record<string, Clip> = {
  'say-dog': { file: 'clip-say-dog.webp', width: 1280, fps: 12, segments: whole('run-dog') },
  'say-shoe': { file: 'clip-say-shoe.webp', width: 1280, fps: 12, segments: whole('run-shoe') },
  folder: { file: 'clip-folder.webp', width: 1280, fps: 12, segments: whole('run-set') },
  cards: { file: 'clip-cards.webp', width: 1280, fps: 12, segments: whole('run-cards') },
};
// The opening of the README: three runs, one after the other.
clips['hero-said'] = { file: 'hero-said.webp', width: 1280, fps: 12, quality: 78, segments: [most('run-dog'), most('run-shoe'), most('run-set')] };
