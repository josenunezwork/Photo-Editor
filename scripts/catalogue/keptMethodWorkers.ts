import type { MethodRunOptions, MethodRunRow } from './methodRun';
import type { ReleasePersonReading } from './releasePersonCheck';
import type { SecondOutlineModel } from './secondOutline';

/** One of Method's worker processes, asked for the person check of one photo. */
type PersonReader = (input: string, method: unknown, source: string) => Promise<ReleasePersonReading>;

/** The workers of the last Method run with the models they share, still open for the person check that follows. */
export interface KeptMethodWorkers {
  readonly readers: readonly PersonReader[];
  keep(workers: { readonly readers: readonly PersonReader[]; close(): Promise<void> }): void;
  /** Ends them. A new Method run, a paid outline (its own look for people loads SAM 3.1), a second-outline model and the end of the release each need the memory. */
  close(): Promise<void>;
}

export function keepMethodWorkers(): KeptMethodWorkers {
  let kept = undefined as Parameters<KeptMethodWorkers['keep']>[0] | undefined;
  return {
    get readers() { return kept?.readers ?? []; },
    keep(workers) { kept = workers; },
    async close() { const open = kept; kept = undefined; await open?.close(); },
  };
}

interface ReleaseStages<OutlineOptions, Outlined> {
  readonly method: (options: MethodRunOptions) => Promise<readonly MethodRunRow[]>;
  readonly outline?: (options: OutlineOptions) => Promise<Outlined>;
  readonly secondOutlines?: () => Promise<readonly SecondOutlineModel[]>;
  readonly personCheck?: (options: { input: string; method: unknown; sources: readonly string[]; jobs: number; kept?: KeptMethodWorkers }) => Promise<ReadonlyMap<string, ReleasePersonReading>>;
}

/** The stages of one release folder, with Method's workers left open for its person check. The caller closes `kept`. */
export function keepingMethodWorkers<OutlineOptions extends { readonly capMicros?: number }, Outlined, Stages extends ReleaseStages<OutlineOptions, Outlined>>(
  stages: Stages & ReleaseStages<OutlineOptions, Outlined>): { readonly kept: KeptMethodWorkers; readonly stages: Stages } {
  const kept = keepMethodWorkers();
  const { method, outline, secondOutlines, personCheck } = stages;
  return { kept, stages: { ...stages,
    method: options => method({ ...options, keepWorkers: kept }),
    ...(outline ? { outline: async (options: OutlineOptions) => { if (options.capMicros !== undefined) await kept.close(); return outline(options); } } : {}),
    ...(secondOutlines ? { secondOutlines: async () => (await secondOutlines()).map((model): SecondOutlineModel => ({
      name: model.name, identity: model.identity, asks: row => model.asks(row), open: async () => { await kept.close(); return model.open(); } })) } : {}),
    ...(personCheck ? { personCheck: options => personCheck({ ...options, kept }) } : {}),
  } satisfies ReleaseStages<OutlineOptions, Outlined> };
}
