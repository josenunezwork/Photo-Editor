import { expect, it } from 'vitest';
import { assertDevPath, findDevTask, type CalibrationOutput } from './calibrationData';
import { calibrationEvidence, JUDGE_FAMILIES, parseCalibrationChecks, readAgyCalibrationAnswer, readClaudeCalibrationAnswer } from './calibrationJudge';
import { acceptanceCheck, renderCalibrationReport, repeatMajority, selectLabelPack, unanimousReference, wilson95 } from './labelPack';
import type { CalibrationVote } from './rejudge';

const asset = { path: '/private/main-a/ready-but-failed/runs/candidate/result.png', sha256: 'fixture-digest' };
const task: CalibrationOutput['task'] = {
  id: 'private-branch-arm', status: 'frontier', category: 'old-badge', photoPaths: [asset.path], approvedArea: 'engine-finds-it',
  cropBoxes: [], preservationCrops: [{ label: 'Corner', x: 0, y: 0, width: 1, height: 1 }],
  paidCallCap: 1, notes: 'hidden critic verdict', prompt: 'Remove the corner logo.',
  rubric: [{ id: 'badge-removed', check: 'The logo is gone.' }],
};
const output = (id: string, ready = false, savedPass: boolean | null = null): CalibrationOutput => ({
  id, archive: 0, runKey: 'main-a-private-arm', ready, savedPass, savedTonePass: null, pixels: id, task,
  assets: { source: asset, result: asset },
});
const votesFor = (item: CalibrationOutput, labels: readonly ['pass' | 'fail' | 'uncertain', 'pass' | 'fail' | 'uncertain', 'pass' | 'fail' | 'uncertain'], phase: CalibrationVote['phase'] = 'rejudge'): CalibrationVote[] =>
  JUDGE_FAMILIES.flatMap((family, i) => Array.from({ length: phase === 'rejudge' ? 3 : 1 }, (_, j) => ({
    outputId: item.id, family, phase, repeat: j + 1, durationMs: 1,
    checks: [{ id: item.task.rubric[0]!.id, label: labels[i]!, reason: 'Fixture answer.' }],
    error: null,
  })));

it('projects only rubric, request and fixed image evidence into the shuffled label inputs', () => {
  const selected = output('arm-main-a-ready', true, false);
  const ranked = selectLabelPack([selected], [], new Map());
  expect(ranked).toHaveLength(1);
  const input = {
    task, runKey: selected.runKey,
    source: { width: 2, height: 1, data: Uint8Array.from([4, 9, 31, 255, 6, 7, 8, 255]) },
    result: { width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 255, 6, 7, 8, 255]) },
  };
  const rejudge = calibrationEvidence(input, selected.id);
  const label = calibrationEvidence(input, ranked[0]!.blindId);
  const providerVisible = JSON.stringify({ prompt: label.prompt, names: label.images.map(image => image.name), captions: label.images.map(image => image.caption) });
  expect(providerVisible).not.toMatch(/main-a|private-branch|ready-but-failed|critic verdict|candidate\/result/i);
  expect(label.prompt).toContain(task.prompt);
  expect(label.prompt).toContain(task.rubric[0]!.check);
  expect(label.prompt).toContain('SOURCE crop — Corner');
  expect(label.images.map(image => image.name)).not.toEqual(rejudge.images.map(image => image.name));
  expect(label.images.map(image => image.bytes)).toEqual(rejudge.images.map(image => image.bytes));
});

it('assigns complete unanimous references, contested splits, and two-family acceptance', () => {
  expect(unanimousReference(['pass', 'pass', 'pass'])).toBe('pass');
  expect(unanimousReference(['fail', 'fail', 'fail'])).toBe('fail');
  expect(unanimousReference(['uncertain', 'uncertain', 'uncertain'])).toBe('uncertain');
  expect(unanimousReference(['pass', 'pass', 'fail'])).toBe('contested');
  expect(unanimousReference(['pass', 'fail', 'uncertain'])).toBe('contested');
  expect(unanimousReference(['pass', 'pass', null])).toBeNull();
  expect(repeatMajority(['pass', 'fail', 'uncertain'])).toBe('uncertain');
  expect(repeatMajority(['pass', 'pass'])).toBeNull();
  expect(acceptanceCheck(['pass', 'fail', 'pass'], 0.15)).toBe('pass');
  expect(acceptanceCheck(['pass', 'fail', 'pass'], 0.151)).toBe('excluded');
  expect(acceptanceCheck(['pass', 'fail', null], 0)).toBe('excluded');
  expect(wilson95(0, 60)?.[1]).toBeCloseTo(0.0602, 4);
});

