import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { admitCodexStream, projectCodexRequest } from './codexCliProtocol';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const answer = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } });
const captured = (name: string) => readFileSync(new URL(`./__fixtures__/codex-cli/${name}.jsonl`, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const frames = () => { const f = captured('text-only'); f.find(event => event.type === 'item.completed').item.text = answer; return f; };
const admit = (events: unknown[], last = answer, execReconnectNotices = false) =>
  admitCodexStream(Buffer.from(events.map(event => JSON.stringify(event)).join('\n')), Buffer.from(last), request, { execReconnectNotices });
const reconnect = { type: 'error', message: 'Reconnecting... 2/5 (unexpected status 403)' };
describe('Codex stream admission', () => {
  it('admits a captured bound message through the shared validator', () => { expect(admit(frames())).toMatchObject({ proposal: { kind: 'finish' }, diagnostic: { admission: 'accepted' }, usage: { estimatedCostMicros: 0 } }); });
  it('refuses tool bait with multiple completed messages', () => { expect(admit(captured('tool-bait'), '{"ok":false}').diagnostic.admission).toBe('stream-invalid'); });
  it.each(['command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'todo_list', 'image_generation', 'collaboration', 'unknown'])('refuses %s items', kind => { const f = frames(); f.splice(2, 0, { type: 'item.completed', item: { type: kind } }); expect(admit(f)).toMatchObject({ diagnostic: { admission: 'tool-refused' }, usage: { inputTokens: 14265 } }); });
  it.each([
    ['unknown event', (f: Record<string, unknown>[]) => f.push({ type: 'unexpected' }), 'stream-invalid'],
    ['second terminal', (f: Record<string, unknown>[]) => f.push(f.at(-1)!), 'stream-invalid'],
    ['event after terminal', (f: Record<string, unknown>[]) => f.push({ type: 'turn.started' }), 'stream-invalid'],
    ['turn failure', (f: Record<string, unknown>[]) => f.splice(1, 0, { type: 'turn.failed' }), 'turn-failed'],
    ['error', (f: Record<string, unknown>[]) => f.splice(1, 0, { type: 'error' }), 'turn-failed'],
    ['no message', (f: Record<string, unknown>[]) => f.splice(2, 1), 'stream-invalid'],
    ['two messages', (f: Record<string, unknown>[]) => f.splice(2, 0, f[2]), 'stream-invalid'],
    ['missing usage', (f: Record<string, unknown>[]) => { delete f.at(-1)!.usage; }, 'usage-missing'],
    ['excess usage', (f: Record<string, unknown>[]) => { f.at(-1)!.usage = { input_tokens: 64001, output_tokens: 1 }; }, 'usage-missing'],
    ['cached exceeds input', (f: Record<string, unknown>[]) => { f.at(-1)!.usage = { input_tokens: 1, cached_input_tokens: 2, output_tokens: 1 }; }, 'usage-missing'],
  ] as const)('refuses %s', (_name, mutate, expected) => { const f = frames(); mutate(f); expect(admit(f).diagnostic.admission).toBe(expected); });
  it('admits a bound fallback result after the pinned CLI reports an upstream reconnect and HTTPS retry', () => {
    const recovered = frames();
    recovered.splice(2, 0, reconnect, {
      type: 'item.completed', item: { type: 'error', message: 'Falling back from WebSockets to HTTPS transport. Fixture disconnect.' },
    });
    expect(admit(recovered).diagnostic.admission).toBe('turn-failed');
    expect(admit(recovered, answer, true)).toMatchObject({
      proposal: { kind: 'finish' }, diagnostic: { admission: 'accepted', itemTypes: { 'transport-warning': 1 } },
    });
    expect(admit(recovered, '{}', true).diagnostic.admission).toBe('binding-refused');
  });
  it('refuses a fallback stream with a fatal error, tool item or missing completion after a reconnect', () => {
    const recovered = frames();
    recovered.splice(2, 0, reconnect);
    expect(admit(recovered.slice(0, -1), answer, true).diagnostic.admission).toBe('stream-invalid');
    for (const terminal of [{ type: 'turn.failed' }, { type: 'error', message: 'Forbidden' }]) {
      expect(admit([...recovered.slice(0, -1), terminal], answer, true).diagnostic.admission).toBe('turn-failed');
    }
    const tool = { type: 'item.completed', item: { type: 'command_execution', message: 'Falling back from WebSockets to HTTPS transport. Fixture.' } };
    recovered.splice(3, 0, tool);
    expect(admit(recovered, answer, true).diagnostic.admission).toBe('tool-refused');
  });
  it('refuses mismatched output, invalid UTF-8, malformed JSON and invalid proposals', () => {
    expect(admit(frames(), '{}').diagnostic.admission).toBe('binding-refused');
    expect(admitCodexStream(Uint8Array.of(255), Buffer.from(answer), request).diagnostic.admission).toBe('invalid-utf8');
    expect(admitCodexStream(Buffer.from('{'), Buffer.from(answer), request).diagnostic.admission).toBe('stream-invalid');
    const invalid = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: '', unmet: [] } }); const f = frames(); f[2].item.text = invalid; expect(admit(f, invalid)).toMatchObject({ diagnostic: { admission: 'proposal-refused' }, error: { reason: 'invalid-proposal' } });
  });
  it('preserves preview order and binds numbered markers to image bytes', () => {
    const previews = ['YWJj', 'ZGVm'].map(data => ({ assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: `data:image/png;base64,${data}` }));
    const result = projectCodexRequest({ ...request, shareEvidence: true, previews });
    expect(result.images.map(image => [image.name, Buffer.from(image.bytes).toString()])).toEqual([['image-01.png', 'abc'], ['image-02.png', 'def']]);
    expect(result.prompt).toContain('[Attached image 01 of 02: image-01.png]'); expect(result.prompt).toContain('[Attached image 02 of 02: image-02.png]');
    expect(() => projectCodexRequest({ ...request, shareEvidence: true, previews: [{ ...previews[0], dataUrl: 'data:image/gif;base64,YWJj' }] })).toThrow();
    expect(projectCodexRequest({ ...request, shareEvidence: true, previews: Array.from({ length: 17 }, () => previews[0]) }).imageCount).toBe(17);
    expect(() => projectCodexRequest({ ...request, shareEvidence: true, previews: Array.from({ length: 18 }, () => previews[0]) })).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: 'codex-cli:image-count-limit' }));
  });
  it('puts only the stable role and trusted toolkit before changing image evidence', () => {
    const first = { ...request, goal: 'Private task goal', feedback: 'Private task feedback' };
    const second = { ...first, goal: 'New private goal', feedback: 'New private feedback', step: 2 };
    const toolbox = qualifiedGeneralImagePythonTools({ imageId: `sha256:${'b'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    bindGeneralImagePythonToolContext(first, toolbox, () => true);
    bindGeneralImagePythonToolContext(second, toolbox, () => true);
    const firstProjection = projectCodexRequest(first), secondProjection = projectCodexRequest(second);
    const contract = prepareGeneralImageModelContract(first);
    const { pythonTools, ...taskMetadata } = JSON.parse(contract.metadata);
    expect(firstProjection.baseInstructions).toBe(secondProjection.baseInstructions);
    expect(firstProjection.baseInstructions).toContain(contract.instructions);
    expect(firstProjection.baseInstructions).toContain(JSON.stringify({ pythonTools }));
    expect(firstProjection.baseInstructions).not.toContain('Private task');
    expect(JSON.parse(firstProjection.prompt.split('\n')[0]!)).toEqual(taskMetadata);
    expect(firstProjection.prompt).toContain('Private task feedback');
    expect(firstProjection.prompt).not.toContain('pythonTools":{');
    expect(projectCodexRequest({ ...first, role: 'critic', routing: { route: 'critic', reason: 'critic' } }).baseInstructions).not.toContain('pythonTools');
  });
});

describe('oversized requests', () => {
  it('refuse before any process starts and name a request too large to send', () => {
    expect(() => projectCodexRequest({ ...request, feedback: 'f'.repeat(13 * 1024 * 1024) })).toThrow(expect.objectContaining({ reason: 'provider-refused', refusalCause: 'request-too-large' }));
  });
});
