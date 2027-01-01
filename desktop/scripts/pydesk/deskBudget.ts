/** How many Python desks may run at once on this Mac, how much memory one may take, and what changes when macOS says that memory gets tight. The rules are pure: whoever runs desks asks them before every start. */
import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';
import type { DeskStepRow } from './deskRows';

const MB = 2 ** 20, GB = 2 ** 30;

interface DeskNumber { readonly is: number; readonly why: string; readonly set: string; /** Reasoned, not measured. */ readonly isGuess?: true }
/** Every number of the rules, in bytes where it is memory. */
export const DESK_NUMBERS = {
  reserve: { is: 4 * GB, why: 'The editor with a large document open and macOS itself need about this much.', set: '2026-12-31', isGuess: true },
  reserveShare: { is: 1 / 4, why: 'On a larger Mac people keep more open beside the editor.', set: '2026-12-31', isGuess: true },
  deskBase: { is: 0.5 * GB, why: 'Python with numpy and OpenCV, before any photo is open.', set: '2026-12-31', isGuess: true },
  deskPerPixel: { is: 170, why: 'One ordinary program took 2,445 MB on a photo of 12 megapixels, the base counted in. Other programs and sizes are not measured.', set: '2026-12-31', isGuess: true },
  overPeak: { is: 1.3, why: 'Later photos of a folder take other ways through the program than the first ones did.', set: '2026-12-31', isGuess: true },
  deskMost: { is: 6000 * MB, why: 'What a cell of the desk may take at most on the command line.', set: '2026-12-31' },
  limitOverBudget: { is: 2, why: 'Times the budget: a program that needs more than was counted is mostly sound, and ending it loses its work.', set: '2026-12-31', isGuess: true },
  limitLeast: { is: 3000 * MB, why: 'An ordinary program on a photo of 12 megapixels fits under it, whatever the first peaks were.', set: '2026-12-31', isGuess: true },
  coreShare: { is: 1 / 2, why: 'The other fast cores stay with the editor and the tools.', set: '2026-12-31', isGuess: true },
  desksMost: { is: 4, why: 'All desks wait in one queue for the tools, so more of them mostly wait.', set: '2026-12-31', isGuess: true },
  largeModel: { is: GB, why: 'From this size on, two models side by side are felt on a small Mac.', set: '2026-12-31', isGuess: true },
  modelRoom: { is: 2, why: 'Times its size: a model at work takes about as much again as its weights.', set: '2026-12-31', isGuess: true },
  modelsFrom: { is: 8 * GB, why: 'A Mac with less memory has no room for another cut-out than the one the window holds already.', set: '2026-12-31', isGuess: true },
  readEveryMs: { is: 2000, why: 'Memory can fill within seconds; one reading costs about 3 ms of processor time.', set: '2026-12-31', isGuess: true },
  readMostMs: { is: 1500, why: 'A reading ends before the next one is due.', set: '2026-12-31', isGuess: true },
  normalAgainMs: { is: 20_000, why: 'Ended desks free their memory at once; going on at once would fill it again. Each level is left after this time without a worse reading.', set: '2026-12-31', isGuess: true },
  readingsApartMs: { is: 10_000, why: 'Readings further apart than this, as after sleep, say nothing about the time between them.', set: '2026-12-31', isGuess: true },
} as const satisfies Readonly<Record<string, DeskNumber>>;
const N = DESK_NUMBERS;

/** What macOS says. */
export type PressureLevel = 'normal' | 'warning' | 'critical';
/** What the rules go by. `easing`: it was critical, is not any more, and is not normal yet. */
export type DeskLevel = PressureLevel | 'easing';
interface PressureRule {
  /** Of all desks together. One that runs beyond it is not ended for that: the number goes down as photos end. */ readonly mostDesks: number;
  /** Of those, a folder run's. */ readonly mostFolderDesks: number;
  /** The desks of a folder run are ended now, and their photos wait again. A person's single wish is never ended. */ readonly endsFolderDesks: boolean;
  readonly unloadsIdleModels: boolean;
}
export const PRESSURE_RULES: Readonly<Record<DeskLevel, PressureRule>> = {
  normal: { mostDesks: N.desksMost.is, mostFolderDesks: N.desksMost.is, endsFolderDesks: false, unloadsIdleModels: false },
  warning: { mostDesks: 1, mostFolderDesks: 1, endsFolderDesks: false, unloadsIdleModels: true },
  easing: { mostDesks: 1, mostFolderDesks: 0, endsFolderDesks: false, unloadsIdleModels: true },
  critical: { mostDesks: 0, mostFolderDesks: 0, endsFolderDesks: true, unloadsIdleModels: true },
};

const orZero = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

