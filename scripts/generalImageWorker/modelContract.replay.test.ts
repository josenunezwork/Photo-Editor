import { readdirSync, readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { admitCodexStream, projectCodexRequest } from './codexCliProtocol';
import { CodexAppServerTurn } from './codexAppServerTurn';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// Real lean-runner turns, frozen with 1x1 previews (see __fixtures__/modelContractReplay/README.md).
// Each describe names the triage class of its failure: stale-catalog (the saved request no longer
// admits or prepares at HEAD), stale-schema (the saved output no longer fits the HEAD response schema;
// refresh the fixture if the schema change was intended), regression (output that fits the schema
// is refused, or a recorded refusal is admitted). Verdict values are deliberately not asserted.
const DIR = new URL('./__fixtures__/modelContractReplay/', import.meta.url);
interface ReplayFixture {
  readonly replay: { readonly run: string; readonly task: string; readonly call: number; readonly sourceHead: string; readonly covers: string; readonly expect: 'admit' | 'invalid-json'; readonly rejectedAtSourceHead?: string };
  readonly request: unknown;
  readonly response: Record<string, unknown>;
}
// Each test reloads its fixture: parsing freezes request graphs, and a fixture must not leak between tests.
const load = (name: string): ReplayFixture => JSON.parse(readFileSync(new URL(name, DIR), 'utf8'));
const corpus = readdirSync(DIR).filter(name => name.endsWith('.json')).sort().map(name => ({ name, covers: load(name).replay.covers, expect: load(name).replay.expect }));
const admitted = corpus.filter(fixture => fixture.expect === 'admit');
const truncated = corpus.filter(fixture => fixture.expect === 'invalid-json');

/** Mirrors extractResponseOutputText in the lean runner's summarize.mjs. */
function outputText(body: Record<string, unknown>): string {
  if (typeof body.output_text === 'string' && body.output_text.trim()) return body.output_text;
  const texts: string[] = [];
  for (const item of Array.isArray(body.output) ? body.output : []) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) if (isRecord(part) && (part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') texts.push(part.text);
  }
  return texts.join('\n');
}
function request(fixture: ReplayFixture): GeneralImageModelRequest {
  const parsed = parseGeneralImageModelRequest(fixture.request);
  if (!parsed) throw new Error(`${fixture.replay.run} ${fixture.replay.task} call ${fixture.replay.call}: saved request no longer parses at HEAD`);
  return parsed;
}
const proposal = (fixture: ReplayFixture) => JSON.parse(outputText(fixture.response)) as { proposal: Record<string, unknown> };
function refusal(run: () => unknown): string {
  try { run(); } catch (error) { return error instanceof GeneralImageModelTurnError ? error.reason : `${(error as Error).name}`; }
  return 'admitted';
}

describe('model contract replay corpus', () => {
  it('keeps enough real turns, each listed in the README', () => {
    const readme = readFileSync(new URL('README.md', DIR), 'utf8');
    expect(admitted.length).toBeGreaterThanOrEqual(30);
    expect(truncated.length).toBeGreaterThanOrEqual(1);
    expect(corpus.filter(fixture => !readme.includes(`\`${fixture.name}\``)).map(fixture => fixture.name)).toEqual([]);
  });
});

describe('stale-catalog: saved requests still admit and prepare at HEAD', () => {
  it.each(corpus)('$name ($covers)', ({ name }) => {
    const fixture = load(name);
    expect(() => prepareGeneralImageModelContract(request(fixture))).not.toThrow();
  });
});

describe('stale-schema: saved outputs still fit the HEAD response schema', () => {
  it.each(admitted)('$name ($covers)', ({ name }) => {
    const fixture = load(name), validator = new Ajv();
    const fits = validator.validate(prepareGeneralImageModelContract(request(fixture)).schema, proposal(fixture));
    expect(fits, validator.errorsText()).toBe(true);
  });
});

describe('regression: saved outputs still validate with their recorded kind', () => {
  it.each(admitted)('$name ($covers)', ({ name }) => {
    const fixture = load(name), value = proposal(fixture);
    expect(validateGeneralImageModelProposal(value, request(fixture)).kind).toBe(value.proposal.kind);
  });
});

function expandCodexDefinitions(schemaText: string): unknown {
  const schema = JSON.parse(schemaText) as Record<string, unknown>;
  const definitions = isRecord(schema.$defs) ? schema.$defs : {};
  const expand = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(expand);
    if (!isRecord(node)) return node;
    const name = typeof node.$ref === 'string' ? /^#\/\$defs\/(codexShared\d+)$/.exec(node.$ref)?.[1] : undefined;
    if (name !== undefined) return expand(definitions[name]);
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, expand(value)]));
  };
  const { $defs: _definitions, ...root } = schema;
  const originalDefinitions = Object.fromEntries(Object.entries(definitions).filter(([name]) => !/^codexShared\d+$/.test(name)));
  return expand(Object.keys(originalDefinitions).length ? { ...root, $defs: originalDefinitions } : root);
}

