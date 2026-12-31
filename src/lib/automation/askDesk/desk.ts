/**
 * The desk of the free way (docs/adr/2244-draft-hard-requests-are-worked-on-at-a-desk-that-the-model.md): the model leads, and here stands what it has in its hands. `run` starts a
 * program in the box, and what that keeps stays for the next one; `look` shows anything that is there; `finish` hands over, `ask` asks.
 * Our code chooses no step. It says plainly what happened, and checks what is handed over.
 */
import { blank, scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Thing } from '@/lib/automation/askRoad/contract';
import { NotDrawnYet, runInPasses, type PassJob } from '@/lib/automation/askRoad/passes';
import { isKeptName, KEPT, KEPT_LIST, nameOfOut, type KeptFacts, type KeptSaid } from '@/lib/automation/programBox/keptNames';
import { findName } from '@/lib/automation/programBox/kit/folder';
import { isPicture } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome, type ProgramBoxPlace, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { dimensionText } from '@/lib/shell/copyFormat';
import { isRecord } from '@/lib/guards';

import { ALL_FACTS, isFrom, outsideFacts, placeFacts, rimFacts, signFacts, Told, Ways, type Facts } from './facts';
import { findThings, sheetOf, toldThings, type FoundThing } from './found';
import { piecesOf } from './freshEye';
import { LinesLeft } from './linesLeft';
import { BESIDE_EDGE, difference, LINE_TIMES, placeOf, RESULT_TIMES, ruled, timesOf, VIEW_EDGE } from './ruled';
import { saidAtDesk } from './page';

type Outside = Exclude<ProgramBoxResult, { kind: 'layer' | 'move' | 'picture' }>;
export interface KeptPicture { readonly pixels: Pixels; readonly facts: KeptFacts; readonly laid?: readonly ProgramBoxPlace[]; /** Shown since it is as it is. */ isSeen: boolean; /** What it holds in memory, where that is not all its pixels. */ readonly held?: () => number }
/** All that stood on a desk when a wish was done, for the next words about the same photo. */
export interface DeskLeft { readonly pictures: ReadonlyMap<string, KeptPicture>; readonly values: ReadonlyMap<string, unknown>; readonly lines: LinesLeft; readonly found: { readonly shown: Shown; readonly words: string; readonly raw: readonly FoundThing[]; /** Where each stands in the photo. */ readonly things: readonly { readonly name: string; readonly box: ProgramBoxPlace }[] } | null }
/** A mask of a large photo is a hundred megabytes as a picture, and of several that are found one or two are used: each becomes one when it is asked for. */
export function foundMask(cover: Uint8Array, { height, width }: Pixels, of: string): KeptPicture {
  let made: Pixels | null = null;
  return {
    get pixels() { if (!made) { const data = new Uint8ClampedArray(cover.length * 4), all = new Uint32Array(data.buffer); for (let p = 0; p < cover.length; p += 1) all[p] = cover[p]! * 0x10101 + 0xff000000; made = { width, height, data }; } return made; },
    held: () => made?.data.byteLength ?? 0, facts: { left: 0, top: 0, isMask: true, of }, isSeen: true,
  };
}
/** Where a photo is not shown as large as it is: a place that is read off the picture itself, and not off its ruler, is another one in a program. */
const viewNote = ({ height, width }: Pixels, edge: number): string => { const by = timesOf({ left: 0, top: 0, right: width, bottom: height }, edge); return by === 1 ? '' : `, shown at ${Math.round(by * 100).toString()} %: a place read off this picture itself is × ${(1 / by).toFixed(2)} in a program, as the ruler counts`; };
function isSame(one: Pixels, other: Pixels): boolean {
  if (one.width !== other.width || one.height !== other.height) return false;
  for (let at = 0; at < one.data.length; at += 1) if (one.data[at] !== other.data[at]) return false;
  return true;
}
export interface Shown { readonly pixels: Pixels; readonly shows: string }
export interface DeskReply { readonly words: string; readonly pictures: readonly Shown[]; readonly isError?: true }
/** What the box may read of the desk besides the given files, and who hears of each result as it leaves the box. */
export interface DeskFiles { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; /** The given photos as they stand on this desk, where that is not as they were given. */ readonly photo?: (name: string) => Promise<Pixels | null>; readonly onResult: (result: ProgramBoxResult) => void }
export interface DeskJob extends Omit<PassJob, 'isLast' | 'run' | 'standsBy' | 'without'> {
  readonly files: readonly string[];
  readonly run: (program: string, tools: ProgramBoxTools, desk: DeskFiles) => Promise<ProgramBoxOutcome>;
  /** So many pictures go with one answer of the desk: what is over it would be gone before anybody saw it. */
  readonly mostShown?: number;
  /** The finder, where it is on this Mac already; null when it is not, and nothing is fetched for it. */
  readonly standsOut?: (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array | null>;
  /** What stands in the photo, where somebody has looked already or looks elsewhere (foundAside.ts); without it the desk looks itself. */
  readonly things?: (photo: Pixels, signal: AbortSignal) => Promise<readonly FoundThing[]>;
  /** Which free facts are told; all, when it says nothing. */
  readonly facts?: Partial<Facts>;
}

const MOST_HELD = 1_500_000_000, MOST_LOOKS = 6, MOST_SHOWN = 12, MOST_MEASURED = 3;
const DIED: Readonly<Partial<Record<ProgramBoxError['code'], string>>> = {
  time: 'It ran longer than a minute and was ended. Do less in one program, or work on a part, or on a smaller copy.',
  memory: 'It needed too much memory. Work on a part, or on a smaller copy.',
  crashed: 'It ended without a word, most likely for want of memory. Work on a part, or on a smaller copy.',
};
const NOT_SHARP = ', and in light blue where it goes on faintly outside of that';
const percent = (box: ProgramBoxPlace, edge: number): string => `, at ${Math.round(timesOf(box, edge, RESULT_TIMES) * 100).toString()} %`;
const boxText = ({ bottom, left, right, top }: ProgramBoxPlace): string => `[${[left, top, right, bottom].map(Math.round).join(', ')}]`;
/** A color as it is written beside a number: its name, then itself. */
const isResult = (name: string, { facts }: KeptPicture): boolean => /^result/iu.test(name) && !facts.isMask;
const plain = (name: string): string => name.replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '');

