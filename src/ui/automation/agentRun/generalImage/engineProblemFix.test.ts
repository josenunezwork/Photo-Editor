import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, type GeneralImageEngineProblem, type GeneralImageEngineProblemKind } from '@/lib/automation/generalImage/engineProblem';
import { engineProblemFix } from './engineProblemFix';
import { ENGINE_PROBLEM_FIX_COPY } from './engineProblemFixCopy';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { engineProblemToolCommand } from './engineProblemCopy';

const NOW = 1_800_000_000_000;
const restartCommand = { kind: 'copy-command', command: ENGINE_CONNECTION_COPY.command, label: ENGINE_CONNECTION_COPY.copyRestart };
const acceptInstalled = (side: 'planner' | 'critic') => ({ kind: 'copy-command', command: ENGINE_CONNECTION_COPY.acceptInstalledCommand(side), label: 'Copy Start Command' });

/** Each kind on the desktop app and on the web, with the tool the sentence names and, for the limit, a reset an hour away. */
const CASES: ReadonlyArray<readonly [GeneralImageEngineProblem, readonly unknown[], readonly unknown[]]> = [
  [{ kind: 'cli-signed-out', tool: 'claude-cli' }, [{ kind: 'open-accounts' }], [{ kind: 'copy-command', command: 'claude', label: ENGINE_PROBLEM_FIX_COPY.copySignIn }]],
  [{ kind: 'cli-missing', tool: 'codex-cli', checked: true }, [{ kind: 'open-accounts' }], []],
  [{ kind: 'cli-updated', tool: 'agy-cli', checked: true }, [{ kind: 'restart-engine' }], [restartCommand]],
  // The command for the side that refused; without a side no command is sure to help, and the desktop app has none to give.
  [{ kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'planner', checked: true }, [], [acceptInstalled('planner')]],
  [{ kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'critic', checked: true }, [], [acceptInstalled('critic')]],
  [{ kind: 'cli-not-accepted', tool: 'agy-cli', checked: true }, [], []],
  [{ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 3_600_000 }, [{ kind: 'wait-until', until: NOW + 3_600_000 }, { kind: 'open-accounts' }], [{ kind: 'wait-until', until: NOW + 3_600_000 }]],
  [{ kind: 'key-missing', tool: 'gemini', checked: true }, [{ kind: 'open-accounts' }, { kind: 'restart-engine' }], [restartCommand]],
  [{ kind: 'key-refused', tool: 'openai' }, [{ kind: 'open-accounts' }, { kind: 'restart-engine' }], [restartCommand]],
  [{ kind: 'sandbox-down', checked: true }, [{ kind: 'open-accounts' }], []],
  [{ kind: 'offline' }, [{ kind: 'check-again' }], [{ kind: 'check-again' }]],
  [{ kind: 'provider-refused', tool: 'anthropic' }, [], []],
  [{ kind: 'timed-out' }, [], []],
];

describe('engineProblemFix: the button under each engine problem sentence', () => {
  it('covers every kind the engine can report', () => {
    expect(new Set(CASES.map(([problem]) => problem.kind))).toEqual(new Set<GeneralImageEngineProblemKind>(GENERAL_IMAGE_ENGINE_PROBLEM_KINDS));
  });

  it.each(CASES)('%o: desktop and web', (problem, desktop, web) => {
    expect(engineProblemFix(problem, { desktop: true, now: NOW })).toEqual(desktop);
    expect(engineProblemFix(problem, { desktop: false, now: NOW })).toEqual(web);
  });

  it('never offers more than two controls', () => {
    for (const [problem] of CASES) for (const desktop of [true, false]) expect(engineProblemFix(problem, { desktop, now: NOW }).length).toBeLessThanOrEqual(2);
  });

  it('a usage limit with no reset time, or one already past or beyond the horizon, has no countdown', () => {
    for (const until of [undefined, NOW - 1, NOW + 9 * 86_400_000]) {
      const problem: GeneralImageEngineProblem = { kind: 'usage-limit', tool: 'codex-cli', ...(until === undefined ? {} : { until }) };
      expect(engineProblemFix(problem, { desktop: true, now: NOW })).toEqual([{ kind: 'open-accounts' }]);
      expect(engineProblemFix(problem, { desktop: false, now: NOW })).toEqual([]);
    }
  });

  it('on the web a sign-out copies the very command the sentence names, and nothing for a service or an unnamed tool', () => {
    for (const tool of ['claude-cli', 'codex-cli', 'agy-cli'] as const) {
      expect(engineProblemFix({ kind: 'cli-signed-out', tool }, { desktop: false, now: NOW })).toEqual([{ kind: 'copy-command', command: engineProblemToolCommand(tool), label: ENGINE_PROBLEM_FIX_COPY.copySignIn }]);
    }
    expect(engineProblemFix({ kind: 'cli-signed-out' }, { desktop: false, now: NOW })).toEqual([]);
    expect(engineProblemFix({ kind: 'cli-signed-out', tool: 'gemini' }, { desktop: false, now: NOW })).toEqual([]);
  });
});
