/** Whether this Mac has room for two tries at once: by what is free now and by what macOS says of its memory, never by what is built in. */
import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';

const GB = 2 ** 30;

export type PressureLevel = 'normal' | 'warning' | 'critical';
export interface MacMemory { readonly level: PressureLevel; readonly totalBytes: number; readonly freeBytes: number }

/** A desk that runs, or is counted in because it will: what it may take, and what it holds already. */
export interface RunningDesk { readonly budgetBytes: number; readonly heldBytes: number; readonly isWish: boolean }

/** What stays free for macOS and all that is open beside the tries. */
const reserveBytes = (totalBytes: number): number => Math.max(4 * GB, totalBytes / 4);
/** Asked before either try starts. If not, they run one after the other. `budgetBytes`: of the program of one try; `running`: every desk beside the two programs. */
export const mayTrySideBySide = ({ budgetBytes, freeBytes, level, running, totalBytes }: MacMemory & { readonly budgetBytes: number; readonly running: readonly RunningDesk[] }): boolean =>
  level === 'normal' && freeBytes - reserveBytes(totalBytes) - running.reduce((sum, desk) => sum + Math.max(0, desk.budgetBytes - desk.heldBytes), 0) >= 2 * budgetBytes;

const LEVELS: Readonly<Record<string, PressureLevel>> = { 1: 'normal', 2: 'warning', 4: 'critical' };
const LEVEL = 'kern.memorystatus_vm_pressure_level', PAGE = 'vm.pagesize', FREE_PAGES = ['vm.page_free_count', 'vm.page_pageable_external_count', 'vm.page_purgeable_count'] as const;
/** Free is what nobody has to be squeezed for: empty pages, pages that lie in files too, and pages marked as not needed. What cannot be read counts as `warning`. */
export const readMacMemory = (sysctl = '/usr/sbin/sysctl'): Promise<MacMemory> => new Promise((done) => {
  execFile(sysctl, [LEVEL, PAGE, ...FREE_PAGES], { timeout: 1500, killSignal: 'SIGKILL', env: { LC_ALL: 'C' } }, (_error, said) => {
    const values = new Map(Array.from(said.matchAll(/^([\w.]+): (\d+)$/gmu), ([, name, value]) => [name, value]));
    const level = LEVELS[values.get(LEVEL) ?? ''] ?? 'warning', free = FREE_PAGES.reduce((sum, name) => sum + Number(values.get(name) ?? NaN), 0) * Number(values.get(PAGE) ?? NaN), isRead = Number.isFinite(free);
    done({ level: isRead || level === 'critical' ? level : 'warning', totalBytes: totalmem(), freeBytes: isRead ? free : 0 });
  });
});