export class Desk {
  /** By name, the last one kept under it. */
  readonly pictures = new Map<string, KeptPicture>();
  readonly values = new Map<string, unknown>();
  /** Photoshop files, lists and the like, as a program saved them. */
  readonly others = new Map<string, Outside>();
  readonly programs: string[] = [];
  /** Names of what the last program kept. */
  /** What the lines of earlier programs left. */ private readonly lines: LinesLeft;
  private found: DeskLeft['found'] = null;
  private lastMade: readonly string[] = [];
  /** Pictures that were shown since the last answer of whoever leads. */
  private shown = 0;
  /** Views that were made, but that nobody has got yet. */
  private readonly onTheWay = new Set<KeptPicture>();
  private readonly ways = new Ways();
  private readonly told = new Told();
  private readonly facts: Facts;
  constructor(private readonly job: DeskJob, before?: DeskLeft) {
    this.facts = { ...ALL_FACTS, ...job.facts }; this.lines = before?.lines ?? new LinesLeft(); this.found = before?.found ?? null;
    for (const [name, one] of before?.pictures ?? []) this.pictures.set(name, one);
    for (const [name, value] of before?.values ?? []) this.values.set(name, value);
  }
  newTurn(): void { this.shown = 0; for (const one of this.onTheWay) one.isSeen = true; this.onTheWay.clear(); }

  private files(onResult: DeskFiles['onResult']): DeskFiles {
    const said = new Map<string, KeptSaid>([...[...this.values].map(([name, value]) => [name, { is: 'value', value }] as const), ...[...this.pictures].map(([name, { facts }]) => [name, { is: 'picture', facts }] as const)]);
    return {
      names: [KEPT_LIST, ...[...said.keys()].map((name) => `${KEPT}${name}.json`), ...[...this.pictures.keys()].map((name) => `${KEPT}${name}.png`), ...this.lines.names], onResult: (one) => { if (!this.lines.take(one)) onResult(one); },
      read: (name) => {
        if (name === KEPT_LIST) return { bytes: new TextEncoder().encode(JSON.stringify(Object.fromEntries([...this.pictures].flatMap(([own, { facts: { line } }]) => (line === undefined ? [] : [[line, own]]))))) };
        const line = this.lines.read(name);
        if (line) return { bytes: line };
        const own = plain(name.slice(KEPT.length)), picture = name.endsWith('.png') ? this.pictures.get(own)?.pixels : undefined;
        if (picture) return { width: picture.width, height: picture.height, data: new Uint8Array(picture.data.buffer, picture.data.byteOffset, picture.data.byteLength) };
        const one = name.endsWith('.json') ? said.get(own) : undefined;
        return one ? { bytes: new TextEncoder().encode(JSON.stringify(one)) } : null;
      },
    };
  }

