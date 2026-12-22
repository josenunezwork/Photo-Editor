import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS } from '@/lib/automation/generalImage/engineProblem';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { ENGINE_FAILURE_KINDS, engineFailureForTask, engineFailureFromProblem, engineFailureView, type EngineFailure } from './engineFailureView';
import { engineProblemSentence } from './engineProblemCopy';

const NOW = Date.UTC(2026, 11, 17, 12, 0);
const FAILURES: readonly EngineFailure[] = [
  ...ENGINE_FAILURE_KINDS.map(kind => ({ kind })),
  { kind: 'usage-limit', until: NOW + 47 * 60_000 }, { kind: 'usage-limit', until: NOW - 1 }, { kind: 'paused', available: true },
];
const OPTION_SETS = [{ now: NOW }, { now: NOW, door: true, onDevice: true }] as const;

describe('engineFailureView', () => {
  it.each(FAILURES)('gives %o exactly one primary action and at most one quiet second', failure => {
    for (const options of OPTION_SETS) {
      const view = engineFailureView(failure, options);
      expect(view.primary.label.length).toBeGreaterThan(0);
      expect(view.secondary === null || view.secondary.kind !== view.primary.kind).toBe(true);
      expect(view.sentence.length).toBeGreaterThan(0);
    }
  });

  it('never says Terminal, a command or a path', () => {
    const said = FAILURES.flatMap(failure => OPTION_SETS.map(options => engineFailureView(failure, options)))
      .flatMap(view => [view.sentence, view.wait ?? '', view.primary.label, view.secondary?.label ?? '']);
    for (const words of said) {
      expect(words).not.toMatch(/terminal/iu);
      expect(words).not.toMatch(/\b(claude|codex|agy|docker|npm|run)\b/iu);
      expect(words).not.toMatch(/[/\\~]|`|\$ /u);
    }
  });

  it('holds Send Again before the reset and offers it after, never Try Again', () => {
    const until = NOW + 47 * 60_000;
    const before = engineFailureView({ kind: 'usage-limit', until }, { now: NOW, onDevice: true });
    expect(before.primary).toMatchObject({ kind: 'send-again', enabled: false });
    expect(before.wait).toBe('Back in 47 min');
    expect(before.sentence).toMatch(/^The image engine’s model is out of usage until /u);
    expect(before.secondary?.kind).toBe('on-device');
    expect(before.changesAt).toBe(until);
    const after = engineFailureView({ kind: 'usage-limit', until }, { now: until });
    expect(after.primary).toMatchObject({ kind: 'send-again', enabled: true });
    expect(after.sentence).toBe(ENGINE_FAILURE_COPY.back);
    expect(after.wait).toBeNull();
    const unknown = engineFailureView({ kind: 'usage-limit' }, { now: NOW });
    for (const view of [before, after, unknown]) expect(view.primary.kind).not.toBe('try-again');
  });

  it('says each kind’s one thing to press', () => {
    const primary = (failure: EngineFailure) => engineFailureView(failure, { now: NOW, door: true }).primary.kind;
    expect(primary({ kind: 'offline' })).toBe('try-again');
    expect(engineFailureView({ kind: 'interrupted' }, { now: NOW, door: true }).secondary?.kind).toBe('engine');
    expect(engineFailureView({ kind: 'offline' }, { now: NOW }).secondary).toBeNull();
    for (const kind of ['signed-out', 'missing', 'key', 'sandbox', 'page-address'] as const) expect(primary({ kind })).toBe('fix-in-engine');
    expect(engineFailureView({ kind: 'refused' }, { now: NOW })).toMatchObject({ sentence: ENGINE_FAILURE_COPY.refused, primary: { kind: 'reword', label: 'Reword It' } });
    expect(engineFailureView({ kind: 'timed-out' }, { now: NOW })).toMatchObject({ sentence: ENGINE_FAILURE_COPY.timedOut, primary: { kind: 'try-again' } });
    expect(engineFailureView({ kind: 'paused' }, { now: NOW })).toMatchObject({ sentence: ENGINE_FAILURE_COPY.paused, primary: { kind: 'engine' } });
    expect(engineFailureView({ kind: 'paused', available: true }, { now: NOW })).toMatchObject({ sentence: ENGINE_FAILURE_COPY.back, primary: { kind: 'send-again', enabled: true } });
  });

  it('says a request refused while the sandbox recovers did not start, and when to try again', () => {
    const failure = engineFailureForTask({ phase: 'failed', terminalReason: 'provider-unavailable', engineProblem: { kind: 'sandbox-recovering', checked: true } }, true)!;
    const card = engineFailureView(failure, { now: NOW });
    expect(card.sentence).not.toBe(ENGINE_FAILURE_COPY.timedOut);
    expect(card.sentence).toMatch(/didn’t start.*minute or two/u);
    expect(card.primary).toMatchObject({ kind: 'try-again', enabled: true });
    expect(engineFailureForTask({ phase: 'failed', terminalReason: 'provider-unavailable', engineProblem: { kind: 'sandbox-recovering' } }, false)).toBeNull();
    // Without a retry the request panel says the engine's own sentence, which must hold before and after Send.
    for (const desktop of [false, true]) expect(engineProblemSentence({ kind: 'sandbox-recovering' }, { desktop })).toMatch(/so no request can start.*minute or two/u);
  });

  it('maps every engine problem kind and keeps only a usage limit’s reset', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) expect(ENGINE_FAILURE_KINDS).toContain(engineFailureFromProblem({ kind }).kind);
    expect(engineFailureFromProblem({ kind: 'usage-limit', tool: 'claude-cli', until: NOW })).toEqual({ kind: 'usage-limit', until: NOW });
  });

  it('routes a stopped request to the card only when its button would do something', () => {
    const stopped = (kind: Parameters<typeof engineFailureFromProblem>[0]['kind']) => ({ phase: 'failed', terminalReason: 'provider-unavailable', engineProblem: { kind } });
    expect(engineFailureForTask(stopped('offline'), true)).toEqual({ kind: 'offline' });
    expect(engineFailureForTask(stopped('offline'), false)).toBeNull();
    expect(engineFailureForTask(stopped('cli-signed-out'), false)).toEqual({ kind: 'signed-out' });
    expect(engineFailureForTask({ phase: 'expired', terminalReason: 'expired' }, true)).toEqual({ kind: 'timed-out' });
    expect(engineFailureForTask({ phase: 'failed', terminalReason: 'planner-unsupported' }, true)).toBeNull();
  });
});
