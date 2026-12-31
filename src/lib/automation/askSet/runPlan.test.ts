import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { MOST_AT_ONCE, planAmong, planDoor, planIn, planResult, programFor, type SetPlan } from '@/lib/automation/programBox/kit/setPlan';

import { runPlan, type PlanHands, type PlanRow } from './runPlan';
import type { RunOne } from './types';

const SIDE = 60, names = Array.from({ length: 10 }, (_, n) => `${n.toString()}.jpg`), SAMPLES = ['3.jpg', '7.jpg'];
const block = (ground: number): Pixels => { const data = new Uint8ClampedArray(SIDE * SIDE * 4); for (let p = 0; p < SIDE * SIDE; p += 1) { const x = p % SIDE, y = Math.floor(p / SIDE), isThing = x > 20 && x < 40 && y > 20 && y < 40; data.set(isThing ? [200, 40, 40, 255] : [ground, ground, ground, 255], p * 4); } return { width: SIDE, height: SIDE, data }; };

/** What a program of ten photos hands out of its box: one ground for all, then a step of its own on each. */
async function planned(count = names.length): Promise<SetPlan | null> {
  const lines = names.slice(0, count).map((name) => ({ name })), here: string[] = [];
  const { noted, plan } = planDoor<{ readonly name: string }>({ count, nameOf: ({ name }) => name, here: (ask, all) => { here.push(ask.verb); return all; } });
  plan({ verb: 'each', work: (one: { name: string }, n: number) => `${one.name} ${n.toString()}` }, plan({ verb: 'same', target: Promise.resolve({ ground: '#e8e8e8' }) }, lines));
  const own = await noted();
  expect(here).toHaveLength(count > MOST_AT_ONCE ? 0 : 2);
  // The plan leaves the box as a file among its results, and is no file for a person.
  return own && planAmong([planResult(own), { kind: 'picture', bytes: new Uint8Array() }]).plan;
}

/** A Mac that makes the ground of each photo gray, and remembers what it made. */
function mac(yes: PlanHands['yes'] = () => Promise.resolve(true)) {
  const records = new Map<string, RunOne>(), agreed = new Set<string>(), ran: { readonly name: string; readonly program: string }[] = [], asked: (readonly PlanRow[])[] = [];
  const hands = (signal = new AbortController().signal, onMade?: PlanHands['onMade']): PlanHands => ({
    wish: '', lists: '', signal, atOnce: 1, samples: SAMPLES, ...(onMade ? { onMade } : {}),
    print: (name) => Promise.resolve(`print ${name}`), load: (name) => Promise.resolve(block(250 - Number.parseInt(name, 10))), keep: (name, hash) => Promise.resolve(`${name} ${hash}`),
    record: { get: (key) => Promise.resolve(records.get(key) ?? null), put: (key, one) => { records.set(key, one); return Promise.resolve(); } },
    agreed: { get: (key) => Promise.resolve(agreed.has(key)), put: (key) => { agreed.add(key); return Promise.resolve(); } },
    yes: (samples) => { asked.push(samples); return yes(samples); },
    work: { agree: () => Promise.resolve(false), cutOut: () => Promise.reject(new Error('none')), imagine: () => Promise.reject(new Error('none')), ports: {} as never },
    run: (program, [name]): Promise<ProgramBoxOutcome> => { ran.push({ name: name!, program }); const { data, height, width } = block(222); return Promise.resolve({ results: [{ kind: 'picture', name: 'out.png', width, height, quality: null, bytes: new Uint8Array(data.buffer) }], printed: '', answer: null }); },
  });
  return { hands, ran, asked };
}
const made = (ran: readonly { readonly name: string }[]): string[] => ran.map(({ name }) => name);

