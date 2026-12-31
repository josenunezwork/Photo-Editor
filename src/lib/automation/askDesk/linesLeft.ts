/**
 * What the lines of one program left for the next (programBox/kit/lineKept.ts): each state by its key, as the box wrote it. Nothing here reads
 * them. They only save time, so the oldest go when they weigh too much, and then the box works them out again.
 */
import { KEPT, lineFile, lineKeyIn, nameOfOut } from '@/lib/automation/programBox/keptNames';
import { HERE } from '@/lib/automation/programBox/kit/lineWays';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

const MOST = 400 * 1024 * 1024;
/** Four bytes say how long the words before the pictures are (kit/lineKept.ts). */
function begunAnew(bytes: Uint8Array, { height, width }: { readonly width: number; readonly height: number }): Uint8Array {
  const long = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0), head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + long))) as Record<string, unknown>;
  const text = new TextEncoder().encode(JSON.stringify({ ...head, said: [], wrong: [], way: HERE, given: { width, height } })), rest = bytes.subarray(4 + long), out = new Uint8Array(4 + text.length + rest.length);
  new DataView(out.buffer).setUint32(0, text.length); out.set(text, 4); out.set(rest, 4 + text.length);
  return out;
}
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
  has(key: string): boolean { return this.all.has(key); }
  get bytes(): number { return this.held; }
  /** A memory of its own with these alone: what is forgotten here stays there. */
  only(keys: readonly string[]): LinesLeft {
    const own = new LinesLeft(this.most);
    for (const key of keys) { const bytes = this.all.get(key); if (bytes) { own.all.set(key, bytes); own.held += bytes.length; } }
    return own;
  }
  /** What it is called once it lies on the photo that it made: the same steps on that photo are another line. */
  nameFor(key: string): string { return `${key}+`; }
  /** The same lines for the photo as they left it, so that this is where they begin: nothing in it was moved, said or doubted yet. */
  onNewPhoto(photo: { readonly width: number; readonly height: number }): LinesLeft {
    const own = new LinesLeft(this.most);
    for (const [key, bytes] of this.all) { const made = begunAnew(bytes, photo); own.all.set(own.nameFor(key), made); own.held += made.length; }
    return own;
  }
  /** A number of a find means something else from now on. */
  clear(): void { this.all.clear(); this.held = 0; }
  get names(): string[] { return [...this.all.keys()].map((key) => `${KEPT}${lineFile(key)}.json`); }
  /** By the name the box asks for; null when it is none of these. */
  read(name: string): Uint8Array | null { const key = name.endsWith('.json') && name.startsWith(KEPT) ? lineKeyIn(name.slice(KEPT.length, -5)) : null; return key === null ? null : this.all.get(key) ?? null; }
}
