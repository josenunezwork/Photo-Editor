/**
 * One sentence for a whole set. The device looks at every photo, one question sorts them by sheets, the program is written once
 * from the three that differ most and runs on each photo by itself. Code measures the set, eyes look at every result once.
 * What falls out gets one more try with a small change of its own; what is still wrong is left alone and named.
 */
import { printOf } from '@/lib/automation/askChain/picture';
import { programIn } from '@/lib/automation/program/programTask';
import { countNoun } from '@/lib/shell/copyFormat';

import { BY_GROUND, PLAIN_DOUBT } from './byGround';
import { MOST_LARGER, wrapped } from './kit';
import { howEven, isOddSize, standsOut, usualOf, type Evenness, type Trait } from './measure';
import { MADE_BY } from './madeBy';
import { partsInOrder, places, type SideBySide } from './sideBySide';
import { looksSheet, onStrong, photosSheet } from './sheets';
import { threeThatDiffer } from './three';
import { PhotoGone, Unanswered, type Box, type Own, type PhotoFacts, type Pixels, type RunOne, type SetAsk, type SetEvent, type SetFacts, type SetJob, type SetPorts, type SetRow, type Sorted } from './types';
import { BY_GROUND_WORDS, CUT_UNSEEN_WORDS, LOOK_PAGE, MOST_LOST_WORDS, NOBODY_LOOKED, NOT_A_PRODUCT, OWN_PAGE, ownIn, seenIn, SET_PAGE, setAbout, SORT_PAGE, sortedIn, VERY_SOFT_WORDS, whyNot, type Seen } from './words';

/** Programs a set may cost before one runs on the three. */
const PROGRAMS = 3;
const ON_SORT = 12, ON_LOOK = 3, OWN_EDGE = 640;
/** Where nobody says how much this computer does at once. */
const AT_ONCE: Pick<SideBySide, 'cuts' | 'asks'> = { cuts: 2, asks: 4 };
/** Traits that follow from the shape of a product and are no mistake: a pen is never as large as a jug. */
const BY_SHAPE: ReadonlySet<Trait> = new Set(['size', 'foot', 'shadow', 'side', 'tint']);

export class SetError extends Error { constructor(/** `limit`: nothing more may be asked for this set; `runSet` ends with what it has as soon as it has a program. */ readonly code: 'cancelled' | 'limit' | 'none-fit' | 'no-program' | 'too-busy', message: string, options?: ErrorOptions) { super(message, options); this.name = 'SetError'; } }
export interface SetEnd { readonly program: string; readonly three: readonly string[]; readonly rows: readonly SetRow[]; readonly before: Evenness; readonly after: Evenness; /** One sentence for the person. */ readonly say: string }

