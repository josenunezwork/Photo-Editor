/**
 * What a word of `npm run ask` is handed from outside itself. The command hands in the real ones (askCli.ts), a test its own: so every
 * word can be tried with no Electron, no model and no terminal. `Joined` are the parts that other folders bring; a word says so where one is missing.
 */
import type { ChainPorts, Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import type { KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import type { PassJob } from '@/lib/automation/askRoad/passes';
import type { AskWay } from '@/lib/automation/askWay/askWay';
import type { Look } from '@/lib/automation/program/programLook';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { Asker } from './askAskers';
import type { Given } from './askFiles';
import type { AskRecord } from './askRecord';

/** `good`: code found nothing. `check`: made, and something stands out. `left`: nothing made, the photo is as it was. */
export type State = 'good' | 'check' | 'left';
export interface PhotoRow { readonly is: 'photo'; readonly name: string; /** Of the photo's bytes. */ readonly print: string; readonly state: State; readonly why: string; readonly by: 'wish' | 'line' | 'recipe' | 'mend'; readonly cents: number; /** What was made of it, as it lies in the output folder. */ readonly files: readonly string[] }
export interface Counts { readonly good: number; readonly check: number; readonly left: number }
export const countsOf = (rows: readonly Pick<PhotoRow, 'state'>[]): Counts => ({ good: rows.filter(({ state }) => state === 'good').length, check: rows.filter(({ state }) => state === 'check').length, left: rows.filter(({ state }) => state === 'left').length });
export const countsText = ({ check, good, left }: Counts): string => [`${good.toString()} good`, ...(check ? [`${check.toString()} to look at`] : []), ...(left ? [`${left.toString()} left`] : [])].join(', ');

/** What a word tells: sentences for a person, and with `--json` a row a thing and then a sum for a program. */
export interface Told { say(line: string): void; row(row: object): void }
/** Somebody sits at a terminal: their answer to one question, as they typed it. */
export interface Terminal { ask(question: string): Promise<string> }

/** The files of one run, read. */
export interface BoxJob { readonly given: Given; readonly photos: ReadonlyMap<string, Pixels>; readonly signal: AbortSignal }
/** Files that only the box reads, besides the given ones; `onResult` hears each result as it leaves the box, which is how a kept shelf takes in what a program keeps. */
export type KeptIn = KeptFiles & { readonly onResult?: (result: ProgramBoxResult) => void };
export type Jpeg = (picture: Pixels) => Promise<Uint8Array<ArrayBuffer>>;
/** The closed box of this command: the one place where it starts a program. */
export interface AskBox {
  run(program: string, job: BoxJob, tools?: ProgramBoxTools, kept?: KeptIn): Promise<ProgramBoxOutcome>;
  /** The photos as their writer sees them, each a picture of its own. */
  see(job: BoxJob, jpeg: Jpeg): Promise<Look>;
  glance(job: BoxJob, jpeg: Jpeg, outcome: ProgramBoxOutcome): Promise<Look>;
  close(): void;
}
/** The photo tools of this Mac. `cutout` gives no answer where the model that cuts things out is not here, and `lacksCutter` says so afterwards. */
export interface MacTools extends Pick<PassJob, 'cutOut' | 'imagine' | 'clear'>, Pick<ToolPorts, 'cut' | 'fill'> { readonly cutout: ChainPorts['cutout']; lacksCutter(): boolean; close(): void }

/** A kept recipe as this command tells and runs it; the record itself, and the reader that refuses a broken one whole, are lineRecipe's. */
export interface RecipeRow { readonly name: string; readonly front: number; readonly program: string; readonly knobs: Readonly<Record<string, unknown>>; readonly needs: readonly string[]; /** Photos it was written on, and how its runs came out. */ readonly on: number; readonly ran: number; readonly good: number }
/** A recipe as it lies in its project: `text` is the whole file, for whoever runs it and reads more of it than this command tells. */
export type KeptRecipe = RecipeRow & { readonly text: string };
export interface Made { readonly state: State; readonly why: string; readonly results: readonly ProgramBoxResult[] }
export interface Joined {
  /** The strict reader of a `.recipe.json`: null for what is none. */
  readonly readRecipe: (text: string) => RecipeRow | null;
  /** One photo through a recipe with no model: box, this Mac's tools, code's checks. Null until the recipe runner is joined. */
  readonly runRecipe: ((job: { readonly recipe: KeptRecipe; readonly knobs: Readonly<Record<string, unknown>>; readonly name: string; readonly box: AskBox; readonly files: BoxJob; readonly tools: MacTools }) => Promise<Made>) | null;
  /** One failed photo to a model, with what it was made by and why it failed; never more than `mostUsd`. Null until it is joined. */
  readonly mendOne: ((job: { readonly row: PhotoRow; readonly asked: AskRecord['asked']; readonly asker: Asker; readonly mostUsd: number; readonly box: AskBox; readonly files: BoxJob; readonly tools: MacTools }) => Promise<Made>) | null;
  /** A wish over more photos than one question shows, carried out photo by photo into the record; `mend`: what code doubts may go to a model within the price. Null until sets are joined. */
  readonly runSet: ((job: { readonly wish: string; readonly files: Given; readonly asker: Asker; readonly mostUsd: number; readonly mend: boolean; readonly record: AskRecord; readonly box: AskBox; readonly tools: MacTools; readonly signal: AbortSignal; readonly told: Told }) => Promise<void>) | null;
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
  /** The way that is saved for the app and the command line. */
  readonly savedWay: () => AskWay;
  /** Whether that way can be gone: a sentence when not. */
  readonly wayTrouble: (way: AskWay) => string | null;
  /** Who answers the questions of a run that sends. Built only after the person's yes. `desk`: a folder of this run alone. */
  readonly askerFor: (way: AskWay, mostUsd: number, desk: string) => Asker;
  readonly joined: Joined;
}
