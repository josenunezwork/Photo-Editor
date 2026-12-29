/**
 * Does a hard job in steps. The one place that decides: a model proposes a step, this admits it, has it done, measures
 * what came out and keeps it as a new state, or sends back why not. "Finished" is a proposal, too: others look.
 */
import { asCover, boxIn, filledInto, holeFor, isShadow, maskFor, RIM } from './joints';
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import { bitsIn } from './bits';
import { placesOf } from './changes';
import { beside as standsBeside, mostApart, patches, rolesFor, roughness } from './ground';
import { coverFrom, keyFor } from './keyed';
import { edgeOfKept, grown, reportOn, stepsTo, underOf } from './maskReport';
import { trimmed } from './trim';
import { apart, boxOf, cut, cutCover, flat, pieceOf, printOf, scaled, sized, whole, within } from './picture';
import { partFor, wholePart } from './part';
import { belowPatches, laidOver } from './source';
import { groundSaid, sizeSaid } from './measured';
import { readChanges, readMaskLook, readReply, readHunt, readResultLook, type FindView, type Seen } from './reply';
import { closeUps, EDGE, MOST_EDGE, outlined, placeIn, roomy, tokensOf, told, boxAt, view, wholeBy, type View } from './shown';
import { crossed, NoAnswer, refused, type Box, type ChainEvent, type ChainPorts, type ChainStore, type Crossed, type GoalLine, type Mask, type ModelAsk, type Picture, type Piece, type Pixels, type Refused, type State, type Step } from './types';
import { CHANGES_PAGE, fileWords, goalWords, HUNT_NEW_PAGE, HUNT_PAGE, MASK_PAGE, maskWords, drawWords, keyWords, NEW_PAGE, paintWords, RESULT_PAGE, statesWords, steerPage } from './words';

export interface ChainLimits { readonly answers: number; readonly steps: number; /** Paid pictures. */ readonly paints: number; readonly usd: number; readonly ms: number; /** For one answer. */ readonly askMs: number }
export const CHAIN_LIMITS: ChainLimits = { answers: 20, steps: 40, paints: 7, usd: 0.5, ms: 600_000, askMs: 90_000 };
export interface ChainJob { readonly wish: string; readonly pictures: readonly { readonly name: string; readonly pixels: Pixels }[]; readonly texts: ReadonlyMap<string, string> }
export interface ChainEnd {
  readonly did: 'done' | 'ask' | 'stop' | 'stopped' | 'paused' | 'limit';
  readonly say: string;
  /** What to show: the finished picture, or the best there is, with what is wrong with it. */
  readonly picture: Picture | null;
  readonly wrong: readonly string[];
  readonly states: readonly State[];
  readonly usd: number;
  /** How often each joint sent something back. */
  readonly refusals: Readonly<Record<string, number>>;
}

/** So many pixels of a small picture a drawn line is off. */
const SLACK = 3;
/** The money or the time of a job is used up. */
class Over extends Error {}
/** The rest is for the last look. */
const FOR_STEPS = 0.95;
/** What one painted picture costs at most. */
const MOST_PAINT = 0.1;
interface Wrong { readonly say: string; readonly at: Box | null }
const SHADOW_REACH = 0.1, MOST_FILLED = 0.6, MOST_ROUGH = 0.12, SMALL = 0.004, MOST_APART = 60, OWN = 3, FADE = 32, PLAIN = 2, GHOST = 0.06, MOST_PLACES = 10, MOST_SEEN = 4, MOST_TRIES = 2, MOST_PROGRAMS = 4, MOST_SIDE = 12_000, MOST_AREA = 60_000_000, MOST_LAYERS = 80, MOST_OVER_KEPT = 0.01, MOST_OFF = 16, /** Past this the ground around a thing is another one than before. */ MOST_GROUND = 20;
/** Not a fault: a program only wanted to see something. */
const LOOKED = 'program looked';

