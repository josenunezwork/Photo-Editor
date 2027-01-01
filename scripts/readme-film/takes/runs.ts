import { playSet, playWish, showSet, showWish } from '../wish';
import type { Clip, Still, Take } from './types';

/** The width of a README on GitHub; the films have two pixels for each of it. */
const WIDTH = 830;
const DOUBT = { photos: ['bowl.jpg', 'shoe.jpg'], why: '2 to look at: the bowl’s light, the shoe’s edge' };

const films = (theme: 'light' | 'dark'): Record<string, Take> => ({
  [`wish-${theme}`]: {
    scheme: theme, models: false, isPlain: true, size: { width: WIDTH, height: 654 },
    prepare: (s) => showWish(s.page, 'dog'),
    play: (s) => playWish(s, 'dog', [0, 1, 3]),
  },
  [`set-${theme}`]: {
    scheme: theme, models: false, isPlain: true, size: { width: WIDTH, height: 600 },
    prepare: (s) => showSet(s.page, 'set'),
    play: (s) => playSet(s, 'set', DOUBT),
  },
});

export const takes: Record<string, Take> = { ...films('light'), ...films('dark') };

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = Object.fromEntries(Object.keys(takes).map((name) => [name, {
  file: `film-${name}.webp`, still: `still-${name}.webp`, width: WIDTH * 2, fps: 15, quality: 88, segments: [{ take: name, from: 'start', to: 'end' }],
}]));
