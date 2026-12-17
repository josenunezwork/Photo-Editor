import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { admitClaudeStream, CLAUDE_CLI_DEFAULT_MODEL, claudeCliModelUsage, diagnoseClaudeFailureStream, projectClaudeRequest } from './claudeCliProtocol';
import { generalImageModelInputParts, prepareGeneralImageModelContract } from './modelContract';

// The captured CLI streams were recorded on this model; the default has since moved on.
const MODEL = 'claude-opus-5-5';
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const proposal = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function frames(): Record<string, unknown>[] {
  return [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: proposal }] }, wire_tool_inputs: { 'fixture-id': proposal } },
    { type: 'user', tool_use_result: 'Structured output provided successfully', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fixture-id', content: 'Structured output provided successfully' }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 2, stop_reason: 'tool_use', terminal_reason: 'completed', permission_denials: [], subagent_stats: { spawned: 0 }, modelUsage: { [MODEL]: { inputTokens: 20, outputTokens: 10, cacheReadInputTokens: 300, cacheCreationInputTokens: 40, costUSD: 0.02 } }, total_cost_usd: 0.02, structured_output: proposal },
  ];
}
const admit = (value: Record<string, unknown>[], model = MODEL) => admitClaudeStream(Buffer.from(value.map(v => JSON.stringify(v)).join('\n')), request, model);
/** Prepends k - 1 attempts the CLI answered with a validation error; num_turns follows the pinned CLI's k + 1. */
function retried(k: number, failedInput: Record<string, unknown> = { __unparsedToolInput: '{"proposal": {' }): Record<string, unknown>[] {
  const f = frames(), failed: Record<string, unknown>[] = [];
  for (let index = 0; index < k - 1; index += 1) {
    const id = `failed-id-${index}`;
    failed.push({ type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', name: 'StructuredOutput', id, input: failedInput }] } },
      { type: 'user', tool_use_result: 'InputValidationError: JSON parse failed (14 bytes)', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: '<tool_use_error>InputValidationError: StructuredOutput was called with input that could not be parsed as JSON.</tool_use_error>' }] } });
  }
  f.splice(1, 0, ...failed); f[f.length - 1].num_turns = k + 1;
  return f;
}
/** Captured stream-json stdout of the pinned CLI 2.1.314 (expert-critic turns); no credentials or image bytes. */
const captured = (name: string) => readFileSync(new URL(`./__fixtures__/claude-cli/${name}.jsonl`, import.meta.url), 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as Record<string, unknown>);
const content = (frame: Record<string, unknown>) => (frame.message as { content: Record<string, unknown>[] }).content;
const isFailure = (frame: Record<string, unknown>) => frame.type === 'user' && content(frame)[0]?.is_error === true;
const isAcknowledgement = (frame: Record<string, unknown>) => frame.type === 'user' && content(frame)[0]?.content === 'Structured output provided successfully';
const toolFrames = (f: Record<string, unknown>[]) => f.filter(frame => frame.type === 'assistant' && content(frame).some(block => block.type === 'tool_use'));
const png = 'data:image/png;base64,' + Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');