it('samples distinct pixels across disagreements, historical Ready failures, and clear examples', () => {
  const clearPass = output('pass');
  const clearFail = output('fail');
  const split = output('split');
  const ready = output('ready', true, false);
  const tone = { ...output('tone'), task: { ...task, id: 'E10-brighten-dark-blue' } };
  const duplicate = { ...clearPass, id: 'duplicate' };
  const outputs = [clearPass, clearFail, split, ready, tone, duplicate];
  const readings = new Map([[tone.id, { label: 'pass' as const, sourceCode: 73, resultCode: 85, target: 85, full: 3, zero: 11, error: 0 }]]);
  const votes = [
    ...votesFor(clearPass, ['pass', 'pass', 'pass']),
    ...votesFor(clearFail, ['fail', 'fail', 'fail']),
    ...votesFor(split, ['uncertain', 'fail', 'pass']),
    ...votesFor(ready, ['fail', 'fail', 'fail']),
    ...votesFor(tone, ['fail', 'fail', 'fail']),
    ...votesFor(duplicate, ['pass', 'pass', 'pass']),
  ];
  const pack = selectLabelPack(outputs, votes, readings, 5);
  expect(pack.map(item => item.stratum).sort()).toEqual(['clear-fail', 'clear-pass', 'judge-vs-judge', 'judge-vs-measure', 'ready-but-failed']);
  expect(pack.map(item => item.blindId)).toEqual(pack.map(item => item.blindId).sort());
  expect(pack.filter(item => item.output.pixels === clearPass.pixels)).toHaveLength(1);
  const sampledPass = pack.find(item => item.stratum === 'clear-pass')!.output;
  const labelled = [...votes, ...votesFor(sampledPass, ['pass', 'pass', 'pass'], 'label'), ...votesFor(split, ['pass', 'fail', 'uncertain'], 'label')];
  const report = renderCalibrationReport(outputs, [], labelled, readings, pack);
  expect(report).toContain('1/2 (50.0%)');
  expect(report).toContain('| badge removal | 1/2 (50.0%) |');
  expect(report).toContain('| badge-removed | pass | fail | uncertain |');
  expect(report).toContain('Acceptance remains uncalibrated');

  const complete = [...votes, ...pack.flatMap(({ output }) => votesFor(output, ['pass', 'pass', 'pass'], 'label'))];
  const finalReport = renderCalibrationReport(outputs, [], complete, readings, pack);
  expect(finalReport).toMatch(/\| badge removal \| 0\/5 .* \| eligible \| 2\/6 \(33\.3%\) \|/);
  expect(finalReport).not.toContain('Acceptance remains uncalibrated');
});

it('uses the available two-family replay to sample clear controls for a third labeller', () => {
  const clearPass = output('pass');
  const clearFail = output('fail');
  const votes = [...votesFor(clearPass, ['pass', 'pass', 'uncertain']), ...votesFor(clearFail, ['fail', 'fail', 'uncertain'])]
    .filter(vote => vote.family !== 'claude-cli');
  expect(selectLabelPack([clearPass, clearFail], votes, new Map(), 2)).toEqual([]);
  expect(selectLabelPack([clearPass, clearFail], votes, new Map(), 2, ['codex-cli', 'agy-cli']).map(item => item.stratum).sort())
    .toEqual(['clear-fail', 'clear-pass']);
});

it('requires complete check coverage and a tool-free successful ACP transcript', () => {
  const answer = JSON.stringify({ checks: [{ id: 'a', label: 'uncertain', reason: 'Hidden corner.' }] });
  expect(parseCalibrationChecks(answer, ['a'])).toEqual([{ id: 'a', label: 'uncertain', reason: 'Hidden corner.' }]);
  expect(() => parseCalibrationChecks(answer, ['a', 'b'])).toThrow('omitted');
  expect(() => parseCalibrationChecks(answer.replace('uncertain', 'maybe'), ['a'])).toThrow('Invalid judge check');
  const message = (sessionUpdate: string) => ({
    method: 'session/update', params: { sessionId: 'one', update: { sessionUpdate, content: { type: 'text', text: answer } } },
  });
  const stream = (events: readonly object[]) => Buffer.from(events.map(event => JSON.stringify({ jsonrpc: '2.0', ...event })).join('\n'));
  const handshake = [{ id: 1, result: {} }, { id: 2, result: { sessionId: 'one' } }, { id: 3, result: {} }];
  const terminal = { id: 6, result: { stopReason: 'end_turn' } };
  expect(readAgyCalibrationAnswer(stream([...handshake, message('agent_message_chunk'), terminal]))).toBe(answer);
  expect(() => readAgyCalibrationAnswer(stream([...handshake, message('tool_call'), terminal]))).toThrow('Unexpected ACP session');
  expect(() => readAgyCalibrationAnswer(stream([...handshake, message('agent_message_chunk'), { id: 6, error: {} }]))).toThrow('Invalid ACP');
});

it('admits receipts by known DEV task ID before opening any receipt', () => {
  const dev = { ...task, id: 'DEV' };
  const heldout = { ...task, id: 'SECRET', split: 'heldout' as const };
  const tasks = new Map([[dev.id, dev], [heldout.id, heldout]]);
  expect(findDevTask('DEV__r2__p01.json', tasks)).toBe(dev);
  expect(findDevTask('SECRET__r2.json', tasks)).toBeUndefined();
  expect(findDevTask('../DEV__r2.json', tasks)).toBeUndefined();
  expect(() => assertDevPath('/private/archive/heldout/runs')).toThrow('requires DEV');
});

it('binds a Claude verdict to the chosen model and the structured output serialization', () => {
  const model = 'claude-opus-5-5';
  const value = { checks: [{ id: 'a', label: 'pass', reason: 'The corner is clean.' }] };
  const frames = [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { role: 'assistant', model, content: [{ type: 'tool_use', name: 'StructuredOutput', id: 'one', input: value }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'one', content: 'Structured output provided successfully' }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 2, stop_reason: 'tool_use', terminal_reason: 'completed', permission_denials: [], structured_output: value },
  ];
  const stream = (events: readonly object[]) => Buffer.from(events.map(event => JSON.stringify(event)).join('\n'));
  expect(readClaudeCalibrationAnswer(stream(frames), model)).toBe(JSON.stringify(value));
  expect(() => readClaudeCalibrationAnswer(stream(frames), 'claude-wrong-model')).toThrow('Invalid Claude');
  expect(() => readClaudeCalibrationAnswer(stream([...frames.slice(0, -1), { ...frames.at(-1), structured_output: { checks: [] } }]), model)).toThrow('Invalid Claude');
});
