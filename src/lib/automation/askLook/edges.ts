/**
 * A last look along every edge that a change made. Near misses lie there: a line of the old ground, a chewed edge, a rest, a color that
 * ran over, a shadow cut off; whoever sees the whole passes them over. The small model looks at pieces of all edges, close, and is
 * wrong about half of what it suspects; the large one sees only those few pieces and decides. Measured in docs/adr/2229-draft-ask-follows-every-edge-before-it-says-done.md.
 */
import { blank, cut, scaled } from '@/lib/automation/askChain/picture';
import { view } from '@/lib/automation/askChain/shown';
import type { Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

import { AGAIN, isBig } from './cutsOnly';
import { evenGround, oldAlong, strengthened } from './faint';
import type { Answered, Doubt, FaultKind, Finished, Looked } from './look';
import { madeIn, piecesAlong, piecesOver } from './outline';
import { beside, placeAt } from './pairs';
import { missedSteps } from './steps';

export const EDGES_PAGE = `A program cut, moved, recolored or removed something in a photo for a small shop, and laid the result out. You check the edges of its work under a magnifying glass, before the picture goes to print. You see first what the person gave, small, then the finished picture, small, then pieces of the finished picture, enlarged, each with its number on a white band above it. Where a piece is a pair, the left half is the same place as it was given, and the right half is how it is now.

In each piece follow every edge slowly, from one side of the piece to the other, and look for these faults of the program:
- "rim": a light, dark or colored line, haze or glow of the OLD ground along the edge of a thing, or caught in a gap, loop, link or hole of it
- "torn": an edge that is ragged, chewed, stepped or wavy where the real thing is smooth; a bite out of the thing; loose crumbs or lines beside it
- "rest": something left of what was to go: a piece, its old color, a faint outline, a ghost, a patch or smear where it was
- "color": the new color ran onto a neighboring part, or a part of the thing kept its old color
- "shadow": a shadow that is torn, cut off in a straight or hard line, doubled, or ends in a box
What the real thing shows in the photo as given is no fault: its seams, fringe, wear, print, grain, reflections. A border of the piece cuts through things: that is no fault. A soft shadow that fades out is no fault.

Answer with one JSON object and nothing else:
{"pieces": [{"n": 1, "see": "what the edges look like, in a few words", "fault": "none" or "rim" or "torn" or "rest" or "color" or "shadow", "where": "where in the piece, and what exactly; empty for none", "sure": 0 to 100}, … one for each piece, in order]}
"sure" is how sure you are that the program did this and that the person would see it in print.`;

export const PRINT_PAGE = `A program laid things on a new, even ground. You see the finished picture, then the same picture as a test print: white is exactly the even ground, and the darker, the farther from it, strongly exaggerated, so that the things are black and even the faintest shadow or rest is gray.

Look only at the test print, at the outlines and at everything gray:
- a good shadow has a round, smooth shape and fades out on all sides
- "shadow": gray that breaks off in a straight line, has a corner like a box, or ends ragged, torn or in steps
- "rest": gray crumbs, patches, lines or a haze on the ground that belong to no shadow
- "torn": the black outline of a thing is wavy, chewed or bitten where the finished picture shows a smooth, round or straight thing
Lettering, and what the thing itself is shaped like, is no fault.

Answer with one JSON object and nothing else:
{"faults": [{"fault": "shadow" or "rest" or "torn", "at": [left, top, right, bottom] in pixels of the test print, "where": "what and where, in a few words", "sure": 0 to 100}]}
An empty list when there is none.`;

export const DECIDE_PAGE = `A program made a picture for a person who runs a small shop, and it goes to print, large. Another checker looked at pieces of it under a magnifying glass and suspects faults; many such remarks are wrong. You decide. You see what the person gave, the finished picture, then the pieces of the finished picture, enlarged about two times, each with its number on a white band above it. Where a piece is a pair, the left half is the same place as given, the right half is now.

For each piece look yourself, along every edge in it, whether or not the remark names the right spot:
"see": what is really there, for the person: one plain sentence of at most 16 words that says what is wrong there and where in the whole picture. The place alone tells nobody anything: "a gray smudge under the left foot", not "the left foot, where it meets the floor". No words of the checker. With "none" it says what the remark took for a fault, such as "the seam of the strap, as in the photo".
"flaw": what the program did wrong there:
- "plain": a careful shop owner sees it at once in this piece
- "slight": it is surely there and surely from the program, but thin, pale or small. Fine, even steps along an edge whose line is right are "slight", too: they are the pixels of a small photo, enlarged. Only a bite, a bump, a tooth or a crumb that breaks the line is more
- "none"
Flaws of the program are: a line, haze or glow in the color of the old ground or of the old thing, round a thing or caught in its gaps; an edge that is chewed, bitten, stepped or has loose crumbs or lines beside it, where the real thing is smooth; a rest, a ghost outline or a smeared patch of what was to go; the new color on a part that should not have it, or the old color left on a part; a shadow that is torn into crumbs, or cut off in a straight or hard line.
It is "none" when
- the photo as given shows it in the same way, or it belongs to the thing itself: its highlight, glass, seam, fringe, wear, print, cord, or the light and shadow it stood in
- it is a soft shadow, plain grain, or a slight blur
- it is what they asked for, or only the border of the piece cutting through something.
A remark that names it wrongly is still true when a fault is there: say what it is. When you see something and cannot say what else it is, it is "slight".

Answer with one JSON object and nothing else:
{"pieces": [{"see": "…", "flaw": "plain" or "slight" or "none"}, … one for each piece, in order]}`;

type Asker = (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
interface Suspect { readonly box: Box; readonly kind: FaultKind | 'said'; readonly where: string; readonly sure: number; /** Of the first look: what they asked for is missing. */ readonly doubt?: Doubt; /** The first look named this place, too. */ readonly isSaid?: true }

/** Of the long side, one piece; how many pieces, and how many go with one question: the engine takes twelve pictures, none over 1000. */
const SHARE = 1 / 7, MOST_PIECES = 32, AT_ONCE = 8, PIECE = 480, SMALL = 560, BESIDE = 440, HALF = 494, WHOLE = 1000;
/** Pieces the large model decides about; for several pictures fewer each. */
const MOST_ASKED = 3;
/** So many flaws, each of them slight, are one that the person sees at once, when whoever looked without a magnifying glass named one of them, too. Of others they only read. */
const MANY = 3;
/** Less sure than this the small one is always wrong; of the strengthened picture it is wrong more often. */
const LEAST = 25, LEAST_FAINT = 40;
/** What the first look says without a number stands so high among the others. */
const SAID = 58;
/** The old color along so much of the edge is measured, not suspected. */
const OLD = { asked: { share: 0.2, count: 6 }, sure: { share: 0.3, count: 15 } } as const;
/** Larger pictures are searched in a smaller copy: a fault that counts is seen there, too. */
const MOST_EDGE = 2700;

const sizeOf = ({ height, width }: Pixels): number => Math.max(width, height), isPair = ({ before, now }: Finished): boolean => before !== null && before.width === now.width && before.height === now.height, /** What is shown beside it, place for place. */ besideOf = (one: Finished): Pixels | null => (isPair(one) ? one.before : one.carried ?? null);
const listIn = (answer: string | null, name: string): Record<string, unknown>[] | null => {
  try { const raw: unknown = JSON.parse(answer!.slice(answer!.indexOf('{'), answer!.lastIndexOf('}') + 1)), list = isRecord(raw) ? raw[name] : null; return Array.isArray(list) && list.every(isRecord) ? list : null; } catch { return null; }
};
const textOf = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().slice(0, 240) : ''), numberOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);
const KINDS: readonly unknown[] = ['rim', 'torn', 'rest', 'color', 'shadow'];
const around = ({ before, given, now }: Finished, edge: number): Pixels[] => [before ?? given ?? now, now].map((one) => view(one, '', undefined, edge).pixels);
const pieceOf = (one: Finished, box: Box, edge: number): Pixels => { const is = view(one.now, '', box, edge).pixels, was = besideOf(one); return was ? beside(view(was, '', box, edge).pixels, is) : is; };
/** Around a middle, inside of the picture. */
function square({ height, width }: Pixels, x: number, y: number, side: number): Box { const left = Math.max(0, Math.round(x - side / 2)), top = Math.max(0, Math.round(y - side / 2)); return { left, top, right: Math.min(width, left + Math.round(side)), bottom: Math.min(height, top + Math.round(side)) }; }