describe('closed Claude CLI proposal admission', () => {
  it('delivers a validated proposal bound to the exact serializer echo and terminal', () => {
    const result = admit(frames());
    expect(result.proposal).toEqual(proposal.proposal); expect(result.error).toBeNull();
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', modelMatched: true, reportedCostUsd: 0.02, refusalCounters: { wireEchoAccepted: 1 } });
    expect(JSON.stringify(result.diagnostic)).not.toContain('fixture-id');
    expect(JSON.stringify(result.diagnostic)).not.toContain('chair detail');
    expect(Object.isFrozen(result.diagnostic.refusalCounters)).toBe(true);
  });
  it('binds the configured route model, not a fixed one', () => {
    expect(admit(frames(), 'claude-fixture-other').diagnostic.admission).toBe('model-mismatch');
    // Usage names the configured model but the answering frame came from another: each binding refuses on its own.
    const f = frames(); f[3].modelUsage = { 'claude-fixture-other': { inputTokens: 1, outputTokens: 1 } };
    expect(admit(f, 'claude-fixture-other').diagnostic.admission).toBe('model-mismatch');
    (f[1].message as { model: string }).model = 'claude-fixture-other';
    expect(admit(f, 'claude-fixture-other').diagnostic.admission).toBe('accepted');
  });
  it('accepts the previous absent-echo shape without widening tools', () => { const f = frames(); delete f[1].wire_tool_inputs; expect(admit(f).error).toBeNull(); });
  it.each([
    ['extra wire ID', (f: Record<string, unknown>[]) => { f[1].wire_tool_inputs = { 'fixture-id': proposal, extra: proposal }; }],
    ['different wire input', (f: Record<string, unknown>[]) => { f[1].wire_tool_inputs = { 'fixture-id': { proposal: {} } }; }],
    ['synthetic acknowledgement', (f: Record<string, unknown>[]) => { f[2].isSynthetic = true; }],
    ['extra terminal', (f: Record<string, unknown>[]) => { f.push({ ...f[3] }); }],
    ['wrong terminal model', (f: Record<string, unknown>[]) => { f[3].modelUsage = { other: {} }; }],
    ['auxiliary model', (f: Record<string, unknown>[]) => { f[3].modelUsage = { [MODEL]: {}, 'claude-haiku': {} }; }],
    ['mismatched terminal proposal', (f: Record<string, unknown>[]) => { f[3].structured_output = { proposal: { ...proposal.proposal, summary: 'Different.' } }; }],
    ['wrong turn count', (f: Record<string, unknown>[]) => { f[3].num_turns = 3; }],
    ['terminal error', (f: Record<string, unknown>[]) => { f[3].is_error = true; }],
    ['a second tool call', (f: Record<string, unknown>[]) => { (f[1].message as { content: unknown[] }).content.push({ type: 'tool_use', name: 'Bash', id: 'x', input: {} }); }],
  ])('refuses %s', (_name, mutate) => { const f = frames(); mutate(f); expect(admit(f).proposal).toBeNull(); expect(admit(f).error).not.toBeNull(); });
  it.each([2, 3])('admits %i StructuredOutput attempts and binds only the last attempt', k => {
    const result = admit(retried(k));
    expect(result.proposal).toEqual(proposal.proposal);
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', modelTurns: k + 1, structuredOutputAttempts: k, failedStructuredOutputAttempts: k - 1 });
    // A schema-valid earlier answer that the CLI refused still cannot bind: the terminal must repeat the last attempt.
    const earlier = { proposal: { ...proposal.proposal, summary: 'Earlier attempt.' } }, f = retried(k, earlier);
    expect(admit(f).diagnostic.admission).toBe('accepted');
    f[f.length - 1].structured_output = earlier;
    expect(admit(f).diagnostic.admission).toBe('binding-refused');
  });
  it.each([
    ['a fourth attempt', () => retried(4)],
    ['a turn count that misses the retries', () => { const f = retried(2); f[f.length - 1].num_turns = 2; return f; }],
    ['a validation error for another tool ID', () => { const f = retried(2); content(f[2])[0].tool_use_id = 'other-id'; return f; }],
    ['an unanswered attempt before the next', () => { const f = retried(2); f.splice(2, 1); f[f.length - 1].num_turns = 2; return f; }],
    ['a non-validation tool error', () => { const f = retried(2); content(f[2])[0].content = '<tool_use_error>Permission denied</tool_use_error>'; return f; }],
    ['a validation error without the error flag', () => { const f = retried(2); delete content(f[2])[0].is_error; return f; }],
    ['a validation error answering a non-serializer tool', () => { const f = retried(2); content(f[1])[0].name = 'Bash'; return f; }],
    ['a failed attempt after the acknowledgement', () => { const f = retried(1), extra = retried(2); f.splice(3, 0, extra[1], extra[2]); f[f.length - 1].num_turns = 3; return f; }],
    ['a final attempt answered by a validation error', () => { const f = retried(2); f.splice(4, 1, { ...f[2], message: { role: 'user', content: [{ ...content(f[2])[0], tool_use_id: 'fixture-id' }] } }); return f; }],
  ])('refuses %s', (_name, build) => { const result = admit(build()); expect(result.proposal).toBeNull(); expect(result.error).not.toBeNull(); });
  it.each([
    ['a fourth attempt', () => retried(4)],
    ['an attempt while another is open', () => { const f = retried(2); f.splice(2, 1); return f; }],
    ['an attempt after the acknowledgement', () => { const f = retried(1), extra = retried(2); f.splice(3, 0, extra[1]); return f; }],
  ])('counts %s as a refused serializer call', (_name, build) => { expect(admit(build()).diagnostic.refusalCounters?.serializerCallRejected).toBe(1); });
  it('rejects invalid UTF-8 before stream parsing', () => { expect(admitClaudeStream(Uint8Array.from([255]), request, MODEL).diagnostic.admission).toBe('invalid-utf8'); });
  it('retains only finite subtype and malformed counters for refused system frames', () => {
    const f = frames(); f.splice(1, 0, { type: 'system', subtype: 'fixture-private-category' });
    const result = admit(f);
    expect(result.diagnostic).toMatchObject({ admission: 'stream-invalid', malformedEvents: 1, systemEventCounters: { unknownStringSubtype: 1 } });
    expect(JSON.stringify(result.diagnostic)).not.toContain('fixture-private-category'); expect(Object.isFrozen(result.diagnostic.systemEventCounters)).toBe(true);
  });
  it('refuses a schema-valid envelope containing an invalid model proposal with the shared validator reason', () => {
    const f = frames(), invalid = { proposal: { kind: 'finish', outcome: 'partial', summary: '', unmet: [] } };
    f[1] = { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: invalid }] }, wire_tool_inputs: { 'fixture-id': invalid } };
    f[3].structured_output = invalid;
    const result = admit(f);
    expect(result.diagnostic.admission).toBe('proposal-refused'); expect(result.error?.reason).toBe('invalid-proposal'); expect(result.terminal).not.toBeNull();
  });
});