/** What stays free for everything that is no desk. */
export const reserveBytes = (totalBytes: number): number => Math.max(N.reserve.is, totalBytes * N.reserveShare.is);

/** The most memory that one desk held on one photo. */
export interface DeskPeak { readonly bytes: number; readonly pixels: number }
/** What one desk is counted as when it is decided whether one more may start; it stops no desk. `largestPixels`: of the largest photo, null where it is not known. A peak of a smaller photo is raised to that size first, and one that says nothing is left out. */
export function deskBudgetBytes(largestPixels: number | null, peaks: readonly DeskPeak[] = []): number {
  const largest = orZero(largestPixels ?? 0), known = peaks.filter(({ bytes }) => orZero(bytes) > 0);
  if (largest === 0) return N.deskMost.is;
  const bytes = known.length === 0
    ? N.deskBase.is + N.deskPerPixel.is * largest
    : N.overPeak.is * Math.max(...known.map((peak) => peak.bytes + N.deskPerPixel.is * Math.max(0, largest - orZero(peak.pixels))));
  return sound(bytes);
}
/** No desk is counted as less than an empty one, nor as more than it may take. */
const sound = (budgetBytes: number): number => (Number.isFinite(budgetBytes) ? Math.min(N.deskMost.is, Math.max(N.deskBase.is, budgetBytes)) : N.deskMost.is);

export interface RunningDesk { readonly budgetBytes: number; /** What it holds now. */ readonly heldBytes: number; /** For a person's single wish, and not for a photo of a folder. */ readonly isWish: boolean }
interface Room { readonly level: DeskLevel; readonly totalBytes: number; readonly freeBytes: number }
interface DeskRoom extends Room { /** All desks that run now. */ readonly running: readonly RunningDesk[] }
/** What is left for more desks once every running one has grown to its budget. Below zero where there is too little already. */
const leftBytes = ({ totalBytes, freeBytes, running }: DeskRoom): number =>
  orZero(freeBytes) - reserveBytes(totalBytes) - running.reduce((sum, desk) => sum + Math.max(0, sound(desk.budgetBytes) - orZero(desk.heldBytes)), 0);

/** Above this the desk of a person's single wish is stopped. In MB, as the desk's own limits are. */
export const WISH_LIMIT_MB = N.deskMost.is / MB;
/** The same for the next desk of a folder run: as much as a wish, and less only where this Mac has not got it. */
export function folderLimitMb(ask: DeskRoom & { readonly budgetBytes: number }): number {
  return Math.floor(Math.min(N.deskMost.is, Math.max(leftBytes(ask), N.limitOverBudget.is * sound(ask.budgetBytes), N.limitLeast.is)) / MB);
}

export interface FolderAsk extends DeskRoom {
  readonly fastCores: number; /** Of one desk of this run. */ readonly budgetBytes: number;
  /** The budgets of single wishes that wait for a place: they go before the folder's next photo. */ readonly waitingWishes?: readonly number[];
}
/** How many desks a folder run may have now, those that run counted in. At least one where no wish needs the place, so that a small Mac gets through a folder too. */
export function folderDesks({ fastCores, budgetBytes, waitingWishes = [], ...room }: FolderAsk): number {
  const budget = sound(budgetBytes), { mostDesks, mostFolderDesks } = PRESSURE_RULES[room.level];
  const running = room.running.map((desk) => (desk.isWish ? desk : { ...desk, budgetBytes: Math.max(budget, sound(desk.budgetBytes)) }));
  const own = running.filter(({ isWish }) => !isWish).length, wishes = running.length - own + waitingWishes.length;
  const more = Math.floor((leftBytes({ ...room, running }) - waitingWishes.reduce((sum, bytes) => sum + sound(bytes), 0)) / budget);
  const cores = Math.max(1, Math.floor(orZero(fastCores) * N.coreShare.is));
  return Math.max(0, Math.min(Math.max(wishes === 0 ? 1 : 0, own + more), cores, mostFolderDesks, mostDesks - wishes));
}

/** Whether a person's single wish may start now; if not, it waits in line. Alone it starts even where its budget is not free, unless pressure is critical: waiting would bring no room. One that runs already goes on at every level. */
export const mayStartWish = (ask: DeskRoom & { readonly budgetBytes: number }): boolean =>
  ask.running.length < PRESSURE_RULES[ask.level].mostDesks && (ask.running.length === 0 || leftBytes(ask) >= sound(ask.budgetBytes));

/** Whether the two tries of a wish may run side by side, asked before either starts. If not, they run one after the other. */
export const mayTrySideBySide = (ask: DeskRoom & { readonly budgetBytes: number }): boolean =>
  ask.running.length + 2 <= PRESSURE_RULES[ask.level].mostDesks && leftBytes(ask) >= 2 * sound(ask.budgetBytes);