  /** A thing that a program made and kept, at its place in a photo of that size. */
  private thing(name: string, on: { readonly width: number; readonly height: number }): Thing | null {
    const one = isKeptName(name) ? this.pictures.get(plain(name.slice(KEPT.length))) : undefined;
    if (!one || one.facts.isMask) return null;
    const { facts: { cutOff = [], foot, left, top }, pixels } = one, box = { left, top, right: left + pixels.width, bottom: top + pixels.height };
    if (left < 0 || top < 0 || box.right > on.width || box.bottom > on.height) return null;
    let isClear = false;
    for (let at = 3; at < pixels.data.length && !isClear; at += 4) isClear = pixels.data[at]! < 128;
    return isClear ? { box, pixels, foot: foot ?? box.bottom, cutOff: cutOff as Thing['cutOff'], exact: false } : null;
  }
  /** Without what was kept once a stand-in was in hand: that is worth nothing when the run does not come to its end. */
  private static sure(results: readonly ProgramBoxResult[]): ProgramBoxResult[] {
    const doubtful = new Set(results.flatMap((one) => { if (one.kind !== 'file' || nameOfOut(one.name) === null) return []; const said = JSON.parse(new TextDecoder().decode(one.bytes)) as KeptSaid; return (said.is === 'picture' ? said.facts.mayStandIn : said.is === 'value' && said.mayStandIn) ? [one.name.slice(0, -5)] : []; }));
    return results.filter((one) => nameOfOut('name' in one ? one.name : '') !== null && !doubtful.has(('name' in one ? one.name : '').replace(/\.(?:json|png)$/u, '')));
  }
  /** What came out of the box, taken in; and the names of it. */
  private take(results: readonly ProgramBoxResult[]): string[] {
    const facts = new Map<string, KeptFacts>(), names: string[] = [], put = (name: string): void => { if (!names.includes(name)) names.push(name); };
    for (const one of results) {
      if (one.kind === 'layer' || one.kind === 'move') continue;
      const name = nameOfOut(one.name);
      if (name === null) { if (one.kind !== 'picture') { this.others.set(one.name, one); put(one.name); } continue; }
      if (/^found\d+$/u.test(name)) this.lines.clear();
      if (one.kind === 'picture') {
        this.values.delete(name); this.pictures.delete(name);
        this.pictures.set(name, { pixels: { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }, facts: facts.get(one.name.slice(0, -4)) ?? { left: 0, top: 0 }, ...(one.laid ? { laid: one.laid } : {}), isSeen: false });
        put(name);
      } else {
        const said = JSON.parse(new TextDecoder().decode(one.bytes)) as KeptSaid;
        if (said.is === 'picture') { facts.set(one.name.slice(0, -5), said.facts); continue; }
        this.pictures.delete(name); this.values.delete(name);
        if (said.is === 'value') { this.values.set(name, said.value); put(name); } else names.splice(0, names.length, ...names.filter((other) => other !== name));
      }
    }
    return names;
  }
  /** A picture that nothing at this desk made: it lies here as if it had been kept. */
  lay(name: string, pixels: Pixels, known: Omit<KeptPicture, 'pixels'> = { facts: { left: 0, top: 0 }, isSeen: false }): KeptPicture { const one = { ...known, pixels }; this.values.delete(name); this.pictures.delete(name); this.pictures.set(name, one); return one; }
  /** The oldest go when too much is held. */
  private makeRoom(fresh: readonly string[]): string[] {
    const gone: string[] = [];
    // Results stay whatever they weigh, and so does what the last program made: only what may go is counted.
    const old = [...this.pictures].filter(([name]) => !/^result/iu.test(name) && !fresh.includes(name));
    const weighs = (one: KeptPicture): number => one.held?.() ?? one.pixels.data.byteLength;
    let held = old.reduce((sum, [, one]) => sum + weighs(one), 0);
    for (const [name, one] of old) { if (held <= MOST_HELD) break; held -= weighs(one); this.pictures.delete(name); gone.push(name); }
    return gone;
  }
  private saysOf(name: string): string {
    const one = this.pictures.get(name);
    if (!one) return this.values.has(name) ? `${name} (a value)` : name;
    const { facts: { foot, isMask, left, top }, pixels: { height, width } } = one;
    return `${name} ${isMask ? 'a mask ' : ''}${dimensionText(width, height)}${left || top ? ` at ${left.toString()}, ${top.toString()}` : ''}${foot === undefined ? '' : `, foot ${foot.toString()}`}`;
  }
  /** All that is kept, in one line. */
  list(): string { return [...this.pictures.keys(), ...this.values.keys(), ...this.others.keys()].map((name) => this.saysOf(name)).join(' · ') || 'nothing'; }

