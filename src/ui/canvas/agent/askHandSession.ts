import { openHandAgreement } from '@/lib/automation/agent/creativePartner/hand/handAgreement';
import { handRows, handStrokeName, type HandRow } from '@/lib/automation/agent/creativePartner/hand/handRows';
import { runHandWish, type HandDraft, type HandStage, type HandTry, type HandWishEnd } from '@/lib/automation/agent/creativePartner/hand/handWish';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { HandLook } from '@/lib/hand/look';
import type { HandRect } from '@/lib/hand/shape';
import type { TransientDocumentPreviewClearReason } from '@/lib/shell/transientDocumentPreview';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { openHandCanvas, type HandCanvasCopy, type HandCanvasDraft } from '@/ui/canvas/hand/handCanvas';
import { handCanvasPort } from '@/ui/canvas/hand/handCanvasPort';
import { handCanvasPorts, offerHandPlaces } from '@/ui/canvas/hand/handCanvasPorts';

/** The strokes on the photo: the card's lines, how much of each stroke shows (0 to 1), and the part of the photo each one changed. */
export interface AskHandStrokes {
  readonly rows: readonly HandRow[];
  readonly shares: readonly number[];
  readonly places: readonly (HandRect | null)[];
  /** Stable identity of this stroke state, so Undo and Redo recognize an earlier state. */
  readonly mark: object;
  /** The strokes before the last change can come back. */
  readonly earlier: boolean;
  /** How these strokes reached the photo: a new try, the same ones filled anew with the fill model, Undo stepping back, or Redo / Bring Back. */
  readonly origin: 'new' | 'filled' | 'back' | 'redo';
  /** What the person asked for so far: it goes along with every further press. */
  readonly wish: string;
  /** Light was evened out, which can leave a trace. */
  readonly evened: boolean;
  /** A large heal ran without the on-device fill model, which is not on this device yet. */
  readonly fillModelMissing: boolean;
}
export type AskHandEnd = Extract<HandWishEnd, { code: 'ended' }>['why'];

export interface AskHandEvents {
  /** What is under way for the wish; null once nothing is. */
  readonly onStage: (stage: HandStage | null) => void;
  /** New strokes are on the photo. */
  readonly onStrokes: (strokes: AskHandStrokes) => void;
  /** The wish ended without new strokes. */
  readonly onEnded: (why: AskHandEnd) => void;
  /** Another preview took the canvas while the photo itself did not change: strokes wait as after Discard. */
  readonly onReplaced: () => void;
  /** The photo changed: the strokes are off the photo, and wait in case that is undone. */
  readonly onLost: (parked: AskHandParked) => void;
  /** Another photo came to the front: what waits for this one to return. */
  readonly onParked: (parked: AskHandParked) => void;
}

/** Room for the words of a request beside its pictures. */
const WORDS_BYTES = 100_000;
const QUALITIES = [0.9, 0.8, 0.68, 0.55] as const;

async function jpeg({ pixels, seen: { size: [width, height] } }: HandLook, most: number): Promise<string | null> {
  const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d', { alpha: false });
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  for (const quality of QUALITIES) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    if (blob.type !== 'image/jpeg' || blob.size > most) continue;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }
  return null;
}

/** Pictures as they travel: JPEG, each within Ask's limit for one picture and all together within its limit for a request. */
async function handPictures(looks: readonly HandLook[]): Promise<readonly string[] | null> {
  const most = Math.min(LIMITS.imageBytes, Math.floor(((LIMITS.requestBytes - WORDS_BYTES) * 0.75) / Math.max(1, looks.length)));
  const urls = await Promise.all(looks.map((look) => jpeg(look, most).catch(() => null)));
  return urls.every((url): url is string => url !== null) ? urls : null;
}