/** The digits 1 to 8, five rows of three. */
const DIGITS = ['010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111'], DOT = 5, BAND = DOT * 7;
/** With its number on a white band above it: among many pictures the small model loses count, and tells the fault of one of another. */
function numbered(from: Pixels, n: number): Pixels {
  const out = blank(from.width, from.height + BAND);
  out.data.fill(255);
  out.data.set(from.data, BAND * from.width * 4);
  for (let y = 0; y < DOT * 5; y += 1) for (let x = 0; x < DOT * 3; x += 1) if (DIGITS[n]![Math.floor(y / DOT) * 3 + Math.floor(x / DOT)] === '1') out.data.fill(0, ((y + DOT) * from.width + x + DOT * 2) * 4, ((y + DOT) * from.width + x + DOT * 2) * 4 + 3);
  return out;
}

/** Null when no answer came at all. */
export async function alongEdges(wish: string, finished: Finished, small: Asker): Promise<Suspect[] | null> {
  const { before, now } = finished, by = Math.min(1, MOST_EDGE / sizeOf(now)), less = (one: Pixels): Pixels => (by < 1 ? scaled(one, MOST_EDGE) : one), seen = less(now), old = before && isPair(finished) ? less(before) : null, side = Math.round(sizeOf(seen) * SHARE);
  const made = madeIn(old, seen), boxes = (made ? piecesAlong(made, seen, side, MOST_PIECES) : piecesOver(seen, side, MOST_PIECES)).map(({ bottom, left, right, top }): Box => ({ left: Math.floor(left / by), top: Math.floor(top / by), right: Math.min(now.width, Math.ceil(right / by)), bottom: Math.min(now.height, Math.ceil(bottom / by)) }));
  const groups = Array.from({ length: Math.ceil(boxes.length / AT_ONCE) }, (_, n) => boxes.slice(n * AT_ONCE, (n + 1) * AT_ONCE)), measured = old ? oldAlong(old, seen) : null;
  const all = await Promise.all(groups.map(async (some): Promise<Suspect[] | null> => {
    const answer = await small({ for: 'result', page: EDGES_PAGE, words: `The person said: ${quoted(wish)}\n\nPicture 1: what they gave. Picture 2: the finished picture. Then ${some.length.toString()} pieces of the finished picture, enlarged${besideOf(finished) ? ', each a pair: as given on the left, now on the right' : ''}.`, pictures: [...around(finished, SMALL), ...some.map((box, n) => numbered(pieceOf(finished, box, PIECE), n))] }), said = listIn(answer, 'pieces');
    return said?.length === some.length ? said.flatMap(({ fault, sure, where }, n) => (KINDS.includes(fault) ? [{ box: some[n]!, kind: fault as FaultKind, where: textOf(where), sure: numberOf(sure) }] : [])) : null;
  }));
  if (all.every((one) => one === null)) return null;
  const isOld = measured && measured.count >= OLD.asked.count && measured.share >= OLD.asked.share, isSure = isOld && measured.count >= OLD.sure.count && measured.share >= OLD.sure.share;
  return [...(isOld ? [{ box: square(now, measured.box.left / by + side / by / 4, measured.box.top / by + side / by / 4, side / by * 0.8), kind: 'rim' as const, sure: isSure ? 101 : 100, where: `A program measured the old color of the thing in the pixels just outside of its edge, along ${Math.round(measured.share * 100).toString()} % of it: look for a thin line in that color.` }] : []), ...all.flatMap((one) => one ?? [])];
}

