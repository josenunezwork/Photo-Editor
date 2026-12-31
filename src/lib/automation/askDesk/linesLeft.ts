/**
 * What the lines of one program left for the next (programBox/kit/lineKept.ts): each state by its key, as the box wrote it. Nothing here reads
 * them. They only save time, so the oldest go when they weigh too much, and then the box works them out again.
 */
import { KEPT, lineFile, lineKeyIn, nameOfOut } from '@/lib/automation/programBox/keptNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

const MOST = 400 * 1024 * 1024;
export class LinesLeft {
  private readonly all = new Map<string, Uint8Array>();
  private held = 0;
  constructor(private readonly most = MOST) {}

  /** True for a state: nobody else needs to hear of it. */
  take(result: ProgramBoxResult): boolean {
    const name = result.kind === 'file' ? nameOfOut(result.name) : null, key = name === null ? null : lineKeyIn(name);
    if (key === null || result.kind !== 'file') return false;
    const before = this.all.get(key);
    // One that came with its picture says more than one that lies beside a kept one.
    if (before && before.length >= result.bytes.length) return true;
    this.forget(key);
    this.all.set(key, result.bytes); this.held += result.bytes.length;
    for (const old of this.all.keys()) { if (this.held <= this.most || old === key) break; this.forget(old); }
    return true;
  }
  private forget(key: string): void { this.held -= this.all.get(key)?.length ?? 0; this.all.delete(key); }
  /** A number of a find means something else from now on. */
  clear(): void { this.all.clear(); this.held = 0; }
  get names(): string[] { return [...this.all.keys()].map((key) => `${KEPT}${lineFile(key)}.json`); }
  /** By the name the box asks for; null when it is none of these. */
  read(name: string): Uint8Array | null { const key = name.endsWith('.json') && name.startsWith(KEPT) ? lineKeyIn(name.slice(KEPT.length, -5)) : null; return key === null ? null : this.all.get(key) ?? null; }
}
