import { saysByHand } from '@/lib/automation/agent/creativePartner/hand/handWords';
import { lightSaid, placeNamed } from '@/lib/automation/agent/creativePartner/hand/placeWords';
import type { HandFault, HandLightFrom } from '@/lib/hand/contract';
import type { OfferedPlace } from '@/lib/hand/placesStain';
import type { HandPoint } from '@/lib/hand/snapPath';
import { useEditorStore } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import type { AskHandHost } from './askHandControl';
import { ASK_NUMBERS_COPY as COPY } from './askNumbersCopy';

/** One found place. It is mended for as long as its step is in History, so Undo gives the number back and Redo takes it. */
export interface AskNumber { readonly place: OfferedPlace; readonly size: number; readonly lightFrom: HandLightFrom; readonly command: Command | null }

export interface AskNumbersView {
  readonly turn: { readonly id: string; readonly words: string } | null;
  readonly what: HandFault;
  readonly show: 'looking' | 'open' | 'ended';
  readonly rows: readonly AskNumber[];
  /** The place that is being worked on; -1 while the one a person pointed at is looked for. */
  readonly busy: number | null;
  readonly note: string | null;
  readonly again: boolean;
}

export const isMended = ({ command }: AskNumber, { undoStack }: Pick<HistoryState, 'undoStack'>): boolean => command !== null && undoStack.includes(command);

