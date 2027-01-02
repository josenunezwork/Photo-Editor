/**
 * What a word of `npm run ask` is handed from outside itself. The command hands in the real ones (askCli.ts), a test its own: so every
 * word can be tried with no Electron, no model and no terminal. `Joined` are the parts that other folders bring; a word says so where one is missing.
 */
import type { ChainPorts, Pixels, Size } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import type { KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import type { PassJob } from '@/lib/automation/askRoad/passes';
import type { AskWay } from '@/lib/automation/askWay/askWay';
import type { SignIn } from '@/lib/automation/askWay/signIn';
import type { LineRecipe, RecipeRan } from '@/lib/automation/lineRecipe/lineRecipe';
import type { Look } from '@/lib/automation/program/programLook';
import type { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import type { Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import type { BoxStart, Front, ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { WishPurse } from '../../../scripts/claudeKey/claudeByKey';
import type { CompletePartsGateState, PictureRoad } from '../askHarness/pyDeskCompleteParts';
import type { DeskTools } from '../pydesk/deskToolsPort';
import type { Asker, WriterEffort } from './askAskers';
import type { Mark } from './askDoubts';
import type { Given } from './askFiles';
import type { AskRecord } from './askRecord';

/** `good`: code found nothing. `check`: made, and something stands out. `left`: nothing made, the photo is as it was; or a person said no to what was made. `accepted`: a person looked at it and said yes. */
export type State = 'good' | 'check' | 'left' | 'accepted';
/** A card is made from a row of a list and carries the name of that row. */
export interface PhotoRow { readonly is: 'photo' | 'card'; readonly name: string; /** Of the photo's bytes; of a card, of all that it is made from. */ readonly print: string; readonly state: State; readonly why: string; readonly by: 'wish' | 'line' | 'recipe' | 'mend' | 'cards'; readonly cents: number; /** What was made of it, as it lies in the output folder. */ readonly files: readonly string[]; /** Of a card: the picture in it, as it lies in the folder of the run. */ readonly of?: string; /** What code had said before a person looked. */ readonly was?: { readonly state: State; readonly why: string }; /** Places in the photo that the check itself knew, in shares of it. */ readonly marks?: readonly Mark[]; /** The end of `why`, where it names no photo: it is in the row of each that it could be about. */ readonly unnamed?: string }
export interface Counts { readonly good: number; readonly check: number; readonly left: number; /** Only where a person accepted some. */ readonly accepted?: number }
/** Why nothing was made of a photo where nothing was to be made of it: the line did what it says, so this is no failure. */
export const ASIDE = { words: 'The line answered in words and made no picture.', kept: 'The line only kept something for the next one, and that made no picture.' } as const;
const NO_FAILURE: ReadonlySet<string> = new Set(Object.values(ASIDE));
export const isAside = ({ state, why }: Pick<PhotoRow, 'state'> & Partial<Pick<PhotoRow, 'why'>>): boolean => state === 'left' && why !== undefined && NO_FAILURE.has(why);
/** `left` are those that failed: one of which nothing was to be made is none of them. */
export const countsOf = (rows: readonly (Pick<PhotoRow, 'state'> & Partial<Pick<PhotoRow, 'why'>>)[]): Counts => ({ good: rows.filter(({ state }) => state === 'good').length, check: rows.filter(({ state }) => state === 'check').length, left: rows.filter((one) => one.state === 'left' && !isAside(one)).length, ...(rows.some(({ state }) => state === 'accepted') ? { accepted: rows.filter(({ state }) => state === 'accepted').length } : {}) });
/** Nothing about them is left to do. */
export const isDone = ({ state }: Pick<PhotoRow, 'state'>): boolean => state === 'good' || state === 'accepted';
export const countsText = ({ accepted, check, good, left }: Counts): string => [`${good.toString()} good`, ...(accepted ? [`${accepted.toString()} accepted by a person`] : []), ...(check ? [`${check.toString()} to look at`] : []), ...(left ? [`${left.toString()} left`] : [])].join(', ');

/** What a word tells: sentences for a person, and with `--json` a row a thing and then a sum for a program. */
export interface Told { say(line: string): void; row(row: object): void }
/**
 * For Ctrl-C. Under npm one press comes twice within a moment, from the terminal and from npm. Only a later one is a second press: it ends all at once.
 * While a large picture is written out the command hears nothing, so the other half of its press can come to it seconds late. Node hears what has waited between a timer and an immediate, and only after that a new press counts.
 */
export function oncePressed(stop: () => void, end: () => void): () => void {
  let isPressed = false, isOver = false;
  return () => {
    if (isOver) end();
    if (isPressed) return;
    isPressed = true;
    setTimeout(() => { setImmediate(() => { isOver = true; }); }, 500).unref();
    stop();
  };
}
/** The press also ends esbuild, which compiles this command and builds its box, and that end is heard before the press itself. Whoever says why something failed waits for this first. */
export const pressHeard = (): Promise<void> => new Promise((done) => { setTimeout(done, 50); });
/** Somebody sits at a terminal: their answer to one question, as they typed it. */
export interface Terminal { ask(question: string): Promise<string> }

/** The files of one run, read. */
export interface BoxJob { readonly given: Given; readonly photos: ReadonlyMap<string, Pixels>; readonly signal: AbortSignal }
/** Files that only the box reads, besides the given ones; `onResult` hears each result as it leaves the box, which is how a kept shelf takes in what a program keeps. */
export type KeptIn = KeptFiles & { readonly onResult?: (result: ProgramBoxResult) => void };
/** All of these as one; where two have a file of one name, the later one's is read. */
export function besides(...all: readonly (KeptIn | null | undefined)[]): KeptIn {
  const some = all.flatMap((one) => one ?? []).reverse();
  return { names: [...new Set(some.flatMap(({ names }) => names))], read: (name) => { for (const one of some) { const held = one.read(name); if (held) return held; } return null; }, onResult: (result) => { for (const one of some) one.onResult?.(result); } };
}
export type Jpeg = (picture: Pixels) => Promise<Uint8Array<ArrayBuffer>>;
/** The closed box of this command: the one place where it starts a program. */
export interface AskBox {
  /** `start`: the front that the program is written in, `desk: false` where a shelf lies among its files, and whether a kept recipe runs. Without a word the box takes it for front 3. */
  run(program: string, job: BoxJob, tools?: ProgramBoxTools, kept?: KeptIn, start?: BoxStart): Promise<ProgramBoxOutcome>;
  /** The photos as a writer of this front sees them, each a picture of its own. */
  see(job: BoxJob, jpeg: Jpeg, front: Front): Promise<Look>;
  glance(job: BoxJob, jpeg: Jpeg, outcome: ProgramBoxOutcome): Promise<Look>;
  close(): void;
}
/** The photo tools of this Mac. `cutout` gives no answer where the model that cuts things out is not here, and `lacksCutter` says so afterwards. */
export interface MacTools extends Pick<PassJob, 'cutOut' | 'imagine' | 'clear'>, Pick<ToolPorts, 'cut' | 'fill'> { readonly cutout: ChainPorts['cutout']; lacksCutter(): boolean; close(): void }
/** These for whoever adds who is asked. `front`: of the program that uses them, for what they measure is told as its places are counted. */
export const macPorts = ({ cut, cutout, fill }: MacTools, front: Front = 3): Omit<ToolPorts, 'ask'> => ({ ...(front === 4 ? { counted: front } : {}), cutout, ...(cut ? { cut } : {}), ...(fill ? { fill } : {}), sam: null });

export interface Made { readonly state: State; readonly why: string; readonly results: readonly ProgramBoxResult[] }
export interface MendJob {
  readonly row: PhotoRow;
  /** With `program`: what this photo was made by. */
  readonly asked: AskRecord['asked'];
  /** What the writer of that program left for whoever mends one photo; of a recipe, the wish it was made for. */
  readonly note?: string;
  /** What was made of the photo; null where nothing was. */
  readonly before?: Pixels | null;
  /** How many photos the same program did, and how large their pictures are where they are all alike. */
  readonly of?: number;
  readonly size?: Size | null;
  /** What earlier lines on the same photos kept. */
  readonly kept?: Pick<KeptShelf, 'pictures' | 'values'> | null;
  readonly asker: Asker; readonly mostUsd: number; readonly box: AskBox; readonly files: BoxJob; readonly tools: MacTools;
}
/** A line that a wish worked out, as the text of a recipe, with what it came to on its photos. `of`: the name of its group, or how many photos. */
export interface Worked { readonly program: string; readonly knobs: Knobs; readonly front: Front; readonly of: string; readonly rows: readonly RecipeRan[]; readonly wrote: LineRecipe['wrote'] }
export type KeepWorked = (worked: readonly Worked[]) => Promise<void>;
/** The parts that are not joined to this command yet: a word says so in one sentence where its part is missing. */
export interface Joined {
  /** One failed photo to a model, with what it was made by and why it failed; never more than `mostUsd` (askMendOne.ts). Null until it is joined. */
  readonly mendOne: ((job: MendJob) => Promise<Made>) | null;
  /** `--keep-as NAME` (askKeepAs.ts): looks before anything is sent whether that name can be had, and gives who proposes what was worked out. Not there until it is joined. */
  readonly keepAs?: ((asked: { readonly as: string; readonly given: string; readonly out: string; readonly project: string | null }, hands: Pick<Hands, 'here' | 'terminal' | 'told'>) => Promise<KeepWorked>) | null;
}

export interface Hands {
  /** The folder the person is in. */
  readonly here: string;
  readonly told: Told;
  /** Null where nobody sits at a terminal. */
  readonly terminal: Terminal | null;
  /** Ends with Control-C. */
  readonly signal: AbortSignal;
  readonly openBox: () => Promise<AskBox>;
  /** `masks`: the folder where the masks of this run stay, by the print of each photo. */
  readonly macTools: (masks: string) => MacTools;
  /** What a Python program reaches in the app, on this Mac alone. `complete`: optional Ask road for made pictures. */
  readonly deskTools: (masks: string, complete?: PictureRoad) => DeskTools | Promise<DeskTools>;
  /** Optional Ask made-picture road for completing hidden parts of `cg.parts`. Built only when configured. */
  readonly pictureRoad?: (options: { readonly folder: string; readonly capUsd: number; readonly maxPictures?: number; readonly purse?: WishPurse; readonly state?: CompletePartsGateState; readonly remainingUsd?: () => number; readonly isAgyRequested?: boolean; readonly agree: NonNullable<PictureRoad['agree']>; readonly onSpent?: NonNullable<PictureRoad['onSpent']>; readonly onCapStop?: NonNullable<PictureRoad['onCapStop']> }) => Promise<PictureRoad>;
  /** Gets the cut-out model of this Mac ready: the first thing that the Python desk does is to cut each photo out. */
  readonly cutterAhead?: (signal: AbortSignal) => void;
  /** The way that is saved for the app and the command line. */
  readonly savedWay: () => AskWay;
  /** Whether that way can be gone: a sentence when not. */
  readonly wayTrouble: (way: AskWay) => string | null;
  /** What the sign-in of the claude command is paid by; null where it does not say. */
  readonly paidBy: () => Promise<SignIn | null>;
  /** Who answers the questions of a run that sends. Built only after the person's yes. `desk`: a folder of this run alone. */
  readonly askerFor: (way: AskWay, mostUsd: number, desk: string, paidBy?: SignIn | null, effort?: WriterEffort, purse?: WishPurse) => Asker;
  /** For trials: a relay on this computer in the place of Claude. It is never sent a key of the person. */
  readonly relayAsker: (address: string, mostUsd: number, desk: string, effort: WriterEffort, purse?: WishPurse) => Asker;
  /** Whether a Google API key is present for Helium on the ladder. */
  readonly hasGoogleKey?: () => boolean;
  /** Gemini Helium over Google's API, sharing the ladder's purse. Built only after the person's yes. */
  readonly googleAsker?: (mostUsd: number, desk: string, purse?: WishPurse) => Asker;
  /** Whether the `agy` command is installed for `--helium agy` on the ladder. */
  readonly hasAgyCommand?: () => boolean;
  /** Whether macOS `sandbox-exec` is available to lock `agy`. Defaults to `hasMacSandbox`. */
  readonly hasAgySandbox?: () => boolean;
  /** Gemini Helium over the person's Gemini plan via `agy`. Built only after the person's yes and only with `--helium agy`. */
  readonly agyAsker?: (desk: string) => Asker;
  /** The day, as a kept recipe names it: 2026-12-31. */
  readonly today: () => string;
  /** Opens the page of `review` in the person's browser. Where that fails the address still stands in the terminal. */
  readonly openPage: (address: string) => void;
  readonly joined: Joined;
}
