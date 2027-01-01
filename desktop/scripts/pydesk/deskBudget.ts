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
  deskPerPixel: { is: 90, why: 'Between five and six copies of the photo with four channels of 32-bit floats.', set: '2026-12-31', isGuess: true },
  overPeak: { is: 1.3, why: 'Later photos of a folder take other ways through the program than the first ones did.', set: '2026-12-31', isGuess: true },
  deskMost: { is: 6000 * MB, why: 'What a cell of the desk may take at most on the command line.', set: '2026-12-31' },
  coreShare: { is: 1 / 2, why: 'The other fast cores stay with the editor and the tools.', set: '2026-12-31', isGuess: true },
  folderMost: { is: 4, why: 'All desks wait in one queue for the tools, so more of them mostly wait.', set: '2026-12-31', isGuess: true },
  largeModel: { is: GB, why: 'From this size on, two models side by side are felt on a small Mac.', set: '2026-12-31', isGuess: true },
  modelRoom: { is: 2, why: 'Times its size: a model at work takes about as much again as its weights.', set: '2026-12-31', isGuess: true },
  modelsFrom: { is: 8 * GB, why: 'A Mac with less memory has no room for another cut-out than the one the window holds already.', set: '2026-12-31', isGuess: true },
  readEveryMs: { is: 2000, why: 'Memory can fill within seconds; one reading costs about 3 ms of processor time.', set: '2026-12-31', isGuess: true },
  readMostMs: { is: 1500, why: 'A reading ends before the next one is due.', set: '2026-12-31', isGuess: true },
  normalAgainMs: { is: 20_000, why: 'Ended desks free their memory at once; going on at once would fill it again.', set: '2026-12-31', isGuess: true },
  readingsApartMs: { is: 10_000, why: 'Readings further apart than this, as after sleep, say nothing about the time between them.', set: '2026-12-31', isGuess: true },
} as const satisfies Readonly<Record<string, DeskNumber>>;
const N = DESK_NUMBERS;

export type PressureLevel = 'normal' | 'warning' | 'critical';
interface PressureRule {
  /** Of all desks together. One that runs beyond it is not ended for that: the number goes down as photos end. */ readonly mostDesks: number;
  /** The desks of a folder run are ended now, and their photos wait again. A person's single wish is never ended. */ readonly endsFolderDesks: boolean;
  readonly unloadsIdleModels: boolean;
}
export const PRESSURE_RULES: Readonly<Record<PressureLevel, PressureRule>> = {
  normal: { mostDesks: Infinity, endsFolderDesks: false, unloadsIdleModels: false },
  warning: { mostDesks: 1, endsFolderDesks: false, unloadsIdleModels: true },
  critical: { mostDesks: 0, endsFolderDesks: true, unloadsIdleModels: true },
};

/** What stays free for everything that is no desk. */
export const reserveBytes = (totalBytes: number): number => Math.max(N.reserve.is, totalBytes * N.reserveShare.is);

/** The most memory that one desk held on one photo. */
export interface DeskPeak { readonly bytes: number; readonly pixels: number }
/** What one desk is counted as. `largestPixels`: of the largest photo of the run, null where it is not known. A peak of a smaller photo is raised to that size first. */
export function deskBudgetBytes(largestPixels: number | null, peaks: readonly DeskPeak[] = []): number {
  if (largestPixels === null) return N.deskMost.is;
  if (peaks.length === 0) return N.deskBase.is + N.deskPerPixel.is * largestPixels;
  return N.overPeak.is * Math.max(...peaks.map(({ bytes, pixels }) => bytes + N.deskPerPixel.is * Math.max(0, largestPixels - pixels)));
}
/** Above this a desk is stopped. In MB, as the desk's own limits are. */
export const deskLimitMb = (budgetBytes: number): number => Math.floor(Math.min(N.deskMost.is, budgetBytes) / MB);

