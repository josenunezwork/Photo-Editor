import type { HandFault, HandPlan } from '@/lib/hand/contract';
import { drawPlaces } from '@/lib/hand/drawPlaces';
import type { HandLook } from '@/lib/hand/look';
import type { OfferedPlace } from '@/lib/hand/placesStain';
import { isClosed } from '@/lib/hand/pickPlace';
import type { HandReport } from '@/lib/hand/play';
import { rectAround, type HandRect } from '@/lib/hand/shape';
import type { HandAgreement, HandRefusal } from './handAgreement';
import { readHandAnswer, type HandAnswer, type HandAnswerLine, type HandPlanInput, type HandStep } from './handAnswer';
import { handColors } from './handColors';
import { faultIn, withPicked, type HandOffer } from './handOffer';
import { placesOf } from './handPlaces';
import { handRequest, type HandTold } from './handPrompt';

/** One set of strokes, as the model placed it. It is always played on the untouched photo. */
export interface HandTry { readonly input: HandPlanInput; readonly plan: HandPlan; readonly lines: readonly HandAnswerLine[]; /** The strokes as the model sent them, when it picked numbered places. */ readonly said?: readonly unknown[] }

/** What the loop borrows: pictures of the photo, the draft on it, and the agreement of this press. */
export interface HandWishPorts {
  readonly photo: { readonly width: number; readonly height: number };
  /** A close-up, or the whole photo without a box; with `strokes` it shows the draft that is on the photo. */
  readonly look: (box: HandRect | null, strokes: boolean, signal: AbortSignal) => Promise<HandLook | null>;
  /** The pictures as they travel, small enough together for one request. */
  readonly pictures: (looks: readonly HandLook[]) => Promise<readonly string[] | null>;
  /** Looks through the picture of the whole photo, on the device, for what the wish names; null when it could not. */
  readonly offer?: (what: HandFault, whole: HandLook, signal: AbortSignal) => Promise<readonly OfferedPlace[] | null>;
  /** Plays strokes and shows them as the draft in place of those before. */
  readonly play: (strokes: HandTry, signal: AbortSignal) => Promise<{ readonly wrong: string } | { readonly reports: readonly HandReport[]; readonly shown: boolean }>;
  /** Remembers the strokes that are on the photo now; the answer puts them back in place of any others. */
  readonly aside: () => (() => Promise<unknown>) | null;
  readonly agreement: Pick<HandAgreement, 'model' | 'ask' | 'left' | 'canTry' | 'startTry'>;
}

/** The draft that is on the photo, and how much of each stroke the person left on it. */
export interface HandDraft { readonly strokes: HandTry; readonly reports: readonly HandReport[]; readonly strengths: readonly number[]; readonly wish: string }

export type HandWishEnd = { readonly code: 'done' } | { readonly code: 'ended'; readonly why: HandRefusal | 'unfit' | 'useless' | 'not-shown' };
export type HandStage = 'looking' | 'placing' | 'checking';

interface Seat { readonly shows: string; readonly look: HandLook; /** The same with numbered places drawn in, for the model's eyes only: nothing is measured in it. */ readonly drawn?: HandLook }
type Reply = { readonly answer: HandAnswer } | { readonly wrong: string } | { readonly refused: HandRefusal };

/**
 * One wish, from the press to the last look, in at most four requests: place the strokes (looking closer first if the
 * model asks for it), see what they did, mend them once, and let the model say which try is better. The first try is on
 * the photo as soon as it is placed, and whatever fails after that leaves it there.
 */
