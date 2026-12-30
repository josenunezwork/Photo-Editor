import { describe, expect, it } from 'vitest';

import { goneBack, newRecord, NOTHING_SPENT, openGoals, printsIn, recordIn, spoiledBy, stateOf, withKept, withStep, type AskRecord, type Goal, type Holds, type SavedFile } from './record';

const file = (name: string, print: string): SavedFile => ({ name, print, width: 40, height: 30 });
const goals: Goal[] = [{ what: 'The jar is cut out whole.', work: 'thing', check: {}, turn: 1 }, { what: 'It stands on white.', work: 'picture', check: { ground: '#ffffff' }, turn: 2 }, { what: 'It is called jar.jpg.', work: 'file', check: { name: 'jar.jpg' }, turn: 2 }];
const yes: Holds = { is: 'yes', by: 'script' }, no: Holds = { is: 'no', by: 'look', why: 'The lid is gone.' }, open: Holds = { is: 'open' };
const start = (): AskRecord => newRecord('The jar on white, as jar.jpg', [file('a.jpg', 'p0')], goals, { usd: 0.5, steps: 6, ms: 60_000 });
const worked = (record: AskRecord, print: string, ...holds: Holds[]): AskRecord => withStep(record, { kind: 'work', text: 'x', went: 'good', said: '', goals: [0], spent: { ...NOTHING_SPENT, usd: 0.1, ms: 1000 }, made: { files: [file('jar.png', print)], holds } });

describe('the record of a request', () => {
  it('goes on from what a step made, and counts what it cost', () => {
    const now = worked(start(), 'p1', yes, open, open);
    expect([now.now, now.best, stateOf(now).from]).toEqual([1, 1, 0]);
    expect(openGoals(start())).toEqual([[0], [1, 2]]);
    expect(openGoals(now)).toEqual([[1, 2]]);
    expect(now.spent.usd).toBeCloseTo(0.1);
    expect(now.left).toEqual({ usd: 0.4, steps: 5, ms: 59_000 });
  });

  it('keeps the best state when a later step spoils an earlier goal, and goes back to it', () => {
    const good = worked(start(), 'p1', yes, yes, open), bad = worked(good, 'p2', no, yes, open);
    expect(spoiledBy(bad)).toEqual([0]);
    expect([bad.now, bad.best]).toEqual([2, 1]);
    const back = goneBack(bad, 1), again = worked(back, 'p3', yes, yes, yes);
    expect(stateOf(again).from).toBe(1);
    expect([again.best, again.states.length]).toEqual([3, 4]);
  });

  it('comes back from its file as it was, and never from a damaged one', () => {
    const record = withKept(worked(start(), 'p1', yes, no, open), [{ key: 'k', kind: 'thing', of: 'p0', says: 'the jar', file: file('jar.png', 'p9'), usd: 0 }]), text = JSON.stringify(record), broken = (change: object): string => JSON.stringify({ ...record, ...change });
    expect(recordIn(text)).toEqual(record);
    expect([...printsIn(record)].sort()).toEqual(['p0', 'p1', 'p9']);
    for (const bad of [text.slice(0, -9), '', 'null', broken({ version: 2 }), broken({ now: 7 }), broken({ states: [] }), broken({ states: [record.states[1]] }), broken({ states: [record.states[0], { ...record.states[1], holds: [yes] }] }), broken({ spent: { usd: null } }), broken({ kept: [{ key: 'k' }] })]) expect(recordIn(bad)).toBeNull();
  });
});
