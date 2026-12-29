/**
 * What a person sees while Ask works: one stream of events for a small program, a job in steps and a batch. Whoever works
 * sends an event when the thing has happened, never before and never by a clock; the view (src/ui/canvas/ask-live-lazy)
 * shows what `readAskLive` makes of them and knows nothing else.
 */

/** Asked for only when it is about to be shown, so that no picture is made for nobody, and the work never waits for one. */
export type AskLivePicture = () => Promise<ImageBitmap>;
/** Whole pixels of the open photo, from its top left. */
export interface AskLiveBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export type AskLivePlace = { readonly layer: string } | { readonly file: string } | { readonly box: AskLiveBox; readonly name: string };

export type AskLiveEvent =
  /** Sent in the click itself; without a `who` a `saying` follows at once. `files`: in the order they are shown; none for the open photo. */
  | { readonly kind: 'started'; /** Who was asked; null when no model is. */ readonly who: string | null; readonly files?: readonly string[] }
  /** A new step, in a whole sentence that is true now. */
  | { readonly kind: 'saying'; readonly words: string }
  /** A piece of the program or answer, exactly as it arrived. */
  | { readonly kind: 'saying'; readonly piece: string }
  /** What the step has in hand. Only a place that is known, never a guessed one. */
  | { readonly kind: 'touching'; readonly places: readonly AskLivePlace[] }
  /** Something is there now. `from`: the file it was made of. `state`: its number, when one can go back to it. */
  | { readonly kind: 'made'; readonly name: string; readonly from?: string; readonly picture?: AskLivePicture; readonly box?: AskLiveBox; readonly state?: number }
  /** Somebody looks at what came out. */
  | { readonly kind: 'checking'; readonly words: string }
  /** The last step does not count. `why`: a sentence for the person. `cost`: said when another try costs something. */
  | { readonly kind: 'went back'; readonly why: string; readonly cost?: string; readonly to?: number }
  | { readonly kind: 'asks'; readonly question: string }
  | { readonly kind: 'done'; readonly how: 'finished' | 'stopped' | 'gave up'; readonly words?: string; /** Shown before the word that it is done. */ readonly doubts?: readonly AskLiveDoubt[] };

/** Something the person should look at before they keep it: what, and, where there is one, a close picture (`doubts` of askLook/done.ts fit). */
export interface AskLiveDoubt { readonly why: string; readonly name?: string; readonly picture?: AskLivePicture }
export interface AskLiveStep { readonly words: string; readonly picture?: AskLivePicture; readonly state?: number }
export interface AskLiveTile { readonly name: string; readonly is: 'waiting' | 'read' | 'made'; readonly picture?: AskLivePicture }
export interface AskLiveNow {
  readonly line: string;
  /** Said beside the line, quieter. */
  readonly beside: string;
  /** The steps before this one, the oldest first. */
  readonly steps: readonly AskLiveStep[];
  readonly tiles: readonly AskLiveTile[];
  readonly places: readonly AskLivePlace[];
  /** All of the program that has arrived; a new try begins anew. */
  readonly text: string;
  readonly doubts: readonly AskLiveDoubt[];
  readonly end: 'finished' | 'stopped' | 'gave up' | 'asks' | null;
}

export const NOTHING_LIVE: AskLiveNow = { line: '', beside: '', steps: [], tiles: [], places: [], text: '', doubts: [], end: null };

export const ASK_LIVE_COPY = {
  reads: (who: string) => `${who} reads your wish`, stopped: 'Stopped. Everything is as it was.', gaveUp: 'It did not work. Everything is as it was.', finished: 'Done',
  count: (at: number, of: number) => `${String(at)} of ${String(of)}`,
} as const;

/** The line that was, as a step behind the new one. A line without words was none. */
const behind = ({ line, steps }: AskLiveNow): readonly AskLiveStep[] => (line === '' || steps.at(-1)?.words === line ? steps : [...steps, { words: line }]);
const withTile = (tiles: readonly AskLiveTile[], name: string, tile: Omit<AskLiveTile, 'name'>): readonly AskLiveTile[] => tiles.map(one => (one.name === name ? { ...one, ...tile } : one));

/** One event more. After an end nothing moves any more, whatever still arrives. */
export function nextAskLive(now: AskLiveNow, event: AskLiveEvent): AskLiveNow {
  if (event.kind === 'started') return { ...NOTHING_LIVE, line: event.who === null ? '' : ASK_LIVE_COPY.reads(event.who), tiles: (event.files ?? []).map(name => ({ name, is: 'waiting' })) };
  if (now.end !== null) return now;
  switch (event.kind) {
    case 'saying':
      return 'piece' in event ? { ...now, text: now.text + event.piece } : event.words === now.line ? now : { ...now, line: event.words, beside: '', steps: behind(now) };
    case 'touching': {
      const tiles = event.places.reduce((all, place) => ('file' in place && all.find(({ name }) => name === place.file)?.is === 'waiting' ? withTile(all, place.file, { is: 'read' }) : all), now.tiles);
      const read = tiles.filter(({ is }) => is !== 'waiting').length;
      return { ...now, tiles, places: event.places, beside: tiles !== now.tiles ? ASK_LIVE_COPY.count(read, tiles.length) : now.beside };
    }
    case 'made': {
      const from = event.from ?? event.name, picture = event.picture ? { picture: event.picture } : {};
      // The line is empty right after another one was made: all that one step made stays lit together.
      if (now.tiles.some(({ name }) => name === from)) return { ...now, tiles: withTile(now.tiles, from, { is: 'made', ...picture }) };
      return { ...now, places: event.box ? [...(now.line === '' ? now.places : []), { box: event.box, name: event.name }] : now.places, steps: [...behind(now), { words: event.name, ...picture, ...(event.state === undefined ? {} : { state: event.state }) }], line: '' };
    }
    case 'checking': return { ...now, line: event.words, beside: '', steps: behind(now) };
    case 'went back':
      return { ...now, line: event.why, beside: event.cost ?? '', steps: event.to === undefined ? behind(now) : now.steps.slice(0, now.steps.findIndex(({ state }) => state === event.to) + 1), places: [], text: '', tiles: now.tiles.map(({ name }) => ({ name, is: 'waiting' })) };
    case 'asks': return { ...now, line: event.question, beside: '', steps: behind(now), places: [], end: 'asks' };
    case 'done': {
      const line = event.words ?? { finished: ASK_LIVE_COPY.finished, stopped: ASK_LIVE_COPY.stopped, 'gave up': ASK_LIVE_COPY.gaveUp }[event.how];
      // What a stopped or failed job had made is gone: its pictures would say otherwise.
      return event.how === 'finished' ? { ...now, line, beside: '', steps: behind(now), doubts: event.doubts ?? [], end: 'finished' } : { ...NOTHING_LIVE, line, text: now.text, end: event.how };
    }
  }
}

export const readAskLive = (events: readonly AskLiveEvent[]): AskLiveNow => events.reduce(nextAskLive, NOTHING_LIVE);
