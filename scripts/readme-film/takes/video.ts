// The clip at the top of the README and the long video: the best moments of the other takes. Every one of these shots names
// marks of a take, so both are cut again as they are when the takes are filmed anew.
import type { Segment } from '../cut';
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {};

export const stills: Record<string, Still> = {};

/** The same caption over several shots. */
const under = (caption: string, icon: string, shots: readonly Omit<Segment, 'caption' | 'icon'>[]): Segment[] => shots.map((shot) => ({ ...shot, caption, icon }));

/** The opening's stage without the ground above and below it: the painted lake fills the picture. */
const LAKE = { x: 77.5, y: 48.5, width: 1125 };
/** A photo at Fit with a little air, and closer than that. */
const PHOTO = { x: 44, y: 124, width: 952 };
const CLOSE = { x: 84, y: 156, width: 872 };
/** As close, from the photo's upper edge on: above it hangs the note that the words stand behind the mountain. */
const PEAK = { x: 84, y: 168, width: 872 };
const HAIR = { x: 290, y: 176, width: 640 };
/** The shoe and the words about it, and then the shoe alone. */
const ASK = { x: 250, y: 181, width: 990 };
const SHOE = { x: 62, y: 196, width: 790 };
/** The dialog that makes products ready, the page of finished ones, and the dialog that runs the recorded steps. */
const READY = { x: 140, y: 120, width: 1000 };
const GRID = { x: 172, y: 106, width: 1108 };
const RUN = { x: 90, y: 100, width: 1110 };

