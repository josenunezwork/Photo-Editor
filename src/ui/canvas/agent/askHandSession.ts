import { openHandAgreement } from '@/lib/automation/agent/creativePartner/hand/handAgreement';
import { handRows, handStrokeName, type HandRow } from '@/lib/automation/agent/creativePartner/hand/handRows';
import { runHandWish, type HandDraft, type HandStage, type HandTry, type HandWishEnd } from '@/lib/automation/agent/creativePartner/hand/handWish';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { HandLook } from '@/lib/hand/look';
import type { HandRect } from '@/lib/hand/shape';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { openHandCanvas, type HandCanvasCopy, type HandCanvasDraft } from '@/ui/canvas/hand/handCanvas';
import { handCanvasPort } from '@/ui/canvas/hand/handCanvasPort';
import { handCanvasPorts } from '@/ui/canvas/hand/handCanvasPorts';

/** The strokes on the photo: the card's lines, how much of each stroke shows (0 to 1), and the part of the photo each one changed. */
export interface AskHandStrokes {
  readonly rows: readonly HandRow[];
  readonly shares: readonly number[];
  readonly places: readonly (HandRect | null)[];
  /** The strokes before the last change can come back. */
  readonly earlier: boolean;
  /** These are the strokes from before a change that was taken back. */
  readonly back: boolean;
  /** What the person asked for so far: it goes along with every further press. */
  readonly wish: string;
  /** Light was evened out, which can leave a trace. */
  readonly evened: boolean;
}
export type AskHandEnd = Extract<HandWishEnd, { code: 'ended' }>['why'];

