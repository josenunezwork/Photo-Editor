import { describe, expect, it } from 'vitest';
import { summarizeComparisonQuality, summarizeObservedProcesses } from './plannerComparison';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';

describe('planner comparison evidence', () => {
  it('keeps an engine-ready unjudged result and a missing trial out of the judge denominator', () => {
    const task = { id: 'task' } as EvalTaskDefinition;
    const ready = { finalPhase: 'ready', resultFile: 'result.png' } as EvalTaskRunRecord;
    const judged = {
      ...ready,
      judge: { error: null, overallPass: false, checks: [{ pass: true }, { pass: false }] },
      measures: [{ score: 1 }, { score: 0.4 }],
    } as EvalTaskRunRecord;
    expect(summarizeComparisonQuality([
      { runKey: 'first', task, receipt: judged },
      { runKey: 'second', task, receipt: ready },
      { runKey: 'missing', task, receipt: null },
    ])).toMatchObject({
      planned: 3, recorded: 2, ready: 2, judged: 1, passes: 0,
      meanRubric: 0.5, meanMeasured: 0.7, fullChecks: 1, measuredChecks: 2,
    });
  });

  it('counts replacement warm processes per worker separately from initial launches and one-shot execs', () => {
    const common = { enginePid: 40, firstSeen: '2026-11-21T00:00:00Z' };
    expect(summarizeObservedProcesses({
      samples: 5, sampleErrors: 1,
      processes: [
        { ...common, workerPort: 48801, pid: 10, kind: 'codex-app-server' },
        { ...common, workerPort: 48802, pid: 11, kind: 'codex-app-server' },
        { ...common, workerPort: 48802, pid: 12, kind: 'codex-app-server' },
        { ...common, workerPort: 48801, pid: 13, kind: 'codex-exec' },
      ],
    })).toMatchObject({ warmStarts: 3, warmRestarts: 1, fallbackExecs: 1, samples: 5, sampleErrors: 1 });
    expect(summarizeObservedProcesses(null)).toBeNull();
  });
});