/** A shadow that breaks off is found on a print that strengthens what is faint. */
async function onPrint(wish: string, { now }: Finished, small: Asker): Promise<Suspect[]> {
  const shown = view(now, '', undefined, WHOLE).pixels, ground = evenGround(now);
  if (!ground) return [];
  const by = shown.width / now.width, least = sizeOf(now) * SHARE, said = listIn(await small({ for: 'result', page: PRINT_PAGE, words: `The person said: ${quoted(wish)}\n\nPicture 1: the finished picture. Picture 2: the test print, ${shown.width.toString()} by ${shown.height.toString()} pixels.`, pictures: [view(now, '', undefined, 640).pixels, strengthened(shown, ground)] }), 'faults') ?? [];
  return said.flatMap(({ at, fault, sure, where }): Suspect[] => {
    if (fault !== 'shadow' || numberOf(sure) < LEAST_FAINT || !Array.isArray(at) || at.length !== 4 || !at.every((one) => typeof one === 'number' && Number.isFinite(one))) return [];
    const [left, top, right, bottom] = (at as number[]).map((one) => one / by) as [number, number, number, number];
    return [{ box: square(now, (left + right) / 2, (top + bottom) / 2, Math.min(least * 2, Math.max(least, (right - left) * 1.2, (bottom - top) * 1.2))), kind: 'shadow', sure: numberOf(sure), where: textOf(where) }];
  });
}