export interface AskHandEvents {
  /** What is under way for the wish; null once nothing is. */
  readonly onStage: (stage: HandStage | null) => void;
  /** New strokes are on the photo. */
  readonly onStrokes: (strokes: AskHandStrokes) => void;
  /** The wish ended without new strokes. */
  readonly onEnded: (why: AskHandEnd) => void;
  /** The photo changed, or another draft took the place: the strokes are off the photo, and wait in case that is undone. */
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
interface Held { readonly draft: HandDraft; readonly rows: readonly HandRow[]; readonly canvas: HandCanvasDraft }
/** The strokes of a photo that is not in front, in memory only: those on it, and those that Undo or Bring Back would show again. */
export interface AskHandParked { readonly photo: Document; readonly on: Held | null; readonly earlier: Held | null }

/**
 * The open photo while Ask works on it by hand: from the first press of Send until Keep, Discard, or the photo is another
 * one. Every wish and every change is one press with an agreement of its own; nothing is written before Keep.
 */
export function openAskHand(provider: CreativePartnerProviderV1, copy: Omit<HandCanvasCopy, 'name' | 'strokeName'> & { readonly name: (rows: readonly HandRow[]) => string }, events: AskHandEvents, parked: AskHandParked | null = null) {
  const port = handCanvasPort(), opened = useEditorStore.getState().document;
  if (!port || !opened || (parked && parked.photo !== opened)) return null;
  const photo = opened;
  /** What is on the photo; and what stood there before the last change, or before Discard. */
  let on: Held | null = parked?.on ?? null, earlier: Held | null = parked?.earlier ?? null, open = true;
  let task: AbortController | null = null, running: Promise<void> = Promise.resolve(), drawing: Promise<unknown> = Promise.resolve(), wanted: readonly number[] | null = null;

  /** The strokes wait, off the canvas. */
  const away = (tell: (parked: AskHandParked) => void): void => { if (open) { const waiting = { photo, on, earlier }; close(); tell(waiting); } };
  const park = (): void => away(events.onParked);
  const lose = (): void => away(useEditorStore.getState().document?.id === photo.id ? events.onLost : events.onParked);
  /** The lines that show: one that is switched off is not kept, so nothing is named after it. */
  const shown = (): readonly HandRow[] => { const { rows, draft } = on ?? {}; return rows?.filter((row) => row.strokes.some((n) => draft?.strengths[n] !== 0)) ?? []; };
  /** The try that is played or shown again: its lines name the layers of its strokes. */
  let named: Pick<HandTry, 'plan' | 'lines'> = { plan: { strokes: [] }, lines: [] };
  const drawn = openHandCanvas(port, { ...copy, strokeName: (_, index) => handStrokeName(named, index), get name() { return copy.name(shown()); } }, handCanvasPorts, () => lose());
  if (!drawn) return null;
  const canvas = drawn;
  const samePhoto = () => open && useEditorStore.getState().document === photo;
  const unsubscribe = useEditorStore.subscribe((state) => { if (state.document !== photo) lose(); });
  function close(): void { open = false; unsubscribe(); task?.abort(); task = null; on = null; earlier = null; drawn?.release(); }

  /** One showing after the other; strengths that come while one is being drawn are taken together. */
  const draw = <T>(show: () => Promise<T>): Promise<T> => { const next = drawing.then(show, show); drawing = next.catch(() => undefined); return next; };
  const strengths = (shares: readonly number[]): Promise<unknown> => {
    if (on) on = { ...on, draft: { ...on.draft, strengths: shares } };
    const waiting = wanted !== null;
    wanted = shares;
    return waiting ? drawing : draw(async () => { const next = wanted; wanted = null; if (next && open) await canvas.strengths(next); });
  };
  const show = (what: Held): Promise<boolean> => draw(() => { named = what.draft.strokes; return canvas.restore({ ...what.canvas, strengths: what.draft.strengths }); });
  /** A stroke that a change left as it was keeps the strength that the person gave it. */
  const carried = (next: HandTry): number[] => {
    const old = on?.draft.strokes.input.strokes.map((stroke) => JSON.stringify(stroke)) ?? [];
    return next.input.strokes.map((stroke) => { const at = old.indexOf(JSON.stringify(stroke)); return at < 0 ? 1 : on!.draft.strengths[at] ?? 1; });
  };
  const arrived = (next: Held, back = false): void => {
    const { strokes, reports, strengths: shares, wish } = next.draft;
    on = next;
    events.onStrokes({ rows: next.rows, shares, places: canvas.places(), earlier: earlier !== null, back, wish, evened: strokes.plan.strokes.some((stroke, n) => stroke.even && reports[n]?.done === true) });
  };

  async function work(controller: AbortController, words: string | null): Promise<void> {
    const start = on, wish = words ?? start?.draft.wish ?? '', asked = start && words !== null ? `${start.draft.wish}; ${words}` : wish;
    const agreement = openHandAgreement({ provider, samePhoto });
    let end: HandWishEnd = { code: 'ended', why: 'useless' };
    try {
      end = await runHandWish({
        wish, change: start?.draft, signal: controller.signal, onStage: (stage) => { if (task === controller) events.onStage(stage); },
        onTry: (strokes, reports) => {
          const pixels = samePhoto() ? canvas.capture() : null;
          if (!pixels) return;
          const shares = carried(strokes);
          earlier = start;
          arrived({ draft: { strokes, reports, strengths: shares, wish: asked }, rows: handRows(strokes, reports), canvas: pixels });
          if (shares.some((share) => share !== 1)) void strengths(shares);
        },
        ports: {
          photo, agreement, pictures: handPictures,
          look: (box, strokes, signal) => canvas.look(box ?? undefined, signal, strokes),
          play: (strokes, signal) => { named = strokes; return canvas.play(strokes.input, signal); },
          aside: () => {
            const was = on;
            // The person may have moved a slider since: their strengths come back with the strokes.
            return was && (() => show(on?.draft.strokes === was.draft.strokes ? on : was));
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
    async run(words: string | null): Promise<void> {
      if (!samePhoto()) { lose(); return; }
      task?.abort();
      const controller = new AbortController();
      task = controller;
      await running;
      if (task !== controller) return;
      // Discarded strokes can come back only until the next wish.
      if (!on) earlier = null;
      running = work(controller, words);
      await running;
    },
    /** Ends what is under way. Strokes that are on the photo stay. */
    stop(): void { task?.abort(); },
    strengths,
    /** What `undo` brings back from now on: the strokes as they are. */
    mark(): void { earlier = on; },
    /** Takes the strokes off the photo; `undo` brings them back. */
    discard(): void {
      task?.abort();
      earlier = on;
      on = null;
      canvas.release();
    },
    /** Brings back the strokes from before the last change, or the discarded ones. */
    async undo(): Promise<void> {
      const back = earlier;
      task?.abort();
      await running;
      if (!back || !samePhoto() || !(await show(back)) || !open) return;
      earlier = null;
      arrived(back, true);
    },
    /** This photo is in front again: its strokes as they were. */
    async back(): Promise<void> {
      if (on && !(await show(on))) lose();
    },
    /** The photo without the strokes for a moment, or with them again. */
    before: (without: boolean): Promise<unknown> => draw(() => canvas.before(without)),
    /** The photo and the strokes on it, as they would travel. */
    async picture(signal: AbortSignal): Promise<string | null> { const look = await canvas.look(undefined, signal, true); return look && (await handPictures([look]))?.[0] || null; },
    /** Writes the strokes as one step in History. */
    async keep(): Promise<Command | null> {
      task?.abort();
      await running;
      await drawing;
      if (!samePhoto()) { lose(); return null; }
      // The step changes the photo, and that must not read as somebody else's change.
      open = false;
      const command = canvas.keep();
      open = true;
      if (command) close(); else if (!samePhoto() || !on || !(await show(on))) lose();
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
