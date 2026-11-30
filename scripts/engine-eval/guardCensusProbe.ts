/** Evaluation-only observations injected by guardCensus.vite.ts. */
export const guardTraceKey = 'gimpshop.engineGuardTrace';

export interface ProbeDescriptor {
  readonly id: string;
  readonly predicate: string;
}

interface ProbeCount {
  evaluated: number;
  fired: number;
}

type ProbeHook = (descriptor: ProbeDescriptor, value?: unknown) => void;
const globalHook = globalThis as typeof globalThis & Record<symbol, ProbeHook | undefined>;

export function installGuardTrace() {
  const descriptors = new Map<string, ProbeDescriptor>();
  const cases = new Map<string, Map<string, ProbeCount>>();
  let active: string | undefined;
  const key = Symbol.for(guardTraceKey);
  if (globalHook[key]) throw new Error('A guard census is already active.');
  globalHook[key] = (descriptor, value) => {
    descriptors.set(descriptor.id, descriptor);
    if (active === undefined || value === undefined) return;
    const counts = cases.get(active)!;
    const count = counts.get(descriptor.id) ?? { evaluated: 0, fired: 0 };
    count.evaluated++;
    count.fired += Number(Boolean(value));
    counts.set(descriptor.id, count);
  };
  return {
    async observe<T>(id: string, run: () => Promise<T>) {
      if (active || cases.has(id)) throw new Error(`Duplicate or overlapping census case: ${id}.`);
      active = id;
      cases.set(id, new Map());
      try {
        return await run();
      } finally {
        active = undefined;
      }
    },
    addWorkerCounts(caseId: string, counts: Readonly<Record<string, ProbeCount>>) {
      const observations = cases.get(caseId) ?? new Map<string, ProbeCount>();
      for (const [name, count] of Object.entries(counts)) {
        const id = `python:${name}`;
        descriptors.set(id, { id, predicate: name });
        if (count.evaluated) {
          const prior = observations.get(id) ?? { evaluated: 0, fired: 0 };
          observations.set(id, { evaluated: prior.evaluated + count.evaluated, fired: prior.fired + count.fired });
        }
      }
      cases.set(caseId, observations);
    },
    descriptors,
    cases,
    close: () => { delete globalHook[key]; },
  };
}

