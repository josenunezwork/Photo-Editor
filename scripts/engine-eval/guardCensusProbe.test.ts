import { describe, expect, it } from 'vitest';
import { guardTraceKey, installGuardTrace, type ProbeDescriptor } from './guardCensusProbe';

const probe = (descriptor: ProbeDescriptor, value?: boolean) => {
  const hook = Reflect.get(globalThis, Symbol.for(guardTraceKey)) as
    (descriptor: ProbeDescriptor, value?: boolean) => void;
  hook(descriptor, value);
};

describe('offline guard observations', () => {
  it('distinguishes an unexercised predicate from one evaluated false', async () => {
    const trace = installGuardTrace();
    const dead = { id: 'unreached', predicate: 'Never evaluated' };
    const quiet = { id: 'quiet', predicate: 'Evaluated and false' };
    try {
      probe(dead);
      probe(quiet);
      await trace.observe('control', async () => { probe(quiet, false); });
      expect([...trace.descriptors.keys()]).toEqual(['unreached', 'quiet']);
      expect(trace.cases.get('control')?.get(dead.id)).toBeUndefined();
      expect(trace.cases.get('control')?.get(quiet.id)).toEqual({ evaluated: 1, fired: 0 });
    } finally {
      trace.close();
    }
  });

  it('retains observations across a failed case and sums both worker rungs on a replay input', async () => {
    const trace = installGuardTrace();
    const failed = { id: 'held', predicate: 'Missing detector evidence' };
    try {
      await expect(trace.observe('ordinary', async () => {
        probe(failed, true);
        throw new Error('Missing saved reply');
      })).rejects.toThrow('Missing saved reply');
      trace.addWorkerCounts('ordinary', { fallback: { evaluated: 1, fired: 1 } });
      trace.addWorkerCounts('ordinary', { fallback: { evaluated: 2, fired: 1 } });
      expect(Object.fromEntries(trace.cases.get('ordinary')!)).toEqual({
        held: { evaluated: 1, fired: 1 },
        'python:fallback': { evaluated: 3, fired: 2 },
      });
    } finally {
      trace.close();
    }
  });
});