describe('subscription usage', () => {
  it('bounds usage per attempt when a turn needed retries, and reports the per-attempt average', () => {
    const terminal = { modelUsage: { [MODEL]: { inputTokens: 30, outputTokens: 12_000, cacheReadInputTokens: 90_000, cacheCreationInputTokens: 0 } } };
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192)).toBeNull();
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 3)).toEqual({ inputTokens: 30_010, outputTokens: 4000, cachedInputTokens: 30_000, cacheWriteTokens: 0, estimatedCostMicros: 0 });
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 2)).toEqual({ inputTokens: 45_015, outputTokens: 6000, cachedInputTokens: 45_000, cacheWriteTokens: 0, estimatedCostMicros: 0 });
    expect(claudeCliModelUsage({ modelUsage: { [MODEL]: { inputTokens: 30, outputTokens: 30_000 } } }, MODEL, 64_000, 8192, 3)).toBeNull();
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 4)).toBeNull();
  });
  it('counts cache reads and writes as input and settles at zero', () => {
    expect(claudeCliModelUsage(frames()[3], MODEL, 64_000, 8192)).toEqual({ inputTokens: 360, outputTokens: 10, cachedInputTokens: 300, cacheWriteTokens: 40, estimatedCostMicros: 0 });
  });
  it.each([
    ['another model', { modelUsage: { other: { inputTokens: 1, outputTokens: 1 } } }],
    ['an auxiliary model', { modelUsage: { [MODEL]: { inputTokens: 1, outputTokens: 1 }, 'claude-haiku': { inputTokens: 1, outputTokens: 1 } } }],
    ['missing output', { modelUsage: { [MODEL]: { inputTokens: 1 } } }],
    ['fractional tokens', { modelUsage: { [MODEL]: { inputTokens: 1.5, outputTokens: 1 } } }],
    ['input over the policy limit', { modelUsage: { [MODEL]: { inputTokens: 60_000, outputTokens: 1, cacheReadInputTokens: 4001 } } }],
    ['output over the policy limit', { modelUsage: { [MODEL]: { inputTokens: 1, outputTokens: 8193 } } }],
  ])('refuses %s', (_name, terminal) => { expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192)).toBeNull(); });
});

