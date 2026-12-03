import { describe, expect, it } from 'vitest';
import { summarizeAgreement, summarizeComparisonQuality, summarizeFailures, summarizeObservedProcesses } from './plannerComparison';
import type { EvalTaskRunRecord } from './types';

describe('planner comparison evidence', () => {
  it('keeps an engine-ready unjudged result and a missing trial out of the judge denominator', () => {
    const ready = { finalPhase: 'ready', resultFile: 'result.png' } as EvalTaskRunRecord;
    const judged: EvalTaskRunRecord = {
      ...ready,
      judge: {
        error: null, overallPass: false, model: 'judge', summary: '',
        checks: [{ id: 'target', pass: true, reason: '' }, { id: 'preserve', pass: false, reason: '' }],
        inputTokens: null, outputTokens: null, settledMicros: 0, durationMs: 10,
      },
      measures: [
        { id: 'outside', kind: 'outside', full: 1, zero: 5, score: 1, value: 0, unit: '%' },
        { id: 'margin', kind: 'margin', full: 2, zero: 12, score: 0.4, value: 8, unit: '%' },
      ],
    };
    expect(summarizeComparisonQuality([
      { receipt: judged },
      { receipt: ready },
      { receipt: null },
    ])).toMatchObject({
      planned: 3, recorded: 2, ready: 2, judged: 1, passes: 0,
      meanRubric: 0.5, meanMeasured: 0.7, fullChecks: 1, measuredChecks: 2,
    });
  });

  it('counts a LayerProgram clean review with a failing judge as a critic accept the judge failed', () => {
    const judge = (overallPass: boolean) => ({
      error: null, overallPass, model: 'judge', summary: '', checks: [],
      inputTokens: null, outputTokens: null, settledMicros: 0, durationMs: 10,
    });
    const turn = (verdict: string, proposalKind: string) => ({ role: 'critic', verdict, proposalKind }) as EvalTaskRunRecord['plannerTurns'][number];
    const rankTurn = { ...turn('A', 'layer-program-rank'), layerProgramRank: {
      winner: 'A', ranking: ['A', 'B'], reason: '', candidateLabels: ['A', 'B'], instructions: null,
    } };
    const receipt = (overrides: Partial<EvalTaskRunRecord>) =>
      ({ finalPhase: 'ready', resultFile: 'result.png', plannerTurns: [], ...overrides }) as EvalTaskRunRecord;
    expect(summarizeAgreement([
      { receipt: receipt({ judge: judge(false), plannerTurns: [turn('look', 'layer-program-review'), turn('clean', 'layer-program-review')] }) },
      { receipt: receipt({ judge: judge(false), layerProgramVerdict: { state: 'clean', doubts: [] }, plannerTurns: [rankTurn] }) },
      { receipt: receipt({ judge: judge(true), layerProgramVerdict: { state: 'look', doubts: [] } }) },
      { receipt: receipt({ judge: judge(true), plannerTurns: [rankTurn] }) },
    ])).toMatchObject({ criticAcceptJudgeFail: 2, criticOtherJudgePass: 1, judgedWithCriticVerdict: 3 });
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

  it('preserves worker protocol diagnostics when the loopback receipt has only a generic refusal', () => {
    const log = [
      '[engine:w0:stderr] model-turn-refused provider-refused: agy-cli:process:protocol-error',
      '[engine:w1:stderr] model-turn-refused provider-refused: agy-cli:process:deadline',
      '[engine:w2:stderr] model-turn-refused provider-refused: agy-cli:process:deadline',
    ].join('\n');
    expect(summarizeFailures([], log).workerDetails).toEqual({
      'agy-cli:process:protocol-error': 1, 'agy-cli:process:deadline': 2,
    });
  });
});