export async function runChain(job: ChainJob, ports: ChainPorts, store: ChainStore, { limits = CHAIN_LIMITS, onEvent, signal, steer = 'small' }: { readonly limits?: ChainLimits; readonly signal: AbortSignal; readonly onEvent?: (event: ChainEvent) => void; /** Who says what comes next. The looks are always the small model's. */ readonly steer?: ModelAsk['model'] }): Promise<ChainEnd> {
  const began = Date.now(), states: State[] = [], refusals: Record<string, number> = {}, tried = new Set<string>(), failed = new Map<string, number>();
  let usd = 0, goals: readonly GoalLine[] = [], best: { picture: Picture; wrong: Wrong[] } | null = null, ran = false, /** Tells that the step really begins. */ begun: () => void = () => undefined, painted = 0, before = '', isStuck = false;
  /** Places in which an image model that was told to mend them found nothing to change. */
  const settled: { of: string; box: Box }[] = [], isSettled = (picture: Picture, at: Box | null): boolean => at !== null && settled.some(({ box, of }) => { const both = (Math.min(at.right, box.right) - Math.max(at.left, box.left)) * (at.bottom > box.top && box.bottom > at.top ? Math.min(at.bottom, box.bottom) - Math.max(at.top, box.top) : 0); return of === picture.name && both > (at.right - at.left) * (at.bottom - at.top) * 0.5; });

  const add = async (state: Omit<State, 'number'>): Promise<State> => { const one: State = { ...state, number: states.length }; await store.save(one); states.push(one); if (one.parent !== null) onEvent?.({ kind: 'made', state: one }); return one; };
  /** What did not cross a joint goes back in words. The same words twice in a row: it does not understand them, and would not the third time. */
  const back = async (said: Refused): Promise<string> => { isStuck = said.say === before; before = said.say; refusals[said.joint] = (refusals[said.joint] ?? 0) + 1; await store.note({ refused: said.joint, say: said.say }); return said.say; };
  /** Nothing is sent once a job has spent its money or its time. */
  const gate = (): void => { signal.throwIfAborted(); if (usd >= limits.usd || Date.now() - began >= limits.ms) throw new Over(); };
  /** The one way to a model. A question that has left is paid: one that is late is waited for once more and never sent again; after Stop no answer is taken. */
  const ask = async (one: ModelAsk): Promise<string> => {
    const large = one.pictures.find(({ height, width }) => Math.max(width, height) > MOST_EDGE);
    if (large) throw new Error(`A picture of ${dimensionText(large.width, large.height, '')} was about to go to a model.`);
    gate();
    onEvent?.(one.for === 'steer' ? { kind: 'thinks' } : { kind: 'looks', for: one.for });
    const going = ports.ask(one, signal);
    for (let again = 0; ; again += 1) {
      const late = AbortSignal.timeout(limits.askMs), either = AbortSignal.any([signal, late]);
      try {
        const answer = await Promise.race([going, new Promise<never>((_, reject) => { either.addEventListener('abort', () => { reject(either.reason as Error); }, { once: true }); })]);
        signal.throwIfAborted();
        usd += answer.usd;
        await store.note({ asked: one.for, model: one.model, pictures: one.pictures.map(({ height, width }) => `${dimensionText(width, height, '')}`), tokens: Math.round((one.page.length + one.words.length) / 4) + one.pictures.reduce((sum, each) => sum + tokensOf(each), 0), usd: answer.usd, ms: answer.ms, answer: answer.text });
        return answer.text;
      } catch (error) {
        if (signal.aborted || !late.aborted) throw error;
        await store.note({ late: one.for });
        if (again) { going.catch(() => undefined); throw new NoAnswer('The model does not answer.'); }
      }
    }
  };
  /** Asked once more, in other words, when the answer cannot be read. */
  const askFor = async <T>(one: ModelAsk, read: (answer: string) => T | null): Promise<T | null> => read(await ask(one)) ?? read(await ask({ ...one, words: `${one.words}\n\nAnswer with the JSON object alone, complete.` }));
  /** With the finished picture, else with the best that was judged, else with the newest, and what is wrong with it. */
  const end = (did: ChainEnd['did'], say: string, done: Picture | null = null): ChainEnd => { const picture = done ?? best?.picture ?? lastShown(states); return { did, say, picture, wrong: done || !picture ? [] : best?.wrong.map(({ say: one }) => one) ?? ['Nobody has looked at it yet.'], states, usd, refusals }; };

  /** Before its first use, somebody who did not make it looks at a mask: is it the thing, is it solid, where is its shadow. */
  async function lookedAt(photo: Pixels, mask: Omit<Mask, 'seen'>): Promise<{ mask: Mask; say: string }> {
    const area = roomy(mask.report.box, photo, 0.5), here = cut(photo, area), cover = cutCover(mask.cover, photo.width, area);
    const seen = view(photo, mask.picture, area, EDGE, true), marked = outlined(here, cover), answer = await askFor({ for: 'mask', model: 'small', page: MASK_PAGE, words: `The thing: ${mask.of}.${mask.report.shadow === 'unknown' ? '' : ' Its shadow does not matter: say "none".'}`, pictures: [seen.pixels, view(marked, mask.name, whole(marked), EDGE, true).pixels] }, readMaskLook);
    if (!answer) return { mask: { ...mask, under: underOf(photo, mask.cover), seen: 'wrong' }, say: 'nobody could say whether it is right' };
    let { cover: now, shadow } = mask, { shadow: known } = mask.report;
    // A solid thing that came out half there is a ghost: only its edge may be soft.
    if (answer.isSolid === true && mask.report.unsureInside > GHOST) { const deep = Math.max(3, Math.round(Math.max(mask.report.box.right - mask.report.box.left, mask.report.box.bottom - mask.report.box.top) / 90)), far = stepsTo((p) => mask.cover[p]! < 25, photo.width, photo.height, deep + 1); now = mask.cover.map((value, p) => (far[p]! > deep ? 255 : value)); }
    if (known === 'unknown' && answer.shadow !== 'cannot tell') {
      const outlines = answer.shadow === 'none' ? [] : answer.shadow.flatMap((line) => { const at = placeIn(seen, line); return at ? [at] : []; });
      if (answer.shadow === 'none') { known = 'none'; shadow = null; }
      else if (outlines.length) {
        // The side is right, the reach is short: a soft end is not seen in a small picture. Ground taken too much is only filled with ground.
        const reach = Math.max(8, Math.round(Math.max(mask.report.box.right - mask.report.box.left, mask.report.box.bottom - mask.report.box.top) * SHADOW_REACH));
        known = 'found'; shadow = grown(drawn(outlines, photo), photo.width, reach).map((value, p) => (now[p]! >= 128 ? 0 : value));
      }
    }
    return {
      mask: { ...mask, cover: now, under: underOf(photo, now), shadow, report: { ...mask.report, shadow: known }, seen: answer.isRight ? 'right' : 'wrong' },
      say: `${answer.isRight ? 'a look at it says it is right' : `a look at it says it is WRONG: ${answer.see}`}${mask.report.unsureInside > GHOST ? answer.isSolid === true ? '; it was half see-through inside and is solid now' : '; one can see through it' : ''}; shadow: ${known === 'found' ? `found${shadow ? `, inside ${told(boxOf(shadow, photo.width) ?? mask.report.box, photo)}` : ''}` : known === 'none' ? 'none' : 'not known'}`,
    };
  }

  async function newMask(state: State, step: Extract<Step, { do: 'cutout' | 'mask' }>, photo: Pixels, cover: Uint8Array, looked: Box, note: string, other?: Uint8Array, isExact = false): Promise<Crossed<State>> {
    const first = reportOn(photo, cover, looked);
    if (!first) return refused('cut-out to mask', 'The mask is empty.');
    // A drawn outline goes around the thing with its shadow, as the page asks; and a shadow has none.
    const found = first.report.shadow === 'unknown' && (step.do === 'mask' || isShadow({ of: step.thing })) ? { ...first, report: { ...first.report, shadow: 'none' as const } } : first;
    const { mask, say } = await lookedAt(photo, { name: step.as, of: step.thing, picture: step.of, width: photo.width, height: photo.height, cover, shadow: found.shadow, report: found.report, under: '' });
    if (other && mask.seen !== 'right') return newMask(state, step, photo, other, looked, note);
    // What the free one cannot tell apart, an image model can: it clears the ground, and the photo's own pixels stay.
    if (step.do === 'cutout' && mask.seen !== 'right' && !isExact) { const exact = await keyedOut(photo, step.thing, looked); if (exact) return newMask(state, step, photo, exact, looked, note, undefined, true); }
    return crossed(await add({ ...state, parent: state.number, did: `${step.do} “${step.as}” of ${step.of}`, note, masks: new Map(state.masks).set(step.as, mask), facts: [`${maskWords(mask, say)}${isExact ? '; its edge was found by an image model that cleared the ground' : ''}`], shows: null, near: step.of, usd, ms: Date.now() - began }));
  }

  /** The thing alone, found by what an image model leaves when it makes all else one flat color; null when that cannot be had. */
  async function keyedOut(photo: Pixels, thing: string, looked: Box): Promise<Uint8Array | null> {
    if (!ports.paint || painted >= limits.paints || usd + MOST_PAINT > limits.usd) return null;
    gate();
    const box = roomy(looked, photo, 0.25), here = opaque(cut(photo, box)), fits = wholePart(here);
    if (!fits) return null;
    const part = sized(here, fits.size), key = keyFor(part);
    painted += 1;
    let made;
    try { made = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, words: keyWords(thing, key), attempt: 1, shape: fits.shape }, signal); } catch (error) {
      if (isRecord(error) && typeof error.usd === 'number') usd += error.usd;
      signal.throwIfAborted();
      await store.note({ exact: thing, say: error instanceof Error ? error.message : 'It failed.' });
      return null;
    }
    usd += made.usd;
    const cover = made.patch.width === part.width && made.patch.height === part.height ? coverFrom(part, made.patch, key) : null;
    if (!cover) { await store.note({ exact: thing, say: 'What came back does not show the thing where it lies.' }); return null; }
    const gray = { width: part.width, height: part.height, data: new Uint8ClampedArray(cover.length * 4).fill(255) }, full = new Uint8Array(photo.width * photo.height), wide = here.width;
    cover.forEach((value, p) => { gray.data[p * 4] = value; });
    sized(gray, here).data.forEach((value, at) => { if (at % 4 === 0) { const p = at / 4, x = p % wide; full[(box.top + (p - x) / wide) * photo.width + box.left + x] = value; } });
    return full;
  }

  /** What stands out around a hole, in the size of the photo; looked for with much room, or a thing that runs out of it counts as lying in the hole. */
  async function standsAround(photo: Pixels, hole: Uint8Array): Promise<Uint8Array> {
    const area = roomy(boxOf(hole, photo.width, 1)!, photo, 0.8), found = await ports.cutout(cut(photo, area), signal), wide = area.right - area.left, stands = new Uint8Array(hole.length);
    if (found.length === wide * (area.bottom - area.top)) for (let y = area.top; y < area.bottom; y += 1) stands.set(found.subarray((y - area.top) * wide, (y - area.top + 1) * wide), y * photo.width + area.left);
    return stands;
  }

  /** A name used again is the newer thing from there on; the older one is still in its own state. Only what was given, and what is to stay, keeps its name. */
  const nameTaken = (state: State, step: Step): Refused | null => ((step.do === 'cutout' || step.do === 'mask' ? state.kept.includes(step.as) : states[0]!.pictures.has(step.as)) ? refused('model to step', `“${step.as}” ${step.do === 'cutout' || step.do === 'mask' ? 'is the mask of what is to stay' : 'was given'}. Take a new name.`) : null);

  async function doStep(state: State, step: Step, note: string): Promise<Crossed<State>> {
    ran = false;
    begun = () => { const of = state.pictures.get(step.of), box = step.do === 'cutout' ? step.box : 'outlines' in step && step.outlines.length ? around(step.outlines.flat()) : 'masks' in step ? state.masks.get(step.masks[0] ?? '')?.report.box ?? null : null; onEvent?.({ kind: 'step', step, at: box, frame: of ? { width: of.width, height: of.height } : null }); };
    if (step.do === 'program') return program(state, step, note);
    if (step.do === 'draw') return draw(state, step, note);
    const picture = state.pictures.get(step.of);
    if (!picture) return refused('model to step', `There is no picture “${step.of}” in s${state.number.toString()}. It has: ${[...state.pictures.keys()].join(', ')}.`);
    const taken = nameTaken(state, step);
    if (taken) return taken;
    const photo = flat(picture), covers = 'masks' in step ? [...step.masks, ...step.keep] : step.do === 'mask' ? [...step.plus, ...step.minus] : [], print = JSON.stringify([step, printOf(photo.data), covers.map((name) => printOf(state.masks.get(name)?.cover ?? []))], (key, value: unknown) => (key === 'as' ? undefined : value));
    if (tried.has(print)) return refused('model to step', 'Just this step was done on just this picture before, and comes out the same. Try another way.');
    /** From here on it is done, not only asked for. */
    const runs = (): void => { ran = true; begun(); tried.add(print); };
    if (step.do === 'cutout') {
      const box = boxIn(step.box, photo);
      if (!box.ok) return box;
      runs();
      for (let area = box.value, again = 0; ; again += 1) {
        const seen = cut(photo, area), cover = asCover(await ports.cutout(seen, signal), seen);
        if (!cover.ok) return cover;
        // It runs into a side of the box: the box was too small there. Larger, twice at most; then the look decides.
        const larger = again < 2 ? roomier(area, boxOf(cover.value, seen.width)!, photo) : null;
        if (larger) { area = larger; continue; }
        const full = new Uint8Array(photo.width * photo.height), wide = seen.width;
        for (let y = 0; y < seen.height; y += 1) full.set(cover.value.subarray(y * wide, (y + 1) * wide), (area.top + y) * photo.width + area.left);
        return newMask(state, step, photo, full, area, note);
      }
    }
    if (step.do === 'mask') {
      const outline = drawn(step.outlines, photo), closer = step.outlines.length ? trimmed(photo, outline) : null, from = (start: Uint8Array): Uint8Array | Refused => { const cover = start.slice();
      for (const [list, isPlus] of [[step.plus, true], [step.minus, false]] as const) for (const name of list) {
        const other = maskFor('mask to mask', state, name, photo, true);
        if (!other.ok) return other;
        other.value.cover.forEach((value, p) => { cover[p] = isPlus ? Math.max(cover[p]!, value) : Math.min(cover[p]!, 255 - value); });
      }
      return cover; }, cover = from(closer ?? outline);
      if (!(cover instanceof Uint8Array)) return cover;
      runs();
      // Closer to the thing than a hand draws; as it was drawn, when that takes some of the thing away.
      return newMask(state, step, photo, cover, whole(photo), note, closer ? from(outline) as Uint8Array : undefined);
    }
    const masks: Mask[] = [], keep: Mask[] = [];
    for (const [list, into] of [[step.masks, masks], [step.keep, keep]] as const) for (const name of list) { const known = maskFor('mask to fill', state, name, photo, false, list === step.keep), laid = known.ok ? null : layerMask(picture, name), mask = laid ? crossed(laid) : known; if (!mask.ok) return onLayers(mask, picture); into.push(mask.value); }
    for (const name of state.kept) if (![...step.masks, ...step.keep].includes(name)) { const mask = maskFor('mask to fill', state, name, photo, false, true); if (mask.ok) keep.push(mask.value); }
    const kept = [...new Set([...state.kept, ...step.keep])], gone = masks.map(({ of, report }) => ({ what: of, box: report.box }));
    const drawnOver = step.outlines.length ? drawn(step.outlines, photo) : new Uint8Array(photo.width * photo.height), slack = Math.round(SLACK / wholeBy(photo));
    if (step.do === 'fill' && step.bits.length) { const area = grown(drawn(step.bits, photo), photo.width, slack), found = bitsIn(photo, area); (found ?? area).forEach((is, p) => { if (is) drawnOver[p] = 255; }); }
    const hole = holeFor(masks, step.outlines.length ? grown(drawnOver, photo.width, slack) : drawnOver, keep, photo, MOST_FILLED);
    if (!hole.ok) return hole;
    const name = `Without ${[...masks.map(({ of }) => of), ...(step.do === 'fill' && (step.bits.length || (!masks.length && step.outlines.length)) ? ['bits'] : [])].join(', ')}`;
    if (step.do === 'paint') return paint({ ...state, kept }, step, picture, photo, hole.value, masks, keep, note, runs);
    const own = new Uint8Array(hole.value.length), stands = await standsAround(photo, hole.value);
    for (const { cover } of masks) cover.forEach((value, p) => { if (value >= 40) own[p] = 1; });
    const known = rolesFor(hole.value, own, stands, photo.width);
    for (const { cover } of keep) cover.forEach((value, p) => { if (value >= 40 && !known[p]) known[p] = 2; });
    const size = known.reduce((sum, role) => sum + (role === 1 ? 1 : 0), 0) / known.length;
    const isRough = size > SMALL && roughness(photo, known) > PLAIN;
    if (isRough && ports.paint && painted < limits.paints && mostApart(photo, known, known.length * SMALL) > MOST_APART) return refused('mask to fill', 'The ground there has a grain, and the edge of a shadow or of a board runs through the place: a fill smears that. "paint" it, all of the place at once.');
    if (size > MOST_ROUGH && isRough) return refused('mask to fill', `The hole takes ${Math.round(size * 100).toString()} % of the picture and the ground there has a grain: a fill that large smears. Take only what must go, close around it (at most ${(MOST_ROUGH * 100).toString()} %)${ports.paint ? ', or "paint" it' : ''}.`);
    runs();
    // With too little ground left, everything around is ground.
    let given = await ports.fill(photo, known, signal), roles = known;
    if (!given) { roles = hole.value; given = await ports.fill(photo, roles, signal); }
    const now = roles.map((role) => (role === 1 ? 1 : 0)), made = filledInto(photo, given, now);
    if (!made.ok) return made;
    // Soft over the rim, where the photo still shows the same ground; full over all that goes.
    const deep = stepsTo((p) => !now[p], photo.width, photo.height, RIM - 1), cover = now.map((is, p) => (!is ? 0 : own[p] ? 255 : Math.round(255 * Math.min(1, deep[p]! / (RIM - 2)))));
    const piece = pieceOf(made.value, cover, { name, origin: 'filled', source: null, gone: [...gone, ...step.bits.map((line) => ({ what: 'the small bits lying about', box: around(line) }))] })!;
    const next: Picture = { ...picture, name: step.as, stack: [...picture.stack, piece] }, changed = boxOf(apart(photo, flat(next)), photo.width, 3);
    return crossed(await add({ ...state, kept, parent: state.number, did: `fill “${step.as}” of ${step.of} without ${[...step.masks, ...(step.bits.length ? ['the bits'] : []), ...(step.outlines.length ? [`${step.outlines.length.toString()} outlined`] : [])].join(', ')}`, note, pictures: new Map(state.pictures).set(step.as, next), facts: [`${changed ? `Changed only inside ${told(changed, photo)}` : 'Hardly anything changed'}; every other pixel is as it was.${hole.say ? ` ${hole.say}` : ''}`], shows: step.as, near: step.as, usd, ms: Date.now() - began }));
  }

  /** A part goes to the image model; what comes back is a piece over the photo. */
  async function paint(state: State, step: Extract<Step, { do: 'paint' }>, picture: Picture, photo: Pixels, asked: Uint8Array, masks: readonly Mask[], keep: readonly Mask[], note: string, runs: () => void): Promise<Crossed<State>> {
    if (!ports.paint) return refused('model to step', 'There is no "paint" here.');
    if (painted >= limits.paints) return refused('state to image model', `${limits.paints.toString()} pictures were painted already, that is all for one job. Take another way, or stop.`);
    gate();
    if (usd + MOST_PAINT > limits.usd) return refused('state to image model', 'What is left of the money for this job is not enough for another painted picture. Take another way, or stop.');
    // An image model redraws what stands at the edge of the hole, lettering and all. When nobody said what stays, that does.
    // Earlier patches come off first: the hole grows by them, and may then touch what it did not.
    const { gone: before, hole: holeAll, picture: ground } = belowPatches(picture, asked), under = opaque(flat(ground)), gone = masks.map(({ of, report }) => ({ what: of, box: report.box })), stands = keep.length ? null : standsBeside(holeAll, await standsAround(under, holeAll), photo.width), /** A place most of which lies on a thing is about that thing. */ aside = stands && holeAll.reduce((on, is, p) => on + (is && stands[p]! >= 128 ? 1 : 0), 0) < holeAll.reduce((all, is) => all + (is ? 1 : 0), 0) * 0.5 ? stands : null;
    // Found together with what it holds or touches, it has a piece of that in it.
    if (aside) for (const { cover, shadow } of masks) for (const own of [grown(cover, photo.width, OWN), shadow]) own?.forEach((value, p) => { if (value >= 40) aside[p] = 0; });
    const hole = holeAll.slice(), stays = new Uint8Array(hole.length);
    for (const cover of aside ? [aside] : keep.map((one) => one.cover)) { const deep = edgeOfKept(photo), inside = stepsTo((p) => cover[p]! < 128, photo.width, photo.height, deep + 1); cover.forEach((value, p) => { if (value >= 128) { hole[p] = 0; if (inside[p]! > deep) stays[p] = 1; } }); }
    // What a program laid there, a thing or lettering, stays as well, unless most of it is to go.
    for (const cover of laidOver(ground, holeAll)) cover.forEach((value, p) => { if (value) { hole[p] = 0; stays[p] = 1; } });
    if (!hole.some(Boolean)) return refused('mask to image model', 'Nothing is left to paint once what stays is taken out.');
    const part = partFor(boxOf(hole, photo.width, 1)!, photo), again = before.filter(({ what }) => !gone.some((one) => one.what === what)), name = gone.length || before.length ? `Without ${[...gone, ...again].map(({ what }) => what).join(', ')}` : 'Drawn anew';
    if (!part) return refused('state to image model', 'That place is too large to be drawn as sharp as the photo is. Take a smaller one, or take "draw", which does all of a picture at once.');
    runs();
    painted += 1;
    const { box, shape } = part, ask = { part: cut(under, box), hole: cutCover(hole, photo.width, box), keep: cutCover(stays, photo.width, box), words: paintWords(`${step.words}${again.length ? ` Also take away: ${again.map(({ what }) => what).join(', ')}, with the shadows.` : ''}`), attempt: 1, shape };
    let made;
    try { made = await ports.paint(ask, signal); } catch (error) {
      if (isRecord(error) && typeof error.usd === 'number') usd += error.usd;
      signal.throwIfAborted();
      const say = error instanceof Error ? error.message : 'The image model failed.', isRight = say.startsWith('Nothing was done');
      if (isRight) settled.push({ of: step.of, box: boxOf(hole, photo.width, 1)! });
      return refused('image model to piece', isRight ? `The image model finds nothing to change inside ${told(boxOf(hole, photo.width, 1)!, photo)}: it looks as your words want it. Nothing was changed. If the rest is right, "finish".` : `${say} Nothing was changed.`);
    }
    usd += made.usd;
    const { patch, placed, shift } = made, cover = new Uint8Array(patch.width * patch.height).map((_, p) => patch.data[p * 4 + 3]!), beyond = cover.map((is, p) => (is > 0 && !ask.hole[p] ? 1 : 0)), count = (of: Uint8Array): number => of.reduce((sum, is) => sum + (is ? 1 : 0), 0), outside = beyond.some((is, p) => is === 1 && ask.keep[p] === 1) || count(beyond) > count(ask.hole) * 2;
    if (patch.width !== ask.part.width || patch.height !== ask.part.height || patch.data.length !== cover.length * 4 || outside) return refused('image model to piece', 'What came back does not lie inside the hole. Nothing was changed.');
    if (!cover.some((is) => is > 0)) return refused('image model to piece', 'What came back is empty. Nothing was changed.');
    // Past the hole it may run into a side of the part, where the photo goes on: there it fades out.
    const { height: high, width: wide } = patch, open = [box.left > 0, box.top > 0, box.right < photo.width, box.bottom < photo.height] as const, soft = beyond.some(Boolean) ? { ...patch, data: patch.data.slice() } : patch;
    beyond.forEach((is, p) => { if (!is) return; const x = p % wide, y = (p - x) / wide, side = Math.min(open[0] ? x : FADE, open[1] ? y : FADE, open[2] ? wide - 1 - x : FADE, open[3] ? high - 1 - y : FADE); if (side < FADE) soft.data[p * 4 + 3] = Math.round(patch.data[p * 4 + 3]! * side / FADE); });
    const next: Picture = { ...ground, name: step.as, stack: [...ground.stack, { name, origin: 'painted', pixels: soft, left: box.left, top: box.top, source: null, gone: [...gone, ...again] }] }, changed = boxOf(apart(photo, flat(next)), photo.width, 3);
    return crossed(await add({ ...state, parent: state.number, did: `paint “${step.as}” of ${step.of}: ${step.words.slice(0, 120)}`, note, pictures: new Map(state.pictures).set(step.as, next), facts: [`${changed ? `Changed only inside ${told(changed, photo)}` : 'Hardly anything changed'}; every other pixel is as it was.${before.length ? ' It was drawn from the photo itself, not over the earlier fill.' : ''}${aside ? ` What stands beside it, inside ${told(boxOf(aside, photo.width)!, photo)}, was kept as it was.` : ''}${beyond.some(Boolean) ? ' The hole was a little too small; what the model took away on from its edge went with it.' : ''} ${placed === 'known' ? `It came back ${shift.toFixed(1)} pixels off and was put right.` : 'Whether it lies exactly right could not be measured: look at its edges.'}`], shows: step.as, near: step.as, usd, ms: Date.now() - began }));
  }

  /** All of the photo goes to the image model, with the wish alone. Of what it changed only what was wanted is laid over the photo. */
  async function draw(state: State, step: Extract<Step, { do: 'draw' }>, note: string): Promise<Crossed<State>> {
    if (!ports.paint) return refused('model to step', 'There is no "draw" here.');
    const picture = state.pictures.get(step.of), missing = step.see.find((name) => !state.pictures.has(name)), taken = nameTaken(state, step);
    if (!picture || missing) return refused('model to step', `There is no picture “${picture ? missing! : step.of}”. There are: ${[...state.pictures.keys()].join(', ')}.`);
    if (taken) return taken;
    if (step.see.length > MOST_SEEN) return refused('model to step', `“see” holds at most ${MOST_SEEN.toString()} other photos. Things from many photos are put together by a "program".`);
    if (painted >= limits.paints) return refused('state to image model', `${limits.paints.toString()} pictures were painted already, that is all for one job. Take another way, or stop.`);
    gate();
    if (usd + MOST_PAINT > limits.usd) return refused('state to image model', 'What is left of the money for this job is not enough for another painted picture. Take another way, or stop.');
    const photo = opaque(flat(picture)), print = JSON.stringify([step.of, step.see, step.words, printOf(photo.data)]), stays = new Uint8Array(photo.width * photo.height), /** With its edge, which may be cleaned only where something beside it goes. */ around = new Uint8Array(photo.width * photo.height);
    if (tried.has(print)) return refused('model to step', 'Just this was drawn before, from just this picture, and comes out the same.');
    for (const name of step.keep) {
      const known = maskFor('mask to image model', state, name, photo, false, true), laid = known.ok ? null : layerMask(picture, name), mask = laid ? crossed(laid) : known;
      if (!mask.ok) return onLayers(mask, picture);
      const { cover } = mask.value, deep = edgeOfKept(photo), inside = stepsTo((p) => cover[p]! < 128, photo.width, photo.height, deep + 1);
      cover.forEach((value, p) => { if (value >= 128 && inside[p]! > deep) stays[p] = 1; });
      grown(cover, photo.width, OWN).forEach((value, p) => { if (value >= 40) around[p] = 1; });
    }
    for (const cover of laidOver(picture)) cover.forEach((value, p) => { if (value) stays[p] = 1; });
    // All of the photo, in the shape nearest to its own that the model draws in, and not larger than that; what comes back is brought to its size.
    const fits = wholePart(photo);
    if (!fits) return refused('state to image model', 'The picture is too long and narrow for the image model. "paint" one place after the other.');
    const { by, shape } = fits, box = whole(photo), part = sized(photo, fits.size), keep = stays;
    ran = true; begun(); tried.add(print); painted += 1;
    let made;
    try { made = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, others: step.see.map((name) => scaled(opaque(flat(state.pictures.get(name)!)), MOST_EDGE)), words: drawWords(picture.stack.length > 1 || picture.stack[0]!.origin !== 'photo' ? '' : job.wish, step.words, step.see.length > 0), attempt: 1, shape }, signal); } catch (error) {
      if (isRecord(error) && typeof error.usd === 'number') usd += error.usd;
      signal.throwIfAborted();
      return refused('image model to piece', `${error instanceof Error ? error.message : 'The image model failed.'} Nothing was changed.`);
    }
    usd += made.usd;
    if (made.patch.width !== part.width || made.patch.height !== part.height) return refused('image model to piece', 'What came back has another size. Nothing was changed.');
    if (made.placed === 'other') return refused('image model to piece', 'It drew another picture: nothing lies where it lay in the photo, so nothing of it can be laid over it. Say in "words" what must stay exactly where it is and as it is, or take away one thing at a place with "paint".');
    const size = { width: box.right - box.left, height: box.bottom - box.top }, patch = { ...size, data: sized(made.patch, size).data.slice() }, cover = new Uint8Array(size.width * size.height).map((_, p) => (patch.data[p * 4 + 3]! >= 128 ? 1 : 0));
    keep.forEach((is, p) => { if (is) { cover[p] = 0; patch.data[p * 4 + 3] = 0; } });
    if (step.keep.length) { const { at, count } = patches(cover.map((is) => is * 255), size.width), isOut = new Uint8Array(count + 1), mine = cutCover(around, photo.width, box); at.forEach((n, p) => { if (n && !mine[p]) isOut[n] = 1; }); at.forEach((n, p) => { if (n && !isOut[n]) { cover[p] = 0; patch.data[p * 4 + 3] = 0; } }); }
    const { at, boxes } = placesOf(cover, size.width, MOST_PLACES), was = cut(photo, box), after = flat({ name: '', ...size, stack: [{ name: '', origin: 'photo', pixels: was, left: 0, top: 0, source: null }, { name: '', origin: 'painted', pixels: patch, left: 0, top: 0, source: null }] });
    if (!boxes.length) return refused('image model to piece', 'It changed nothing that counts.');
    const pairs = boxes.map((one, n) => { const area = roomy(one, size, 0.25), mine = at.map((is) => (is === n + 1 ? 255 : 0)), marked = cutCover(mine, size.width, area); const first = view(outlined(cut(was, area), marked), '', undefined, 420, true); return { area, first, pixels: beside(first.pixels, view(outlined(cut(after, area), marked), '', undefined, 420, true).pixels) }; });
    const look = await askFor({ for: 'changes', model: 'small', page: CHANGES_PAGE, words: `The person said: “${job.wish}”\nThe image model was told: “${step.words}”\n${pairs.length.toString()} ${pairs.length === 1 ? 'pair' : 'pairs'}.`, pictures: pairs.map(({ pixels }) => pixels) }, (answer) => readChanges(answer, pairs.length));
    if (!look) return refused('image model to piece', 'Nobody could say which of the changes were wanted. Nothing was changed.');
    if (!look.some(({ isWanted }) => isWanted)) return refused('image model to piece', `None of what it changed was wanted: ${look.map(({ see }) => see).join('; ')}. Nothing was changed.`);
    at.forEach((n, p) => { if (n && !look[n - 1]!.isWanted) patch.data[p * 4 + 3] = 0; });
    const stayed: string[] = [];
    for (const [n, { but, isWanted }] of look.entries()) for (const { box: part, what } of isWanted ? but : []) {
      const { area, first } = pairs[n]!, half = first.pixels.width + GAP, off = part.left >= half - GAP ? half : 0, seen = boxAt(first, { ...part, left: part.left - off, right: part.right - off });
      if (!seen || seen.right - seen.left < 8 || seen.bottom - seen.top < 8) continue;
      const own: Box = { left: seen.left + area.left, top: seen.top + area.top, right: seen.right + area.left, bottom: seen.bottom + area.top }, room = roomy(own, size, 0.12), wide = room.right - room.left, found = await ports.cutout(cut(was, room), signal);
      let hit = 0;
      for (let y = own.top; y < own.bottom; y += 1) for (let x = own.left; x < own.right; x += 1) if (found[(y - room.top) * wide + x - room.left]! >= 128) hit += 1;
      // What does not stand out is given back as a box with a soft edge.
      const isFound = found.length === wide * (room.bottom - room.top) && hit > (own.right - own.left) * (own.bottom - own.top) * 0.2, over = isFound ? room : own;
      if (!isFound && groundApart(was, after, own) > MOST_GROUND) continue;
      for (let y = over.top; y < over.bottom; y += 1) for (let x = over.left; x < over.right; x += 1) { const p = (y * size.width + x) * 4 + 3, stay = isFound ? found[(y - room.top) * wide + x - room.left]! / 255 : Math.min(1, (Math.min(x - own.left, y - own.top, own.right - 1 - x, own.bottom - 1 - y) + 1) / 10); patch.data[p] = Math.round(patch.data[p]! * (1 - stay)); }
      stayed.push(`${told({ left: own.left + box.left, top: own.top + box.top, right: own.right + box.left, bottom: own.bottom + box.top }, photo)} ${what}`.trim());
    }
    const next: Picture = { ...picture, name: step.as, stack: [...picture.stack, { name: step.words.length > 60 ? `${step.words.slice(0, 57)}…` : step.words, origin: 'painted', pixels: patch, left: box.left, top: box.top, source: null, gone: boxes.flatMap((one, n) => (look[n]!.isWanted ? [{ what: look[n]!.see, box: { left: one.left + box.left, top: one.top + box.top, right: one.right + box.left, bottom: one.bottom + box.top } }] : [])) }] };
    const line = ({ see }: { see: string }, n: number): string => `${told({ left: boxes[n]!.left + box.left, top: boxes[n]!.top + box.top, right: boxes[n]!.right + box.left, bottom: boxes[n]!.bottom + box.top }, photo)} ${see}`, not = look.flatMap((one, n) => (one.isWanted ? [] : [line(one, n)]));
    return crossed(await add({ ...state, parent: state.number, did: `draw “${step.as}” of ${step.of}: ${step.words.slice(0, 160)}`, note, pictures: new Map(state.pictures).set(step.as, next), facts: [`Changed: ${look.flatMap((one, n) => (one.isWanted ? [line(one, n)] : [])).join('; ')}. Every other pixel is as it was.${stayed.length ? ` In between, these were given back as they were: ${stayed.join('; ')}.` : ''}${not.length ? ` It also changed this, which was not wanted and was given back: ${not.join('; ')}.` : ''}${by < 1 ? ` The photo is larger than what the model draws: the changed places are ${Math.round(by * 100).toString()} % as sharp.` : ''}`], shows: step.as, near: step.as, usd, ms: Date.now() - began }));
  }

  /** Code arranges, measures, turns, colors and letters. What it gives back are layers: a given picture among them stays the picture it was, with its own layers. */
  async function program(state: State, step: Extract<Step, { do: 'program' }>, note: string): Promise<Crossed<State>> {
    if (!ports.program) return refused('model to step', 'There is no "program" here.');
    const from = step.of ? state.pictures.get(step.of) : undefined, print = JSON.stringify([step.of, step.program, state.number]);
    if (step.of && !from) return refused('model to step', `There is no picture “${step.of}” in s${state.number.toString()}. It has: ${[...state.pictures.keys()].join(', ')}.`);
    const taken = nameTaken(state, step);
    if (taken) return taken;
    if (tried.has(print)) return refused('model to step', 'Just this program ran on just this state before, and comes out the same.');
    ran = true; begun(); tried.add(print);
    const things = [...state.masks.values()].filter(({ picture, seen }) => seen === 'right' && state.pictures.has(picture)), own = (name: string) => (): Pixels => flat(state.pictures.get(name)!);
    const { isLook, made, read, say } = await ports.program({ program: step.program, texts: state.texts, pictures: new Map([...state.pictures.keys()].map((name) => [name, own(name)])), things: things.map(({ cover, name, picture, report, ...size }) => ({ name, cover, box: within({ left: report.box.left - 2, top: report.box.top - 2, right: report.box.right + 2, bottom: report.box.bottom + 2 }, size), from: own(picture) })) }, signal);
    signal.throwIfAborted();
    if (!made) { if (isLook) ran = false; return refused(isLook ? LOOKED : 'program to state', say); }
    const { height, layers, width } = made, joint = 'program to state';
    if (![width, height].every((side) => Number.isInteger(side) && side >= 16 && side <= MOST_SIDE) || width * height > MOST_AREA) return refused(joint, `A picture of ${width.toString()}x${height.toString()} is not possible.`);
    if (layers.length > MOST_LAYERS) return refused(joint, `${layers.length.toString()} layers are too many. Draw small things into one.`);
    const stack: Piece[] = [], facts: string[] = [], over = new Uint8Array(width * height), lies: { name: string; box: Box }[] = [], touching: string[] = [];
    // What an image model drew stays marked as drawn by one, wherever a program puts it.
    const isPainted = [...state.pictures.values()].some(({ name, stack: pieces }) => (read.includes(name) || things.some((one) => one.picture === name && read.includes(one.name))) && pieces.some(({ origin }) => origin === 'painted'));
    let isGround = false, base = from;
    for (const { left, name, pixels, top } of layers) {
      if (pixels.data.length !== pixels.width * pixels.height * 4) return refused(joint, `The layer “${name}” has fewer or more pixels than it says.`);
      const given = [...state.pictures.values()].find((one) => one.width === pixels.width && one.height === pixels.height && read.includes(one.name) && flat(one).data.every((value, at) => value === pixels.data[at]));
      if (given) { if (left === 0 && top === 0 && !stack.length && (given === from || (!from && given.width === width && given.height === height))) { isGround = true; base = given; } stack.push(...given.stack.map((piece) => ({ ...piece, left: piece.left + left, top: piece.top + top }))); continue; }
      const box = boxOf(new Uint8Array(pixels.width * pixels.height).map((_, p) => pixels.data[p * 4 + 3]!), pixels.width, 16);
      if (!box) return refused(joint, `The layer “${name}” is empty.`);
      const at: Box = { left: box.left + left, top: box.top + top, right: box.right + left, bottom: box.bottom + top }, seen = within(at, made), isFull = at.left <= 0 && at.top <= 0 && at.right >= width && at.bottom >= height, isShade = /shadow/iu.test(name);
      if (seen.right <= seen.left || seen.bottom <= seen.top) return refused(joint, `The layer “${name}” lies outside of the picture: at ${at.left.toString()}, ${at.top.toString()} in ${width.toString()}x${height.toString()}.`);
      stack.push({ name, origin: isPainted && !isShade && !isFull ? 'painted' : 'drawn', pixels, left, top, source: null });
      if (isFull) continue;
      const out = [at.left < 0 ? 'left' : '', at.top < 0 ? 'top' : '', at.right > width ? 'right' : '', at.bottom > height ? 'bottom' : ''].filter(Boolean);
      if (out.length && !isShade) facts.push(`“${name}” is cut off at the ${out.join(' and ')} of the picture.`);
      if (!isShade) {
        let both = 0;
        for (let y = seen.top; y < seen.bottom; y += 1) for (let x = seen.left; x < seen.right; x += 1) { const p = y * width + x; if (pixels.data[((y - top) * pixels.width + x - left) * 4 + 3]! < 128) continue; if (over[p]) both += 1; over[p] = 1; }
        if (both > 40) touching.push(name);
        lies.push({ name, box: seen });
      }
    }
    if (from && width === from.width && height === from.height && !isGround) return refused(joint, `The first layer is not “${step.of}” as it was. Give \`await photo('${step.of}')\` unchanged as the first layer, and what you change as layers over it.`);
    if (isGround && stack.length === base!.stack.length) { ran = false; return refused(LOOKED, `The program gave “${base!.name}” back as it was and laid nothing over it.${say ? ` It printed: ${say.slice(0, 600)}` : ''} To see a place sharp, take "look"; when it is right, "finish".`); }
    const next: Picture = { name: step.as, width, height, stack };
    // What is to stay may be laid over itself: what counts is how it looks then.
    if (isGround) for (const name of state.kept) {
      const under = flat(base!), mask = maskFor(joint, state, name, under);
      if (!mask.ok) continue;
      const origin = state.pictures.get(mask.value.picture), was = origin?.width === width && origin.height === height ? flat(origin) : under, now = flat(next), isOther = (p: number): boolean => [0, 1, 2].some((c) => Math.abs(now.data[p * 4 + c]! - was.data[p * 4 + c]!) > MOST_OFF);
      let all = 0, hit = 0;
      mask.value.cover.forEach((value, p) => { if (value < 128) return; all += 1; if (over[p] && isOther(p)) hit += 1; });
      if (hit > all * MOST_OVER_KEPT) return refused(joint, `It covers “${name}”, which was to stay as it is.`);
    }
    facts.unshift(`${[`${width.toString()}x${height.toString()}`, ...lies.map(({ box, name }) => `“${name}” at ${told(box, next)}`)].join(', ')}${isGround ? '; every other pixel is as it was' : ''}.`);
    if (touching.length) facts.push(`“${touching.join('”, “')}” ${touching.length === 1 ? 'covers' : 'cover'} something that lies below.`);
    if (say) facts.push(`It printed: ${say.slice(0, 600)}`);
    return crossed(await add({ ...state, parent: state.number, did: `program “${step.as}”${step.of ? ` of ${step.of}` : ''}`, note, pictures: new Map(state.pictures).set(step.as, next), facts, shows: step.as, near: step.as, usd, ms: Date.now() - began }));
  }

  /** Before, now, and close pairs of what changed and of what lies around it: a shadow left behind is no change. */
  async function judged(picture: Picture): Promise<Wrong[] | 'as given' | null> {
    const first = states[0]!.pictures.get(picture.stack[0]?.source?.picture ?? '') ?? [...states[0]!.pictures.values()][0]!, now = flat(picture), told0 = goals.length ? goals : [{ kind: 'look' as const, words: job.wish }], { lines, wrong: isSize } = sizeSaid(told0, now), sizeWrong = [...isSize, ...groundSaid(job.wish, now)];
    if (first.width !== now.width || first.height !== now.height || !picture.stack[0]?.source) return judgedNew(picture, lines, sizeWrong);
    const before = flat(first), isSame = true, off = apart(before, now).map((by) => (by > 3 ? 1 : 0)), touched = boxOf(off, now.width, 1), spots = isSame ? closeUps(off, now.width, 7) : [];
    if (isSame && !spots.length) return 'as given';
    const pairs = spots.map((spot) => { const area = roomy(spot, now, 0.12), was = view(before, '', area, 480), is = view(now, '', area, 480); return { is, pixels: beside(was.pixels, is.pixels), half: was.pixels.width + GAP }; }), full = view(now, '');
    const words = `The person said: “${job.wish}”\n\nPicture 1: as it was. Picture 2: as it is now.${pairs.length ? ` Then ${pairs.length.toString()} close ${pairs.length === 1 ? 'pair' : 'pairs'}.` : ''}${touched ? ` Measured: only ${Math.ceil(off.reduce((sum, is) => sum + is, 0) / off.length * 100).toString()} % of the pixels changed, all inside ${told(touched, now)} of picture 2; every other pixel is exactly the same, whatever it looks like.` : ''}\n\nIs this true of the picture as it is now?\n${goalWords(lines)}`;
    const look = await askFor({ for: 'result', model: 'small', page: RESULT_PAGE, words, pictures: [view(before, '').pixels, full.pixels, ...pairs.map(({ pixels }) => pixels)] }, (answer) => readResultLook(answer, lines.length));
    if (!look) return null;
    /** From the picture it was seen in to the frame; a pair shows the same place twice. */
    const place = (at: Seen['at']): Box | null => {
      if (!at) return null;
      const pair = pairs[at.on - 3], { bottom, left, right, top } = at.box, by = pair && left >= pair.half - GAP ? pair.half : 0;
      return pair ? boxAt(pair.is, { left: left - by, top, right: right - by, bottom }) : at.on === 2 || (at.on === 1 && isSame) ? boxAt(full, at.box) : null;
    };
    const wrongAt = (say: string, seen: Seen): Wrong => { const at = place(seen.at); return { say: `${say}: ${seen.see}${at ? `, at ${told(at, now)}` : ''}`, at }; };
    const wrong: Wrong[] = [...sizeWrong.map((one) => ({ say: one, at: null })), ...look.lines.flatMap((line, n) => (line.passed ? [] : [wrongAt(`Line ${(n + 1).toString()} is not true yet`, line)])), ...(look.other ? [wrongAt('The person would send it back', look.other)] : []).filter(({ at }) => !isSettled(picture, at))];
    if (wrong.length || !pairs.length) return wrong;
    // Everything is said to be right. Before anybody is told so, somebody else hunts for a fault, in the close-ups alone.
    const hunt = await askFor({ for: 'hunt', model: 'small', page: HUNT_PAGE, words: `Asked for was: “${job.wish}” Each picture is one pair, numbered from 3.`, pictures: pairs.map(({ pixels }) => pixels) }, readHunt);
    if (!hunt) return null;
    return hunt.map((fault) => wrongAt('Somebody who hunted for faults found', fault)).filter(({ at }) => !isSettled(picture, at));
  }

  /** What has no before: the photos it was made from, the whole, and close parts of what lies in it. */
  async function judgedNew(picture: Picture, lines: readonly GoalLine[], sizeWrong: readonly string[]): Promise<Wrong[] | null> {
    const given = [...states[0]!.pictures.values()].slice(0, 8), now = flat(picture), over = new Uint8Array(now.width * now.height);
    for (const { left, pixels, top } of picture.stack) { if (pixels.width >= now.width && pixels.height >= now.height) continue; for (let y = Math.max(0, -top); y < Math.min(pixels.height, now.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, now.width - left); x += 1) if (pixels.data[(y * pixels.width + x) * 4 + 3]! >= 128) over[(y + top) * now.width + x + left] = 1; }
    const all = view(now, '', whole(now), MOST_EDGE), parts = closeUps(over, now.width, 6, Math.max(420, Math.round(Math.max(now.width, now.height) / 4))).map((spot) => view(now, '', roomy(spot, now, 0.12), 480)), seen = [...given.map((one) => view(flat(one), '', whole(one), given.length > 2 ? 320 : 480)), all, ...parts], first = given.length;
    const place = (at: Seen['at']): Box | null => { const one = at && at.on > first ? seen[at.on - 1] : undefined; return at && one ? boxAt(one, at.box) : null; };
    const wrongAt = (say: string, one: Seen): Wrong => { const at = place(one.at); return { say: `${say}: ${one.see}${at ? `, at ${told(at, now)}` : ''}`, at }; };
    const words = `The person said: “${job.wish}”\n\n${first === 1 ? 'Picture 1: the photo' : `Pictures 1 to ${first.toString()}: the photos`} as given. Picture ${(first + 1).toString()}: the new picture, really ${now.width.toString()}x${now.height.toString()}.${parts.length ? ` Then ${parts.length.toString()} close parts of it.` : ''}\n\nIs this true of the new picture?\n${goalWords(lines)}`;
    const look = await askFor({ for: 'result', model: 'small', page: NEW_PAGE, words, pictures: seen.map(({ pixels }) => pixels) }, (answer) => readResultLook(answer, lines.length));
    if (!look) return null;
    const wrong: Wrong[] = [...sizeWrong.map((one) => ({ say: one, at: null })), ...look.lines.flatMap((line, n) => (line.passed ? [] : [wrongAt(`Line ${(n + 1).toString()} is not true yet`, line)])), ...(look.other ? [wrongAt('The person would send it back', look.other)] : []).filter(({ at }) => !isSettled(picture, at))];
    if (wrong.length || !parts.length) return wrong;
    const hunt = await askFor({ for: 'hunt', model: 'small', page: HUNT_NEW_PAGE, words: `Asked for was: “${job.wish}” The parts are numbered from ${(first + 2).toString()}.`, pictures: parts.map(({ pixels }) => pixels) }, readHunt);
    return hunt && hunt.map((fault) => wrongAt('Somebody who hunted for faults found', fault)).filter(({ at }) => !isSettled(picture, at));
  }

  await add({ parent: null, did: 'as given', note: '', texts: job.texts, kept: [], masks: new Map(), facts: [], shows: null, near: null, usd: 0, ms: 0, pictures: new Map(job.pictures.map(({ name, pixels }) => [name, { name, width: pixels.width, height: pixels.height, stack: [{ name, origin: 'photo' as const, pixels, left: 0, top: 0, source: { picture: name, box: whole(pixels), scale: 1 } }] }])) });
  let news = '', show: { file: string; box: Box | null; of?: Picture }[] = [], where: State | null = null, steps = 0;
  try {
    for (let answers = 0; answers < limits.answers; answers += 1) {
      signal.throwIfAborted();
      if (isStuck) return end('limit', `It was sent back twice for the same: ${before}`);
      if (usd >= limits.usd * FOR_STEPS || Date.now() - began >= limits.ms || steps >= limits.steps) break;
      const last = states.at(-1)!, main = last.pictures.get(last.near ?? '') ?? [...last.pictures.values()].at(-1)!, seen: View[] = [], captions: string[] = [];
      const put = (picture: Picture, box: Box | null): void => {
        const pixels = flat(picture), area = box ? within(box, pixels) : whole(pixels);
        if (area.right - area.left < 16 || area.bottom - area.top < 16) return;
        const one = view(pixels, picture.name, area);
        seen.push(one);
        captions.push(`Picture ${seen.length.toString()}: ${picture.name}, ${box ? `closer: ${told(area, pixels)} of it` : 'whole'}, ${dimensionText(one.pixels.width, one.pixels.height, '')}.`);
      };
      const find: FindView = (on, of, from, isLoose) => {
        // A picture lies in the state the answer goes on from.
        const here = states[from ?? last.number] ?? last, picture = here.pictures.get(of);
        if (on === null) return picture ? view(flat(picture), of) : `There is no picture “${of}”. There are: ${[...here.pictures.keys()].join(', ')}.`;
        const one = seen[on - 1];
        if (!one) return `There is no picture number ${on.toString()}; you see ${seen.length.toString()}.`;
        return picture && (picture.width !== one.frame.width || picture.height !== one.frame.height) ? isLoose ? view(flat(picture), of) : `Picture ${on.toString()} shows ${one.of}, not ${of}.` : one;
      };
      for (const picture of answers === 0 ? last.pictures.values() : [main]) if (seen.length < 8) put(picture, null);
      for (const { box, file, of } of show) { const picture: Picture | undefined = of ?? last.pictures.get(file) ?? where?.pictures.get(file); if (picture) put(picture, box); }
      const texts = [...job.texts].map(([name, text]) => fileWords(name, text));
      const words = [`The person says: “${job.wish}”`, ...texts, goals.length ? `doneWhen:\n${goalWords(goals)}` : 'This is your first answer: it needs "doneWhen".', `States:\n${statesWords(states)}`, news && `What came of your last answer:\n${news}`, captions.join('\n'), `${(limits.answers - answers).toString()} answers left. What next?`].filter(Boolean).join('\n\n');
      const read = readReply(await ask({ for: 'steer', model: steer, page: steerPage(ports.paint !== undefined, ports.program !== undefined), words, pictures: seen.map(({ pixels }) => pixels) }), find);
      if (!read.ok) {
        news = await back(read);
        // It gave a place in a picture it did not see: now it does.
        const meant = last.pictures.get(read.of ?? '');
        show = meant && meant !== main ? [{ file: meant.name, box: null }] : [];
        continue;
      }
      const reply = read.value, said: string[] = [];
      show = [...reply.show];
      if (!goals.length && reply.doneWhen) { goals = reply.doneWhen; await store.note({ doneWhen: goals }); }
      // To ask or to stop needs no goals.
      if (!goals.length && (reply.end === null || reply.end.do === 'finish')) { news = await back(refused('model to step', 'The first answer needs "doneWhen": one to six lines.')); continue; }
      let state: State | undefined = reply.from === null ? last : states[reply.from];
      if (!state) { news = await back(refused('model to step', `There is no s${reply.from!.toString()}. The newest is s${last.number.toString()}.`)); continue; }
      state = withAll(state, states);
      where = state;
      let isDone = true;
      for (const step of reply.steps) {
        signal.throwIfAborted();
        steps += 1;
        const kind: string = `${step.do} ${'thing' in step ? step.thing : step.do === 'program' || step.do === 'draw' ? step.of : `${step.of} ${step.masks.join('+') || placeOf(step, state!.pictures.get(step.of))}`}`, result: Crossed<State> = steps > limits.steps ? refused('model to step', 'That is one step too many for one job.') : (failed.get(kind) ?? 0) >= (step.do === 'program' ? MOST_PROGRAMS : MOST_TRIES) ? refused('model to step', `${step.do} failed ${step.do === 'program' ? 'four times' : 'twice'} for this. Take another way.`) : await doStep(state!, step, reply.note);
        // Only what was really done can have failed: a wrong name says nothing about the way.
        if (!result.ok && result.joint === LOOKED) { said.push(result.say); await store.note({ looked: result.say }); isDone = false; break; }
        if (!result.ok && ran) onEvent?.({ kind: 'failed', step });
        if (!result.ok) { if (ran) failed.set(kind, (failed.get(kind) ?? 0) + 1); said.push(`${step.do} “${step.as}” was not done: ${await back(result)}`); isDone = false; break; }
        state = result.value;
        where = state;
        before = '';
        if ((step.do === 'cutout' || step.do === 'mask') && state.masks.get(step.as)?.seen !== 'right') failed.set(kind, (failed.get(kind) ?? 0) + 1);
        said.push(`s${state.number.toString()}: ${state.facts.join(' ')}`);
      }
      news = said.join('\n');
      if (!reply.end || !isDone) continue;
      const { do: how, picture: name, say } = reply.end, picture = name === null ? state.pictures.get(state.near ?? '') ?? main : state.pictures.get(name) ?? states.at(-1)!.pictures.get(name);
      // It may ask or give up only over nothing: what was made is looked at once before that.
      if (how !== 'finish' && (best || !picture || states[0]!.pictures.has(picture.name))) return end(how, say);
      if (!picture) { news = `${news}\n${await back(refused('model to step', `There is no picture “${name!}”.`))}`; continue; }
      const wrong = await judged(picture);
      if (wrong === null) { news = await back(refused('picture to looker', 'The one who judges gave no clear answer. Finish again.')); continue; }
      if (wrong === 'as given') { news = await back(refused('picture to looker', `“${picture.name}” is as it was given: nothing was done to it.`)); continue; }
      // Of two that are equally wrong the one with less done to it.
      if (!best || wrong.length < best.wrong.length) best = { picture, wrong };
      if (wrong.length) onEvent?.({ kind: 'not right', wrong: wrong.map(({ say: one }) => one) });
      if (!wrong.length) return end('done', how === 'finish' ? say : 'It is done as you asked.', picture);
      news = `${news}\n${how === 'finish' ? 'You said it is finished.' : 'You have made something already.'} Somebody else looked at “${picture.name}” and says:\n- ${wrong.map(({ say: one }) => one).join('\n- ')}\nMend these places in that picture ("of": "${picture.name}") and touch no other.`;
      // The places that were named, sharp: whoever is to mend them must see them.
      if (!show.length) show = wrong.flatMap(({ at }) => (at ? [{ file: picture.name, box: roomy(at, picture, 0.6), of: picture }] : [])).slice(0, 2);
    }
    // Out of answers: what was made last may be right all the same.
    const left = lastShown(states);
    if (left && left !== best?.picture) {
      const wrong = await judged(left);
      if (Array.isArray(wrong)) { if (!wrong.length) return end('done', 'It is done.', left); if (!best || wrong.length < best.wrong.length) best = { picture: left, wrong }; }
    }
  } catch (error) {
    if (signal.aborted) return end('stopped', 'Stopped.');
    if (error instanceof Over) return end('limit', 'It did not come out right within its limits.');
    if (error instanceof NoAnswer) return end('paused', error.message);
    throw error;
  }
  return end('limit', 'It did not come out right within its limits.');
}

