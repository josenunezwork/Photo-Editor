import * as behind from './behind';
import * as shop from './shop';
import * as heal from './heal';
import * as looks from './looks';
import * as filters from './filters';
import * as ask from './ask';
import * as newAsk from './newAsk';
import * as sizes from './sizes';
import * as catalog from './catalog';
import * as record from './record';
import * as cutout from './cutout';
import * as hub from './hub';
import * as remove from './remove';
import * as engine from './engine';
import * as skin from './skin';
import * as exposures from './exposures';
import * as panorama from './panorama';
import * as runs from './runs';
import * as card from './card';
import * as video from './video';
import type { Clip, Still, Take } from './types';

const PARTS = [behind, shop, heal, looks, filters, ask, newAsk, sizes, catalog, record, cutout, hub, remove, engine, skin, exposures, panorama, runs, card, video];

export const TAKES: Readonly<Record<string, Take>> = Object.assign({}, ...PARTS.map((part) => part.takes));
export const STILLS: Readonly<Record<string, Still>> = Object.assign({}, ...PARTS.map((part) => part.stills));
export const CLIPS: Readonly<Record<string, Clip>> = Object.assign({}, ...PARTS.map((part) => part.clips));