const isLimit = (error: unknown): boolean => error instanceof SetError && error.code === 'limit';
async function each<T, R>(all: readonly T[], most: number, work: (one: T, at: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(all.length);
  let next = 0;
  // One that fails ends them all: nobody hears of what the others would still ask and pay.
  await Promise.all(Array.from({ length: Math.min(most, all.length) }, async () => { for (;;) { const at = next; next += 1; if (at >= all.length) return; try { out[at] = await work(all[at]!, at); } catch (error) { next = all.length; throw error; } } }));
  return out;
}
const inParts = <T>(all: readonly T[], most: number): T[][] => Array.from({ length: Math.ceil(all.length / most) }, (_, n) => all.slice(n * most, (n + 1) * most));
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

const isUncut = (not: PhotoFacts['not']): not is NonNullable<PhotoFacts['not']> => not !== null && not !== 'text';
/** Nothing is known of it. */
const isOut = (not: PhotoFacts['not']): not is 'unread' | 'busy' => not === 'unread' || not === 'busy';
/** The rest of an own change is for the program, and the cut stays. */
const isCutAnew = ({ box, even, solid }: Own): boolean => Boolean(box ?? even ?? solid);
/** The device's own cut is whole and lies where the box is. */
function isFoundAt({ facts, height, not, width }: PhotoFacts, box: Box): boolean {
  if (!facts || (not !== null && not !== 'text')) return false;
  const one = { left: facts.box.left * width, top: facts.box.top * height, right: facts.box.right * width, bottom: facts.box.bottom * height }, size = (b: Box): number => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
  const both = size({ left: Math.max(one.left, box.left), top: Math.max(one.top, box.top), right: Math.min(one.right, box.right), bottom: Math.min(one.bottom, box.bottom) });
  return both > (size(one) + size(box) - both) * 0.75;
}

/** A place that is read off a small picture is a few pixels off. A side of the box that would cut so little into what the device found goes out past it, by the same share of the longer side. */
const READ_OFF = 0.01;
export function withEdges(own: Own, { facts, height, width }: Pick<PhotoFacts, 'facts' | 'height' | 'width'>): Own {
  const { box } = own, off = Math.max(width, height) * READ_OFF;
  if (!box || !facts) return own;
  const out = (side: number, found: number, way: 1 | -1, most: number): number => { const inside = (found - side) * way; return inside > 0 && inside < off ? Math.min(most, Math.max(0, Math.round(found + way * off))) : side; };
  return { ...own, box: { left: out(box.left, facts.box.left * width, -1, width), top: out(box.top, facts.box.top * height, -1, height), right: out(box.right, facts.box.right * width, 1, width), bottom: out(box.bottom, facts.box.bottom * height, 1, height) } };
}

/** The first thing that went wrong ends all that is under way: nothing more is asked or paid. */
interface UnderWay { broke: { readonly by: unknown } | null }
export async function runSet(job: SetJob, page: string, ports: SetPorts, signal: AbortSignal, tell: (event: SetEvent) => void = () => undefined): Promise<SetEnd> {
  const all: UnderWay = { broke: null };
  // Whatever ends it, nothing that still waits for its turn is asked and paid for.
  try { return await setOf(job, page, ports, signal, tell, all); } finally { all.broke ??= { by: new SetError('cancelled', 'Stopped.') }; }
}
async function setOf({ files, lists, words }: SetJob, page: string, ports: SetPorts, signal: AbortSignal, tell: (event: SetEvent) => void, all: UnderWay): Promise<SetEnd> {
  const goesOn = (): void => { if (all.broke) throw all.broke.by; if (signal.aborted) throw new SetError('cancelled', 'Stopped.'); };
  const { asks, cuts: cutsAtOnce } = ports.atOnce ?? AT_ONCE, inTurn = places(asks), lookTurn = places(asks);
  const orAllEnd = async <T>(work: () => Promise<T>): Promise<T> => { goesOn(); try { return await work(); } catch (error) { if (!(error instanceof PhotoGone || error instanceof Unanswered || isLimit(error))) all.broke ??= { by: error }; throw error; } };
  const asking = <T>(work: () => Promise<T>): Promise<T> => inTurn(() => orAllEnd(work)), cutting = (names: readonly string[], work: (name: string) => Promise<void>): Promise<unknown> => each(names, cutsAtOnce, (name) => orAllEnd(() => work(name)));
  const known = new Map<string, PhotoFacts>(), sorted = new Map<string, Sorted>(), leave = new Map<string, string>(), owns = new Map<string, Own>();
  /** Photos that could be read at first and cannot any more: each is left alone, whatever was made of it, and the others go on. */
  const lost = new Set<string>();
  const orLost = async <T>(work: () => Promise<T>): Promise<T | null> => { try { return await work(); } catch (error) { if (!(error instanceof PhotoGone)) throw error; lost.add(error.photo); leave.set(error.photo, whyNot('unread')); return null; } };
  /** Those of them that are still there, each with what was made ready of it. */
  const withEach = async <T>(names: readonly string[], work: (name: string) => Promise<T>): Promise<{ readonly there: readonly string[]; readonly got: readonly T[] }> => {
    const all = (await Promise.all(names.filter((name) => !lost.has(name)).map(async (name) => ({ name, one: await orLost(async () => ({ got: await work(name) })) })))).flatMap(({ name, one }) => (one ? [{ name, got: one.got }] : []));
    return { there: all.map(({ name }) => name), got: all.map(({ got }) => got) };
  };
  let isSpent = false;
  const orNoAnswer = async <T>(work: () => Promise<T>): Promise<T | null> => { try { return await work(); } catch (error) { if (isLimit(error)) isSpent = true; else if (!(error instanceof Unanswered)) throw error; return null; } };
  /** An answer that nobody can read is asked for once more; the words are kind and the form is not. None at all is told as one that says nothing. */
  const asked = async <T>(ask: SetAsk, read: (text: string) => T, isNone: (said: T) => boolean): Promise<T> => {
    const text = await orNoAnswer(() => ports.ask(ask, signal)), said = read(text ?? '');
    if (text === null || !isNone(said)) return said;
    goesOn();
    return read(await orNoAnswer(() => ports.ask({ ...ask, words: `${ask.words}\n\nAnswer with the JSON alone: no other word before or after it.` }, signal)) ?? '');
  };
  const made = new Map<string, Extract<RunOne, { made: object }>>();
  /** What one photo needs for itself, said by somebody who sees it, and what came of it so far. */
  const askOwn = async (name: string, why: string): Promise<ReturnType<typeof ownIn>> => {
    const photo = known.get(name)!, was = made.get(name), small = await orLost(() => ports.small({ name }, OWN_EDGE));
    if (!small) return { leave: whyNot('unread') };
    const said = await asked({ for: 'own', page: OWN_PAGE, words: `The product: ${sorted.get(name)!.what}. The first picture is the photo, ${small.width.toString()} by ${small.height.toString()} pixels${was ? '; the second is what was cut out of it, on a strong color that shows its holes; the third is what came out' : ''}. What is wrong: ${why}.`, pictures: [small, ...(was ? [onStrong(await ports.small({ aloneIn: was.made.kept }, OWN_EDGE)), await ports.small({ kept: was.made.kept }, OWN_EDGE)] : [])] }, (text) => ownIn(text, photo, photo.width / small.width), (one) => one === null);
    return said && 'own' in said ? { own: withEdges(said.own, photo) } : said;
  };
  /** One thing among others gets its box before anything else: its size counts for the size of all. */
  const boxAmid = async (name: string): Promise<void> => {
    const said = await asking(() => askOwn(name, 'other things are around it'));
    if (!said || !('own' in said) || !said.own.box) { leave.set(name, said && 'leave' in said ? said.leave : NOBODY_LOOKED); return; }
    // What the device found by itself is that very thing: then its cut is the better one, as it saw all around it.
    if (isFoundAt(known.get(name)!, said.own.box)) return;
    const own: Own = { box: said.own.box, near: true }, now = await orAllEnd(() => ports.know(name, own, signal));
    owns.set(name, own);
    if (now.not === null || now.not === 'text') known.set(name, now); else leave.set(name, whyNot(now.not, now.sides));
  };
  const boxes: Promise<void>[] = [];
  /** What is asked about a photo that could not be cut out waits for nothing, and its new cut only for the first ones of the others. */
  const early = new Map<string, ReturnType<typeof askOwn>>();
  let endFirstCuts: () => void = () => undefined;
  const firstCuts = new Promise<void>((resolve) => { endFirstCuts = resolve; });
  const mendEarly = async (name: string, why: string): ReturnType<typeof askOwn> => {
    const said = await asking(() => askOwn(name, why));
    if (said && 'own' in said && isCutAnew(said.own)) void firstCuts.then(() => { goesOn(); return ports.know(name, said.own, signal); }).catch(() => undefined);
    return said;
  };
  /** What a close look at each cut found plainly wrong with it. */
  const flaws = new Map<string, string | null>(), looked = new Map<string, Promise<void>>(), /** Cuts whose close look got no answer: that is no yes. */ unseen = new Set<string>();
  /** Looks beside all else, a few cuts in one question; `looked` tells when a cut has had its look. One look misses a fault now and then, so a cut that passes is looked at again by itself where the cutter doubts it, or where it takes the place of one with a fault; then it is said which, as a stand that is part of the product's name was let through. */
  const isMostLost = (name: string): boolean => {
    const { product, ...photo } = known.get(name)!, box = owns.get(name)?.box;
    // Around one thing among others there is more that is not ground; there the box tells how large the thing is.
    return Boolean(photo.isMostLost) && (box ? !product || product.width * product.height * 2 < (box.right - box.left) * (box.bottom - box.top) : sorted.get(name)!.is === 'product');
  };
  const lookAtCuts = (names: readonly string[], isNew = false, fault = ''): Promise<unknown> => Promise.all(inParts(names, ON_LOOK).map((all) => {
    const work = (async () => {
      const see = (all: readonly string[], isAgain: boolean): Promise<void> => lookTurn(() => orAllEnd(async () => {
        let few: readonly string[], seenCuts: Awaited<ReturnType<SetPorts['look']>> | 'none' | null;
        // One that is gone is left out of the question, and the others are asked about.
        do {
          few = all.filter((name) => !lost.has(name));
          if (!few.length) return;
          seenCuts = await orLost(async () => await orNoAnswer(() => ports.look(few.map((name) => ({ name, own: owns.get(name) ?? null, thing: sorted.get(name)!.what, ...(isAgain && fault ? { fault } : {}) })), signal, isAgain)) ?? 'none');
        } while (!seenCuts);
        if (seenCuts === 'none') { for (const name of few) unseen.add(name); return; }
        for (const [n, name] of few.entries()) {
          const { isMended, wrong } = seenCuts[n]!;
          unseen.delete(name);
          flaws.set(name, wrong ?? (isMostLost(name) ? MOST_LOST_WORDS : null));
          if (isMended) { const { doubt, ...rest } = known.get(name)!; known.set(name, { ...rest, ...(doubt === BY_GROUND ? { doubt } : {}), isMended }); }
        }
      })), unsure = all.filter((name) => { const { doubt } = known.get(name)!; return isNew || (doubt && doubt !== BY_GROUND); });
      await see(all, false);
      await Promise.all(unsure.filter((name) => flaws.get(name) === null).map((name) => see([name], true)));
    })();
    work.catch(() => undefined);
    for (const name of all) looked.set(name, work);
    return work;
  }));
  async function sort(all: readonly string[]): Promise<void> {
    const { got, there: names } = await withEach(all, (name) => ports.small({ name }, 250));
    if (!names.length) return;
    const sheet = photosSheet(got);
    const said = await asked({ for: 'sort', page: SORT_PAGE, words: `The sheet shows ${countNoun(names.length, 'photo')}, numbered 1 to ${names.length.toString()}. What is each?`, pictures: [sheet] }, sortedIn, ({ size }) => size === 0);
    // The device cut a whole thing out where the eyes saw no product on a small sheet: that photo is shown once more, large and alone.
    await Promise.all(names.map(async (name, n) => {
      const one = said.get(n + 1), { not, sides } = known.get(name)!;
      if (!one || one.is === 'product' || one.is === 'amid' || not !== null || sides.length) return;
      const large = await orLost(() => ports.small({ name }, OWN_EDGE));
      if (!large) return;
      const again = await asked({ for: 'sort', page: SORT_PAGE, words: 'The sheet shows 1 photo, numbered 1. What is it?', pictures: [large] }, sortedIn, ({ size }) => size === 0);
      if (again.has(1)) said.set(n + 1, again.get(1)!);
    }));
    // One that got no answer is taken for what the device says it is.
    for (const [n, name] of names.entries()) sorted.set(name, said.get(n + 1) ?? { is: 'product', what: 'the product', lies: false, box: null });
    for (const name of names) {
      const { not, sides } = known.get(name)!, { is } = sorted.get(name)!;
      if (not === 'fills') continue;
      if (is === 'amid') { const box = boxAmid(name); box.catch(() => undefined); boxes.push(box); }
      if (is === 'product' && isUncut(not)) { const mend = mendEarly(name, whyNot(not, sides)); mend.catch(() => undefined); early.set(name, mend); }
    }
    void lookAtCuts(names.filter((name) => sorted.get(name)!.is === 'product' && !isUncut(known.get(name)!.not))).catch(() => undefined);
  }
  // Sorted while the rest is still cut out: nobody waits for the last photo to ask about the first.
  const sorting = partsInOrder(files, ON_SORT, (name) => !isOut(known.get(name)!.not), (names) => asking(() => sort(names)));
  let cuts = 0;
  await cutting(files, async (name) => {
    known.set(name, await ports.know(name, {}, signal));
    goesOn();
    // The cutter fails, not the photos: what is cut and answered stays, and Go On takes it up.
    if ([...known.values()].filter(({ not }) => not === 'busy').length * 2 > files.length) throw new SetError('too-busy', 'Cutting the photos out broke off on this Mac. Close what you do not need, then go on: nothing is asked or made twice.');
    cuts += 1; tell({ kind: 'cut', done: cuts, of: files.length }); sorting.ready(name); });
  endFirstCuts();
  const readable = files.filter((name) => !isOut(known.get(name)!.not) && !lost.has(name));
  for (const name of files) { const { not } = known.get(name)!; if (isOut(not)) leave.set(name, whyNot(not)); }

  await sorting.all();
  await Promise.all(boxes);
  goesOn();

  /** Seen as a product, though the device could not cut it out whole: a box may help. */
  const toMend = new Map<string, string>();
  for (const name of readable) {
    // Gone while the sheets were made: nobody has sorted it.
    if (lost.has(name)) continue;
    const { not, sides } = known.get(name)!, { is } = sorted.get(name)!;
    if (is !== 'product' && is !== 'amid') leave.set(name, NOT_A_PRODUCT[is]);
    else if (not === 'fills') leave.set(name, whyNot('fills'));
    else if (is === 'product' && isUncut(not)) toMend.set(name, whyNot(not, sides));
  }
  // None could be cut out by itself: those that somebody who sees them can help begin the set.
  const helped = readable.every((name) => leave.has(name) || toMend.has(name)) ? [...toMend.keys()] : [];
  await Promise.all(helped.map(async (name) => {
    const said = await early.get(name);
    if (!said || !('own' in said) || !isCutAnew(said.own)) return;
    const now = await orAllEnd(() => ports.know(name, said.own, signal));
    if (isUncut(now.not)) return;
    owns.set(name, said.own); known.set(name, now); toMend.delete(name);
    // Should it still be wrong, its next question is about what came of this one.
    early.delete(name);
  }));
  goesOn();
  void lookAtCuts(helped.filter((name) => !toMend.has(name)), true).catch(() => undefined);
  const ready = readable.filter((name) => !leave.has(name) && !toMend.has(name));
  tell({ kind: 'sorted', fit: ready.length + toMend.size, alone: leave.size });
  // Those with a box of their own are looked at now, beside the writing of the program.
  void lookAtCuts(ready.filter((name) => sorted.get(name)!.is === 'amid')).catch(() => undefined);
  /** The ones that differ most of those that are there. */
  let three: readonly string[] = [], pictures: readonly Pixels[] = [];
  const choose = async (): Promise<void> => {
    for (;;) {
      const before = lost.size, here = ready.filter((name) => !lost.has(name));
      if (here.length === 0) throw new SetError('none-fit', files.every((name) => lost.has(name) || known.get(name)!.not === 'unread') ? `None of ${countNoun(files.length, 'photo')} could be read.` : `None of ${countNoun(files.length, 'photo')} shows a product that can be cut out whole.`);
      const { got, there } = await withEach(threeThatDiffer(here.map((name) => ({ ...known.get(name)!, not: null }))), (name) => ports.small({ name }, OWN_EDGE));
      three = there; pictures = got;
      if (lost.size === before) return;
    }
  };
  await choose();

  const run = async (program: string, name: string): Promise<RunOne> => {
    goesOn();
    const own = owns.get(name) ?? null, lies = sorted.get(name)?.lies ?? false, key = printOf(bytesOf(JSON.stringify([MADE_BY, known.get(name)!.print, wrapped(program), own, lies, ...(known.get(name)!.isMended ? ['mended'] : [])]))), before = await ports.record.get(key);
    if (before) return before;
    const one = await ports.run(program, name, { own, lies }, signal);
    goesOn();
    // A fault of the program or of the Mac costs nothing to find again, and may be gone by then.
    if (one.made || !(one.isProgram || one.isMac)) await ports.record.put(key, one);
    return one;
  };

  const about = (): string => setAbout(words, files.map((name) => ({ ...known.get(name)!, not: ready.includes(name) ? null : 'look' as const })), ready.filter((name) => sorted.get(name)!.lies).length, three, lists);
  let program = '', wrong = 'You gave no whole ```js block.', earlier = '';
  for (let left = PROGRAMS; ; left -= 1) {
    if (left === 0) throw new SetError('no-program', 'It did not work, and mending it did not help. Nothing has changed. Say it in other words, then try again.', { cause: wrong });
    program = programIn(await ports.ask({ for: 'program', page: `${page}\n\n${SET_PAGE}`, words: `# ${about()}${earlier}`, pictures }, signal));
    goesOn();
    if (program) {
      let tried: RunOne[] = [];
      for (;;) {
        tried = [];
        for (const name of three) { await looked.get(name); const one = await orLost(() => run(program, name)); if (one) tried.push(one); }
        if (tried.length === three.length) break;
        await choose();
      }
      const faults = tried.flatMap((one) => (one.made === null ? [one] : [])), ofProgram = faults.find(({ isProgram }) => isProgram);
      // Another program would not run either, so none is asked for.
      if (faults.filter(({ isMac }) => isMac).length * 2 > three.length) throw new SetError('too-busy', 'This Mac is too busy right now. Start it again later: nothing is asked or made twice.');
      // One photo that is too small is the photo's fault; two of three are the size's.
      const tooLarge = tried.filter(({ made: one, ...rest }) => one !== null && 'say' in rest && rest.say === VERY_SOFT_WORDS).length;
      if (!ofProgram && (faults.length + tooLarge) * 2 <= three.length) break;
      wrong = (ofProgram ?? faults[0])?.why ?? `The size is too large for these photos: most of the three are enlarged more than ${MOST_LARGER.toString()} times. Give \`fit\` a smaller width and height, and take a smaller picture where the person named no size.`;
    }
    earlier = `\n\n## The program you wrote before\n\`\`\`js\n${program}\n\`\`\`\nIt stopped: ${wrong}\nWrite the whole program anew.`;
  }
  tell({ kind: 'wrote', three });

  /** What the cuts say against themselves goes to the eyes: they see whether it is so. */
  const unsure = (some: readonly string[]): string => { const all = some.flatMap((name, n) => { const { doubt } = known.get(name)!; return doubt ? [`${(n + 1).toString()}: ${doubt}`] : []; }); return all.length ? ` A program is not sure of these cuts, so look there closely: ${all.join('; ')}.` : ''; };
  const look = async (all: readonly string[], out: Map<string, Seen>, from: typeof made, fault = ''): Promise<void> => {
      const { got: shown, there: some } = await withEach(all, async (name): Promise<readonly [Pixels, Pixels, Pixels]> => { const { kept } = from.get(name)!.made; return [await ports.small({ name }, OWN_EDGE), await ports.small({ aloneIn: kept }, OWN_EDGE), await ports.small({ kept }, OWN_EDGE)]; });
      for (const name of all) if (lost.has(name)) out.set(name, { ok: false, see: whyNot('unread'), bad: 1 });
      if (!some.length) return;
      const said = await asked({ for: 'look', page: LOOK_PAGE, words: `The sheet shows ${countNoun(some.length, 'row')}. The products: ${some.map((name, n) => `${(n + 1).toString()}: ${sorted.get(name)!.what}`).join('; ')}.${unsure(some)}${fault ? ` Somebody who looked before said: “${fault}”. See whether that is so.` : ''} Is each right one right?`, pictures: [looksSheet(shown)] }, seenIn, ({ size }) => size === 0);
      // Nobody has seen it, so nobody says that it is right.
      for (const [n, name] of some.entries()) out.set(name, said.get(n + 1) ?? { ok: false, see: NOBODY_LOOKED, bad: 1 });
  };
  /** Seen once as of no use: only another cut can end that. */
  const ruined = new Set<string>();
  /** One sheet, and what else is known of its cuts. */
  const sheet = async (some: readonly string[], out: Map<string, Seen>, from: typeof made, fault = ''): Promise<void> => {
    await asking(() => look(some, out, from, fault));
    // The close look saw nothing where the sheet of three has a fault: it may be the one of the row beside it, so that one is shown alone.
    // Nobody calls it right on one word against another: a small fault goes when a second look that is told of it sees none either, and a photo that cannot be used is not made good by looks.
    if (some.length > 1) await Promise.all(some.filter((name) => !lost.has(name) && !out.get(name)!.ok && flaws.get(name) === null).map(async (name) => {
      const { bad, see } = out.get(name)!;
      // Without an answer the fault that was named stays; it may be the neighbor's, so the picture is shown all the same.
      const alone = async (told?: string): Promise<void> => { await asking(() => look([name], out, from, told)); if (out.get(name)!.see === NOBODY_LOOKED) out.set(name, { ok: false, see, bad: Math.min(bad, 2) }); };
      await alone();
      if (out.get(name)!.ok && bad < 3 && see !== NOBODY_LOOKED) await alone(see);
      if (bad >= 3) ruined.add(name);
      if (out.get(name)!.ok && bad >= 3) out.set(name, { ok: false, see, bad: 2 });
    }));
    // What the close look at the cut has found stays, also where this one, three to a sheet, does not see it.
    for (const name of some) { const flaw = flaws.get(name); if (flaw && out.get(name)!.bad < 2) out.set(name, { ok: false, see: flaw, bad: 2 }); }
  };
  const oddOnes = (): Map<string, string> => {
    const all = [...made].flatMap(([name, { made: { facts } }]) => (facts ? [[name, facts] as const] : [])), usual = all.length ? usualOf(all.map(([, facts]) => facts)) : null, out = new Map<string, string>();
    if (usual) for (const [name, facts] of all) { const odd = standsOut(facts, usual).filter(({ trait }) => !BY_SHAPE.has(trait) || (trait === 'size' && isOddSize(facts, all.map(([, each]) => each)))); if (odd.length) out.set(name, odd.map(({ words: one }) => one).join(', ')); }
    for (const [name, { made: { facts } }] of made) if (!facts) out.set(name, 'the product is not where it should be');
    return out;
  };
  // One more try, each with its own small change. The program and its numbers stay, so nothing that comes out right here is off from the set.
  // Each goes its own way as soon as it is known to be wrong, while others are still made; what comes of it counts only when all are made.
  const seen = new Map<string, Seen>(), seenAgain = new Map<string, Seen>(), remade = new Map<string, Extract<RunOne, { made: object }> & { readonly own: Own; readonly known: PhotoFacts; readonly isUnseen: boolean }>(), firstOwns = new Map(owns), firstKnown = new Map<string, { readonly facts: PhotoFacts; readonly flaw: string | null | undefined; readonly isUnseen: boolean }>(), second = new Map<string, string>(), mends: Promise<void>[] = [], inHand = places(cutsAtOnce);
  const making = <T>(work: () => Promise<T>): Promise<T> => inHand(() => orAllEnd(work));
  /** The first try stands again, with what its own cut says against itself. */
  const setUnseen = (name: string, isUnseen: boolean): void => { if (isUnseen) unseen.add(name); else unseen.delete(name); };
  const back = (name: string): void => {
    const was = firstOwns.get(name), first = firstKnown.get(name);
    if (was) owns.set(name, was); else owns.delete(name);
    if (!first) return;
    known.set(name, first.facts); setUnseen(name, first.isUnseen);
    if (first.flaw === undefined) flaws.delete(name); else flaws.set(name, first.flaw);
  };
  /** One more try with a change of its own; true when nothing is wrong with it any more. `isPlain`: only a cut that the plain ground really made another one is worth a look. */
  const attempt = async (name: string, own: Own, why: string, isPlain = false): Promise<boolean> => {
    const was = firstOwns.get(name), isNewCut = Boolean((own.box && own.box !== was?.box) || (own.even && !was?.even) || (own.solid && !was?.solid)), before = remade.get(name);
    // Where the look at the cut names a fault, nothing that is made of it can come out better than what is there: it is neither made nor asked about.
    const isInVain = (): boolean => Boolean(flaws.get(name)) && made.has(name) && (seen.get(name)?.bad ?? 3) < 3, flaw = flaws.get(name);
    if (!isNewCut && isInVain()) return false;
    const first = known.get(name)!, undo = (): void => back(name);
    if (!firstKnown.has(name)) firstKnown.set(name, { facts: first, flaw, isUnseen: unseen.has(name) });
    owns.set(name, own);
    if (isCutAnew(own)) {
      const now = await making(() => ports.know(name, own, signal));
      if (isUncut(now.not) || (isPlain && now.doubt !== PLAIN_DOUBT)) { if (isUncut(now.not)) second.set(name, whyNot(now.not, now.sides)); undo(); return false; }
      const { doubt: _before, isMended: _was, isMostLost: _lost, product: _old, ...rest } = first;
      known.set(name, { ...rest, not: now.not, facts: rest.facts ?? now.facts, product: now.product, ...(now.doubt ? { doubt: now.doubt } : {}), ...(now.isMended ? { isMended: now.isMended } : {}), ...(now.isMostLost ? { isMostLost: now.isMostLost } : {}) });
    }
    // Only another cut can be without the fault that was seen: the same one, asked about again, is right by luck alone.
    if (isNewCut) await lookAtCuts([name], true, flaw ?? seen.get(name)?.see);
    if (isInVain()) { undo(); return false; }
    const one = await orLost(() => making(() => run(program, name)));
    if (!one) { undo(); return false; }
    if (!one.made) { second.set(name, one.why); undo(); return false; }
    const views = new Map<string, Seen>();
    await sheet([name], views, new Map([[name, one]]), isNewCut ? '' : why);
    const view = views.get(name)!, now: Seen = !isNewCut && ruined.has(name) && view.ok ? { ok: false, see: why, bad: 2 } : view, last = seenAgain.get(name);
    // Of two tries the one with less wrong stays.
    if (before && last && !now.ok && now.bad >= last.bad) { undo(); return false; }
    remade.set(name, { ...one, own, known: known.get(name)!, isUnseen: unseen.has(name) });
    seenAgain.set(name, now);
    return now.ok;
  };
  const mendOne = async (name: string, why: string): Promise<void> => {
    if (lost.has(name)) return;
    // On a plain ground a second cut costs no question about where the product is, and no person: it is tried first.
    const { facts, not } = known.get(name)!, was = owns.get(name), isOfCut = Boolean(flaws.get(name)) || isUncut(not) || seen.get(name)?.ok === false;
    if (isOfCut && not !== 'cut' && facts?.isEven && !was?.even && await attempt(name, { ...was, even: true }, why, true)) return;
    back(name);
    const said = await (early.get(name) ?? asking(() => askOwn(name, why)));
    if (!said || !('own' in said)) { if (!made.has(name) && !remade.has(name)) leave.set(name, said?.leave ?? why); return; }
    // A box for one thing among others stays until another one is given; that one gets room around it, or it would come to the same.
    await attempt(name, said.own.box ? said.own : { ...firstOwns.get(name), ...said.own }, why);
  };
  const mend = (name: string, why: string): void => { toMend.set(name, why); const work = mendOne(name, why); work.catch((error: unknown) => { all.broke ??= { by: error }; }); mends.push(work); };
  for (const [name, why] of [...toMend]) mend(name, why);
  const looking = partsInOrder(ready, ON_LOOK, (name) => made.has(name), async (some) => {
    await sheet(some, seen, made);
    for (const name of some) { const { bad, ok, see } = seen.get(name)!; if (!ok && bad >= 2) mend(name, see); }
  });
  let done = 0;
  await Promise.all(ready.map(async (name) => {
    // A mended cut is another picture.
    await looked.get(name);
    const one = await orLost(() => making(() => run(program, name)));
    done += 1;
    if (!one) { looking.ready(name); return; }
    if (one.made) { made.set(name, one); tell({ kind: 'made', name, done, of: ready.length }); } else if (one.isProgram) mend(name, 'nothing came out'); else leave.set(name, one.why);
    looking.ready(name);
  }));
  await looking.all();
  for (const [name, why] of oddOnes()) if (!toMend.has(name)) mend(name, why);
  for (const [name, why] of toMend) tell({ kind: 'again', name, why });
  await Promise.all(mends);
  goesOn();
  for (const [name, one] of remade) {
    const now = seenAgain.get(name)!, before = seen.get(name);
    // The one with less wrong counts, not the newer one.
    if (made.has(name) && before && now.bad >= before.bad && !now.ok) back(name); else { made.set(name, one); seen.set(name, now); owns.set(name, one.own); known.set(name, one.known); setUnseen(name, one.isUnseen); }
  }
  const oddNow = oddOnes();

  const rows = files.map((name): SetRow => {
    const run = made.get(name), one = run?.made ?? null, row = { name, before: known.get(name)!.facts, own: owns.get(name) ?? null }, view = seen.get(name);
    if (!one || leave.has(name)) return { ...row, own: null, state: 'alone', why: leave.get(name) ?? second.get(name) ?? toMend.get(name) ?? whyNot('look'), kept: null, after: null };
    if (view && !view.ok && view.bad >= 3) return { ...row, state: 'alone', why: view.see || whyNot('look'), kept: null, after: null };
    // Rests along such a cut are thin, and both looks have let them through.
    const why = view?.ok === false ? view.see : oddNow.get(name) ?? (run?.say || (known.get(name)!.doubt === BY_GROUND ? BY_GROUND_WORDS : unseen.has(name) ? CUT_UNSEEN_WORDS : ''));
    return { ...row, state: why ? 'check' : 'good', why, kept: one.kept, after: one.facts };
  });
  const inSet = rows.filter(({ state }) => state !== 'alone'), facts = (of: 'before' | 'after'): (SetFacts | null)[] => inSet.map((one) => one[of]);
  return { program, three, rows, before: howEven(facts('before')), after: howEven(facts('after')), say: `${sayFor(rows)}${isSpent ? ' The most this set may cost was reached, so not all of it was looked at or mended.' : ''}` };
}

function sayFor(rows: readonly SetRow[]): string {
  const count = (state: SetRow['state']): number => rows.filter((one) => one.state === state).length, good = count('good'), check = count('check'), alone = count('alone');
  return [`${good.toString()} of ${countNoun(rows.length, 'photo')} ${good === 1 ? 'is' : 'are'} in the set.`, check ? `Please look at ${countNoun(check, 'photo')}.` : '', alone ? `${countNoun(alone, 'photo')} ${alone === 1 ? 'was' : 'were'} left as ${alone === 1 ? 'it was' : 'they were'}.` : ''].filter(Boolean).join(' ');
}