/** How much the picture changed along the sides of a box, for most of them: a box close around a thing runs through it here and there. */
function groundApart(was: Pixels, now: Pixels, { bottom, left, right, top }: Box): number {
  const all: number[] = [];
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += y < top + 4 || y >= bottom - 4 || x < left + 3 || x >= right - 4 ? 1 : Math.max(1, right - 4 - x)) { const at = (y * was.width + x) * 4; all.push(Math.max(...[0, 1, 2].map((c) => Math.abs(was.data[at + c]! - now.data[at + c]!)))); }
  return all.sort((one, other) => one - other)[all.length >> 1] ?? 0;
}

/** An image model gets no clear pixels: an empty place has the average color of the rest. */
function opaque(from: Pixels): Pixels {
  const sum = [0, 0, 0];
  let all = 0, isClear = false;
  for (let at = 0; at < from.data.length; at += 4) { if (from.data[at + 3]! < 255) isClear = true; else { all += 1; for (let c = 0; c < 3; c += 1) sum[c]! += from.data[at + c]!; } }
  if (!isClear) return from;
  const data = from.data.slice();
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; if (a === 1) continue; for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! * a + (all ? sum[c]! / all : 128) * (1 - a); data[at + 3] = 255; }
  return { ...from, data };
}

/** A mask of a photo says nothing about where a program laid the thing: there its layer is what is meant. */
const onLayers = (said: Refused, { stack }: Picture): Refused => { const laid = stack.filter(({ origin }, n) => n > 0 && origin !== 'photo').map(({ name }) => `“${name}”`); return laid.length ? { ...said, say: `${said.say} In that picture these names stand for what was laid there: ${[...new Set(laid)].slice(0, 20).join(', ')}.` } : said; };

