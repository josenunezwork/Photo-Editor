import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';

import { workerBuildGate } from './worker-build-gate';

type Transform = (code: string, id: string) => Promise<unknown> | unknown;
const hook = (plugin: Plugin, name: 'transform' | 'buildStart' | 'buildEnd') => plugin[name] as unknown as (...args: unknown[]) => unknown;
const WORKER = "const w = new Worker(new URL('./a.worker.ts', import.meta.url), { type: 'module' });";
const settle = () => new Promise((done) => setTimeout(done, 0));

/** Runs a module through the gate the way Vite does: enter, the worker build in between, then leave. */
function harness(limit: number) {
  const [enter, leave] = workerBuildGate(limit);
  const building = new Set<string>();
  let most = 0;
  const finish = new Map<string, () => void>();
  const transform = async (id: string, code = WORKER) => {
    await (hook(enter, 'transform') as Transform)(code, id);
    building.add(id);
    most = Math.max(most, building.size);
    await new Promise<void>((done) => finish.set(id, done));
    building.delete(id);
    await (hook(leave, 'transform') as Transform)(code, id);
  };
  return { enter, leave, building, transform, finish: (id: string) => finish.get(id)?.(), most: () => most };
}

describe('workerBuildGate', () => {
  it('lets at most the limit of worker-naming modules build at once, and the rest in order as places free', async () => {
    const gate = harness(2);
    const runs = ['a', 'b', 'c', 'd'].map((id) => gate.transform(id));
    await settle();
    expect([...gate.building]).toEqual(['a', 'b']);
    gate.finish('b');
    await settle();
    expect([...gate.building]).toEqual(['a', 'c']);
    gate.finish('a');
    gate.finish('c');
    await settle();
    expect([...gate.building]).toEqual(['d']);
    gate.finish('d');
    await Promise.all(runs);
    expect(gate.most()).toBe(2);
  });

  it('never holds back a module that names no worker', async () => {
    const gate = harness(1);
    void gate.transform('a');
    await settle();
    const plain = (hook(gate.enter, 'transform') as Transform)('export const a = 1;', 'plain.ts');
    await expect(Promise.race([Promise.resolve(plain).then(() => 'passed'), settle().then(() => 'held')])).resolves.toBe('passed');
    gate.finish('a');
  });

  it('lets every waiting module through when the build fails, and starts the next build empty', async () => {
    const gate = harness(1);
    void gate.transform('a');
    const waiting = gate.transform('b');
    await settle();
    expect([...gate.building]).toEqual(['a']);
    hook(gate.enter, 'buildEnd')(new Error('a transform failed'));
    await settle();
    expect([...gate.building].sort()).toEqual(['a', 'b']);
    gate.finish('a');
    gate.finish('b');
    await waiting;
  });

  it('starts each build with every place free', async () => {
    const [enter] = workerBuildGate(1);
    const transform = hook(enter, 'transform') as Transform;
    await transform(WORKER, 'left-over.ts');
    hook(enter, 'buildStart')();
    const next = Promise.resolve(transform(WORKER, 'next.ts')).then(() => 'entered');
    await expect(Promise.race([next, settle().then(() => 'held')])).resolves.toBe('entered');
  });

  it('sits around Vite\'s worker transform and only in builds', () => {
    const [enter, leave] = workerBuildGate(4);
    expect([enter.enforce, leave.enforce, enter.apply, leave.apply]).toEqual(['pre', 'post', 'build', 'build']);
    expect(() => workerBuildGate(0)).toThrow(/positive integer/);
  });
});