describe('shared-contract projection', () => {
  it('sends the shared instructions, the full shared schema and the cache-ordered parts', () => {
    const contract = prepareGeneralImageModelContract(request), projected = projectClaudeRequest(request);
    expect(projected.system.startsWith(contract.instructions)).toBe(true);
    expect(projected.schemaText).toBe(JSON.stringify(contract.schema));
    expect(projected.schemaText).toContain('"maxItems"');
    const frame = JSON.parse(projected.input);
    expect(frame).toMatchObject({ type: 'user', parent_tool_use_id: null, message: { role: 'user' } });
    expect(frame.message.content).toEqual(generalImageModelInputParts(contract).map(part => ({ type: 'text', text: 'text' in part ? part.text : '' })));
  });
  it('carries prior open findings into the critic projection through the shared contract', () => {
    const full = { x: 0, y: 0, width: 100, height: 100 };
    const views: readonly GeneralImageQualityView[] = (['source', 'candidate'] as const).map((role, previewIndex) => ({ viewId: `quality-view-${previewIndex}`, previewIndex, assetId: role, role, kind: 'individual-full', width: 100, height: 100, sourceRect: full, scale: 'native', previewSha256: 'd'.repeat(64) }));
    const qualityEvidence: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'task-1', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views };
    const critic = { ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: true, assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }],
      previews: views.map(view => ({ assetId: view.assetId, role: view.role, width: 100, height: 100, dataUrl: png })), qualityEvidence } as unknown as GeneralImageModelRequest;
    const withPrior = { ...critic, priorOpenFindings: [{ bbox: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 }, severity: 'minor', category: 'matte-edge' }] } as GeneralImageModelRequest;
    const text = (value: GeneralImageModelRequest) => JSON.parse(projectClaudeRequest(value).input).message.content.map((part: { text?: string }) => part.text ?? '').join('\n') as string;
    expect(text(withPrior)).not.toBe(text(critic));
    expect(text(withPrior)).toContain('matte-edge');
    expect(projectClaudeRequest(withPrior).imageCount).toBe(2);
  });
  it('withholds preview payloads unless sharing is enabled and inlines them as base64 image blocks when shared', () => {
    const preview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: png };
    const withheld = projectClaudeRequest({ ...request, previews: [preview] });
    expect(withheld.input).not.toContain('"type":"image"'); expect(withheld.imageCount).toBe(0);
    const shared = projectClaudeRequest({ ...request, shareEvidence: true, previews: [preview] });
    expect(shared.imageCount).toBe(1);
    const image = JSON.parse(shared.input).message.content.find((part: { type: string }) => part.type === 'image');
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.slice('data:image/png;base64,'.length) } });
  });
});

describe('nonzero CLI stream telemetry', () => {
  it('retains only fixed terminal classes and finite numeric usage without prose, identities or cause inference', () => {
    const terminal = { type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, model: MODEL,
      modelUsage: { [MODEL]: { inputTokens: 12, outputTokens: 3, cacheReadInputTokens: -1, cacheCreationInputTokens: 2.5 } },
      usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 4 }, total_cost_usd: 0.002,
      errors: ['private failure prose'], session_id: 'private-session-id', error: { type: 'private-api-type', code: 'private-code' }, result: 'private result prose' };
    const result = diagnoseClaudeFailureStream(Buffer.from(JSON.stringify(terminal)), MODEL);
    expect(result).toEqual({ version: 1, category: 'single-terminal', terminalSubtype: 'error_during_execution', isError: true, modelTurns: 1,
      terminalModel: 'requested', usageModel: 'requested-only', aggregateUsage: { inputTokens: 12, outputTokens: 3, cacheReadInputTokens: 4, cacheCreationInputTokens: null },
      reportedCostUsd: 0.002, inputTokens: 12, outputTokens: 3, cacheReadInputTokens: null, cacheCreationInputTokens: null });
    expect(JSON.stringify(result)).not.toContain('private'); expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.aggregateUsage)).toBe(true);
  });
  it('labels a CLI sign-in failure with a closed cause and still keeps none of its text', () => {
    // Shape reported by CLI 2.1.321 when its OAuth session has expired.
    const terminal = { type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, total_cost_usd: 0, modelUsage: {}, usage: { input_tokens: 0, output_tokens: 0 }, result: 'Failed to authenticate: OAuth session expired and could not be refreshed' };
    const result = diagnoseClaudeFailureStream(Buffer.from(JSON.stringify(terminal)), MODEL);
    expect(result.cliCause).toBe('not-signed-in');
    expect(JSON.stringify(result)).not.toContain('OAuth');
    expect(diagnoseClaudeFailureStream(Buffer.from(JSON.stringify({ ...terminal, result: 'Overloaded' })), MODEL).cliCause).toBeUndefined();
    expect(diagnoseClaudeFailureStream(Buffer.from(JSON.stringify({ ...terminal, terminal_reason: 'completed' })), MODEL).cliCause).toBeUndefined();
  });
  it('uses bounded structural categories for malformed, missing and ambiguous terminal data', () => {
    expect(diagnoseClaudeFailureStream(Uint8Array.from([255]), MODEL).category).toBe('invalid-utf8');
    expect(diagnoseClaudeFailureStream(Buffer.from('private non-json failure'), MODEL).category).toBe('missing-terminal');
    const terminal = JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true });
    expect(diagnoseClaudeFailureStream(Buffer.from(terminal + '\n' + terminal), MODEL)).toMatchObject({ category: 'multiple-terminals', terminalSubtype: null, reportedCostUsd: null });
    expect(diagnoseClaudeFailureStream(new Uint8Array(1_048_577), MODEL).category).toBe('stream-refused');
  });
});