export const clips: Record<string, Clip> = {
  /** Hard cuts, and its end is its beginning: the word rises to where it stands in the first picture. */
  hero: { file: 'hero.webp', width: 1280, fps: 25, quality: 80, backdrop: true, segments: [
    ...under('Words behind a mountain', 'glyphs/PutBehind', [{ take: 'peak', from: 'clear+0.4', to: 'clear+1.6', view: PEAK }]),
    ...under('Looks, live on your photo', 'glyphs/Look', [{ take: 'looks', from: 'Cool Cinematic-0.4', to: 'Teal & Orange+0.35', seconds: 2.1 }]),
    ...under('Old prints, restored', 'tools/Bandage', [{ take: 'heal', from: 'restored+0.75', to: 'before+0.9', view: CLOSE }]),
    ...under('Curls, cut out', 'glyphs/RefineEdge', [
      { take: 'cutout', from: 'start+0.1', to: 'start+0.7', view: HAIR },
      { take: 'cutout', from: 'kept+0.7', to: 'kept+1.8', view: HAIR },
    ]),
    ...under('“Make it blue”', 'ask/Mark', [{ take: 'recolour', from: 'turn', to: 'compared+0.4', seconds: 1.3, view: SHOE }]),
    ...under('One poster, every size', 'glyphs/ImageSizes', [
      { take: 'sizes', from: 'banner', to: 'banner+0.55' },
      { take: 'sizes', from: 'square', to: 'square+0.55' },
      { take: 'sizes', from: 'last', to: 'last+0.6' },
    ]),
    ...under('Products, shop-ready', 'glyphs/ShopReady', [
      { take: 'shop', from: 'start+0.2', to: 'start+0.9', view: GRID },
      { take: 'shop', from: 'grid', to: 'grid+1.1', view: GRID },
    ]),
    ...under('Words behind a mountain', 'glyphs/PutBehind', [
      { take: 'peak', from: 'raise-0.1', to: 'raised+0.1', seconds: 1.5, view: PEAK },
      { take: 'peak', from: 'clear', to: 'clear+0.4', view: PEAK },
    ]),
  ] },

  showcase: { file: 'showcase.mp4', width: 1920, fps: 60, backdrop: true, travels: true, segments: [
    { take: 'intro', from: 'start', to: 'brush+1.4' },
    { take: 'intro', from: 'brush+1.4', to: 'crop+0.4', view: LAKE },
    { take: 'intro', from: 'crop+0.4', to: 'framed+0.95' },

    ...under('Point at a look to try it', 'glyphs/Look', [{ take: 'looks', from: 'start', to: 'Teal & Orange+0.3', seconds: 4, enter: 'unfold' }]),
    ...under('Then make it yours', 'glyphs/Adjustment', [
      { take: 'looks', from: 'balance+0.1', to: 'balanced', seconds: 2.1, view: { x: 420, y: 262, width: 860 } },
      { take: 'looks', from: 'finished-0.3', to: 'finished+1.3' },
    ]),

    ...under('Type a headline', 'glyphs/NewText', [{ take: 'peak', from: 'type-0.9', to: 'typed+0.35' }]),
    ...under('Put it behind the mountain', 'glyphs/PutBehind', [
      { take: 'peak', from: 'menu-0.5', to: 'press', seconds: 1.6, view: PHOTO },
      { take: 'peak', from: 'pressed-0.95', to: 'pressed+0.05', view: PHOTO },
      { take: 'peak', from: 'behind-0.35', to: 'behind+0.6', view: PHOTO },
      { take: 'peak', from: 'raise-0.15', to: 'raised+0.15', seconds: 1.8, view: PHOTO },
      { take: 'peak', from: 'clear', to: 'clear+1.7', view: PHOTO },
    ]),

    ...under('Heal an old print', 'tools/Bandage', [
      { take: 'heal', from: 'sky2-0.3', to: 'sky2+2', view: { x: 480, y: 140, width: 510 } },
      { take: 'heal', from: 'crease', to: 'dust', seconds: 1.7, view: CLOSE },
    ]),
    ...under('Bring its colors back', 'glyphs/AutoColor', [{ take: 'heal', from: 'auto+0.7', to: 'before+1.9', view: CLOSE }]),

    ...under('Cut out every curl', 'glyphs/RefineEdge', [{ take: 'cutout', from: 'brush', to: 'right', seconds: 2.7, view: { x: 386, y: 184, width: 600 } }]),
    ...under('Any color behind them', 'glyphs/SelectBackground', [
      { take: 'cutout', from: 'picker+0.7', to: 'teal+0.45', seconds: 2.4 },
      { take: 'cutout', from: 'kept-0.1', to: 'kept+2.2', view: HAIR },
    ]),

    ...under('Click a thing', 'glyphs/PickLayer', [{ take: 'recolour', from: 'marked-1', to: 'marked+0.7' }]),
    ...under('Say what you want', 'ask/Mark', [
      { take: 'recolour', from: 'type+0.15', to: 'send+0.2', view: ASK },
      { take: 'recolour', from: 'draft-0.3', to: 'draft+0.7', view: ASK },
    ]),
    ...under('See what changed', 'glyphs/Compare', [{ take: 'recolour', from: 'compare+0.2', to: 'compared+0.8', seconds: 2.4, view: SHOE }]),

    ...under('Every filter, on your own photo', 'glyphs/Look', [
      { take: 'filters', from: 'wall+0.4', to: 'strong', seconds: 2.3 },
      { take: 'filters', from: 'strong', to: 'pick', view: { x: 211, y: 60, width: 860 } },
      { take: 'filters', from: 'glow+0.6', to: 'eye', view: { x: 240, y: 140, width: 1040 } },
    ]),

    ...under('One poster, every size', 'glyphs/ImageSizes', [
      { take: 'sizes', from: 'chosen-1.6', to: 'make+0.2', seconds: 2.1, view: { x: 200, y: 20, width: 880 } },
      { take: 'sizes', from: 'make+0.2', to: 'banner+0.5', seconds: 2.6, view: PHOTO },
      { take: 'sizes', from: 'square', to: 'square+0.9', view: PHOTO },
      { take: 'sizes', from: 'last-0.4', to: 'last+1.3', view: PHOTO },
    ]),

    ...under('Eight photos, one click', 'glyphs/ShopReady', [
      { take: 'shop', from: 'start', to: 'start+1.3' },
      { take: 'shop', from: 'run+0.4', to: 'made+0.3', seconds: 1.4, view: READY },
    ]),
    ...under('Ready for the shop', 'glyphs/ShopReady', [
      { take: 'shop', from: 'before-0.4', to: 'after+0.6', seconds: 2.2, view: READY },
      { take: 'shop', from: 'done+0.1', to: 'done+3', view: GRID },
    ]),

    ...under('Record an edit once', 'glyphs/Record', [
      { take: 'record', from: 'picker Desaturate-1.4', to: 'desaturated', seconds: 2.3, view: { x: 270, y: 48, width: 1010 } },
      { take: 'record', from: 'stopped+0.2', to: 'named+0.3', seconds: 1.8, view: { x: 270, y: 126, width: 960 } },
    ]),
    ...under('Run it on every photo', 'glyphs/SaveSteps', [
      { take: 'record', from: 'check+0.4', to: 'checked-0.3', seconds: 1.5, view: RUN },
      { take: 'record', from: 'checked', to: 'checked+2', view: RUN },
    ]),

    { take: 'intro', from: 'shop+1.3', to: 'end+2.6' },
  ] },
};
