/**
 * What the app's own checks say of the cases that desktop/python/tests/check/cases.py wrote into a folder, as numbers beside that file: the
 * Python checks are held to them. `npx vite-node scripts/pythonChecks/writeAnswers.ts <folder> [<another file for the answers>]`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { boxOf, cut, scaled, scaledPart } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { signsOf } from '@/lib/automation/askLook/signs';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { judged } from '@/lib/automation/askRoad/fillFaults';
import { isUntouched } from '@/lib/automation/askRoad/neverOut';
import { strangeBesideGround } from '@/lib/automation/askRoad/strange';
import { unaskedIn } from '@/lib/automation/askRoad/unasked';
import { withoutHoles } from '@/lib/automation/askRoad/withoutHoles';
import type { CutThing } from '@/lib/automation/cutTool/cutOut';
import { ROUGH_EDGE, roughLine } from '@/lib/automation/cutTool/roughLine';
import { shrunk } from '@/lib/automation/cutTool/small';
import { sureCut } from '@/lib/automation/cutTool/sureCut';
import { heldByCode } from '@/lib/automation/lineRecipe/heldByCode';
import { placeLook } from '@/lib/automation/programBox/kit/clearMask';
import { edgeShare } from '@/lib/automation/programBox/kit/inBox';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { afterAway, afterColor, afterPrint, type LineFault } from '@/lib/automation/programBox/kit/standsBehind';
import { SURE } from '@/lib/automation/programBox/kit/unsure';
import { heldAgainst } from '@/lib/automation/projectGist/against';

interface File extends Size { readonly file: string }
type Four = readonly [number, number, number, number];
interface Args { readonly asked?: string; readonly wish?: string; readonly laid?: readonly Four[]; readonly known?: readonly Four[]; readonly drawn?: boolean; readonly kept_is_rough?: boolean; readonly keeps_color?: boolean; readonly corners?: readonly (readonly number[])[]; readonly at?: readonly [number, number] | null }
interface Case { readonly check: string; readonly name: string; readonly good: boolean | null; readonly print: string; readonly files: Readonly<Record<string, File>>; readonly args: Args }
interface Answer { readonly ok: boolean; readonly [name: string]: unknown }

const [folder, file = join(import.meta.dirname, '../../desktop/python/tests/check/answers.json')] = process.argv.slice(2);
if (!folder) throw new Error('Name the folder that cases.py wrote.');
const PLAIN = 0.5, HALF = 128, PLAN = 1400;
const listOf = ({ bottom, left, right, top }: Box): Four => [left, top, right, bottom], boxFrom = ([left, top, right, bottom]: Four): Box => ({ left, top, right, bottom });
const told = (faults: readonly LineFault[]): readonly unknown[] => faults.map(({ box, kind, strong, sure }) => ({ kind, box: listOf(box), strong, sure }));
const wordsOf = (faults: readonly { readonly why: string; readonly at: Box | null }[]): readonly unknown[] => faults.map(({ at, why }) => ({ why, at: at && listOf(at) }));

function answerOf({ args, check, files }: Case): Answer {
  const bytes = (name: string): Buffer => readFileSync(join(folder!, files[name]!.file));
  const picture = (name: string): Picture => { const { height, width } = files[name]!; return { width, height, left: 0, top: 0, data: new Uint8ClampedArray(bytes(name)) }; };
  const mask = (name: string): Uint8Array => new Uint8Array(bytes(name)), maybe = (name: string): Uint8Array | null => (files[name] ? mask(name) : null);
  const thingOf = (photo: Pixels, cover: Uint8Array): { readonly box: Box; readonly pixels: Pixels } => {
    const box = boxOf(cover, photo.width, 1)!, pixels = cut(photo, box);
    for (let p = 0; p < pixels.width * pixels.height; p += 1) pixels.data[p * 4 + 3] = cover[(Math.floor(p / pixels.width) + box.top) * photo.width + p % pixels.width + box.left]!;
    return { box, pixels };
  };
  /** Faults that count, without those at a place that was cut out to stay: as lineChecks.ts reads them. */
  const plain = (faults: readonly LineFault[], kept: Uint8Array | null, width: number): readonly LineFault[] => faults.filter(({ box: { bottom, left, right, top }, sure }) => {
    let all = 0, many = 0;
    if (kept) for (let y = top; y < bottom; y += 2) for (let x = left; x < right; x += 2) { all += 1; many += Number(kept[y * width + x]! > 127); }
    return sure >= PLAIN && !(kept && many > all / 2);
  });
  const before = picture('before'), copyOf = (cover: Uint8Array) => (size: Size): Uint8Array => shrunk(cover, before, Math.max(size.width, size.height));
  // A layer that was cut out is looked at as if it lay on gray.
  const seen = (one: Picture): Picture => { const data = one.data.slice(); for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) data[at + c] = 128 + (data[at + c]! - 128) * a; data[at + 3] = 255; } return { ...one, data }; };
  switch (check) {
    case 'changed': return { ok: !isUntouched(picture('after'), [before]) };
    case 'not_empty': return { ok: !isEmptied('', picture('after'), [before]) };
    case 'unasked': {
      const thing = { ...thingOf(before, mask('thing')), foot: 0, cutOff: [], exact: false }, faults = unaskedIn(args.wish ?? '', before, picture('after'), { things: [{ words: 'thing', thing }], laid: args.laid?.map(boxFrom), known: args.known?.map(boxFrom) ?? [], isDrawn: args.drawn ?? false });
      return { ok: !faults.length, faults: faults.map(({ box, why }) => ({ why, at: box && listOf(box) })) };
    }
    case 'color': {
      const kept = maybe('kept'), faults = afterColor(seen(before), seen(picture('after')), { color: args.asked!, cover: mask('mask'), kept });
      return { ok: !plain(faults, args.kept_is_rough ? null : kept, before.width).length, faults: told(faults) };
    }
    case 'rest': {
      const cover = mask('mask'), kept = maybe('kept'), was = seen(before), after = seen(picture('after')), { box } = new Mask(before, cover), faults = afterAway(was, after, { cover, box, kept });
      return { ok: !plain(faults, kept, before.width).length, faults: told(faults), pattern: placeLook(was, after, cover, box, kept)?.has ?? null };
    }
    case 'print_place': { const faults = afterPrint(before, picture('after'), { corners: args.corners!, at: args.at ?? null }); return { ok: !plain(faults, null, 0).length, faults: told(faults) }; }
    case 'fill': {
      const photo = scaled(seen(before), PLAN), small = (cover: Uint8Array, least: number): Uint8Array => Uint8Array.from(shrunk(cover, before, PLAN), (one) => Number(one >= least)), held = maybe('stays'), stays = held ? small(held, HALF) : new Uint8Array(photo.width * photo.height), view = scaled(seen(picture('after')), PLAN), place = small(mask('mask'), 1);
      const [{ faults, rough }] = judged(photo, [{ view, place }], stays) as [ReturnType<typeof judged>[number]];
      return { ok: !faults.length, faults, rough, strange: strangeBesideGround(view, place, stays)?.times ?? null };
    }
    case 'rim': {
      const cover = mask('mask'), { box, pixels } = thingOf(before, cover), room = Math.round(Math.max(pixels.width, pixels.height) * 0.12) + 8, one: Pick<CutThing, 'left' | 'pixels' | 'thing' | 'top'> = { left: box.left, top: box.top, pixels, thing: 'thing' };
      const area: Box = { left: Math.max(0, box.left - room), top: Math.max(0, box.top - room), right: Math.min(before.width, box.right + room), bottom: Math.min(before.height, box.bottom + room) }, part = new Uint8Array((area.right - area.left) * (area.bottom - area.top));
      for (let y = area.top; y < area.bottom; y += 1) part.set(cover.subarray(y * before.width + area.left, y * before.width + area.right), (y - area.top) * (area.right - area.left));
      const onEdge = edgeShare(before, cover, box), isRagged = sureCut({ photo: before, one }) !== '', { beside, wavers, worst } = roughLine(scaledPart(before, area, ROUGH_EDGE), shrunk(part, { width: area.right - area.left, height: area.bottom - area.top }, ROUGH_EDGE));
      return { ok: onEdge >= SURE && !isRagged, on_edge: onEdge, isRagged, worst, wavers, beside, hasHoles: withoutHoles(before, { box, pixels }) !== null };
    }
    case 'pasted': { const signs = signsOf(before, picture('after')); return { ok: !signs.length, faults: signs.map(({ box, kind, words }) => ({ kind, box: listOf(box), words })) }; }
    case 'ground': case 'thing': case 'untouched': {
      const { faults, ground, shade } = heldAgainst('', before, picture('after'), copyOf(mask('mask')), { hasNewGround: check === 'ground', keepsColor: check === 'thing' && args.keeps_color !== false, keepsRest: check === 'untouched' });
      return { ok: !faults.length, faults: wordsOf(faults), ...(check === 'ground' ? { ground, shade } : {}) };
    }
    case 'whole': { const { faults } = heldByCode('', before, before, copyOf(mask('mask')), 'photo.ground({size: 1})'); return { ok: !faults.some(({ why }) => /stands on feet|cuts it off/u.test(why)), faults: wordsOf(faults.filter(({ why }) => /stands on feet|cuts it off/u.test(why))) }; }
    default: throw new Error(`No check is called ${check}.`);
  }
}

const cases = JSON.parse(readFileSync(join(folder, 'cases.json'), 'utf8')) as readonly Case[];
const answers = cases.map((one) => ({ check: one.check, name: one.name, print: one.print, ...answerOf(one) }));
writeFileSync(file, `[\n${answers.map((one) => JSON.stringify(one)).join(',\n')}\n]\n`);
console.log(`${answers.length.toString()} cases answered`);