describe('captured CLI 2.1.314 streams', () => {
  const reached = (f: Record<string, unknown>[]) => { const result = admit(f); return result.diagnostic.admission === 'accepted' || result.diagnostic.admission === 'proposal-refused' && result.error?.reason === 'invalid-proposal' && !result.error.detail?.startsWith('claude-cli:'); };
  it.each([['truck-critic', 1], ...[0, 1, 2, 3, 4].map(index => [`retry-s04-${index}`, 2] as const), ['retry-s04-5', 3]] as const)('passes %s (%i attempts) through stream admission to the shared proposal validator', (name, attempts) => {
    const f = captured(name), result = admit(f);
    expect(reached(f)).toBe(true); expect(result.terminal).not.toBeNull();
    expect(result.diagnostic).toMatchObject({ modelTurns: attempts + 1, structuredOutputAttempts: attempts, failedStructuredOutputAttempts: attempts - 1, malformedEvents: 0 });
    const { version, wireEchoAccepted, ...refusals } = result.diagnostic.refusalCounters!;
    expect([version, wireEchoAccepted]).toEqual([1, 1]); expect(Object.values(refusals).every(value => value === 0)).toBe(true);
  });
  it('refuses the retries=1 capture that ended error_max_structured_output_retries', () => {
    const result = admit(captured('raw-s04-0'));
    expect(result.proposal).toBeNull(); expect(result.diagnostic).toMatchObject({ admission: 'stream-invalid', terminalSuccess: false, structuredOutputAttempts: 1, failedStructuredOutputAttempts: 1 });
  });
  it.each([
    ['a fourth attempt', (f: Record<string, unknown>[]) => { const at = f.findIndex(isFailure); f.splice(at + 1, 0, toolFrames(f)[0], f[at]); f[f.length - 1].num_turns = 5; }],
    ['a turn count of attempts', (f: Record<string, unknown>[]) => { f[f.length - 1].num_turns = 3; }],
    ['a validation error for another tool ID', (f: Record<string, unknown>[]) => { content(f[f.findIndex(isFailure)])[0].tool_use_id = 'toolu_other'; }],
    ['a non-serializer failed attempt', (f: Record<string, unknown>[]) => { content(toolFrames(f)[0]).find(block => block.type === 'tool_use')!.name = 'Read'; }],
    ['a failed attempt after the acknowledgement', (f: Record<string, unknown>[]) => { const at = f.findIndex(isAcknowledgement); f.splice(at + 1, 0, toolFrames(f)[0], f[f.findIndex(isFailure)]); }],
    ['a text frame after the acknowledgement', (f: Record<string, unknown>[]) => { f.splice(f.findIndex(isAcknowledgement) + 1, 0, { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'text', text: 'Done.' }] } }); }],
    ['a terminal bound to an earlier attempt', (f: Record<string, unknown>[]) => { f[f.length - 1].structured_output = content(toolFrames(f)[0]).find(block => block.type === 'tool_use')!.input; }],
  ])('refuses the three-attempt capture with %s', (_name, mutate) => {
    const f = captured('retry-s04-5'); expect(reached(f)).toBe(true);
    mutate(f); const result = admit(f);
    expect(result.proposal).toBeNull(); expect(result.diagnostic.admission).not.toBe('proposal-refused'); expect(result.diagnostic.admission).not.toBe('accepted');
  });
});