/** Strokes with their lines, and with their pixels, so that they can be shown again. */
interface Held { readonly id: object; readonly draft: HandDraft; readonly rows: readonly HandRow[]; readonly canvas: HandCanvasDraft; readonly fillModelMissing: boolean }
/** Strokes taken back by Undo, waiting for Redo until something new is done. */
interface TakenStep { readonly token: object; readonly held: Held; readonly wasOn: Held | null }
/** The strokes of a photo that is not in front, in memory only: those on it, and those that Undo or Bring Back would show again. */
export interface AskHandParked { readonly photo: Document; readonly on: Held | null; readonly earlier: Held | null }

/**
 * The open photo while Ask works on it by hand: from the first press of Send until Keep, Discard, or the photo is another
 * one. Every wish and every change is one press with an agreement of its own; nothing is written before Keep.
 */
export function openAskHand(copy: Omit<HandCanvasCopy, 'name' | 'strokeName'> & { readonly name: (rows: readonly HandRow[]) => string }, events: AskHandEvents, parked: AskHandParked | null = null) {
  const port = handCanvasPort(), opened = useEditorStore.getState().document;
  if (!port || !opened || (parked && parked.photo !== opened)) return null;
  const photo = opened;
  /** What is on the photo; what stood there before the last change or before Discard; and what Undo took back for Redo. */
  let on: Held | null = parked?.on ?? null, earlier: Held | null = parked?.earlier ?? null, taken: TakenStep[] = [], open = true, showing = 0;
  let task: AbortController | null = null, fillTask: AbortController | null = null, running: Promise<void> = Promise.resolve(), pending: Promise<unknown> = Promise.resolve(), drawing: Promise<unknown> = Promise.resolve(), wanted: readonly number[] | null = null;

  /** The strokes wait, off the canvas. */
  const away = (tell: (parked: AskHandParked) => void): void => { if (open) { const waiting = { photo, on, earlier }; close(); tell(waiting); } };
  const park = (): void => away(events.onParked);
  const stopFill = (): void => { fillTask?.abort(); fillTask = null; };
  const lose = (reason?: TransientDocumentPreviewClearReason): void => {
    if (reason === 'replaced' && open && useEditorStore.getState().document === photo) {
      if (!on) return;
      showing += 1;
      task?.abort();
      stopFill();
      taken = [];
      earlier = on;
      on = null;
      events.onReplaced();
      return;
    }
    away(useEditorStore.getState().document?.id === photo.id ? events.onLost : events.onParked);
  };
  /** The lines that show: one that is switched off is not kept, so nothing is named after it. */
  const shown = (): readonly HandRow[] => { const { rows, draft } = on ?? {}; return rows?.filter((row) => row.strokes.some((n) => draft?.strengths[n] !== 0)) ?? []; };
  /** The try that is played or shown again: its lines name the layers of its strokes. */
  let named: Pick<HandTry, 'plan' | 'lines'> = { plan: { strokes: [] }, lines: [] };
  const drawn = openHandCanvas(port, { ...copy, strokeName: (_, index) => handStrokeName(named, index), get name() { return copy.name(shown()); } }, handCanvasPorts, (reason) => lose(reason));
  if (!drawn) return null;
  const canvas = drawn;
  const samePhoto = () => open && useEditorStore.getState().document === photo;
  const unsubscribe = useEditorStore.subscribe((state) => { if (state.document !== photo) lose(); });
  function close(): void { open = false; showing += 1; unsubscribe(); task?.abort(); task = null; stopFill(); on = null; earlier = null; taken = []; drawn?.release(); }

  /** One showing after the other; strengths that come while one is being drawn are taken together. */
  const draw = <T>(act: () => Promise<T>): Promise<T> => { const next = drawing.then(act, act); drawing = next.catch(() => undefined); return next; };
  const strengths = (shares: readonly number[]): Promise<unknown> => {
    taken = [];
    if (on) on = { ...on, draft: { ...on.draft, strengths: shares } };
    const at = showing, waiting = wanted !== null;
    wanted = shares;
    return waiting ? drawing : draw(async () => { const next = wanted; wanted = null; if (next && open && showing === at && samePhoto()) await canvas.strengths(next); });
  };
  const show = (what: Held, at = showing): Promise<boolean> => draw(async () => {
    if (!open || showing !== at || !samePhoto()) return false;
    named = what.draft.strokes;
    const ok = await canvas.restore({ ...what.canvas, strengths: what.draft.strengths });
    if (!open || showing !== at || !samePhoto()) {
      if (ok && open && !on) canvas.release();
      return false;
    }
    return ok;
  });
  /** Shows strokes once any aborted run has wound down, unless overtaken first. */
  const present = (what: Held, at: number): Promise<boolean> => {
    const next = running.then(() => (open && showing === at && samePhoto() ? show(what, at) : false));
    pending = next.catch(() => undefined);
    return next;
  };
  /** A stroke that a change left as it was keeps the strength that the person gave it. */
  const carried = (next: HandTry): number[] => {
    const old = on?.draft.strokes.input.strokes.map((stroke) => JSON.stringify(stroke)) ?? [];
    return next.input.strokes.map((stroke) => { const at = old.indexOf(JSON.stringify(stroke)); return at < 0 ? 1 : on!.draft.strengths[at] ?? 1; });
  };
  const arrived = (next: Held, origin: AskHandStrokes['origin'] = 'new'): void => {
    const { strokes, reports, strengths: shares, wish } = next.draft;
    on = next;
    events.onStrokes({
      rows: next.rows, shares, places: next.canvas.works.map(({ patch }) => patch?.rect ?? null), mark: next.id,
      earlier: earlier !== null, origin, wish, evened: strokes.plan.strokes.some((stroke, n) => stroke.even && reports[n]?.done === true),
      fillModelMissing: next.fillModelMissing,
    });
  };

  async function work(controller: AbortController, words: string | null, provider: CreativePartnerProviderV1, runEpoch: number): Promise<void> {
    const start = on, wish = words ?? start?.draft.wish ?? '', asked = start && words !== null ? `${start.draft.wish}; ${words}` : wish;
    const agreement = openHandAgreement({ provider, samePhoto }), missingByTry = new WeakMap<HandTry, boolean>();
    let end: HandWishEnd = { code: 'ended', why: 'useless' };
    try {
      end = await runHandWish({
        wish, change: start?.draft, signal: controller.signal, onStage: (stage) => { if (task === controller && !controller.signal.aborted) events.onStage(stage); },
        onTry: (strokes, reports) => {
          if (!open || showing !== runEpoch || controller.signal.aborted || !samePhoto()) return;
          const pixels = canvas.capture();
          if (!pixels) return;
          const shares = carried(strokes);
          earlier = start;
          arrived({ id: {}, draft: { strokes, reports, strengths: shares, wish: asked }, rows: handRows(strokes, reports), canvas: pixels, fillModelMissing: missingByTry.get(strokes) ?? false }, 'new');
          if (shares.some((share) => share !== 1)) void strengths(shares);
        },
        ports: {
          photo, agreement, pictures: handPictures, offer: offerHandPlaces,
          look: (box, strokes, signal) => canvas.look(box ?? undefined, signal, strokes),
          play: (strokes, signal) => draw(async () => {
            if (!open || showing !== runEpoch || signal.aborted || !samePhoto()) return { wrong: 'stopped' };
            named = strokes;
            const played = await canvas.play(strokes.input, signal);
            if (!open || showing !== runEpoch || !samePhoto()) {
              if (open && !on) canvas.release();
              return { wrong: 'stopped' };
            }
            if (signal.aborted && !on) { canvas.release(); return { wrong: 'stopped' }; }
            if (!('wrong' in played) && played.shown) missingByTry.set(strokes, played.fillModelMissing === true);
            return played;
          }),
          aside: () => {
            const was = on;
            // The person may have moved a slider since: their strengths come back with the strokes.
            return was && (() => show(on?.draft.strokes === was.draft.strokes ? on : was, runEpoch));
          },
        },
      });
    } catch { /* What was on the photo is still there; the sentence for a wish that came to nothing says so. */ } finally { agreement.close(); }
    if (task !== controller) return;
    task = null;
    events.onStage(null);
    if (end.code === 'ended') events.onEnded(end.why);
  }

  return {
    /** One press of Send. With strokes on the photo it is a change of them; without words it is their wish once more. */
    async run(words: string | null, provider: CreativePartnerProviderV1): Promise<void> {
      if (!samePhoto()) { lose(); return; }
      const at = ++showing;
      taken = [];
      task?.abort();
      stopFill();
      const controller = new AbortController();
      task = controller;
      await running;
      if (task !== controller || !open) return;
      if (controller.signal.aborted) { task = null; events.onStage(null); events.onEnded('cancelled'); return; }
      if (showing !== at) { task = null; events.onStage(null); return; }
      // Discarded strokes can come back only until the next wish.
      if (!on) earlier = null;
      running = work(controller, words, provider, at);
      await running;
    },
    /** Ends what is under way. Strokes that are on the photo stay. */
    stop(): boolean { if (!task) return false; task.abort(); return true; },
    strengths,
    /** What `undo` brings back from now on: the strokes as they are. */
    mark(): object | null { taken = []; earlier = on; if (on) on = { ...on, id: {} }; return on?.id ?? null; },
    /** Takes the strokes off the photo; `bringBack` (or Redo when `remember`) brings them back. */
    discard(remember = false): object | null {
      showing += 1;
      task?.abort();
      stopFill();
      const removed = on;
      earlier = removed;
      on = null;
      canvas.release();
      if (!remember) { taken = []; return null; }
      if (!removed) return null;
      const token = {};
      taken.push({ token, held: removed, wasOn: null });
      return token;
    },
    /** Steps back to the strokes from before the last change at once; returns a token for Redo. */
    undo(): object | null {
      const back = earlier, removed = on;
      if (!back || !samePhoto()) return null;
      const at = ++showing;
      task?.abort();
      stopFill();
      const token = {};
      if (removed) taken.push({ token, held: removed, wasOn: back });
      earlier = null;
      arrived(back, 'back');
      void present(back, at);
      return token;
    },
    /** Brings back strokes that were discarded or displaced by another preview. */
    bringBack(): boolean {
      const back = earlier;
      if (on || !back || !samePhoto()) return false;
      const at = ++showing;
      task?.abort();
      stopFill();
      taken = [];
      earlier = null;
      arrived(back, 'redo');
      void present(back, at);
      return true;
    },
    /** Whether strokes taken back by Undo are still waiting for Redo. */
    canRedo(token: object): boolean | 'never' {
      if (!open || !samePhoto()) return 'never';
      const index = taken.findIndex((entry) => entry.token === token);
      if (index < 0) return 'never';
      return index === taken.length - 1;
    },
    /** Puts back the strokes that Undo just took. */
    redo(token: object): boolean {
      if (!open || !samePhoto() || taken.at(-1)?.token !== token) return false;
      const entry = taken.pop()!;
      const at = ++showing;
      task?.abort();
      stopFill();
      earlier = entry.wasOn;
      arrived(entry.held, 'redo');
      void present(entry.held, at);
      return true;
    },
    /** Drops undone strokes once something new is asked for. */
    forgetUndone(): void { taken = []; },
    /** This photo is in front again: its strokes as they were. */
    async back(): Promise<void> {
      const at = showing;
      if (on && !(await show(on, at)) && open && showing === at) lose();
    },
    /** The photo without the strokes for a moment, or with them again. */
    before: (without: boolean): Promise<unknown> => {
      const at = showing;
      return draw(() => (open && showing === at && samePhoto() ? canvas.before(without) : Promise.resolve(false)));
    },
    /** The photo and the strokes on it, as they would travel. */
    async picture(signal: AbortSignal): Promise<string | null> { const look = await canvas.look(undefined, signal, true); return look && (await handPictures([look]))?.[0] || null; },
    /** Downloads the on-device fill model (only after the person clicked Download) and replays the current strokes locally. */
    async downloadFillModel(onProgress: (progress: { readonly loaded: number; readonly total: number }) => void): Promise<'done' | 'offline' | 'failed' | 'cancelled'> {
      const start = on, at = showing;
      if (!start || !open || !samePhoto()) return 'cancelled';
      stopFill();
      const controller = new AbortController();
      fillTask = controller;
      // A slider may move meanwhile: the strokes are still the same ones.
      const goesOn = (): boolean => fillTask === controller && !controller.signal.aborted && samePhoto() && on?.id === start.id && showing === at;
      const client = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient').then((m) => m.promptSegmentationClient()).catch(() => null);
      if (!client || !goesOn()) return 'cancelled';
      const prepared = await client.prepareFill({ signal: controller.signal, onProgress });
      if (!goesOn()) return 'cancelled';
      if (!prepared.ok) {
        fillTask = null;
        if (prepared.reason === 'cancelled') return 'cancelled';
        return prepared.reason === 'offline' ? 'offline' : 'failed';
      }
      const played = await draw(async () => {
        if (!goesOn()) return null;
        named = start.draft.strokes;
        const result = await canvas.play(start.draft.strokes.input, controller.signal);
        if (goesOn() && !('wrong' in result) && result.shown) return result;
        // Cancelled at the last moment, or it came to nothing: the strokes as they were.
        if (open && samePhoto() && on?.id === start.id && showing === at) await canvas.restore({ ...start.canvas, strengths: on.draft.strengths });
        return null;
      });
      const live = on;
      if (!played || !live || !goesOn()) { if (fillTask === controller) fillTask = null; return 'cancelled'; }
      fillTask = null;
      const pixels = canvas.capture();
      if (!pixels) return 'cancelled';
      const shares = live.draft.strengths;
      earlier = live;
      arrived({ id: {}, draft: { ...start.draft, reports: played.reports, strengths: shares }, rows: handRows(start.draft.strokes, played.reports), canvas: pixels, fillModelMissing: false }, 'filled');
      if (shares.some((share) => share !== 1)) void strengths(shares);
      return 'done';
    },
    cancelFillModel: stopFill,
    /** Writes the strokes as one step in History. */
    async keep(): Promise<Command | null> {
      const at = showing;
      task?.abort();
      stopFill();
      await running;
      await pending;
      await drawing;
      if (!samePhoto() || showing !== at || !on) { if (open && showing === at) lose(); return null; }
      if (!canvas.isDisplayed()) {
        const displayed = await draw(() => (open && showing === at && samePhoto() && on ? canvas.strengths(on.draft.strengths) : Promise.resolve(false)))
          || (open && showing === at && samePhoto() && on ? await show(on, at) : false);
        if (!displayed || !samePhoto() || showing !== at) { if (open && !samePhoto()) lose(); return null; }
      }
      // The step changes the photo, and that must not read as somebody else's change.
      open = false;
      const command = canvas.keep();
      open = true;
      if (command) close(); else if (!samePhoto() || !on || !(await show(on, at))) lose();
      return command;
    },
    park, close,
  };
}
export type AskHandSession = NonNullable<ReturnType<typeof openAskHand>>;

/** Tells when the photo is again what it was: whatever changed it has been undone. */
export const whenPhotoIsBack = (photo: Document, tell: () => void): (() => void) =>
  useEditorStore.subscribe((state, before) => { if (state.document === photo && before.document !== photo) tell(); });

/** The open photo as it would travel, for the card before the press. It stays on this device. */
export async function askHandPicture(signal: AbortSignal): Promise<string | null> {
  const port = handCanvasPort(), canvas = port && openHandCanvas(port, { name: '', strokeName: () => '', presentation: { announceShown: '', announceCleared: '', visualLabel: '' } }, handCanvasPorts, () => undefined);
  const look = await canvas?.look(undefined, signal);
  canvas?.release();
  return look && !signal.aborted ? (await handPictures([look]))?.[0] ?? null : null;
}
