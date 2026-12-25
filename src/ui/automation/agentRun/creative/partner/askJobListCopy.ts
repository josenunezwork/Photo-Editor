import { ASK_ENGINE_STARTERS, ASK_IMAGE_STARTERS, ASK_MORE_MOODS, ASK_SHOP_SET_STARTERS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';

/**
 * Where a job runs. `device` drafts on this device; `engine` needs the image engine; `looks` opens the mood filmstrip
 * in place and never sends anything itself.
 */
export type AskJobRoute = 'device' | 'engine' | 'looks';

/**
 * One job a person can ask for. `text` is the request exactly as the box would send it, taken from the starter
 * catalogue so a job and the same words typed by hand can never drift apart.
 */
export type AskJob = Readonly<{
  id: string;
  name: string;
  text: string;
  route: AskJobRoute;
  /** Extra words a person might type for this job; the name's own words always match. */
  synonyms: readonly string[];
  property?: AskStarter['property'];
  look?: string;
  /** An `engine` job's words where there is no engine: the part of it Ask does on this device. Without them, `text`. */
  deviceText?: string;
  /** Spends on the paid image service; the row keeps its Paid badge. */
  paid?: true;
  /** Works on a marked area even though its operations are not in the on-device regional table. */
  area?: true;
  /** Changes the background behind the subject: no hover preview, because the cutout is not ready on hover. */
  subject?: true;
  /** Operation kinds for jobs whose kinds cannot be read from `property` or the measured correction. */
  kinds?: readonly string[];
}>;

function starter(list: readonly AskStarter[], id: string): AskStarter {
  const found = list.find(item => item.id === id);
  if (!found) throw new Error(`Ask job list: no starter "${id}"`);
  return found;
}

function deviceJob(source: AskStarter, synonyms: readonly string[], extra: Partial<AskJob> = {}): AskJob {
  return Object.freeze({ id: source.id, name: source.label, text: source.text, route: 'device' as const, synonyms,
    ...(source.property ? { property: source.property } : {}), ...(source.look ? { look: source.look } : {}), ...extra });
}

export const ASK_JOB_LOOKS_ID = 'looks';

const CLEAN_UP = deviceJob(starter(ASK_STARTERS, 'enhance'), ['enhance', 'fix', 'improve', 'auto', 'tidy', 'better'], { id: 'clean-up', name: 'Clean up' });
const WHITE_BACKGROUND = deviceJob(starter(ASK_SUBJECT_STARTERS, 'subject-white-background'), ['bg', 'plain', 'backdrop', 'cutout', 'isolate'],
  { id: 'white-background', subject: true, kinds: ['color-fill'] });
const BLUR_BACKGROUND = deviceJob(starter(ASK_SUBJECT_STARTERS, 'blur-background'), ['bg', 'soften', 'bokeh', 'depth', 'backdrop'],
  { subject: true, kinds: ['gaussian-blur'] });
const REMOVE: AskJob = Object.freeze({ id: 'remove', name: 'Remove something…', text: starter(ASK_IMAGE_STARTERS, 'remove').text, route: 'engine' as const,
  synonyms: ['erase', 'delete', 'clear', 'retouch', 'object', 'take', 'rid'], paid: true as const, area: true as const, kinds: ['mark-removal'] });
const SHADOW: AskJob = Object.freeze({ id: 'shadow', name: 'Add a shadow', text: starter(ASK_ENGINE_STARTERS, 'contact-shadow').text, route: 'engine' as const,
  deviceText: 'Add a soft contact shadow under the product', synonyms: ['drop', 'contact', 'ground'], kinds: ['floor-shadow'] });
const LOOKS: AskJob = Object.freeze({ id: ASK_JOB_LOOKS_ID, name: 'Styles', text: '', route: 'looks' as const,
  synonyms: ['look', 'looks', 'mood', 'moods', 'filter', 'filters', 'style', 'styles', 'presets'] });

/** The six rows of an empty box on a fresh photo, in order. Styles is always last. */
export const ASK_JOBS_DEFAULT: readonly AskJob[] = Object.freeze([CLEAN_UP, WHITE_BACKGROUND, REMOVE, BLUR_BACKGROUND, SHADOW, LOOKS]);

/** Jobs found by typing, offered on a marked area, or filling a place a recent job left empty. */
export const ASK_JOBS_MORE: readonly AskJob[] = Object.freeze([
  deviceJob(starter(ASK_STARTERS, 'brighter'), ['lighten', 'light', 'exposure', 'dark']),
  deviceJob(starter(ASK_STARTERS, 'warmer'), ['warm', 'temperature', 'yellow', 'cool']),
  deviceJob(starter(ASK_STARTERS, 'contrast'), ['punch', 'punchy', 'pop', 'flat']),
  Object.freeze({ id: 'recolor', name: 'Recolor…', text: starter(ASK_ENGINE_STARTERS, 'recolor').text, route: 'engine' as const,
    synonyms: ['recolour', 'color', 'colour', 'change', 'paint'], area: true as const, kinds: ['recolor'] }),
  deviceJob(starter(ASK_SUBJECT_STARTERS, 'darken-background'), ['bg', 'dim', 'backdrop'], { subject: true }),
  deviceJob(starter(ASK_SUBJECT_STARTERS, 'colour-pop'), ['color', 'pop', 'saturate', 'vivid'], { subject: true }),
]);

/** The mood looks behind "Looks ›": one filmstrip, also found one by one when a person types a look's name. */
export const ASK_JOB_LOOKS: readonly AskJob[] = Object.freeze([...ASK_STARTERS.filter(item => item.group === 'moods' || item.group === 'finishing'), ...ASK_MORE_MOODS]
  .map(item => deviceJob(item, ['look', 'mood'])));

/** The order on a marked area: Remove first, then what the mark's own menu leads with. */
export const ASK_JOBS_AREA_ORDER: readonly string[] = Object.freeze(['remove', 'recolor', 'brighter', 'warmer', 'contrast', 'clean-up']);

/** Project Ask: jobs for a set of photos. Each row's thumbnail is a strip of the set's first photos. */
export const ASK_JOBS_SET: readonly AskJob[] = Object.freeze([
  Object.freeze({ id: 'set-consistent', name: 'Make these consistent', text: 'Make these consistent', route: 'device' as const,
    synonyms: ['same', 'match', 'uniform', 'brand', 'look', 'all'] }),
  deviceJob(starter(ASK_SHOP_SET_STARTERS, 'set-white-background'), ['bg', 'plain', 'backdrop', 'cutout'], { kinds: ['color-fill'] }),
  deviceJob(starter(ASK_SHOP_SET_STARTERS, 'set-even-lighting'), ['light', 'exposure', 'brighten', 'balance']),
  deviceJob(starter(ASK_SHOP_SET_STARTERS, 'set-sharper'), ['sharpen', 'crisp', 'detail', 'blurry']),
]);

export const ASK_JOB_LIST_COPY = Object.freeze({
  listLabel: 'Ideas',
  looksLabel: 'Styles',
  paid: 'Paid',
  usesPaid: 'Uses paid images',
  before: 'Before',
  after: 'After',
  closeLooks: 'Back to ideas',
});

/** How many rows the list ever shows. */
export const ASK_JOB_LIST_MAX = 6;
/** How many photos a set row's thumbnail strip shows. */
export const ASK_JOB_SET_STRIP_PHOTOS = 3;