/**
 * CLI 2.1.340 shapes, synthesised from live captures (identifiers, timestamps and reply text replaced): a leading
 * system/ui_invalidate frame, a system/post_turn_summary frame, and a schema-retry answer without the <tool_use_error> wrapper.
 */
const uiInvalidate = { type: 'system', subtype: 'ui_invalidate', event: 'ui.render', session_id: 'fixture-session', uuid: 'fixture-uuid-0', written_at: '2026-01-01T00:00:00.000Z' };
const postTurnSummary = { type: 'system', subtype: 'post_turn_summary', session_id: 'fixture-session', uuid: 'fixture-uuid-1', written_at: '2026-01-01T00:00:01.000Z' };
const schemaRetry = (id: string) => ({ type: 'user', tool_use_result: 'Error: Output does not match required schema: /proposal: must have required property \'kind\'', tool_result_meta: [{ id, permission_decision: { decision: 'accept', source: 'config' } }],
  message: { role: 'user', content: [{ type: 'tool_result', content: 'Output does not match required schema: /proposal: must have required property \'kind\'', is_error: true, tool_use_id: id }] } });
function cli340(k = 1): Record<string, unknown>[] {
  const f = retried(k);
  for (let index = 0; index < k - 1; index += 1) f[2 + index * 2] = schemaRetry(`failed-id-${index}`);
  f.unshift(uiInvalidate);
  return f;
}

describe('CLI 2.1.340 streams', () => {
  it.each([1, 2, 3])('admits a %i-attempt stream with ui_invalidate, schema retries and post_turn_summary', k => {
    const f = cli340(k); f.splice(f.length - 1, 0, postTurnSummary);
    const result = admit(f);
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', malformedEvents: 0, structuredOutputAttempts: k, failedStructuredOutputAttempts: k - 1, systemEventCounters: { unknownStringSubtype: 2 } });
    expect(result.proposal).toEqual(proposal.proposal);
    expect(JSON.stringify(result.diagnostic)).not.toMatch(/ui_invalidate|post_turn_summary|fixture-session/);
  });
  it('ignores a non-content system frame after the terminal', () => {
    const f = cli340(); f.push(postTurnSummary);
    expect(admit(f).diagnostic).toMatchObject({ admission: 'accepted', postTerminalMessages: 0 });
  });
  it.each([
    ['a system frame carrying a message', () => { const f = cli340(); f.splice(1, 0, { ...postTurnSummary, message: { role: 'assistant', content: [] } }); return f; }],
    ['a system frame carrying a result', () => { const f = cli340(); f.push({ ...postTurnSummary, result: 'text', structured_output: proposal }); return f; }],
    ['a system frame naming a tool', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, tool_use_id: 'x' }); return f; }],
    ['a task system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'task_started' }); return f; }],
    ['a fallback system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'model_fallback' }); return f; }],
    ['a non-identifier system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'Fixture Private Category' }); return f; }],
    ['a system frame without a subtype', () => { const f = cli340(); const { subtype: _subtype, ...rest } = uiInvalidate; f.splice(1, 0, rest); return f; }],
    ['a schema retry answering the final attempt', () => { const f = cli340(2); f.splice(5, 1, schemaRetry('fixture-id')); return f; }],
    ['a schema retry for another tool ID', () => { const f = cli340(2); f[3] = schemaRetry('other-id'); return f; }],
    ['a schema retry without the error flag', () => { const f = cli340(2); delete content(f[3])[0].is_error; return f; }],
    ['a schema retry with other result text', () => { const f = cli340(2); f[3].tool_use_result = 'Error: Permission denied'; return f; }],
    ['a schema retry for a non-serializer tool', () => { const f = cli340(2); content(f[2])[0].name = 'Bash'; return f; }],
  ])('refuses %s', (_name, build) => { const result = admit(build()); expect(result.proposal).toBeNull(); expect(result.error).not.toBeNull(); });
});

describe('oversized requests', () => {
  it('refuse before any process starts and name a request too large to send', () => {
    expect(() => projectClaudeRequest({ ...request, feedback: 'f'.repeat(13 * 1024 * 1024) })).toThrow(expect.objectContaining({ reason: 'provider-refused', refusalCause: 'request-too-large' }));
  });
});

describe('Claude CLI default model', () => {
  it('is the newest Claude model', () => { expect(CLAUDE_CLI_DEFAULT_MODEL).toBe('claude-fable-5-2'); });
});
