import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { saveProject } from '@/lib/library/libraryDb';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion, parseGeneralImageMethodVersion, validateGeneralImageMethodInvocation } from './methodProtocol';
import { inspectGeneralImageMethodCompatibility } from './methodCompatibility';
import { issueGeneralImageMethodQualification, matchesGeneralImageMethodQualification } from './methodQualification';
import { listProjectMethods, saveProjectMethod } from './methodLibrary';

const hash = (letter: string) => letter.repeat(64);
function definition() {
  return {
    schema: 'general-image-method-v6', name: 'Studio', purpose: 'Frame a product', appliesWhen: 'A plain background is available', excludes: 'Glass', guidance: '',
    parameters: [{ name: 'margin', type: 'number', min: 0.05, max: 0.2, default: 0.075 }], referenceSlots: [],
    artifact: {
      kind: 'recipe', execution: 'device-local', capabilityRevision: 'project-method-local-v1',
      referenceProfileDigest: null,
      targetProfile: { width: 1200, height: 1200, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' },
      limits: { steps: 32, pixels: 100000000, bytes: 400000000, memoryBytes: 800000000, checks: 16, milliseconds: 120000 },
      helpers: [
        { op: 'subject-evidence', revision: 'subject-evidence-v1', digest: hash('a'), policy: 'plain-or-admitted-matte' },
        { op: 'frame-subject', revision: 'frame-subject-v1', digest: hash('b'), margin: { parameter: 'margin' } },
        { op: 'background-fill', revision: 'background-fill-v1', digest: hash('c'), mode: 'plain-or-admitted-matte' },
      ],
      recipe: { id: 'studio', name: 'Studio', description: 'Frame a product', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [{ metric: 'subject-position', revision: 'subject-position-v1', digest: hash('d'), scope: 'subject', unit: 'fraction', tolerance: 0.025, required: true }],
      onCheckFailure: 'needs-check',
    },
  };
}
async function version(value: unknown, methodId = 'studio') {
  const contentDigest = await sha256Text(canonicalStableJson(value, { maxDepth: 16, maxNodes: 4000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 }), { domain: (value as { schema: string }).schema });
  return { methodId, version: 1, parentDigest: null, contentDigest, definition: value, provenance: { model: 'test', route: 'routine' } };
}
async function store(value: unknown, methodId = 'studio') {
  const method = await version(value, methodId);
  await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, db) => db.put({ id: JSON.stringify(['image-method', 'project', methodId, method.contentDigest]), projectId: 'project', version: method, evidence: { basis: 'human', requirementCount: 1 } }));
  return method;
}
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe('portable recipe method reader', () => {
  it('roundtrips the complete bounded recipe artifact without live admission or a writer', async () => {
    const input = definition();
    expect(parseStoredGeneralImageMethodDefinition(input)).toEqual(input);
    const saved = await version(input);
    expect(parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(parseGeneralImageMethodDefinition(input)).toBeNull();
    expect(parseGeneralImageMethodVersion(saved)).toBeNull();
    const parsed = parseStoredGeneralImageMethodDefinition(input)!;
    expect(validateGeneralImageMethodInvocation(parsed, { parameters: [{ name: 'margin', value: 0.9 }], referenceBindings: [] }, [])).toBe(false);
    expect(inspectGeneralImageMethodCompatibility(parseStoredGeneralImageMethodVersion(saved)!)).toMatchObject({ state: 'unavailable' });
    await store(input);
    const list = await listProjectMethods('project');
    expect(list).toMatchObject({ status: 'ready', methods: [], selectedEvidence: [], readOnlyHistory: [], unavailableMethods: [{ methodId: saved.methodId, contentDigest: saved.contentDigest, status: 'unavailable', reason: 'requires-local-recipe-support' }] });
    if (list.status !== 'ready') throw new Error('Unreadable library');
    expect(await saveProjectMethod('project', list.fence, parseStoredGeneralImageMethodVersion(saved)!, () => true, { basis: 'human', requirementCount: 1 })).toEqual({ status: 'invalid' });
  });

  it.each(['capability', 'kind'] as const)('retains an unsupported %s beside a readable legacy method', async variant => {
    const future = definition();
    if (variant === 'capability') future.artifact.capabilityRevision = 'project-method-local-v99';
    else future.artifact.kind = 'future-artifact';
    await store(future);
    const legacy = { ...definition(), schema: 'general-image-method-v1', parameters: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
    const old = await store(legacy, 'legacy');
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [old], selectedEvidence: [] });
    const read = await listProjectMethods('project');
    expect(JSON.stringify(read)).toContain(variant === 'kind' ? 'unsupported-artifact-kind' : 'requires-local-recipe-support');
    expect(parseGeneralImageMethodDefinition(future)).toBeNull();
  });

  it.each(['helper', 'check'] as const)('retains an unsupported %s revision as unavailable data', async changed => {
    const next = definition();
    if (changed === 'helper') next.artifact.helpers[0]!.revision = 'qualified-revision-v99';
    else next.artifact.checks[0]!.revision = 'qualified-check-v99';
    expect(parseStoredGeneralImageMethodDefinition(next)).toEqual(next);
    await store(next);
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], unavailableMethods: [{ status: 'unavailable', reason: 'requires-local-recipe-support' }] });
    expect(parseGeneralImageMethodDefinition(next)).toBeNull();
  });

  it('retains future schemas without admitting them', async () => {
    const next = { ...definition(), schema: 'general-image-method-v7' };
    await store(next);
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], unavailableMethods: [{ reason: 'unsupported-method-schema', status: 'unavailable' }] });
    expect(parseGeneralImageMethodDefinition(next)).toBeNull();
  });

  it('preserves unavailable rows when saving unrelated legacy methods', async () => {
    const future = definition(); future.artifact.kind = 'future-artifact';
    await store(future);
    const storedBefore = await runImageMethodTransaction('project', 'readonly', (_identity, rows) => JSON.stringify(rows.filter(row => (row as { version?: unknown }).version)));
    const legacy = { ...definition(), schema: 'general-image-method-v1', parameters: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
    const method = parseStoredGeneralImageMethodVersion(await version(legacy, 'legacy'))!;
    const list = await listProjectMethods('project'); if (list.status !== 'ready') throw new Error('Unreadable library');
    const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: method.contentDigest, serviceContextDigest: null, scopeDigest: hash('a'), sourceDigest: hash('b'), candidateDigest: hash('c'), basis: 'human', expertReceipt: null })!;
    expect(await saveProjectMethod('project', list.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: hash('b'), qualification })).toEqual({ status: 'saved' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [method], unavailableMethods: [{ methodId: 'studio', status: 'unavailable' }] });
    const retained = await runImageMethodTransaction('project', 'readonly', (_identity, rows) => rows.filter(row => (row as { version?: { methodId: string } }).version?.methodId === 'studio'));
    expect(JSON.stringify(retained)).toBe(storedBefore);
  });

  it('keeps v1 through v5 structurally readable', () => {
    const base = { ...definition(), parameters: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
    const region = { kind: 'sam-text', model: { modelId: 'sam-3.1', checkpointSha256: hash('a'), executionRevision: 'sam31-text-v1' }, queryParts: [{ kind: 'literal', text: 'product' }], matches: 'exactly-one', target: 'inside' };
    const versions = [
      { ...base, schema: 'general-image-method-v1' },
      { ...base, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Frame it' }] } },
      { ...base, schema: 'general-image-method-v3', regionPreparation: region },
      { ...base, schema: 'general-image-method-v4', referenceSlots: [{ name: 'reference', required: true }], regionPreparation: region },
      { ...base, schema: 'general-image-method-v5', regionPreparation: { kind: 'sam-support-set', model: region.model, groups: [{ name: 'subject', queryParts: region.queryParts, matches: 'exactly-one' }], target: 'inside' } },
    ];
    for (const value of versions) expect(parseStoredGeneralImageMethodDefinition(value)).toEqual(value);
  });

  it.each(['helper', 'check'] as const)('invalidates existing proof when a %s digest changes', async changed => {
    const parsed = parseStoredGeneralImageMethodDefinition(definition());
    expect(parsed).not.toBeNull(); if (!parsed) return;
    const original = await digestGeneralImageMethodDefinition(parsed);
    const altered = definition();
    if (changed === 'helper') altered.artifact.helpers[0]!.digest = hash('e');
    else altered.artifact.checks[0]!.digest = hash('e');
    const next = parseStoredGeneralImageMethodDefinition(altered)!;
    const nextDigest = await digestGeneralImageMethodDefinition(next);
    expect(nextDigest).not.toBe(original);
    const proof = { schema: 'general-image-method-qualification-v1', methodContentDigest: original, serviceContextDigest: null, scopeDigest: hash('a'), sourceDigest: hash('b'), candidateDigest: hash('c'), basis: 'human', expertReceipt: null };
    expect(matchesGeneralImageMethodQualification(proof, { methodContentDigest: original, serviceContextDigest: null, scopeDigest: hash('a') })).toBe(true);
    expect(matchesGeneralImageMethodQualification(proof, { methodContentDigest: nextDigest, serviceContextDigest: null, scopeDigest: hash('a') })).toBe(false);
  });

  it.each([
    ['unknown op', (v: ReturnType<typeof definition>) => { v.artifact.helpers[0]!.op = 'eval'; }],
    ['helper module path', (v: ReturnType<typeof definition>) => { v.artifact.helpers[0]!.revision = '../helpers/source'; }],
    ['helper digest', (v: ReturnType<typeof definition>) => { v.artifact.helpers[0]!.digest = 'not-a-digest'; }],
    ['check code', (v: ReturnType<typeof definition>) => { v.artifact.checks[0]!.revision = 'evaluate()'; }],
    ['check count', (v: ReturnType<typeof definition>) => { v.artifact.limits.checks = 0; }],
    ['step count', (v: ReturnType<typeof definition>) => { v.artifact.limits.steps = 1; }],
    ['pixel limit', (v: ReturnType<typeof definition>) => { v.artifact.limits.pixels = 100; }],
    ['source handle', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact, { subjectHandle: 'old-handle' }); }],
    ['provider', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact, { provider: 'remote' }); }],
    ['code string', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact.helpers[0]!, { program: 'eval(input)' }); }],
    ['range', (v: ReturnType<typeof definition>) => { v.parameters[0]!.max = 0.9; }],
    ['wrong parameter type', (v: ReturnType<typeof definition>) => { v.parameters[0]!.type = 'text'; }],
    ['unknown binding', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact.helpers[1]!, { margin: { parameter: 'missing' } }); }],
    ['mint provenance', (v: ReturnType<typeof definition>) => { v.artifact.recipe.steps = [{ type: 'minted-effect-add' }]; }],
    ['unknown recipe field', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact.recipe, { script: 'run()' }); }],
    ['unknown step field', (v: ReturnType<typeof definition>) => { Object.assign(v.artifact.recipe.steps[0]!, { command: 'run()' }); }],
    ['wrong check unit', (v: ReturnType<typeof definition>) => { v.artifact.checks[0]!.unit = 'pixels'; }],
  ])('rejects %s rather than treating malformed known data as a future capability', async (_name, change) => {
    const invalid = definition(); change(invalid);
    expect(parseStoredGeneralImageMethodDefinition(invalid)).toBeNull();
    await store(invalid);
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: [expect.any(String)], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] });
  });

  it('detaches helper/check data and preserves the existing recipe string-variable grammar', () => {
    const input = definition();
    Object.assign(input.artifact.recipe, { parameters: [{ id: 'label', label: 'Label', defaultValue: 'Product' }], steps: [{ type: 'add-text-layer', text: { content: '{{label}}' } }] });
    const parsed = parseStoredGeneralImageMethodDefinition(input);
    expect(parsed).toEqual(input);
    input.artifact.helpers[0]!.digest = hash('f');
    input.artifact.checks[0]!.required = false;
    expect(parsed?.artifact).toMatchObject({ helpers: [{ digest: hash('a') }, {}, {}], checks: [{ required: true }] });
  });

  it('does not hide changed bytes under an unsupported capability', async () => {
    const method = await store(definition());
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, db) => {
      const row = rows.find(item => (item as { version?: unknown }).version) as Record<string, unknown>;
      db.put({ ...row, version: { ...method, definition: { ...definition(), guidance: 'Changed under the old digest' } } });
    });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: [expect.any(String)], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] });
  });
});
