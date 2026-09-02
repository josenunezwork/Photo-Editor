import { describe, expect, it } from 'vitest';

import { geminiNodeResponder } from '@/lib/automation/provider/geminiNodeTransport';

import {
  PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY,
  PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY,
  PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS,
  PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY,
  PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY,
  PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION,
  PROJECT_TARGET_CRITERIA_VISUAL_REVIEW_COPY,
  compileProjectTargetCriteriaPlanningDto,
  parseProjectTargetCriteriaPlanningResult,
  parseProjectTargetCriteriaPlanningDto,
  parseProjectTargetCriteriaPlanningRequest,
  projectTargetCriteriaRequiresVisualReview,
  projectTargetCriteriaPlanningInstruction,
} from './projectTargetCriteriaPlanningContract';

const request = { criteriaText: 'Pick five-star landscape snapshot documents' };
const criteria = {
  match: 'all',
  order: 'rating-desc',
  predicates: [
    { field: 'rating', operator: 'eq', value: 5 },
    { field: 'orientation', operator: 'eq', value: 'landscape' },
    { field: 'source-kind', operator: 'eq', value: 'snapshot' },
  ],
  take: 12,
};

describe('Project Target Criteria planning contract', () => {
  it('accepts a single detached bounded sentence and creates immutable local criteria', () => {
    const parsedRequest = parseProjectTargetCriteriaPlanningRequest(request);
    const output = compileProjectTargetCriteriaPlanningDto(request, { outcome: 'criteria', criteria });
    expect(parsedRequest).toEqual({ errors: [], request });
    expect(output).toEqual({ errors: [], result: { kind: 'criteria', criteria } });
    expect(Object.isFrozen(output.result)).toBe(true);
    expect(Object.isFrozen(output.result?.kind === 'criteria' ? output.result.criteria : {})).toBe(true);
  });

  it('accepts every non-private local predicate family and the bounded result controls', () => {
    const predicates = [
      { field: 'rating', operator: 'unset' },
      { field: 'rating', operator: 'gte', value: 4 },
      { field: 'flag', operator: 'eq', value: 'pick' },
      { field: 'width', operator: 'lte', value: 4096 },
      { field: 'height', operator: 'gte', value: 1080 },
      { field: 'layer-count', operator: 'eq', value: 2 },
      { field: 'orientation', operator: 'eq', value: 'portrait' },
      { field: 'source-kind', operator: 'eq', value: 'handle' },
      { field: 'megapixels', operator: 'gte', value: 12 },
      { field: 'aspect-ratio', operator: 'lte', value: 1.8 },
    ];
    for (const predicate of predicates) {
      const output = compileProjectTargetCriteriaPlanningDto(request, {
        outcome: 'criteria', criteria: { match: 'all', order: 'added-newest', predicates: [predicate], take: null },
      });
      expect(output.errors).toEqual([]);
      expect(output.result).toMatchObject({ kind: 'criteria', criteria: { predicates: [predicate], take: null } });
    }
  });

  it('routes visual or unknown content criteria to review while accepting explicit metadata orientation language', () => {
    for (const criteriaText of [
      'Choose bright images with a person', 'portrait photos', 'headshot images',
      'photos with dogs', 'blue sky pictures', 'images containing a logo',
      'the vacation set', 'content for a homepage',
    ]) expect(projectTargetCriteriaRequiresVisualReview(criteriaText)).toBe(true);
    for (const criteriaText of [
      'Only five-star landscape snapshots', 'portrait orientation documents',
      'orientation is portrait', 'Look for five-star picks', 'Only one-star snapshots',
      'vertical photos with at least 12 megapixels', 'horizontal images',
      'square snapshots sorted by newest', 'picked handle documents with 3 layers',
      // Shipped Rule Helper placeholder and live metadata canary example.
      'picked landscape photos rated at least 4 stars',
      'Landscape photos rating at least 4 stars added newest maximum 12.',
    ]) expect(projectTargetCriteriaRequiresVisualReview(criteriaText)).toBe(false);
    const output = compileProjectTargetCriteriaPlanningDto({ criteriaText: 'Choose bright images with a person' }, { outcome: 'criteria', criteria });
    expect(output).toEqual({ errors: [], result: { kind: 'requires-visual-review', reason: PROJECT_TARGET_CRITERIA_VISUAL_REVIEW_COPY } });
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria', criteria: { ...criteria, predicates: [{ field: 'title', operator: 'contains', value: 'bright' }] } }).dto).toBeNull();
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria', criteria: { ...criteria, order: 'title-asc' } }).dto).toBeNull();
  });

  it('returns both typed non-criteria outcomes with bounded safe reasons', () => {
    for (const outcome of ['requires-visual-review', 'unsupported-criteria'] as const) {
      expect(compileProjectTargetCriteriaPlanningDto(request, { outcome, reason: 'This cannot be represented by local metadata criteria.' })).toEqual({
        errors: [], result: { kind: outcome, reason: 'This cannot be represented by local metadata criteria.' },
      });
    }
  });

  it('rejects malformed envelopes, extra fields, and every private field family', () => {
    const privateFields = ['id', 'documentId', 'path', 'filename', 'title', 'project', 'metadata', 'treatmentGoal', 'images', 'handle', 'script', 'execute'];
    for (const key of privateFields) {
      expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'requires-visual-review', reason: 'Needs review', [key]: 'private' }).dto).toBeNull();
      expect(parseProjectTargetCriteriaPlanningRequest({ criteriaText: 'Only picks', [key]: 'private' }).request).toBeNull();
    }
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria', criteria, reason: 'extra' }).dto).toBeNull();
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'unknown', reason: 'No' }).dto).toBeNull();
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria' }).dto).toBeNull();
  });

  it('fails closed for accessors, hostile proxies, prototypes, sparse arrays, and polluted data', () => {
    const accessor = { ...request };
    Object.defineProperty(accessor, 'criteriaText', { enumerable: true, get: () => 'unsafe' });
    expect(parseProjectTargetCriteriaPlanningRequest(accessor).request).toBeNull();
    const proxy = new Proxy({ outcome: 'requires-visual-review', reason: 'Needs review' }, { getOwnPropertyDescriptor: () => { throw new Error('trap'); } });
    expect(parseProjectTargetCriteriaPlanningDto(proxy).dto).toBeNull();
    expect(parseProjectTargetCriteriaPlanningDto(Object.assign(Object.create({ outcome: 'criteria' }), { outcome: 'criteria', criteria })).dto).toBeNull();
    const sparse = { ...criteria, predicates: new Array(1) };
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria', criteria: sparse }).dto).toBeNull();
    expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'criteria', criteria: { ...criteria, predicates: [{ field: 'rating', operator: 'eq', value: 5, __proto__: { execute: true } }] } }).dto).toBeNull();
  });

  it('rejects unsafe, path-like, or over-limit input and response text without echoing it', () => {
    for (const criteriaText of ['../private/photos', 'C:\\private\\photos', 'file:///private/photos', 'bad\u0000text', 'x'.repeat(PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS + 1)]) {
      expect(parseProjectTargetCriteriaPlanningRequest({ criteriaText }).request).toBeNull();
    }
    for (const reason of ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'bad\u202etext', '/private/secret']) {
      expect(parseProjectTargetCriteriaPlanningDto({ outcome: 'unsupported-criteria', reason }).dto).toBeNull();
    }
    // User-entered words are not silently forbidden just because they could be
    // a person's name; they are instead conservatively sent to visual review.
    expect(parseProjectTargetCriteriaPlanningRequest({ criteriaText: 'Photos from Mia' }).request).toEqual({ criteriaText: 'Photos from Mia' });
    expect(projectTargetCriteriaRequiresVisualReview('Photos from Mia')).toBe(true);
  });

  it('keeps the one provider tool closed with Gemini-compatible bounded field constraints', () => {
    const schema = PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION.parameters;
    const json = JSON.stringify(PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION);
    expect(Object.keys(schema.properties)).toEqual(['criteria', 'outcome', 'reason']);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(['outcome']);
    expect(json).not.toMatch(/"(?:oneOf|anyOf|const)"/);
    expect(schema.properties.criteria.properties.predicates.minItems).toBe(0);
    expect(schema.properties.criteria.properties.predicates.maxItems).toBe(12);
    expect(schema.properties.criteria.description).toMatch(/outcome is criteria/i);
    expect(schema.properties.criteria.properties.take.description).toMatch(/null or an integer from 1 through 1000/i);
    expect(schema.properties.criteria.properties.predicates.items.properties.value.description).toMatch(/rating integer 1\.\.5/i);
    expect(schema.properties.outcome.description).toMatch(/requires criteria/i);
    expect(schema.properties.reason.description).toMatch(/up to 256 characters/i);
    expect((schema.properties.criteria.properties.predicates.items.properties.field.enum as readonly string[])).not.toContain('title');
    expect((schema.properties.criteria.properties.order.enum as readonly string[])).not.toContain('title-asc');
  });

  it('projects the provider schema with its supported keys, types, bounds, and branch descriptions intact', async () => {
    const capture: { body: Record<string, unknown> | null } = { body: null };
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capture.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] }));
    }) as typeof fetch;
    await geminiNodeResponder({ apiKey: 'test-key', fetcher })({
      input: [{ content: [{ text: 'Only five-star snapshots', type: 'input_text' }], role: 'user' }],
      instructions: projectTargetCriteriaPlanningInstruction('initial'), max_output_tokens: 1024, model: 'gemini-test', parallel_tool_calls: false, store: false, tool_choice: 'required',
      tools: [{ type: 'function', strict: false, ...PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION }],
    });
    const declarations = ((((capture.body?.tools as Array<Record<string, unknown>>)[0]?.functionDeclarations) as Array<Record<string, unknown>>) ?? []);
    const schema = declarations[0]?.parametersJsonSchema as { additionalProperties?: unknown; properties?: Record<string, { description?: string; properties?: Record<string, { description?: string; maxItems?: number; minItems?: number; type?: string }> ; type?: string }>; type?: string };
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties?.outcome?.type).toBe('string');
    expect(schema.properties?.criteria?.properties?.predicates?.minItems).toBe(0);
    expect(schema.properties?.criteria?.properties?.predicates?.maxItems).toBe(12);
    expect(schema.properties?.criteria?.properties?.take?.description).toMatch(/null or an integer from 1 through 1000/i);
    expect(schema.properties?.outcome?.description).toMatch(/requires criteria/i);
    expect(JSON.stringify(schema)).not.toMatch(/"(?:oneOf|anyOf)"/);
  });

  it('provides fixed guidance that preserves the review-first boundary', () => {
    expect(PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY).toMatch(/No project or document metadata is attached/i);
    expect(PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY).toMatch(/requires-visual-review/);
    expect(PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY).toMatch(/Do not add fields/);
    expect(PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY).toMatch(/exactly one/i);
    const initial = projectTargetCriteriaPlanningInstruction('initial');
    const correction = projectTargetCriteriaPlanningInstruction('correction');
    expect(initial).toContain(PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY);
    expect(initial).toContain(PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY);
    expect(initial).toContain(PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY);
    expect(initial).not.toContain(PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY);
    expect(correction).toBe(initial + '\n\n' + PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY);
  });

  it('parses the actual compiled route result shape rather than provider-only DTO shape', () => {
    expect(parseProjectTargetCriteriaPlanningResult(request, { kind: 'criteria', criteria })).toEqual({
      errors: [], result: { kind: 'criteria', criteria },
    });
    expect(parseProjectTargetCriteriaPlanningResult(request, { kind: 'criteria', criteria, outcome: 'criteria' }).result).toBeNull();
  });
});