/** `wait`: until another large model is unloaded. `older`: the older cut-out answers in its place, and the record says so. */
export type ModelAnswer = 'load' | 'wait' | 'older';
/** Asked before a model is loaded that is not loaded yet. `largeLoaded`: how many large ones are. */
export function mayLoadModel({ level, totalBytes, freeBytes, modelBytes, largeLoaded }: Room & { readonly modelBytes: number; readonly largeLoaded: number }): ModelAnswer {
  if (totalBytes < N.modelsFrom.is) return 'older';
  if (modelBytes < N.largeModel.is) return 'load';
  if (level === 'critical') return 'older';
  return largeLoaded === 0 || (level === 'normal' && freeBytes >= N.modelRoom.is * modelBytes) ? 'load' : 'wait';
}

/** It tightens with the first reading, and each level is left by its own rule. */
export interface PressureState { readonly level: DeskLevel; /** Since when no reading was critical. */ readonly calmSinceMs: number | null; readonly normalSinceMs: number | null; readonly readAtMs: number }
/** `before` is null at the first reading. `atMs` comes from a clock that only goes forward (`performance.now()`). */
export function nextPressure(before: PressureState | null, read: PressureLevel, atMs: number): PressureState {
  const was = before?.level ?? 'normal', last = before !== null && atMs >= before.readAtMs && atMs - before.readAtMs <= N.readingsApartMs.is ? before : null;
  const calmSinceMs = read === 'critical' ? null : last?.calmSinceMs ?? atMs, normalSinceMs = read === 'normal' ? last?.normalSinceMs ?? atMs : null;
  const isLong = (since: number | null): boolean => since !== null && atMs - since >= N.normalAgainMs.is;
  const level = (): DeskLevel => {
    if (read === 'critical' || was === 'normal') return read;
    if (isLong(normalSinceMs)) return 'normal';
    return was === 'critical' && isLong(calmSinceMs) ? 'easing' : was;
  };
  return { level: level(), calmSinceMs, normalSinceMs, readAtMs: atMs };
}

const WAITS = {
  folder: 'This Mac is short of memory. The folder goes on by itself when there is room again.',
  wish: 'This Mac has no room for it yet. It waits in line and starts by itself.',
} as const;
/** The one row that is told when a folder run or a single wish has to wait for memory. */
export const waitRow = (what: keyof typeof WAITS, at: number): DeskStepRow => ({ is: 'step', at, does: 'wait', says: WAITS[what], stage: null, of: null, title: null, why: null });

export interface MacMemory extends Room { readonly level: PressureLevel; readonly fastCores: number; /** False: something could not be read, and `level` is at least `warning`. */ readonly isRead: boolean }
const LEVELS = new Map<number | undefined, PressureLevel>([[1, 'normal'], [2, 'warning'], [4, 'critical']]);
const LEVEL = 'kern.memorystatus_vm_pressure_level', PAGE = 'vm.pagesize', FREE_PAGES = ['vm.page_free_count', 'vm.page_pageable_external_count', 'vm.page_purgeable_count'] as const;
/** The first is missing on a Mac whose cores are all alike. */
const CORES = ['hw.perflevel0.physicalcpu', 'hw.physicalcpu'] as const;

/** Free is what no program would have to be squeezed for: empty pages, pages that lie in files too, and pages marked as not needed. */
export function macMemoryOf(said: string, totalBytes: number): MacMemory {
  const values = new Map(Array.from(said.matchAll(/^([\w.]+): (\d+)$/gmu), ([, name, value]) => [name, Number(value)]));
  const level = LEVELS.get(values.get(LEVEL)), free = FREE_PAGES.reduce((sum, name) => sum + (values.get(name) ?? NaN), 0) * (values.get(PAGE) ?? NaN);
  const isRead = level !== undefined && Number.isFinite(free);
  return { level: isRead || level === 'critical' ? level : 'warning', totalBytes, freeBytes: Number.isFinite(free) ? free : 0, fastCores: values.get(CORES[0]) ?? values.get(CORES[1]) ?? 1, isRead };
}
/** Asks macOS. Node has no call for the pressure level, so this starts `sysctl` itself, with no shell. It never fails: what cannot be read counts as `warning`. */
export const readMacMemory = (sysctl = '/usr/sbin/sysctl'): Promise<MacMemory> => new Promise((done) => {
  // A name that this Mac does not know makes `sysctl` end with an error, and the others are still told.
  execFile(sysctl, [LEVEL, PAGE, ...FREE_PAGES, ...CORES], { timeout: N.readMostMs.is, killSignal: 'SIGKILL', env: { LC_ALL: 'C' } }, (_error, said) => { done(macMemoryOf(said, totalmem())); });
});
