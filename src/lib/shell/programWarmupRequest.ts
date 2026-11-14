import type { AdjustmentNode } from '@/model/AdjustmentNode';

interface ProgramWarmupScheduler {
  enqueue(nodes: readonly AdjustmentNode[], width: number, height: number): void;
}

let current: { scheduler: ProgramWarmupScheduler; available: () => boolean } | null = null;

/** The compositor owns this lease; an older canvas cannot release its replacement. */
export function registerProgramWarmup(scheduler: ProgramWarmupScheduler, available: () => boolean): () => void {
  const registration = { scheduler, available };
  current = registration;
  return () => { if (current === registration) current = null; };
}

/** Menus request programs without importing the renderer or starting one. */
export function requestProgramWarmup(nodes: readonly AdjustmentNode[], width: number, height: number): boolean {
  if (!current?.available()) return false;
  current.scheduler.enqueue(nodes, width, height);
  return true;
}
