import type { Clip, Still, Take } from './types';

const off = 'the new Ask lives in the Mac app and needs a signed-in Claude; its frames are filmed there and only cut here';
const filmedElsewhere = (): Promise<void> => Promise.reject(new Error(off));
const mac: Take = { scheme: 'dark', models: false, off, prepare: filmedElsewhere, play: filmedElsewhere };

export const takes: Record<string, Take> = { 'ask-mug': mac, 'ask-set': mac, 'ask-number': mac };

export const stills: Record<string, Still> = {};

const BOX = { x: 720, y: 450, width: 560 };
const MUG = { x: 158, y: 144, width: 640 };
const CARD = { x: 780, y: 436, width: 500 };
const DOUBT = { x: 140, y: 222, width: 440 };
const GRID = { x: 140, y: 282, width: 730 };
const NUMBERED = { x: 108, y: 254, width: 800 };

export const clips: Record<string, Clip> = {
  'ask-one-photo': { file: 'clip-ask-one-photo.webp', width: 1280, fps: 15, segments: [
    { take: 'ask-mug', from: 'start+0.4', to: 'type+0.2' },
    { take: 'ask-mug', from: 'type+0.2', to: 'typed+0.3', seconds: 2.4, view: BOX },
    { take: 'ask-mug', from: 'sent+0.6', to: 'sent+2.4' },
    { take: 'ask-mug', from: 'result', to: 'result+2.4', caption: 'Wait cut' },
    { take: 'ask-mug', from: 'keep', to: 'kept+0.3' },
    { take: 'ask-mug', from: 'last', to: 'last+2.6', view: MUG },
  ] },
  'ask-one-look': { file: 'clip-ask-one-look.webp', width: 1280, fps: 15, segments: [
    { take: 'ask-set', from: 'start+0.8', to: 'type+0.2' },
    { take: 'ask-set', from: 'type+0.2', to: 'typed+0.2', seconds: 2, view: BOX },
    { take: 'ask-set', from: 'card+0.4', to: 'card+1.7', view: CARD },
    { take: 'ask-set', from: 'press+0.6', to: 'sent+0.4' },
    { take: 'ask-set', from: 'sent+31.9', to: 'sent+33.9', caption: 'Wait cut' },
    { take: 'ask-set', from: 'result', to: 'result+1', caption: 'Wait cut' },
    { take: 'ask-set', from: 'result+1', to: 'result+2.3', view: DOUBT },
    { take: 'ask-set', from: 'before+1.2', to: 'after+0.6' },
    { take: 'ask-set', from: 'keep+0.5', to: 'kept+0.2' },
    { take: 'ask-set', from: 'last-0.4', to: 'last+1.3', view: GRID },
  ] },
  'ask-number': { file: 'clip-ask-number.webp', width: 1280, fps: 15, segments: [
    { take: 'ask-number', from: 'start+0.4', to: 'type+0.2' },
    { take: 'ask-number', from: 'type+0.2', to: 'typed+0.2', seconds: 2.4, view: BOX },
    { take: 'ask-number', from: 'sent+0.5', to: 'sent+2' },
    { take: 'ask-number', from: 'result', to: 'result+1.4', caption: 'Wait cut' },
    { take: 'ask-number', from: 'keep+0.4', to: 'kept+0.3' },
    { take: 'ask-number', from: 'grid', to: 'grid+2.2', view: NUMBERED },
    { take: 'ask-number', from: 'menu-0.3', to: 'undone-0.6' },
  ] },
};
