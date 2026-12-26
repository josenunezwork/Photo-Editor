import { openHandAgreement } from '@/lib/automation/agent/creativePartner/hand/handAgreement';
import { handRows, type HandRow } from '@/lib/automation/agent/creativePartner/hand/handRows';
import { runHandWish, type HandDraft, type HandStage, type HandTry, type HandWishEnd } from '@/lib/automation/agent/creativePartner/hand/handWish';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { HandLook } from '@/lib/hand/look';
import type { HandRect } from '@/lib/hand/shape';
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
}
export type AskHandEnd = Extract<HandWishEnd, { code: 'ended' }>['why'];

export interface AskHandEvents {
  /** What is under way for the wish; null once nothing is. */
  readonly onStage: (stage: HandStage | null) => void;
  /** New strokes are on the photo. */
  readonly onStrokes: (strokes: AskHandStrokes) => void;
  /** The wish ended without new strokes. */
  readonly onEnded: (why: AskHandEnd) => void;
  /** The photo changed, or another draft took the place: the strokes are gone from the photo. */
  readonly onLost: () => void;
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

interface Kept { readonly draft: HandDraft; readonly rows: readonly HandRow[] }

/**
 * The open photo while Ask works on it by hand: from the first press of Send until Keep, Discard, or the photo is another
 * one. Every wish and every change is one press with an agreement of its own; nothing is written before Keep.
 */
export function openAskHand(provider: CreativePartnerProviderV1, copy: Omit<HandCanvasCopy, 'name'> & { readonly name: (rows: readonly HandRow[]) => string }, events: AskHandEvents) {
  const port = handCanvasPort(), opened = useEditorStore.getState().document;
  if (!port || !opened) return null;
  const photo = opened;
  let on: Kept | null = null, earlier: Kept & { readonly canvas: HandCanvasDraft } | null = null, open = true;
  let task: AbortController | null = null, running: Promise<void> = Promise.resolve(), drawing: Promise<unknown> = Promise.resolve(), wanted: readonly number[] | null = null;

  const lose = (): void => { if (open) { close(); events.onLost(); } };
  const drawn = openHandCanvas(port, { ...copy, get name() { return copy.name(on?.rows ?? []); } }, handCanvasPorts, () => lose());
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
  /** A stroke that a change left as it was keeps the strength that the person gave it. */
  const carried = (next: HandTry): number[] => {
    const old = on?.draft.strokes.input.strokes.map((stroke) => JSON.stringify(stroke)) ?? [];
    return next.input.strokes.map((stroke) => { const at = old.indexOf(JSON.stringify(stroke)); return at < 0 ? 1 : on!.draft.strengths[at] ?? 1; });
  };
  const arrived = (next: Kept): void => {
    on = next;
    if (next.draft.strengths.some((share) => share !== 1)) void strengths(next.draft.strengths);
    events.onStrokes({ rows: next.rows, shares: next.draft.strengths, places: canvas.places(), earlier: earlier !== null });
  };

  async function work(controller: AbortController, words: string | null): Promise<void> {
    const start = on, wish = words ?? start?.draft.wish ?? '', asked = start && words !== null ? `${start.draft.wish}; ${words}` : wish;
    const held = canvas.capture(), before = start && held && { ...start, canvas: held }, agreement = openHandAgreement({ provider, samePhoto });
    let end: HandWishEnd = { code: 'ended', why: 'useless' };
    try {
      end = await runHandWish({
        wish, change: start?.draft, signal: controller.signal, onStage: (stage) => { if (task === controller) events.onStage(stage); },
        onTry: (strokes, reports) => {
          if (!samePhoto()) return;
          earlier = before;
          arrived({ draft: { strokes, reports, strengths: carried(strokes), wish: asked }, rows: handRows(strokes, reports) });
        },
        ports: {
          photo, agreement, pictures: handPictures,
          look: (box, strokes, signal) => canvas.look(box ?? undefined, signal, strokes),
          play: (strokes, signal) => canvas.play(strokes.input, signal),
          aside: () => {
            const now = canvas.capture(), of = on;
            // The person may have moved a slider since: their strengths come back with the strokes.
            return now && (() => draw(async () => { await canvas.restore(now); if (on && on.draft.strokes === of?.draft.strokes) await canvas.strengths(on.draft.strengths); }));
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
      running = work(controller, words);
      await running;
    },
    /** Ends what is under way. Strokes that are on the photo stay. */
    stop(): void { task?.abort(); },
    strengths,
    /** Brings the strokes before the last change back. */
    async undo(): Promise<void> {
      const back = earlier;
      task?.abort();
      await running;
      if (!back || !samePhoto() || !(await draw(() => canvas.restore(back.canvas))) || !open) return;
      earlier = null;
      arrived(back);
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
      const held = canvas.capture();
      open = false;
      const command = canvas.keep();
      open = true;
      if (command) close(); else if (!samePhoto() || !held || !(await draw(() => canvas.restore(held)))) lose();
      return command;
    },
    close,
  };
}
export type AskHandSession = NonNullable<ReturnType<typeof openAskHand>>;

/** The open photo as it would travel, for the card before the press. It stays on this device. */
export async function askHandPicture(signal: AbortSignal): Promise<string | null> {
  const port = handCanvasPort(), canvas = port && openHandCanvas(port, { name: '', strokeName: () => '', presentation: { announceShown: '', announceCleared: '', visualLabel: '' } }, handCanvasPorts, () => undefined);
  const look = await canvas?.look(undefined, signal);
  canvas?.release();
  return look && !signal.aborted ? (await handPictures([look]))?.[0] ?? null : null;
}
