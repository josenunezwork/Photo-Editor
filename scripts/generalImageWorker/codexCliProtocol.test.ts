import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { admitCodexStream, projectCodexRequest } from './codexCliProtocol';
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const answer = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } });
const captured = (name: string) => readFileSync(new URL(`./__fixtures__/codex-cli/${name}.jsonl`, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const frames = () => { const f = captured('text-only'); f.find(event => event.type === 'item.completed').item.text = answer; return f; };
const admit = (events: unknown[], last = answer) => admitCodexStream(Buffer.from(events.map(event => JSON.stringify(event)).join('\n')), Buffer.from(last), request);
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
  it('projects the unmodified shared schema', () => { expect(projectCodexRequest(request).schemaText).toBe(JSON.stringify(prepareGeneralImageModelContract(request).schema)); });
});

describe('oversized requests', () => {
  it('refuse before any process starts and name a request too large to send', () => {
    expect(() => projectCodexRequest({ ...request, feedback: 'f'.repeat(13 * 1024 * 1024) })).toThrow(expect.objectContaining({ reason: 'provider-refused', refusalCause: 'request-too-large' }));
  });
});
