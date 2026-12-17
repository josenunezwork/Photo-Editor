import { describe, expect, it } from 'vitest';
import {
  ASK_TURN_MEMORY_LIMITS, ASK_TURN_SUMMARY_LIMIT, askTurnJournal, askTurnOutcomeOfPhase, askTurnSummary, createAskTurnMemory,
} from './askTurnMemory';

const turn = (n: number, outcome: 'kept' | 'discarded' | 'stopped' | 'failed' = 'discarded') =>
  ({ taskId: `task-${n}`, goal: `Goal ${n}.`, outcome, at: n });

describe('Ask turn memory', () => {
  it('keeps the newest 8 turns of a document, oldest first', () => {
    const memory = createAskTurnMemory();
    for (let n = 1; n <= 9; n++) memory.record('doc', turn(n));
    const goals = memory.turns('doc').map(entry => entry.goal);
    expect(goals).toHaveLength(ASK_TURN_MEMORY_LIMITS.turnsPerDocument);
    expect(goals[0]).toBe('Goal 2.');
    expect(goals.at(-1)).toBe('Goal 9.');
  });

  it('drops the least recently used document past 20', () => {
    const memory = createAskTurnMemory();
    for (let n = 1; n <= 20; n++) memory.record(`doc-${n}`, turn(n));
    memory.record('doc-1', turn(100)); // touching doc-1 makes doc-2 the oldest
    memory.record('doc-21', turn(21));
    expect(memory.turns('doc-2')).toEqual([]);
    expect(memory.turns('doc-1').map(entry => entry.taskId)).toEqual(['task-1', 'task-100']);
    expect(memory.turns('doc-3')).toHaveLength(1);
    expect(memory.turns('doc-21')).toHaveLength(1);
  });

  it('updates a task in place, never shows another document, and leaves out the running task', () => {
    const memory = createAskTurnMemory();
    memory.record('doc-a', turn(1));
    memory.record('doc-a', turn(2));
    memory.record('doc-a', { ...turn(1), outcome: 'kept', at: 9 });
    memory.record('doc-b', turn(3));
    expect(memory.turns('doc-a').map(entry => `${entry.taskId}:${entry.outcome}`)).toEqual(['task-2:discarded', 'task-1:kept']);
    expect(memory.turns('doc-a', 'task-2').map(entry => entry.taskId)).toEqual(['task-1']);
    expect(memory.turns('doc-b').map(entry => entry.goal)).toEqual(['Goal 3.']);
    expect(memory.turns('doc-c')).toEqual([]);
  });

  it('maps recorded phases to outcome words, and says nothing while a task runs', () => {
    expect(askTurnOutcomeOfPhase('published', true)).toBe('kept');
    expect(askTurnOutcomeOfPhase('ready', true)).toBe('discarded');
    expect(askTurnOutcomeOfPhase('partial', true)).toBe('discarded');
    expect(askTurnOutcomeOfPhase('partial', false)).toBe('failed');
    expect(askTurnOutcomeOfPhase('stopped', false)).toBe('stopped');
    for (const phase of ['failed', 'unsupported', 'expired'] as const) expect(askTurnOutcomeOfPhase(phase, false)).toBe('failed');
    for (const phase of ['planning', 'reviewing', 'idle', 'needs-input'] as const) expect(askTurnOutcomeOfPhase(phase, true)).toBeNull();
  });

  it('writes the goal and a fixed outcome word only, cut at the protocol summary limit', () => {
    expect(askTurnSummary({ goal: 'Remove the badge.', outcome: 'discarded' }))
      .toBe('Earlier request on this photo: Remove the badge.\nOutcome: discarded.');
    const long = askTurnSummary({ goal: 'x'.repeat(20_000), outcome: 'kept' });
    expect(long).toHaveLength(ASK_TURN_SUMMARY_LIMIT);
    expect(long.endsWith('\nOutcome: kept.')).toBe(true);
    expect(askTurnJournal([])).toEqual([]);
    expect(askTurnJournal([{ goal: 'A.', outcome: 'kept' }, { goal: '  ', outcome: 'failed' }, { goal: 'B.', outcome: 'stopped' }]))
      .toEqual([
        { sequence: 1, stage: 'review', summary: 'Earlier request on this photo: A.\nOutcome: kept.' },
        { sequence: 2, stage: 'review', summary: 'Earlier request on this photo: B.\nOutcome: stopped.' },
      ]);
  });
});
