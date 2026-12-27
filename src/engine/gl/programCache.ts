import { Program, type ProgramState } from './program';

export const MAX_CACHED_PROGRAMS = 128;
export const MAX_WARM_PROGRAMS = 64;

type Entry = { program: Program; warmed: boolean } | { error: Error; warmed: boolean };

/** Warm failures remain cache entries so the first real use reports the same failure. */
export class ProgramCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly gl: WebGL2RenderingContext, private readonly vertex: string) {}

  get size(): number { return this.entries.size; }

  get(key: string, fragment: string): Program {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { program: new Program(this.gl, this.vertex, fragment, key), warmed: false };
      this.insert(key, entry);
    }
    entry.warmed = false;
    this.entries.delete(key);
    this.entries.set(key, entry);
    if ('error' in entry) throw entry.error;
    entry.program.ensureReady();
    return entry.program;
  }

  warm(key: string, fragment: string): boolean {
    if (this.gl.isContextLost()) return false;
    if (this.entries.has(key)) return true;
    if (this.entries.size >= MAX_CACHED_PROGRAMS) return false;
    if ([...this.entries.values()].filter(entry => entry.warmed).length >= MAX_WARM_PROGRAMS) return false;
    let entry: Entry;
    try {
      entry = { program: new Program(this.gl, this.vertex, fragment, key, true), warmed: true };
    } catch (error) {
      entry = { error: error instanceof Error ? error : new Error(String(error)), warmed: true };
    }
    this.insert(key, entry);
    return true;
  }

  poll(): boolean {
    let pending = false;
    for (const entry of this.entries.values()) {
      if ('program' in entry && entry.program.poll() === 'issued') pending = true;
    }
    return pending;
  }

  states(): ReadonlyArray<{ key: string; state: ProgramState }> {
    return [...this.entries].map(([key, entry]) => ({ key, state: 'error' in entry ? 'failed' : entry.program.state }));
  }

  clear(): void {
    for (const entry of this.entries.values()) if ('program' in entry) entry.program.destroy();
    this.entries.clear();
  }

  private insert(key: string, entry: Entry): void {
    if (this.entries.size >= MAX_CACHED_PROGRAMS) {
      const oldest = this.entries.entries().next().value;
      if (oldest) {
        if ('program' in oldest[1]) oldest[1].program.destroy();
        this.entries.delete(oldest[0]);
      }
    }
    this.entries.set(key, entry);
  }
}