describe('a plan of a set', () => {
  it('leaves the box as stages with their photos, and is done at once where the photos are few', async () => {
    const plan = (await planned())!;
    expect(plan.stages.map(({ after, photos, verb }) => [verb, after, photos.length])).toEqual([['same', null, 10], ['each', 0, 10]]);
    expect(programFor(plan, '4.jpg')).toBe('photos.same({"ground":"#e8e8e8"}).each((one, n, row) => ((one, n) => `${one.name} ${n.toString()}`)(one, 4, row));');
    expect(await planned(MOST_AT_ONCE)).toBeNull();
    expect(() => planDoor({ count: 9, nameOf: () => 'a.jpg', here: (_, all) => all }).plan({ verb: 'each', work: Math.max as never }, [{}])).toThrow('written in place');
  });

  it('is refused whole where one stage of it cannot be read, or goes on from what another photo came to', async () => {
    const plan = (await planned())!, read = (stages: readonly unknown[]): SetPlan | null => planIn(JSON.stringify({ ...plan, stages }));
    expect([read(plan.stages), read([...plan.stages, { verb: 'shell', after: null, photos: [['0.jpg', 0]] }]), read([plan.stages[0], { ...plan.stages[1], photos: [['other.jpg', 0]] }]), read([{ ...plan.stages[1], after: 0 }]), planIn('{"is": "creative-gates-set-plan", "version": 2, "stages": []}')]).toEqual([plan, null, null, null, null]);
  });

  it('makes the samples, asks once, and makes nothing of the rest before the yes', async () => {
    let say = (_: boolean): void => undefined;
    const { asked, hands, ran } = mac(() => new Promise((resolve) => { say = resolve; })), plan = (await planned())!, end = runPlan(plan, hands());
    await expect.poll(() => asked.length).toBe(1);
    expect([made(ran), asked[0]!.map(({ name, state }) => `${name} ${state}`)]).toEqual([SAMPLES, ['3.jpg good', '7.jpg good']]);
    say(true);
    const { isWhole, rows, say: said } = await end;
    expect([isWhole, [...made(ran)].sort(), rows.map(({ state }) => state)]).toEqual([true, names, names.map(() => 'good')]);
    expect(ran.every(({ name, program }) => program === programFor(plan, name))).toBe(true);
    expect(said).toContain('nobody has looked');
  });

  it('leaves the others as they were after a no, and asks again the next time', async () => {
    const { asked, hands, ran } = mac(() => Promise.resolve(false)), plan = (await planned())!, { isWhole, rows } = await runPlan(plan, hands());
    expect([isWhole, made(ran), rows.filter(({ state }) => state === 'alone').length]).toEqual([false, SAMPLES, 8]);
    await runPlan(plan, hands());
    expect([asked.length, made(ran)]).toEqual([2, SAMPLES]);
  });

  it('goes on after a stop and makes and asks nothing twice', async () => {
    const { asked, hands, ran } = mac(), plan = (await planned())!, stop = new AbortController();
    await expect(runPlan(plan, hands(stop.signal, (_, done) => { if (done === 5) stop.abort(); }))).rejects.toThrow('Stopped.');
    const before = ran.length, { rows } = await runPlan(plan, hands());
    expect([before, [...made(ran)].sort(), asked.length, rows.every(({ kept, state }) => state === 'good' && kept !== null)]).toEqual([5, names, 1, true]);
    await runPlan(plan, hands());
    expect([ran.length, asked.length]).toEqual([names.length, 1]);
  });

  it('names no photo that was not given, none outside of its folder, and no program longer than a box takes', async () => {
    const plan = (await planned())!, stage = plan.stages[1]!, read = (stages: readonly unknown[], given?: readonly string[]): SetPlan | null => planIn(JSON.stringify({ ...plan, stages }), given);
    for (const name of ['../../x.jpg', '/x.jpg', 'a/../../x.jpg']) expect(read([{ ...stage, after: null, photos: [[name, 0]] }])).toBeNull();
    expect([read(plan.stages, names.slice(1)), read(plan.stages, names)]).toEqual([null, plan]);
    const line = (count: number, after: (n: number) => number | null): unknown[] => Array.from({ length: count }, (_, n) => ({ verb: 'each', work: '(one) => one', after: after(n), photos: [['0.jpg', 0]] }));
    expect(programFor(read(line(2000, (n) => (n ? n - 1 : null)))!, '0.jpg').length).toBeGreaterThan(50_000);
    expect(read(line(20_000, (n) => (n ? n - 1 : null)))).toBeNull();
    // A long stem with many ends is written out once for each of them.
    expect(read(line(2000, (n) => (n ? Math.min(n - 1, 1000) : null)))).toBeNull();
  });

  it('takes a function however its author sets the spaces', async () => {
    const { noted, plan } = planDoor<{ readonly name: string }>({ count: 9, nameOf: ({ name }) => name, here: (_, all) => all });
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- a formatter would put the space back that this is about
    plan({ verb: 'each', work: new Function('return async(one)=>one')() as never }, [{ name: '0.jpg' }]);
    expect((await noted())!.stages[0]).toMatchObject({ work: 'async(one)=>one' });
  });

  it('shows a sample before it asks, also where the plan names none of the samples of the set', async () => {
    const { asked, hands } = mac(() => Promise.resolve(false)), plan = (await planned())!;
    await runPlan(plan, { ...hands(), samples: ['other.jpg'] });
    expect(asked[0]!.length).toBeGreaterThan(0);
  });
});