/** A thing that a program laid into a picture is known there by the name of its layer. */
function layerMask(picture: Picture, name: string): Mask | null {
  const piece = picture.stack.find((one, n) => n > 0 && one.name.toLowerCase() === name.toLowerCase()), { height, width } = picture;
  if (!piece) return null;
  const cover = new Uint8Array(width * height), { left, pixels, top } = piece, photo = flat(picture);
  for (let y = Math.max(0, -top); y < Math.min(pixels.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, width - left); x += 1) cover[(y + top) * width + x + left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  const found = reportOn(photo, cover, whole(photo));
  return found && { name, of: piece.name, picture: picture.name, width, height, cover, shadow: null, report: { ...found.report, shadow: 'none' }, seen: 'right', under: underOf(photo, cover) };
}

/** What other ways brought is not lost for this one: a name the state does not have means the newest thing of that name, a mask that is right before one that is wrong. */
function withAll(state: State, states: readonly State[]): State {
  const pictures = new Map(state.pictures), masks = new Map(state.masks);
  for (const other of [...states].reverse()) {
    for (const [name, one] of other.pictures) if (!pictures.has(name)) pictures.set(name, one);
    for (const [name, one] of other.masks) if (!masks.has(name) || (masks.get(name)!.seen !== 'right' && one.seen === 'right')) masks.set(name, one);
  }
  return { ...state, pictures, masks };
}

const around = (line: readonly (readonly [number, number])[]): Box => ({ left: Math.floor(Math.min(...line.map(([x]) => x))), top: Math.floor(Math.min(...line.map(([, y]) => y))), right: Math.ceil(Math.max(...line.map(([x]) => x))), bottom: Math.ceil(Math.max(...line.map(([, y]) => y))) });
/** Roughly where a step without masks works: a way that failed there may do elsewhere. */
function placeOf(step: Extract<Step, { do: 'fill' | 'paint' }>, frame: Picture | undefined): string {
  const points = [...step.outlines, ...(step.do === 'fill' ? step.bits : [])].flat(), middle = (n: 0 | 1): number => { const all = points.map((point) => point[n]); return Math.round((Math.min(...all) + Math.max(...all)) / 2 / (Math.max(frame?.width ?? 1000, frame?.height ?? 1000) / 8)); };
  return points.length ? `at ${middle(0).toString()},${middle(1).toString()}` : '';
}

/** `area` larger at each side that `found` runs into and that is not the photo's own edge; null when it runs into none. */
function roomier(area: Box, found: Box, size: Pixels): Box | null {
  const wide = area.right - area.left, high = area.bottom - area.top, dx = Math.ceil(wide * 0.3), dy = Math.ceil(high * 0.3);
  const box = within({ left: area.left - (found.left <= 1 ? dx : 0), top: area.top - (found.top <= 1 ? dy : 0), right: area.right + (found.right >= wide - 1 ? dx : 0), bottom: area.bottom + (found.bottom >= high - 1 ? dy : 0) }, size);
  return box.left === area.left && box.top === area.top && box.right === area.right && box.bottom === area.bottom ? null : box;
}

const lastShown = (states: readonly State[]): Picture | null => { const state = [...states].reverse().find(({ shows }) => shows !== null); return state?.pictures.get(state.shows!) ?? null; };

/** What lies inside any of the outlines, 255; a pixel counts by its middle. */
function drawn(outlines: readonly (readonly (readonly [number, number])[])[], { height, width }: Pixels): Uint8Array {
  const cover = new Uint8Array(width * height);
  for (const line of outlines) for (let y = 0; y < height; y += 1) {
    const at = y + 0.5, cuts: number[] = [];
    line.forEach(([x1, y1], n) => { const [x2, y2] = line[(n + 1) % line.length]!; if ((y1 <= at) !== (y2 <= at)) cuts.push(x1 + (at - y1) / (y2 - y1) * (x2 - x1)); });
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2) for (let x = Math.max(0, Math.ceil(cuts[k]! - 0.5)); x < Math.min(width, cuts[k + 1]! - 0.5); x += 1) cover[y * width + x] = 255;
  }
  return cover;
}

const GAP = 12;
/** Two pictures side by side with a gap. */
function beside(one: Pixels, other: Pixels): Pixels {
  const width = one.width + other.width + GAP, height = Math.max(one.height, other.height), out: Pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  for (const [from, left] of [[one, 0], [other, one.width + GAP]] as const) for (let y = 0; y < from.height; y += 1) out.data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), (y * width + left) * 4);
  return out;
}
