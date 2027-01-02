/**
 * The desk of the free way (docs/adr/2244-draft-hard-requests-are-worked-on-at-a-desk-that-the-model.md): the model leads, and here stands what it has in its hands. `run` starts a
 * program in the box, and what that keeps stays for the next one; `look` shows anything that is there; `finish` hands over, `ask` asks.
 * Our code chooses no step. It says plainly what happened, and checks what is handed over.
 */
import { blank, scaled } from '@/lib/automation/askChain/picture';
import { onSquares } from '@/lib/automation/askChain/shown';
import type { Pixels } from '@/lib/automation/askChain/types';
import { neverSaved } from '@/lib/automation/askRoad/neverSaved';
import { NotDrawnYet, runInPasses, type PassJob } from '@/lib/automation/askRoad/passes';
import { isKeptName, KEPT, nameOfOut, outName, savedName, type KeptSaid } from '@/lib/automation/programBox/keptNames';
import { findName } from '@/lib/automation/programBox/kit/folder';
import { forgetKeptNames, KeptShelf, type KeptPicture } from '@/lib/automation/programBox/keptShelf';
import { isStandInAnswer } from '@/lib/automation/programBox/standIn';
import { isPicture } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type Front, type ProgramBoxAnswer, type ProgramBoxGiven, type ProgramBoxOutcome, type ProgramBoxPlace, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { fromSeen, toldPlace, toSeen, unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { dimensionText } from '@/lib/shell/copyFormat';
import { isRecord } from '@/lib/guards';

import { ALL_FACTS, isFrom, outsideFacts, placeFacts, rimFacts, signFacts, Told, Ways, type Facts } from './facts';
import { sheetOf, toldThings, type FoundThing, type FoundThings } from './found';
import { piecesOf } from './freshEye';
import { LinesLeft } from './linesLeft';
import { countedAt } from './placeTold';
import { BESIDE_EDGE, difference, LINE_TIMES, placeOf, RESULT_TIMES, ruled, shownTimes, timesOf, VIEW_EDGE } from './ruled';
import { saidAtDesk } from './page';
import { searched } from './searched';

/** All that stood on a desk when a wish was done, for the next words about the same photo. */
export interface DeskLeft { readonly pictures: ReadonlyMap<string, KeptPicture>; readonly values: ReadonlyMap<string, unknown>; readonly lines: LinesLeft; readonly found: { readonly shown: Shown; readonly words: string; readonly raw: readonly FoundThing[]; /** Where each stands in the photo. */ readonly things: readonly { readonly name: string; readonly box: ProgramBoxPlace }[] } | null }
/** Where a photo is not shown as large as it is: a place that is read off the picture itself, and not off its ruler, is another one in a program. */
const viewNote = ({ height, width }: Pixels, edge: number): string => { const by = timesOf({ left: 0, top: 0, right: width, bottom: height }, edge); return by === 1 ? '' : `, shown at ${Math.round(by * 100).toString()} %: a place read off this picture itself is × ${(1 / by).toFixed(2)} in a program, as the ruler counts`; };
function isSame(one: Pixels, other: Pixels): boolean {
  if (one.width !== other.width || one.height !== other.height) return false;
  for (let at = 0; at < one.data.length; at += 1) if (one.data[at] !== other.data[at]) return false;
  return true;
}
export interface Shown { readonly pixels: Pixels; readonly shows: string }
export interface DeskReply { readonly words: string; readonly pictures: readonly Shown[]; readonly isError?: true; /** What the program itself says to the owner, under front 4. */ readonly answer?: ProgramBoxAnswer }
/** What the box may read of the desk besides the given files, and who hears of each result as it leaves the box. */
export interface DeskFiles { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; /** The given photos as they stand on this desk, where that is not as they were given. */ readonly photo?: (name: string) => Promise<Pixels | null>; readonly onResult: (result: ProgramBoxResult) => void }
export interface DeskJob extends Omit<PassJob, 'isLast' | 'run' | 'standsBy' | 'without'> {
  readonly files: readonly string[];
  readonly run: (program: string, tools: ProgramBoxTools, desk: DeskFiles, front?: Front) => Promise<ProgramBoxOutcome>;
  /** The front that whoever leads was told, and that their programs are written for. Without a word it is 3. */
  readonly front?: Front;
  /** So many pictures go with one answer of the desk: what is over it would be gone before anybody saw it. */
  readonly mostShown?: number;
  /** The finder, where it is on this Mac already; null when it is not, and nothing is fetched for it. */
  readonly standsOut?: (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array | null>;
  /** What stands in the photo, where somebody has looked already or looks elsewhere (foundAside.ts); without it the desk looks itself. */
  readonly things?: (photo: Pixels, signal: AbortSignal) => Promise<FoundThings>;
  /** Which free facts are told; all, when it says nothing. */
  readonly facts?: Partial<Facts>;
}

const MOST_LOOKS = 6, MOST_SHOWN = 12, MOST_MEASURED = 3;
const DIED: Readonly<Partial<Record<ProgramBoxError['code'], string>>> = {
  time: 'It ran longer than a minute and was ended. Do less in one program, or work on a part, or on a smaller copy.',
  memory: 'It needed too much memory. Work on a part, or on a smaller copy.',
  crashed: 'It ended without a word, most likely for want of memory. Work on a part, or on a smaller copy.',
};
const NOT_SHARP = ', and in light blue where it goes on faintly outside of that';
/** Meant for the owner: called a result, or saved as a file. */
const isResult = (name: string, { facts }: KeptPicture): boolean => !facts.isMask && (/^result/iu.test(name) || facts.savedAs !== undefined);
/** A picture that was saved and not kept lies here all the same, under the name of its file: nobody drops it. */
const asKept = (results: readonly ProgramBoxResult[]): ProgramBoxResult[] => results.flatMap((one, n): ProgramBoxResult[] => {
  if (one.kind !== 'picture' || nameOfOut(one.name) !== null) return [one];
  const name = savedName(one.name), said: KeptSaid = { is: 'picture', facts: { left: 0, top: 0, savedAs: one.name, ...(one.quality === null ? {} : { quality: one.quality }) } };
  return [{ kind: 'file', name: outName(name, n + 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify(said)) }, { ...one, name: outName(name, n + 1, 'png') }];
});
const plain = (name: string): string => name.replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '');
/** What a program goes on from. */
const READS = /\b(?:kept|readPicture|open)\s*\(\s*['"`]([^'"`]+)['"`]/gu;

export class Desk {
  /** What the ruler counts, and every place that is read or told here. */
  readonly counted: CountedAs;
  private readonly shelf: KeptShelf;
  /** By name, the last one kept under it. */
  readonly pictures: KeptShelf['pictures'];
  readonly values: KeptShelf['values'];
  readonly others: KeptShelf['others'];
  readonly programs: string[] = [];
  /** The programs that a kept picture came of: the one that kept it, and those of what that one read. */ private readonly madeBy = new Map<string, readonly string[]>();
  /** What the lines of earlier programs left. */ private readonly lines: LinesLeft;
  private found: DeskLeft['found'] = null;
  /** What `find` does not know, where the search or its finder broke off. */
  searchTrouble = '';
  /** Names of what the last program kept. */
  private lastMade: readonly string[] = [];
  /** Pictures that were shown since the last answer of whoever leads. */
  private shown = 0;
  /** Views that were made, but that nobody has got yet. */
  private readonly onTheWay = new Set<KeptPicture>();
  private readonly ways = new Ways();
  private readonly told = new Told();
  private readonly facts: Facts;
  constructor(private readonly job: DeskJob, before?: DeskLeft) {
    this.counted = countedAt(job.front); this.facts = { ...ALL_FACTS, ...job.facts }; this.lines = before?.lines ?? new LinesLeft(); this.found = before?.found ?? null;
    this.shelf = new KeptShelf(this.lines, before); this.pictures = this.shelf.pictures; this.values = this.shelf.values; this.others = this.shelf.others;
  }
  newTurn(): void { this.shown = 0; for (const one of this.onTheWay) one.isSeen = true; this.onTheWay.clear(); }

  private view(from: Pixels, box: ProgramBoxPlace, edge: number, { isStrong = false, line, most }: { readonly line?: Pixels; readonly isStrong?: boolean; readonly most?: number } = {}): Pixels { return ruled(from, box, edge, line, isStrong, most, this.counted); }
  private placeText(box: ProgramBoxPlace, of: Pixels): string { return toldPlace(box, of, this.counted); }
  private percent(of: Pixels, box: ProgramBoxPlace, edge: number): string { return `, at ${Math.round(shownTimes(of, box, edge, RESULT_TIMES, this.counted) * 100).toString()} %`; }
  /** Under front 4 the size as it is shown stands first, for that is what a place counts, and the size a program finds beside it. */
  private sizeText(of: Pixels): string {
    if (this.counted === 'own') return dimensionText(of.width, of.height);
    const [wide, high] = toSeen([of.width, of.height], of, this.counted).map((one) => Math.round(one)) as [number, number];
    return `${wide.toString()} by ${high.toString()} as you see it${unitOf(of, this.counted) === 1 ? '' : `, ${dimensionText(of.width, of.height)} in a program's own code`}`;
  }
  /** A picture that nothing at this desk made: it lies here as if it had been kept. */
  lay(...one: Parameters<KeptShelf['lay']>): KeptPicture { return this.shelf.lay(...one); }
  /** All that is kept, in one line. */
  list(): string { return this.shelf.list(); }

  /** What stands in the one given photo, found before anybody is asked: numbered on one picture, and kept as `found1`, `found2`, … for `found[1]` (kit/found.ts). */
  async find(): Promise<DeskLeft['found']> {
    if (this.found && this.counted === 'own') return this.found;
    const [name, ...others] = this.job.files.filter(isPicture), photo = name !== undefined && !others.length ? await this.job.photo(name) : null, front = this.job.front ?? 3, by = photo ? unitOf(photo, this.counted) : 1;
    // Found for the words before these: the same things, told in the unit of this desk.
    if (this.found) return photo ? this.found = { ...this.found, words: toldThings(this.found.raw, by, front) } : this.found;
    if (!photo) return null;
    const { things, trouble } = await searched(photo, this.job);
    this.searchTrouble = trouble;
    if (!things.length) return null;
    for (const [n, { cover }] of things.entries()) this.shelf.layMask(`found${(n + 1).toString()}`, cover, photo, name!);
    this.found = {
      shown: { pixels: sheetOf(photo, things), shows: `What is found in ${name!} already, each with its number, all else veiled` },
      words: toldThings(things, by, front), raw: things, things: things.map(({ box }, n) => ({ name: `found[${(n + 1).toString()}]`, box })),
    };
    return this.found;
  }
  /** For the next words about the same photo, as it is now: what is done here later changes nothing of it. What went out is the `result` they begin with, and has a line only when a line made it. */
  left(out: Pixels | null): DeskLeft {
    const isOut = ({ pixels }: KeptPicture): boolean => isSame(pixels, out!), pictures = new Map(this.pictures), now = pictures.get('result');
    if (out && !(now && isOut(now))) {
      const its = [...pictures].find(([name, one]) => name !== 'result' && !one.facts.isMask && isOut(one))?.[1];
      const { savedAs: _, ...facts } = its?.facts ?? { left: 0, top: 0 };
      pictures.set('result', { pixels: out, facts, isSeen: true });
    }
    return { pictures, values: new Map(this.values), lines: this.lines, found: this.found };
  }
  /** The file a program saved it as. */
  savedAs(kept: string): string | undefined { return this.pictures.get(kept)?.facts.savedAs; }
  /** What was saved for the owner and still lies here, by the names it is kept under. */
  saved(): string[] { return [...this.pictures.keys()].filter((name) => this.savedAs(name) !== undefined); }
  /** A picture that lies here came of this program, which ran elsewhere. */
  cameOf(name: string, program: string): void {
    const read = [...program.matchAll(READS)].flatMap(([, of]) => this.madeBy.get(plain(of!)) ?? []);
    this.madeBy.set(name, [...new Set([...read, program])]);
  }
  /** What wrote the words on these pictures, as one text. */
  programsOf(names: readonly string[]): string { return [...new Set(names.flatMap((name) => this.madeBy.get(plain(name)) ?? []))].join('\n'); }
  /** What the last program made to be handed over. */
  madeResults(): string[] { return this.lastMade.filter((name) => { const one = this.pictures.get(name); return one !== undefined && isResult(name, one); }); }

  /** `front`: only of a program that the desk writes itself. */
  async run(program: string, front = this.job.front): Promise<DeskReply> {
    const caught: ProgramBoxResult[] = [], from = Date.now(), since = (): string => `${((Date.now() - from) / 1000).toFixed(1)} s`;
    let isStandIn = false, isKilled = false, trouble = '', printed = '', answer: ProgramBoxAnswer | null = null;
    this.programs.push(program);
    // The same name may hold another picture by now.
    forgetKeptNames(this.job.memory.prints);
    const photo = (name: string): Promise<Pixels | null> => (isKeptName(name) ? Promise.resolve(this.shelf.under(name)?.pixels ?? null) : this.job.photo(name));
    try {
      // What it hands back, or what its last step made, is its `result`. On the same line, so that a mistake keeps its number. Under front 4 the box takes what a program hands back by itself.
      const outcome = await runInPasses(front === 4 ? program : `await handedBack(await (async () => {${program}\n})());`, { ...this.job, ports: { ...this.job.ports, counted: this.counted }, photo, madeThing: (name, on) => this.shelf.madeThing(name, on), run: (text, tools) => {
        caught.length = 0; isStandIn = false;
        return this.job.run(text, { ...tools, answer: async (question, signal) => { const given = await tools.answer(question, signal); isStandIn ||= isStandInAnswer(given); return given; } }, this.shelf.files((one) => { caught.push(one); }, true), front);
      } });
      printed = saidAtDesk(outcome.printed);
      if (front === 4) answer = outcome.answer;
    } catch (error) {
      if (this.job.signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
      printed = saidAtDesk(error.printed);
      isKilled = error.code === 'time' || error.code === 'memory' || error.code === 'crashed';
      if (isStandIn || error instanceof NotDrawnYet) caught.splice(0, caught.length, ...KeptShelf.sure(caught));
      trouble = error.code === 'program' ? `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${saidAtDesk(error.detail)}` : DIED[error.code] ?? `The box could not run it (${error.code}${error.detail ? `: ${error.detail}` : ''}).`;
    }
    const before = new Map(this.saved().map((name) => [name, this.savedAs(name)!])), renames = front === 4 && caught.some(({ kind }) => kind === 'move');
    const { gone, names } = this.shelf.takeIn(front === 4 ? asKept(caught) : caught);
    this.lastMade = names;
    for (const name of names) this.cameOf(name, program);
    const unsaved = trouble || names.length || (printed && answer?.did !== 'done') ? null : neverSaved(program, { answer: answer ?? { did: 'done', say: '', value: null }, results: [] }, front);
    const files = names.flatMap((name) => this.savedAs(name) ?? []), lost = [...before].filter(([name, file]) => !gone.includes(name) && !this.saved().some((other) => this.savedAs(other) === file)).map(([, file]) => file);
    const facts = await this.measured(names).catch((error: unknown) => { if (this.job.signal.aborted) throw error; return [] as string[]; });
    return {
      ...(trouble ? { isError: true as const } : {}), ...(answer ? { answer } : {}), pictures: [],
      words: [
        trouble ? `${trouble}\n${names.length ? `Kept before that: ${names.map((name) => this.shelf.saysOf(name)).join(' · ')}. ` : ''}What was kept earlier is still there.${isKilled ? ' What this program kept after it last read a photo or called a photo tool is lost.' : ''}` : `It ran to its end in ${since()}.${names.length ? ` Kept: ${names.map((name) => this.shelf.saysOf(name)).join(' · ')}` : ''}`,
        ...(printed ? [`It printed:\n${printed}${unsaved ? `\n${unsaved}` : ''}`] : !trouble && !names.length ? [unsaved ?? 'It kept and printed nothing.'] : []), ...(gone.length ? [`Too much was kept, so the oldest is gone: ${gone.join(', ')}.`] : []),
        ...(files.length ? [`Saved for the owner, who gets it when it is handed in: ${files.join(', ')}.`] : []), ...(lost.length ? [`What was saved as ${lost.join(', ')} before is gone: the name it was kept under holds something else now, or nothing.`] : []), ...(renames ? ['No file was renamed: a file gets its name where it is saved, .save(\'new-name.jpg\').'] : []), ...facts,
      ].join('\n'),
    };
  }

  /** What is measured, for nothing, on what a program just kept: at the most three lines, and none when nothing is found. */
  private async measured(names: readonly string[]): Promise<string[]> {
    if (!this.facts.rim && !this.facts.outside) return [];
    const made = names.flatMap((name) => { const one = this.pictures.get(name); return one && !one.facts.isMask ? [{ name, one }] : []; }).slice(-MOST_MEASURED), lines: string[] = [];
    if (!made.length) return [];
    const photos = (await Promise.all(this.job.files.slice(0, MOST_SHOWN).map(async (name) => ({ name, pixels: await this.job.photo(name) })))).flatMap(({ name, pixels }) => (pixels ? [{ name, pixels }] : []));
    for (const { name, one } of made) {
      const { facts: { left, top }, pixels } = one;
      const box = { left, top, right: left + pixels.width, bottom: top + pixels.height };
      if (!isResult(name, one)) { const thing = this.facts.rim ? this.shelf.madeThing(`${KEPT}${name}.png`, { width: box.right, height: box.bottom }) : null, from = thing && photos.find((photo) => isFrom(photo.pixels, { box, pixels })); if (from) lines.push(rimFacts(name, from.pixels, { box, pixels }, this.told, this.counted)); continue; }
      const own = photos.find((photo) => photo.pixels.width === pixels.width && photo.pixels.height === pixels.height && isFrom(photo.pixels, { box, pixels })) ?? (photos.length === 1 ? photos[0]! : null);
      if (this.facts.outside && own) lines.push(outsideFacts(name, own.name, own.pixels, pixels, this.counted));
      if (this.facts.rim) lines.push(signFacts(name, own && own.pixels, pixels, this.told, this.counted));
    }
    return lines.filter(Boolean).slice(0, 3);
  }
  /** What is kept under that name, with or without an ending; a dash, a space or a capital more or less is no other name while only one fits. */
  keptName(name: string): string | null {
    const held = [...this.pictures.keys()], like = (one: string): string => plain(one).toLowerCase().replace(/[-_\s]+/gu, ' ').trim(), close = held.filter((one) => like(one) === like(name));
    return held.find((one) => one === name) ?? held.find((one) => this.savedAs(one) === name) ?? held.find((one) => one === plain(name)) ?? (close.length === 1 ? close[0]! : null);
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
      out.push({ pixels: this.view(one.pixels, box, VIEW_EDGE, { most: RESULT_TIMES }), shows: `${name} as it is now, the whole${this.counted === 'own' ? '' : `, ${this.sizeText(one.pixels)}`}${this.percent(one.pixels, box, VIEW_EDGE)}` });
      this.shown += 1;
      this.onTheWay.add(one);
    }
    if (made.length !== 1) return out;
    const { name, one } = made[0]!, pieces = piecesOf({ before: await this.photoOf(one.pixels), now: one.pixels });
    if (this.shown + pieces.length > most) return out;
    for (const box of pieces) out.push({ pixels: this.view(one.pixels, box, BESIDE_EDGE, { most: RESULT_TIMES }), shows: `${name}, where it changed, ${this.placeText(box, one.pixels)}${this.percent(one.pixels, box, BESIDE_EDGE)}` });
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
        const { against, at, line, of } = isRecord(one) ? one : { of: one, at: undefined, against: undefined, line: undefined }, now = await this.pictureOf(of), place = Array.isArray(at) && at.length === 4 && at.every((value) => typeof value === 'number' && Number.isFinite(value)) ? at as number[] : null, box = placeOf(place && this.counted !== 'own' ? fromSeen(place, now.pixels, this.counted) : place, now.pixels), where = `${now.name}, ${place ? `the place ${this.placeText(box, now.pixels)}` : `the whole, ${this.sizeText(now.pixels)}`}`;
        const edge = all.length > 2 ? BESIDE_EDGE : VIEW_EDGE;
        if (typeof line === 'string' && line) pictures.push({ pixels: this.view(now.pixels, box, edge, { line: await this.lineOf(line, now.pixels), most: LINE_TIMES }), shows: `${where}, with the rim of ${line} as a line in magenta${NOT_SHARP}` });
        else if (against === undefined || against === null || against === '') pictures.push(isRecord(one) && one.strong === true ? { pixels: this.view(now.pixels, box, edge, { isStrong: true }), shows: `${where}, its contrast raised` } : now.kept && isResult(now.name, now.kept) ? { pixels: this.view(now.pixels, box, edge, { most: RESULT_TIMES }), shows: `${where}${this.percent(now.pixels, box, edge)}` } : { pixels: this.view(now.pixels, box, edge), shows: where });
        else {
          const was = await this.pictureOf(against);
          if (was.pixels.width !== now.pixels.width || was.pixels.height !== now.pixels.height) {
            words.push(`${was.name} is ${dimensionText(was.pixels.width, was.pixels.height)} and ${now.name} ${dimensionText(now.pixels.width, now.pixels.height)}, so there is no difference to show.`);
            pictures.push({ pixels: this.view(was.pixels, placeOf(null, was.pixels), BESIDE_EDGE), shows: `${was.name}, the whole` }, { pixels: this.view(now.pixels, box, BESIDE_EDGE), shows: where });
          } else {
            const { box: changed, picture, share } = difference(was.pixels, now.pixels, box);
            words.push(changed ? `Between ${was.name} and ${now.name}${place ? ' in this place' : ''} ${(share * 100).toFixed(share < 0.1 ? 2 : 0)} % of the pixels differ, all inside ${this.placeText(changed, now.pixels)}.` : `Between ${was.name} and ${now.name}${place ? ' in this place' : ''} nothing differs.`);
            pictures.push({ pixels: this.view(was.pixels, box, BESIDE_EDGE), shows: `${was.name}, the same place` }, { pixels: this.view(now.pixels, box, BESIDE_EDGE), shows: where }, { pixels: this.view(picture, box, BESIDE_EDGE), shows: 'what differs, lightest where it is most' });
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
    if (this.counted !== 'own') return photos.map(([name, pixels]) => (photos.length <= 4 ? { pixels: this.view(pixels, placeOf(null, pixels), VIEW_EDGE), shows: `${name}, ${this.sizeText(pixels)}` } : { pixels: onSquares(scaled(pixels, 360)), shows: `${name}, ${this.sizeText(pixels)} when you look at it by itself. Here it is only small, and no place is read off it` }));
    return photos.map(([name, pixels]) => ({ pixels: photos.length <= 4 ? ruled(pixels, placeOf(null, pixels), photos.length <= 2 ? VIEW_EDGE : BESIDE_EDGE) : scaled(pixels, 360), shows: `${name}, ${dimensionText(pixels.width, pixels.height)}${photos.length <= 4 ? viewNote(pixels, photos.length <= 2 ? VIEW_EDGE : BESIDE_EDGE) : ''}` }));
  }
}