/** How often a place may be made larger or smaller: 1.15 to this power is about twice, or half. */
const MOST = 5;
const NUMBER = /^(?:(?:the )?(?:number|no\.?|#) ?)?([1-9])[.!]?$/u, ENDS = /^(?:cancel|done|stop|never ?mind|esc|escape|none(?: of (?:them|these))?)[.!]?$/iu;
const load = () => import('@/ui/canvas/hand/numberedPlaces');
const now = useEditorStore.getState;
const NOTHING: AskNumbersView = { turn: null, what: 'stain', show: 'ended', rows: [], busy: null, note: null, again: false };

/**
 * A stain, a scratch, a dark face or a missing shadow, the free way: the app finds the places on this device and
 * numbers them on the photo, and a click mends the one that was meant. Each click is one step in History; nothing is sent.
 */
export function createAskNumbers(hostNow: () => AskHandHost & { readonly onStep: (command: Command, turn: { readonly id: string; readonly words: string }) => void }) {
  let view = NOTHING, work: AbortController | null = null, unwatch: (() => void) | null = null, next: number | null = null;
  const listeners = new Set<() => void>();
  const set = (change: Partial<AskNumbersView>): void => { view = { ...view, ...change }; for (const listener of listeners) listener(); };
  const mended = () => view.rows.filter((row) => isMended(row, now().history)).length;

  /** What the thread keeps of the turn: how many places it mended. */
  const tell = (count: number): void => {
    const { turn, what } = view;
    if (count && turn) hostNow().settle((messages) => messages.map((message) => (message.id === turn.id && message.text === turn.words ? { ...message, reply: count === 1 ? COPY.fault[what].done(1) : COPY.fault[what].several, replyDrafted: true } : message)));
  };
  const end = (note: string | null = null, again = false): void => {
    work?.abort(); work = null; unwatch?.(); unwatch = null; next = null;
    set({ show: 'ended', busy: null, note, again });
  };
  /** Done, Cancel and Escape: the numbers go, and what was mended stays. */
  const close = (): void => {
    if (view.show === 'ended') return;
    const count = mended();
    tell(count);
    end(count ? COPY.fault[view.what].done(count) : COPY.untouched);
  };

  /** The numbers belong to this photo and this tool: any other edit, photo or tool ends them. */
  function watch(): void {
    const { document, history, activeTool } = now(), before = history.undoStack.at(-1);
    unwatch = useEditorStore.subscribe((live, last) => {
      if (live.document === last.document && live.history === last.history && live.activeTool === last.activeTool) return;
      const top = live.history.undoStack.at(-1), same = live.document?.id === document?.id && live.document?.width === document?.width && live.document?.height === document?.height;
      const navigates = live.activeTool === 'hand' || live.activeTool === 'zoom';
      if (!same) end();
      else if (live.activeTool !== activeTool && !navigates || view.busy === null && top !== before && !view.rows.some((row) => row.command === top)) close();
    });
  }

  async function look(): Promise<void> {
    const words = view.turn!.words, what = placeNamed(words)!, mine = new AbortController();
    work = mine;
    set({ what, show: 'looking', rows: [], busy: null, note: null, again: false });
    if (hostNow().draftOpen()) { end(COPY.draftFirst, true); return; }
    watch();
    const places = await load().then((door) => door.findNumberedPlaces(what, mine.signal)).catch(() => null);
    if (work !== mine) return;
    if (!places) { end(COPY.unread, true); return; }
    if (!places.length && what !== 'stain') { byHand(); return; }
    // Unless the person says where the light is, the shadow stays at the foot: a shiny thing is bright on any side.
    const lightFrom = lightSaid(words) ?? 'above';
    set({ show: 'open', rows: places.map((place) => ({ place, size: 0, lightFrom, command: null })) });
  }

  /** Mends a place anew; when nothing comes of it, what was there before stays. */
  async function mend(at: number, change: Partial<Pick<AskNumber, 'size' | 'lightFrom'>> = {}): Promise<void> {
    const row = view.rows[at], id = now().document?.id;
    if (view.show !== 'open' || !row) return;
    if (view.busy !== null) { next = at; return; }
    const again = isMended(row, now().history);
    if (again !== (Object.keys(change).length > 0) || again && now().history.undoStack.at(-1) !== row.command) return;
    const mine = new AbortController(), wanted = { ...row, ...(again ? {} : { size: 0 }), ...change };
    work = mine;
    set({ busy: at, note: null });
    if (again) now().undo();
    const command = await load().then((door) => door.mendNumberedPlace(view.what, wanted, COPY.fault[view.what].step, mine.signal)).catch(() => null);
    if (command) hostNow().onStep(command, view.turn!);
    if (work !== mine) return;
    if (command) { set({ busy: null, rows: view.rows.map((one, i) => (i === at ? { ...wanted, command } : one)) }); tell(mended()); }
    else {
      if (again && now().document?.id === id && now().history.redoStack.at(-1) === row.command) now().redo();
      set({ busy: null, note: mine.signal.aborted ? null : COPY.unchanged });
    }
    const then = next;
    next = null;
    if (then !== null) void mend(then);
  }
  /** The person points at a stain that has no number: it gets one, and is mended at once. */
  async function point(at: HandPoint): Promise<void> {
    if (view.show !== 'open' || view.what !== 'stain' || view.busy !== null) return;
    const mine = new AbortController();
    work = mine;
    set({ busy: -1, note: null });
    const place = await load().then((door) => door.findPointedStain(at, mine.signal)).catch(() => null);
    if (work !== mine) return;
    set({ busy: null, ...(place ? { rows: [...view.rows, { place, size: 0, lightFrom: 'above' as const, command: null }] } : { note: mine.signal.aborted ? null : COPY.noRim }) });
    if (place) await mend(view.rows.length - 1);
  }
  /** The place that was mended last: its size and its light can still be changed. */
  const newest = (): number => { const top = now().history.undoStack.at(-1); return top ? view.rows.findIndex((row) => row.command === top) : -1; };
  const resize = (by: 1 | -1): void => { const at = newest(), size = (view.rows[at]?.size ?? 0) + by; if (at >= 0 && view.what !== 'thin line' && Math.abs(size) <= MOST) void mend(at, { size }); };

  /** The brush for the same thing, in a size that fits what was found, or else the photo. */
  function byHand(): void {
    const { document, setActiveTool, updateToolOptions } = now(), { what, rows } = view, count = mended(), heals = what === 'stain' || what === 'thin line';
    if (!document) return;
    const sizes = (what === 'thin line' ? [] : rows).map(({ place }) => { const xs = place.outline.map((p) => p.x), ys = place.outline.map((p) => p.y), w = Math.max(...xs) - Math.min(...xs); return what === 'missing shadow' ? w / 3 : Math.min(w, Math.max(...ys) - Math.min(...ys)) * 0.7; }).sort((a, b) => a - b);
    const size = sizes[sizes.length >> 1] ?? Math.min(document.width, document.height) / (what === 'thin line' ? 80 : what === 'stain' ? 16 : 8), brushSize = Math.round(Math.min(what === 'stain' ? 384 : 1000, Math.max(12, size)));
    tell(count);
    end(rows.length ? count ? COPY.fault[what].done(count) : null : COPY.fault[what].none);
    setActiveTool(heals ? 'heal' : what === 'lost color' ? 'brush' : 'dodgeBurn');
    updateToolOptions(heals ? { healAutomatic: true, brushSize, brushOpacity: 100, cloneSourceArmed: false } : what === 'lost color' ? { brushSize } : { dodgeBurnMode: what === 'dark face' ? 'dodge' : 'burn', brushSize });
    globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
  }

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getView: () => view,
    takes: (words: string): boolean => placeNamed(words) !== null && !saysByHand(words) && !hostNow().placeMarked(),
    start(words: string): void {
      end();
      const host = hostNow();
      set({ turn: { id: host.record(words), words } });
      host.say(null); host.clearBox();
      void look();
    },
    /** A number, "smaller" or "done" said in the box while the numbers are there; any other words end them. */
    hears(words: string): boolean {
      if (view.show === 'ended') return false;
      const said = words.trim().toLowerCase(), at = Number(NUMBER.exec(said)?.[1]) - 1;
      if (view.show === 'open' && view.rows[at]) void mend(at);
      else if (view.show === 'open' && /^(?:smaller|larger|bigger)[.!]?$/u.test(said)) resize(said.startsWith('small') ? -1 : 1);
      else { close(); if (!ENDS.test(said)) return false; }
      hostNow().clearBox();
      return true;
    },
    press: (at: number): void => { void mend(at); },
    point: (at: HandPoint): void => { void point(at); },
    resize,
    lightFrom: (lightFrom: HandLightFrom): void => { const at = newest(); if (at >= 0) void mend(at, { lightFrom }); },
    undo: (): void => { if (view.busy === null && newest() >= 0) now().undo(); },
    /** Escape: stops the work that is going on, and otherwise ends the numbers. */
    escape: (): void => { if (view.busy !== null) { next = null; work?.abort(); } else close(); },
    close,
    leave: (): void => { if (view.show !== 'ended') end(); },
    byHand,
    retry: (): void => { void look(); },
  };
}

export type AskNumbersControl = ReturnType<typeof createAskNumbers>;
