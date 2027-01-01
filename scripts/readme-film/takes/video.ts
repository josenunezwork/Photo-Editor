import type { Segment } from '../cut';
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {};

export const stills: Record<string, Still> = {};

const under = (caption: string, icon: string, shots: readonly Omit<Segment, 'caption' | 'icon'>[]): Segment[] => shots.map((shot) => ({ ...shot, caption, icon }));

const LAKE = { x: 87, y: 54.5, width: 1266 };
const PHOTO = { x: 31, y: 112, width: 1139 };
const CLOSE = { x: 78, y: 158, width: 1043 };
const HAIR = { x: 433, y: 195, width: 652 };
const ASK = { x: 290, y: 200, width: 1115 };
const SHOE = { x: 46, y: 187, width: 984 };
const READY = { x: 90, y: 50, width: 1260 };
const GRID = { x: 176, y: 106, width: 1250 };
const RUN = { x: 140, y: 50, width: 1160 };

export const clips: Record<string, Clip> = {
  showcase: { file: 'showcase.mp4', width: 1920, fps: 60, backdrop: true, travels: true, segments: [
    { take: 'intro', from: 'start', to: 'brush+1.4' },
    { take: 'intro', from: 'brush+1.4', to: 'crop+0.4', view: LAKE },
    { take: 'intro', from: 'crop+0.4', to: 'framed+0.95' },

    ...under('Point at a look to try it', 'glyphs/Look', [{ take: 'looks', from: 'start', to: 'Teal & Orange+0.3', seconds: 4, enter: 'unfold' }]),
    ...under('Then make it yours', 'glyphs/Adjustment', [
      { take: 'looks', from: 'balance+0.1', to: 'balanced', seconds: 2.1, view: { x: 480, y: 290, width: 960 } },
      { take: 'looks', from: 'finished-0.3', to: 'finished+1.3' },
    ]),

    ...under('Type a headline', 'glyphs/NewText', [{ take: 'peak', from: 'type-0.9', to: 'typed+0.35' }]),
    ...under('Put it behind the mountain', 'glyphs/PutBehind', [
      { take: 'peak', from: 'menu-0.5', to: 'press', seconds: 1.6, view: PHOTO },
      { take: 'peak', from: 'pressed-0.95', to: 'behind+0.9', view: PHOTO },
      { take: 'peak', from: 'raise-0.15', to: 'raised+0.15', seconds: 1.8, view: PHOTO },
      { take: 'peak', from: 'clear', to: 'clear+1.7', view: PHOTO },
    ]),

    ...under('Heal an old print', 'tools/Bandage', [
      { take: 'heal', from: 'sky2-0.3', to: 'sky2+2', view: { x: 552, y: 131, width: 610 } },
      { take: 'heal', from: 'crease', to: 'dust', seconds: 1.7, view: CLOSE },
    ]),
    ...under('Bring its colors back', 'glyphs/AutoColor', [{ take: 'heal', from: 'auto+0.7', to: 'before+1.9', view: CLOSE }]),

    ...under('Cut out curly hair', 'glyphs/RefineEdge', [{ take: 'cutout', from: 'brush', to: 'right', seconds: 2.7, view: { x: 412, y: 184, width: 718 } }]),
    ...under('Any color behind them', 'glyphs/SelectBackground', [
      { take: 'cutout', from: 'picker+0.7', to: 'sand+0.45', seconds: 2.4 },
      { take: 'cutout', from: 'kept-0.1', to: 'kept+2.2', view: HAIR },
    ]),

    ...under('Click a thing', 'glyphs/PickLayer', [{ take: 'recolour', from: 'marked-1', to: 'marked+0.7' }]),
    ...under('Say what you want', 'ask/Mark', [
      { take: 'recolour', from: 'type+0.15', to: 'send+0.2', view: ASK },
      { take: 'recolour', from: 'draft+0.05', to: 'draft+0.6', view: ASK },
      { take: 'recolour', from: 'divider-0.3', to: 'divider+0.2', view: ASK },
    ]),
    ...under('See what changed', 'glyphs/Compare', [{ take: 'recolour', from: 'compare+0.2', to: 'compared+0.8', seconds: 2.4, view: SHOE }]),

    ...under('Every filter, on your own photo', 'glyphs/Look', [
      { take: 'filters', from: 'wall+0.4', to: 'strong', seconds: 2.3 },
      { take: 'filters', from: 'strong', to: 'pick', view: { x: 290, y: 60, width: 860 } },
      { take: 'filters', from: 'glow+0.6', to: 'eye', view: { x: 240, y: 150, width: 1200 } },
    ]),

    ...under('One poster, every size', 'glyphs/ImageSizes', [
      { take: 'sizes', from: 'chosen-1.6', to: 'make-0.05', seconds: 2.1, view: { x: 153, y: 95, width: 1132 } },
      { take: 'sizes', from: 'banner', to: 'banner+1.6', view: PHOTO },
      { take: 'sizes', from: 'square', to: 'square+0.9', view: PHOTO },
      { take: 'sizes', from: 'last-0.4', to: 'last+1.3', view: PHOTO },
    ]),

    ...under('Five photos, one click', 'glyphs/ShopReady', [
      { take: 'shop', from: 'start', to: 'start+1.3' },
      { take: 'shop', from: 'run+0.4', to: 'made+0.3', seconds: 1.4, view: READY },
    ]),
    ...under('Four ready, one left to you', 'glyphs/ShopReady', [
      { take: 'shop', from: 'before-0.4', to: 'after+0.6', seconds: 2.2, view: READY },
      { take: 'shop', from: 'done+0.1', to: 'done+3', view: GRID },
    ]),

    ...under('Record an edit once', 'glyphs/Record', [
      { take: 'record', from: 'picker Desaturate-1.4', to: 'desaturated', seconds: 2.3, view: { x: 240, y: 145, width: 1200 } },
      { take: 'record', from: 'stopped+0.2', to: 'named+0.3', seconds: 1.8, view: { x: 240, y: 130, width: 980 } },
    ]),
    ...under('Run it on every photo', 'glyphs/SaveSteps', [
      { take: 'record', from: 'check+0.4', to: 'checked-0.3', seconds: 1.5, view: RUN },
      { take: 'record', from: 'checked', to: 'checked+2', view: RUN },
    ]),

    { take: 'intro', from: 'shop+1.3', to: 'end+2.6' },
  ] },
};