export async function runHandWish({ wish, change = null, ports, signal, onStage, onTry }: {
  readonly wish: string;
  /** The draft that the person wants changed: the new strokes start from its. */
  readonly change?: HandDraft | null;
  readonly ports: HandWishPorts;
  readonly signal: AbortSignal;
  readonly onStage: (stage: HandStage) => void;
  /** New strokes are on the photo. */
  readonly onTry: (strokes: HandTry, reports: readonly HandReport[]) => void;
}): Promise<HandWishEnd> {
  const { photo, agreement } = ports, done: HandWishEnd = { code: 'done' };
  const ended = (why: Extract<HandWishEnd, { code: 'ended' }>['why']): HandWishEnd => ({ code: 'ended', why: signal.aborted ? 'cancelled' : why });

  const seat = async (shows: string, box: HandRect | null, strokes: boolean): Promise<Seat | null> => { const look = await ports.look(box, strokes, signal); return look && { shows, look }; };
  const seats = async (list: readonly (readonly [shows: string, box: HandRect | null, strokes: boolean])[]): Promise<readonly Seat[] | null> => {
    const out: Seat[] = [];
    for (const [shows, box, strokes] of list) { const one = signal.aborted ? null : await seat(shows, box, strokes); if (!one) return null; out.push(one); }
    return out;
  };
  let offer: HandOffer | null = null;
  const ask = async (step: HandStep, purpose: 'proposal' | 'revision' | 'review', shown: readonly Seat[], more: { readonly last?: { readonly input: HandPlanInput; readonly said?: readonly unknown[]; readonly told: readonly HandTold[] }; readonly refused?: string } = {}): Promise<Reply> => {
    const urls = await ports.pictures(shown.map((one) => one.drawn ?? one.look));
    if (!urls) return { refused: 'invalid-request' };
    const pictures = shown.map((one, i) => ({ shows: one.shows, seen: one.look.seen, url: urls[i]! }));
    const turn = await agreement.ask(purpose, handRequest(agreement.model, { step, wish, photo, pictures, offer, ...(change ? { asked: change.wish } : {}), ...more }), signal);
    if ('refused' in turn) return turn;
    const picked = withPicked(turn.answer, offer, photo);
    if ('wrong' in picked) return picked;
    const read = readHandAnswer(picked.raw, step, { photo, shown: pictures.map((picture) => picture.seen), looks: shown.map((one) => one.look), wish });
    return picked.raw !== turn.answer && 'answer' in read && read.answer.action === 'strokes' ? { answer: { ...read.answer, said: (turn.answer as { readonly strokes: readonly unknown[] }).strokes } } : read;
  };
  /** Each place of these strokes, before and after them, and what the app measured there. */
  const compare = async ({ input, plan, said }: HandTry, reports: readonly HandReport[], strengths?: readonly number[]) => {
    const places = placesOf([{ plan, reports }], photo);
    const shown = await seats(places.flatMap((box, i) => [[`place ${i + 1} before your strokes`, box, false], [`place ${i + 1} after your strokes`, box, true]] as const));
    if (!shown) return null;
    const told = reports.map((report, n): HandTold => {
      const rect = rectAround(report.path, plan.strokes[n]!.size, photo), at = rect ? places.findIndex((p) => rect.x < p.x + p.w && rect.x + rect.w > p.x && rect.y < p.y + p.h && rect.y + rect.h > p.y) : -1;
      return { say: report.say, numbers: report.numbers, check: report.check, place: rect && at >= 0 ? handColors(shown[at * 2]!.look, shown[at * 2 + 1]!.look, rect) : null, strength: strengths?.[n] ?? 1 };
    });
    return { shown, last: { input, said, told } };
  };
  /** Plays strokes in place of those on the photo. When nothing of them shows, those before are back. */
  const play = async (strokes: HandTry): Promise<{ readonly reports: readonly HandReport[] } | { readonly why: 'not-shown' } | { readonly refused: string }> => {
    const back = ports.aside(), played = await ports.play(strokes, signal);
    if ('wrong' in played) return { why: 'not-shown' };
    if (played.shown) return played;
    await back?.();
    return played.reports.some((report) => report.done) ? { why: 'not-shown' }
      : { refused: `The photo did not change. ${played.reports.map((report, i) => `Stroke ${i + 1}: ${report.say}`).join(' ')}` };
  };

  // Placing: the whole photo first, or, for a change, the photo and what is on it now.
  onStage('looking');
  const plain = await seat('the whole photo', null, false), what = faultIn(wish), found = plain && what && await ports.offer?.(what, plain.look, signal);
  if (what && found?.length) offer = { what, places: found };
  const whole = plain && offer ? { ...plain, shows: 'the whole photo, with numbered places drawn in', drawn: drawPlaces(plain.look, offer.places, isClosed(offer.what)) } : plain, now = whole && change ? await compare(change.strokes, change.reports, change.strengths) : null;
  if (!whole || (change && !now)) return ended('stale-request');
  let shown: readonly Seat[] = now ? [whole, ...now.shown.filter((_, i) => i % 2 === 1)] : [whole], step: HandStep = 'look', refused: string | undefined, first: HandTry | null = null, reports: readonly HandReport[] = [];
  while (!first) {
    if (!agreement.canTry(false)) return ended(agreement.left() ? 'allowance-exhausted' : 'useless');
    const reply = await ask(step, 'proposal', shown, { last: now?.last, refused });
    if ('refused' in reply) return ended(reply.refused);
    step = 'place'; refused = undefined;
    if ('wrong' in reply) { refused = reply.wrong; continue; }
    if (reply.answer.action === 'places') {
      const closer = await seats(reply.answer.places.map((box, i) => [`close-up ${i + 1}`, box, false] as const));
      if (!closer) return ended('stale-request');
      shown = [whole, ...closer];
      continue;
    }
    if (reply.answer.action !== 'strokes') return ended('unfit');
    onStage('placing');
    if (!agreement.startTry(false)) return ended('allowance-exhausted');
    const played = await play(reply.answer);
    if (signal.aborted || 'why' in played) return ended('not-shown');
    if ('refused' in played) refused = played.refused; else { first = reply.answer; reports = played.reports; }
  }
  onTry(first, reports);

  // Looking at it and mending it once. From here on a draft is there, and no failure takes it away.
  if (!agreement.canTry(true)) return done;
  onStage('checking');
  const seen = await compare(first, reports), reply = seen && await ask('mend', 'revision', seen.shown, { last: seen.last });
  if (!reply || !('answer' in reply) || reply.answer.action !== 'strokes' || signal.aborted) return done;
  const second = reply.answer, places = placesOf([{ plan: first.plan, reports }, { plan: second.plan }], photo), before = await seats(places.map((box, i) => [`place ${i + 1} after your first try`, box, true] as const));
  if (!before || !agreement.startTry(true)) return done;
  const back = ports.aside(), mended = await play(second);
  if (!('reports' in mended)) return done;
  // Stopped while it was being placed: what the person took over is the first try.
  if (signal.aborted) { await back?.(); return done; }
  onTry(second, mended.reports);

  // The better try stays, not the last one.
  const share = (all: readonly HandReport[]) => all.filter((report) => report.done).length / all.length;
  let better: 'first' | 'second' = share(mended.reports) < share(reports) ? 'first' : 'second';
  if (better === 'second' && agreement.left()) {
    const after = await seats(places.map((box, i) => [`place ${i + 1} after your second try`, box, true] as const));
    const verdict = after && await ask('choose', 'review', places.flatMap((_, i) => [before[i]!, after[i]!]));
    if (verdict && 'answer' in verdict && verdict.answer.action === 'first') better = 'first';
  }
  if (better === 'first' && back && !signal.aborted) { await back(); onTry(first, reports); }
  return done;
}