interface Room { readonly level: PressureLevel; readonly totalBytes: number; readonly freeBytes: number }
export interface FolderAsk extends Room {
  readonly fastCores: number; readonly budgetBytes: number;
  /** What all desks that run now hold together: it is gone from `freeBytes` already. */ readonly heldBytes?: number;
  /** Single wishes that run or wait for a place: each takes one from the folder. */ readonly wishes?: number;
}
/** How many desks a folder run may have now, those that run counted in. With normal pressure at least one, so that a small Mac gets through a folder too. */
export function folderDesks({ level, totalBytes, freeBytes, fastCores, budgetBytes, heldBytes = 0, wishes = 0 }: FolderAsk): number {
  const fitting = Math.floor((freeBytes + heldBytes - reserveBytes(totalBytes)) / budgetBytes);
  const desks = Math.max(1, Math.min(fitting, Math.floor(fastCores * N.coreShare.is), N.folderMost.is));
  return Math.max(0, Math.min(desks, PRESSURE_RULES[level].mostDesks) - wishes);
}

/** Whether a person's single wish may start beside the desks that run now. One that runs already goes on at every level. */
export const mayStartWish = (level: PressureLevel, desksRunning: number): boolean => desksRunning < PRESSURE_RULES[level].mostDesks;

/** Whether the two tries of a wish may run side by side, asked before either starts. If not, they run one after the other. */
export const mayTrySideBySide = ({ level, totalBytes, freeBytes, budgetBytes }: Room & { readonly budgetBytes: number }): boolean =>
  PRESSURE_RULES[level].mostDesks >= 2 && freeBytes - reserveBytes(totalBytes) >= 2 * budgetBytes;

/** `wait`: until another large model is unloaded. `older`: the older cut-out answers in its place, and the record says so. */
export type ModelAnswer = 'load' | 'wait' | 'older';
/** Asked before a model is loaded that is not loaded yet. `largeLoaded`: how many large ones are. */
export function mayLoadModel({ level, totalBytes, freeBytes, modelBytes, largeLoaded }: Room & { readonly modelBytes: number; readonly largeLoaded: number }): ModelAnswer {
  if (totalBytes < N.modelsFrom.is) return 'older';
  if (modelBytes < N.largeModel.is) return 'load';
  if (level === 'critical') return 'older';
  return largeLoaded === 0 || (level === 'normal' && freeBytes >= N.modelRoom.is * modelBytes) ? 'load' : 'wait';
}

/** The level that the rules go by. It rises with the first reading and falls only after enough normal ones in a row. */
export interface PressureState { readonly level: PressureLevel; readonly normalSinceMs: number | null; readonly readAtMs: number }
const WEIGHT: Readonly<Record<PressureLevel, number>> = { normal: 0, warning: 1, critical: 2 };
/** `before` is null at the first reading. `atMs` comes from a clock that only goes forward (`performance.now()`). */
export function nextPressure(before: PressureState | null, read: PressureLevel, atMs: number): PressureState {
  const level = before !== null && WEIGHT[before.level] > WEIGHT[read] ? before.level : read;
  if (read !== 'normal' || level === 'normal') return { level, normalSinceMs: null, readAtMs: atMs };
  const isInARow = before !== null && atMs - before.readAtMs <= N.readingsApartMs.is, normalSinceMs = (isInARow ? before.normalSinceMs : null) ?? atMs;
  return atMs - normalSinceMs >= N.normalAgainMs.is ? { level: 'normal', normalSinceMs: null, readAtMs: atMs } : { level, normalSinceMs, readAtMs: atMs };
}

/** The one row that a folder run tells when critical pressure makes it wait. */
export const shortMemoryRow = (at: number): DeskStepRow => ({ is: 'step', at, does: 'wait', says: 'This Mac is short of memory. The folder goes on by itself when there is room again.', stage: null, of: null, title: null, why: null });

export interface MacMemory extends Room { readonly fastCores: number; /** False: something could not be read, and `level` is at least `warning`. */ readonly isRead: boolean }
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