describe('Codex projection of real planner and critic turns', () => {
  it.each(admitted)('$name keeps the schema and complete admitted decision', ({ name }) => {
    const fixture = load(name);
    const turn = request(fixture);
    const projected = projectCodexRequest(turn);
    const original = prepareGeneralImageModelContract(turn);
    expect(expandCodexDefinitions(projected.schemaText)).toEqual(original.schema);
    const message = outputText(fixture.response);
    const schema = new Ajv();
    expect(schema.validate(JSON.parse(projected.schemaText), JSON.parse(message)), schema.errorsText()).toBe(true);
    const stream = [
      { type: 'item.completed', item: { type: 'agent_message', text: message } },
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
    ].map(event => JSON.stringify(event)).join('\n');
    const admitted = admitCodexStream(Buffer.from(stream), Buffer.from(message), turn);
    expect(admitted.error).toBeNull();
    expect(admitted.proposal).toEqual(validateGeneralImageModelProposal(JSON.parse(message), turn));

    const fork = new CodexAppServerTurn('fork'), ids = { threadId: 'fork', turnId: 'turn' };
    fork.bindTurn(ids.turnId);
    fork.receive('item/started', { ...ids, item: { id: 'answer', type: 'agentMessage' } });
    fork.receive('item/agentMessage/delta', { ...ids, itemId: 'answer', delta: message });
    fork.receive('item/completed', { ...ids, item: { id: 'answer', type: 'agentMessage', text: message } });
    fork.receive('thread/tokenUsage/updated', { ...ids, tokenUsage: { last: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, reasoningOutputTokens: 0 } } });
    fork.receive('turn/completed', { ...ids, turn: { id: 'turn', status: 'completed' } });
    const warm = fork.output();
    const replayed = admitCodexStream(warm.stdout, warm.lastMessage, turn);
    expect(replayed.error).toBeNull();
    expect(replayed.proposal).toEqual(admitted.proposal);
  });

  it('shares repeated planner branches while preserving existing references', () => {
    const turn = request(load('w15-s01-02-cell-phone-storage-9.json'));
    const original = JSON.stringify(prepareGeneralImageModelContract(turn).schema);
    const { schemaText } = projectCodexRequest(turn);
    expect(schemaText).toContain('#/$defs/geometricRegionPrompt');
    expect(schemaText).toContain('#/$defs/codexShared');
    expect(schemaText.length).toBeLessThan(original.length * 0.94);
  });
});

describe('regression: refusals stay refused', () => {
  it.each(truncated)('$name fails as invalid JSON', ({ name }) => {
    const fixture = load(name);
    expect(fixture.response.status).toBe('incomplete');
    expect(() => JSON.parse(outputText(fixture.response))).toThrow(SyntaxError);
  });

  it('refuses a real inspect that names an asset the request does not advertise', () => {
    const fixture = load('w15-fabric-blue-2.json'), value = proposal(fixture);
    expect(value.proposal.kind).toBe('inspect');
    const views = (value.proposal.views as Record<string, unknown>[]).map(view => ({ ...view, assetId: 'unadvertised-asset' }));
    expect(refusal(() => validateGeneralImageModelProposal({ proposal: { ...value.proposal, views } }, request(fixture)))).toBe('invalid-proposal');
  });

  it('refuses a real image edit bound to a foreign source asset', () => {
    const fixture = load('w15-fabric-blue-3.json'), value = proposal(fixture);
    expect(value.proposal.kind).toBe('image-edit');
    expect(refusal(() => validateGeneralImageModelProposal({ proposal: { ...value.proposal, sourceAssetId: 'foreign-source' } }, request(fixture)))).toBe('invalid-proposal');
  });

  it('refuses a real critique replayed into a planner turn', () => {
    const critic = proposal(load('w15-s05-01-apartment-mailboxes-8.json'));
    expect(critic.proposal.kind).toBe('critique');
    expect(refusal(() => validateGeneralImageModelProposal(critic, request(load('w15-fabric-blue-2.json'))))).not.toBe('admitted');
  });
});