  /** What stands in the one given photo, found before anybody is asked: numbered on one picture, and kept as `found1`, `found2`, … for `found[1]` (kit/found.ts). */
  async find(): Promise<DeskLeft['found']> {
    if (this.found) return this.found;
    const [name, ...others] = this.job.files.filter(isPicture), photo = name !== undefined && !others.length ? await this.job.photo(name) : null;
    if (!photo) return null;
    const things = await (this.job.things ? this.job.things(photo, this.job.signal) : findThings(photo, this.job.standsOut, this.job.signal)).catch((error: unknown) => { if (this.job.signal.aborted) throw error; return []; });
    if (!things.length) return null;
    for (const [n, { cover }] of things.entries()) this.pictures.set(`found${(n + 1).toString()}`, foundMask(cover, photo, name!));
    this.found = {
      shown: { pixels: sheetOf(photo, things), shows: `What is found in ${name!} already, each with its number, all else veiled` },
      words: toldThings(things), raw: things, things: things.map(({ box }, n) => ({ name: `found[${(n + 1).toString()}]`, box })),
    };
    return this.found;
  }
  /** For the next words about the same photo, as it is now: what is done here later changes nothing of it. What went out is the `result` they begin with, and has a line only when a line made it. */
  left(out: Pixels | null): DeskLeft {
    const isOut = ({ pixels }: KeptPicture): boolean => isSame(pixels, out!), pictures = new Map(this.pictures), now = pictures.get('result');
    if (out && !(now && isOut(now))) {
      const its = [...pictures].find(([name, one]) => name !== 'result' && !one.facts.isMask && isOut(one))?.[1];
      pictures.set('result', { pixels: out, facts: its?.facts ?? { left: 0, top: 0 }, isSeen: true });
    }
    return { pictures, values: new Map(this.values), lines: this.lines, found: this.found };
  }
  /** What the last program made to be handed over. */
  madeResults(): string[] { return this.lastMade.filter((name) => { const one = this.pictures.get(name); return one !== undefined && isResult(name, one); }); }