/** The surest first, and no two of one place: what else was said of it goes along with the first. `first`: those that are asked about anyway. */
function surest(all: readonly Suspect[], most: number, first: readonly Suspect[] = []): Suspect[] {
  const out: Suspect[] = [...first], room = first.length + most, middle = ({ box }: Suspect): readonly [number, number] => [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  for (const one of all.filter(({ sure }) => sure >= LEAST).sort((a, b) => b.sure - a.sure)) {
    const at = out.findIndex((other) => { const [x, y] = middle(one), [u, v] = middle(other); return Math.abs(x - u) + Math.abs(y - v) < (one.box.right - one.box.left) * 0.6; }), other = out[at];
    if (!other) { if (out.length < room || one.doubt) out.push(one); } else if (one.doubt && other.where !== one.where) out[at] = { ...other, isSaid: true, where: `${other.where} Also said of it: ${one.where}` };
  }
  return out;
}

const PRINTED = ' (here the left half is the piece as it is now, and the right half the same piece as a test print, where white is the even ground and what is faint is strongly exaggerated: a shadow that breaks off in a line, a corner or ragged steps there does so in the picture, too, more faintly, and is a flaw; a round, fading one is none)';
async function decided(wish: string, finished: Finished, suspects: readonly Suspect[], large: Asker, isCuts: boolean): Promise<{ readonly doubts: Doubt[]; readonly answered: Answered[] } | null> {
  if (!suspects.length) return { doubts: [], answered: [] };
  const { now } = finished, was = besideOf(finished), twice = was !== null, ground = suspects.some(({ kind }) => kind === 'shadow') ? evenGround(now) : null, percent = (at: number, of: number): string => Math.round(at / of * 100).toString();
  const lines = suspects.map(({ box, kind, where }, n) => `Piece ${(n + 1).toString()}, at ${percent((box.left + box.right) / 2, now.width)} % from the left and ${percent((box.top + box.bottom) / 2, now.height)} % from the top${kind === 'shadow' && ground ? PRINTED : ''}. The remark: ${where}`).join('\n');
  const said = listIn(await large({
    for: 'result', page: isCuts ? `${DECIDE_PAGE}\n\n${AGAIN}` : DECIDE_PAGE, words: `The person said: ${quoted(wish)}\n\nPicture 1: what they gave. Picture 2: the finished picture. Then ${suspects.length.toString()} pieces${twice ? ', each a pair: as given on the left, now on the right' : ' of the finished picture'}.\n${lines}`,
    pictures: [...around(finished, BESIDE), ...suspects.map(({ box, kind }, n) => { if (kind !== 'shadow' || !ground) return numbered(pieceOf(finished, box, twice ? HALF : SMALL), n); const is = view(now, '', box, HALF).pixels; return numbered(beside(is, view(strengthened(cut(now, box), ground), '', undefined, HALF).pixels), n); })],
  }), 'pieces');
  if (said?.length !== suspects.length) return null;
  // Who takes a remark back says what is there instead. What nobody answered stands, as a slight one.
  const isBack = (n: number): boolean => said[n]!.flaw === 'none' && textOf(said[n]!.see).length > 4;
  const flaws = suspects.flatMap((one, n) => { const { again, flaw, see } = said[n]!; return flaw === 'plain' || flaw === 'slight' || (one.doubt && !isBack(n)) ? [{ one, isPlain: flaw === 'plain', isSlight: isCuts && !(flaw === 'plain' && isBig(again)), see: (flaw === 'none' ? '' : textOf(see)) || one.where }] : []; }), answered = suspects.flatMap((one, n): Answered[] => (isBack(n) ? [{ why: one.where, instead: textOf(said[n]!.see) }] : []));
  // One or two that are hard to see are in right pictures, too: nothing is made anew for them, and the person reads of them.
  const isFaint = !flaws.some(({ isPlain, one }) => isPlain || one.sure > 100) && (flaws.length < MANY || !flaws.some(({ one }) => one.doubt || one.isSaid));
  return { answered, doubts: flaws.map(({ isSlight, one, see }) => ({ place: one.doubt ? one.doubt.place : placeAt(was, now, one.box), why: see, ...(one.kind === 'said' ? {} : { kind: one.kind }), ...(isSlight || isFaint ? { isSlight: true as const } : {}), ...(isFaint ? { isFaint: true as const } : {}) })) };
}

/** What the first look found and what lies along the edges, decided by the large model. `pictures`: finished ones of this wish. `isCuts`: nothing but cut-outs on a plain ground, each looked at all round its edge before (cutsOnly.ts). Without its answer the first look stands. */
export async function lastLook(wish: string, finished: Finished, first: Promise<Looked>, pictures: number, small: Asker, large: Asker, isCuts = false): Promise<Looked> {
  const { before, now } = finished;
  // Nothing was done to it: there is no edge to look at.
  if (before && isPair(finished) && before.data.every((one, at) => one === now.data[at])) return first;
  const [looked, edges, faint] = await Promise.all([first, isCuts ? [] : alongEdges(wish, finished, small), onPrint(wish, finished, small)]);
  const most = pictures === 1 ? MOST_ASKED : pictures <= 3 ? 2 : 1;
  // Whether a step was done is no matter of edges: it is asked on a page of its own, side by side with them.
  const missed = (looked.doubts ?? []).filter(({ isMissed }) => isMissed), said = (looked.doubts ?? []).filter(({ isMissed }) => !isMissed).map((doubt): Suspect => ({ box: doubt.place?.box ?? { left: 0, top: 0, right: now.width, bottom: now.height }, kind: 'said', where: doubt.why, sure: SAID, doubt }));
  const certain = (edges ?? []).filter(({ sure }) => sure >= 100), ahead = [...certain, ...surest(faint, 1)].slice(0, most), asked = surest([...(edges ?? []).filter(({ sure }) => sure < 100), ...said], most - ahead.length, ahead);
  const [decision, { answered: done, doubts: left }] = await Promise.all([decided(wish, finished, asked, large, isCuts), missedSteps(wish, finished, missed, large, isCuts)]);
  // Of a cut-out nobody then has said that it cannot stay as it is.
  if (decision === null) return { ...looked, doubts: looked.doubts && [...left, ...looked.doubts.filter(({ isMissed }) => !isMissed).map((doubt) => (isCuts ? { ...doubt, isSlight: true as const } : doubt))] };
  const { answered, doubts } = decision, line = certain.find(({ sure }) => sure > 100);
  const all = [...(line && !doubts.length ? [{ place: placeAt(before, now, line.box), kind: 'rim' as const, why: 'A thin line in the old color is left along the edge of what was recolored.' }] : []), ...left, ...doubts];
  return { ...looked, doubts: all.length === 0 && looked.doubts === null && edges === null ? null : all, ...(answered.length + done.length ? { answered: [...done, ...answered] } : {}) };
}