  async run(program: string): Promise<DeskReply> {
    const caught: ProgramBoxResult[] = [], from = Date.now(), since = (): string => `${((Date.now() - from) / 1000).toFixed(1)} s`;
    let isStandIn = false, isKilled = false, trouble = '', printed = '';
    this.programs.push(program);
    // The same name may hold another picture by now.
    for (const name of this.job.memory.prints.keys()) if (isKeptName(name)) this.job.memory.prints.delete(name);
    const photo = (name: string): Promise<Pixels | null> => (isKeptName(name) ? Promise.resolve(this.pictures.get(plain(name.slice(KEPT.length)))?.pixels ?? null) : this.job.photo(name));
    try {
      // What it hands back, or what its last step made, is its `result`. On the same line, so that a mistake keeps its number.
      const outcome = await runInPasses(`await handedBack(await (async () => {${program}\n})());`, { ...this.job, ports: { ...this.job.ports, inOwnPixels: true }, photo, madeThing: (name, on) => this.thing(name, on), run: (text, tools) => {
        caught.length = 0; isStandIn = false;
        return this.job.run(text, { ...tools, answer: async (question, signal) => { const given = await tools.answer(question, signal); if (typeof given.header.refused !== 'string' && typeof given.header.step !== 'string') isStandIn = true; return given; } }, this.files((one) => { caught.push(one); }));
      } });
      printed = saidAtDesk(outcome.printed);
    } catch (error) {
      if (this.job.signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
      printed = saidAtDesk(error.printed);
      isKilled = error.code === 'time' || error.code === 'memory' || error.code === 'crashed';
      if (isStandIn || error instanceof NotDrawnYet) caught.splice(0, caught.length, ...Desk.sure(caught));
      trouble = error.code === 'program' ? `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${saidAtDesk(error.detail)}` : DIED[error.code] ?? `The box could not run it (${error.code}${error.detail ? `: ${error.detail}` : ''}).`;
    }
    const names = this.lastMade = this.take(caught), gone = this.makeRoom(names), facts = await this.measured(names).catch((error: unknown) => { if (this.job.signal.aborted) throw error; return [] as string[]; });
    return {
      ...(trouble ? { isError: true as const } : {}), pictures: [],
      words: [
        trouble ? `${trouble}\n${names.length ? `Kept before that: ${names.map((name) => this.saysOf(name)).join(' · ')}. ` : ''}What was kept earlier is still there.${isKilled ? ' What this program kept after it last read a photo or called a photo tool is lost.' : ''}` : `It ran to its end in ${since()}.${names.length ? ` Kept: ${names.map((name) => this.saysOf(name)).join(' · ')}` : ''}`,
        ...(printed ? [`It printed:\n${printed}`] : !trouble && !names.length ? ['It kept and printed nothing.'] : []), ...(gone.length ? [`Too much was kept, so the oldest is gone: ${gone.join(', ')}.`] : []), ...facts,
      ].join('\n'),
    };
  }

  /** What is measured, for nothing, on what a program just kept: at the most three lines, and none when nothing is found. */
  private async measured(names: readonly string[]): Promise<string[]> {
    if (!this.facts.rim && !this.facts.outside) return [];
    const made = names.flatMap((name) => { const one = this.pictures.get(name); return one && !one.facts.isMask ? [{ name, one }] : []; }).slice(-MOST_MEASURED), lines: string[] = [];
    if (!made.length) return [];
    const photos = (await Promise.all(this.job.files.slice(0, MOST_SHOWN).map(async (name) => ({ name, pixels: await this.job.photo(name) })))).flatMap(({ name, pixels }) => (pixels ? [{ name, pixels }] : []));
    for (const { name, one: { facts: { left, top }, pixels } } of made) {
      const box = { left, top, right: left + pixels.width, bottom: top + pixels.height };
      if (!/^result/iu.test(name)) { const thing = this.facts.rim ? this.thing(`${KEPT}${name}.png`, { width: box.right, height: box.bottom }) : null, from = thing && photos.find((photo) => isFrom(photo.pixels, { box, pixels })); if (from) lines.push(rimFacts(name, from.pixels, { box, pixels }, this.told)); continue; }
      const own = photos.find((photo) => photo.pixels.width === pixels.width && photo.pixels.height === pixels.height && isFrom(photo.pixels, { box, pixels })) ?? (photos.length === 1 ? photos[0]! : null);
      if (this.facts.outside && own) lines.push(outsideFacts(name, own.name, own.pixels, pixels));
      if (this.facts.rim) lines.push(signFacts(name, own && own.pixels, pixels, this.told));
    }
    return lines.filter(Boolean).slice(0, 3);
  }
  /** What is kept under that name, with or without an ending; a dash, a space or a capital more or less is no other name while only one fits. */
  keptName(name: string): string | null {
    const held = [...this.pictures.keys()], like = (one: string): string => plain(one).toLowerCase().replace(/[-_\s]+/gu, ' ').trim(), close = held.filter((one) => like(one) === like(name));
    return held.find((one) => one === name) ?? held.find((one) => one === plain(name)) ?? (close.length === 1 ? close[0]! : null);
  }
  /** A given photo or a kept picture, by its name with or without an ending. */
  private async pictureOf(name: unknown): Promise<{ readonly name: string; readonly pixels: Pixels; readonly kept: KeptPicture | null }> {
    // A given file in its full name is that file, also when something is kept under the same word: `readPicture` reads it so, too.
    const wanted = typeof name === 'string' ? name : '', kept = this.job.files.includes(wanted) ? null : this.keptName(wanted), own = kept === null ? undefined : this.pictures.get(kept);
    if (own) return { name: kept!, pixels: own.pixels, kept: own };
    const file = findName(this.job.files, wanted) ?? this.job.files.find((one) => plain(one).toLowerCase() === plain(wanted).toLowerCase()), pixels = file === undefined ? null : await this.job.photo(file);
    if (!pixels) throw new Error(`There is no picture “${wanted}”. Given: ${this.job.files.slice(0, 40).join(', ')}. Kept: ${this.list()}.`);
    return { name: file!, pixels, kept: null };
  }
  /** What a line is drawn from: a mask, or a cut-out laid where it was in its photo; as large as that photo. */
  private async lineOf(name: unknown, over: Pixels): Promise<Pixels> {
    const { kept, name: called, pixels } = await this.pictureOf(name), size = { width: over.width, height: over.height };
    if (kept?.facts.isMask && pixels.width === size.width && pixels.height === size.height) return pixels;
    const out = blank(size.width, size.height), left = kept?.facts.left ?? 0, top = kept?.facts.top ?? 0;
    if (!kept || kept.facts.isMask || left + pixels.width > size.width || top + pixels.height > size.height) throw new Error(`“${called}” is no mask of this picture and nothing cut out of it, so its line cannot be drawn there.`);
    for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) { const a = pixels.data[(y * pixels.width + x) * 4 + 3]!; if (a) out.data.set([255, 255, 255, a], ((y + top) * size.width + x + left) * 4); }
    return out;
  }
  /** The photo a result was made of: the one of its size, or the only one. */
  private async photoOf(pixels: Pixels): Promise<Pixels | null> {
    const like = (await Promise.all(this.job.files.slice(0, MOST_SHOWN).map((name) => this.job.photo(name)))).filter((one): one is Pixels => one !== null && one.width === pixels.width && one.height === pixels.height);
    return like.length === 1 ? like[0]! : null;
  }
  /**
   * What the last program kept as a result, by itself: whole, and where it changed in pieces, near its own size. Nearly every program was
   * followed by a step that only asked for this. What does not fit beside the views that were asked for is left out.
   */
  async lookAtMade(asked: unknown): Promise<readonly Shown[]> {
    const made = this.lastMade.flatMap((name) => { const one = this.pictures.get(name); return one && isResult(name, one) ? [{ name, one }] : []; }), most = this.job.mostShown ?? MOST_SHOWN, seen = (Array.isArray(asked) ? asked as unknown[] : [asked]).flatMap((one) => (isRecord(one) && typeof one.of === 'string' && !Array.isArray(one.at) && !one.line && !one.strong ? [plain(one.of)] : [])), out: Shown[] = [];
    for (const { name, one } of made) {
      if (seen.includes(name) || this.shown + 1 > most) continue;
      const box = placeOf(null, one.pixels);
      out.push({ pixels: ruled(one.pixels, box, VIEW_EDGE, undefined, false, RESULT_TIMES), shows: `${name} as it is now, the whole${percent(box, VIEW_EDGE)}` });
      this.shown += 1;
      this.onTheWay.add(one);
    }
    if (made.length !== 1) return out;
    const { name, one } = made[0]!, pieces = piecesOf({ before: await this.photoOf(one.pixels), now: one.pixels });
    if (this.shown + pieces.length > most) return out;
    for (const box of pieces) out.push({ pixels: ruled(one.pixels, box, BESIDE_EDGE, undefined, false, RESULT_TIMES), shows: `${name}, where it changed, ${boxText(box)}${percent(box, BESIDE_EDGE)}` });
    this.shown += pieces.length;
    return out;
  }
  /** One or several views: `{of, at, against, line, strong}` each. */
  async look(input: unknown): Promise<DeskReply> {
    const wanted = Array.isArray(input) ? input as unknown[] : [input], all = wanted.slice(0, MOST_LOOKS), pictures: Shown[] = [], words: string[] = [], left: unknown[] = wanted.slice(MOST_LOOKS), most = this.job.mostShown ?? MOST_SHOWN;
    if (!all.length) return { words: 'look needs `views`: a list such as [{"of": "result", "at": [left, top, right, bottom]}].', pictures: [], isError: true };
    for (const one of all) {
      const needs = isRecord(one) && one.against ? 3 : 1;
      if (this.shown + needs > most) { left.push(one); continue; }
      const before = pictures.length;
      try {
        const { against, at, line, of } = isRecord(one) ? one : { of: one, at: undefined, against: undefined, line: undefined }, now = await this.pictureOf(of), place = Array.isArray(at) && at.length === 4 && at.every((value) => typeof value === 'number' && Number.isFinite(value)) ? at as number[] : null, box = placeOf(place, now.pixels), where = `${now.name}, ${place ? `the place ${boxText(box)}` : `the whole, ${dimensionText(now.pixels.width, now.pixels.height)}`}`;
        const edge = all.length > 2 ? BESIDE_EDGE : VIEW_EDGE;
        if (typeof line === 'string' && line) pictures.push({ pixels: ruled(now.pixels, box, edge, await this.lineOf(line, now.pixels), false, LINE_TIMES), shows: `${where}, with the rim of ${line} as a line in magenta${NOT_SHARP}` });
        else if (against === undefined || against === null || against === '') pictures.push(isRecord(one) && one.strong === true ? { pixels: ruled(now.pixels, box, edge, undefined, true), shows: `${where}, its contrast raised` } : now.kept && isResult(now.name, now.kept) ? { pixels: ruled(now.pixels, box, edge, undefined, false, RESULT_TIMES), shows: `${where}${percent(box, edge)}` } : { pixels: ruled(now.pixels, box, edge), shows: where });
        else {
          const was = await this.pictureOf(against);
          if (was.pixels.width !== now.pixels.width || was.pixels.height !== now.pixels.height) {
            words.push(`${was.name} is ${dimensionText(was.pixels.width, was.pixels.height)} and ${now.name} ${dimensionText(now.pixels.width, now.pixels.height)}, so there is no difference to show.`);
            pictures.push({ pixels: ruled(was.pixels, placeOf(null, was.pixels), BESIDE_EDGE), shows: `${was.name}, the whole` }, { pixels: ruled(now.pixels, box, BESIDE_EDGE), shows: where });
          } else {
            const { box: changed, picture, share } = difference(was.pixels, now.pixels, box);
            words.push(changed ? `Between ${was.name} and ${now.name}${place ? ' in this place' : ''} ${(share * 100).toFixed(share < 0.1 ? 2 : 0)} % of the pixels differ, all inside ${boxText(changed)}.` : `Between ${was.name} and ${now.name}${place ? ' in this place' : ''} nothing differs.`);
            pictures.push({ pixels: ruled(was.pixels, box, BESIDE_EDGE), shows: `${was.name}, the same place` }, { pixels: ruled(now.pixels, box, BESIDE_EDGE), shows: where }, { pixels: ruled(picture, box, BESIDE_EDGE), shows: 'what differs, lightest where it is most' });
          }
        }
        if (place) words.push(...[this.facts.place ? `${where}: ${placeFacts(now.pixels, box)}` : '', this.facts.twice && now.kept ? this.ways.again(now.name, box, this.programs) : ''].filter((text) => text && !text.endsWith(': ')));
        if (now.kept) this.onTheWay.add(now.kept);
      } catch (error) { if (this.job.signal.aborted) throw error; words.push(error instanceof Error ? error.message : String(error)); }
      this.shown += pictures.length - before;
    }
    if (left.length) words.push(`Not shown, for so much does not fit into one answer: ${left.map((one) => JSON.stringify(one)).join(', ').slice(0, 600)}. Ask for these next.`);
    return { words: words.join('\n'), pictures, ...(pictures.length ? {} : { isError: true as const }) };
  }
  /** The first sight of the given photos: two large, some smaller, and of very many only their names. */
  async first(): Promise<readonly Shown[]> {
    const photos = (await Promise.all(this.job.files.slice(0, 12).map(async (name) => [name, await this.job.photo(name)] as const))).filter((one): one is readonly [string, Pixels] => one[1] !== null);
    return photos.map(([name, pixels]) => ({ pixels: photos.length <= 4 ? ruled(pixels, placeOf(null, pixels), photos.length <= 2 ? VIEW_EDGE : BESIDE_EDGE) : scaled(pixels, 360), shows: `${name}, ${dimensionText(pixels.width, pixels.height)}${photos.length <= 4 ? viewNote(pixels, photos.length <= 2 ? VIEW_EDGE : BESIDE_EDGE) : ''}` }));
  }
}
