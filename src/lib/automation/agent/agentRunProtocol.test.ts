import { describe, expect, it } from 'vitest';
import {
  AGENT_PLAN_MAX_STEPS_V1, AGENT_PLAN_MIN_STEPS_V1, AGENT_TOOL_NAMES,
  AGENT_RUN_DEFAULT_BUDGET_V1, AGENT_RUN_PROFILE, AGENT_RUN_PROTOCOL_VERSION, MAX_AGENT_EXPECTATION_BYTES, MAX_AGENT_INTENT_CHARS, MAX_AGENT_MUTATIONS, MAX_AGENT_OPERATOR_FEEDBACK_CHARS, MAX_AGENT_TURNS, MAX_AGENT_VISUAL_OBSERVATIONS, canonicalStableJson, fingerprintAgentObservationV1,
  agentJournalHasPostMutationVisualEvidenceV1, fingerprintAgentProposalV1, fingerprintAgentResponseCorrelationV2,
  parseAgentExpectationV1, parseAgentImageInspectionResultV1, parseAgentOperatorFeedbackV1, parseAgentProposalV1, parseAgentTurnRequestV1, parseAgentTurnResponseV1, proposalConsumesMutationV1,
  proposalConsumesVisualBudgetV1, proposalSideEffectV1, sanitizeAgentIntentV1,
} from './agentRunProtocol';

const hash = 'a'.repeat(64);
const observation = { localBinding: { documentId: 'local-doc-1', revision: 4, width: 640, height: 480 }, observationDigest: hash, commandCatalogGeneration: 'b'.repeat(64), summary: { document: { width: 640, height: 480, revision: 4 }, activeLayer: { type: 'raster', visible: true, locked: false, effectCount: 1, maskCount: 0, styleCount: 0 }, selection: null, structure: { layerCount: 2, groupCount: 0, visibleLayerCount: 2 } } };
const request = { version: AGENT_RUN_PROTOCOL_VERSION, runId: 'run-1', turn: 1, goal: 'Improve contrast', budget: { maxTurns: MAX_AGENT_TURNS, maxMutations: MAX_AGENT_MUTATIONS, maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS }, observation, journal: [], allowRemoteContent: true };
const turnResponse = (overrides: Record<string, unknown> = {}) => ({ version: AGENT_RUN_PROTOCOL_VERSION, runId: 'run-1', turn: 1, model: 'gemini', profile: AGENT_RUN_PROFILE, proposal: { kind: 'finish', outcomeCode: 'completed' }, actionId: 'action-1', actionDigest: hash, basedOnObservationDigest: 'b'.repeat(64), ...overrides });

describe('agent run protocol', () => {
  it('pins the ADR 0025 visual-observation cost ceiling independently', () => {
    expect(MAX_AGENT_VISUAL_OBSERVATIONS).toBe(24);
  });
  it('accepts a bounded round trip and fingerprints snapshots', async () => {
    const parsed = parseAgentTurnRequestV1(request); expect(parsed?.observation.localBinding?.documentId).toBe('local-doc-1');
    const fingerprint = await fingerprintAgentObservationV1(parsed!.observation); expect(fingerprint.observationDigest).toMatch(/^[a-f0-9]{64}$/); expect(Object.getPrototypeOf(fingerprint)).toBeNull(); expect(Object.isFrozen(fingerprint)).toBe(true);
    const differentLocalId = { ...parsed!.observation, localBinding: { ...parsed!.observation.localBinding!, documentId: 'different-local-doc' } };
    expect((await fingerprintAgentObservationV1(differentLocalId)).observationDigest).toBe(fingerprint.observationDigest);
    const proposal = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_recipe', args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] } }); expect(proposal && proposalConsumesMutationV1(proposal)).toBe(true);
  });
  it('round-trips the ADR 0025 cost ceilings through the unchanged wire shape', () => {
    const raw = { ...request, turn: 32, budget: { maxTurns: 32, maxMutations: 8, maxVisualObservations: 24 } };
    const parsed = parseAgentTurnRequestV1(raw);
    expect(parsed).not.toBeNull();
    expect(parseAgentTurnRequestV1(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });
  it('admits only the explicit inert Autopilot teaching field and preserves its absence', () => {
    expect(parseAgentTurnRequestV1(request)?.interactionMode).toBeUndefined();
    expect(parseAgentTurnRequestV1({ ...request, interactionMode: 'autopilot' })?.interactionMode).toBe('autopilot');
    for (const interactionMode of ['reviewed', 'AUTOPILOT', true, null]) {
      expect(parseAgentTurnRequestV1({ ...request, interactionMode })).toBeNull();
    }
  });
  it('admits only the exact inert turn-zero marker for an approved plan segment', () => {
    const marker = {
      turn: 0,
      actionId: 'approved-plan',
      kind: 'proposal',
      tool: 'none',
      outcome: 'ok',
      sideEffect: 'none',
      revisionBefore: 4,
      revisionAfter: 4,
      summaryCode: 'proposed',
      errorCode: null,
    } as const;
    expect(
      parseAgentTurnRequestV1({ ...request, journal: [marker] }),
    ).not.toBeNull();

    for (const invalid of [
      { ...marker, kind: 'execution' },
      { ...marker, tool: 'gimpshop.get_status' },
      { ...marker, outcome: 'skipped' },
      { ...marker, sideEffect: 'visual-observation' },
      { ...marker, revisionAfter: 5 },
      { ...marker, summaryCode: 'executed' },
      { ...marker, errorCode: 'validation-failed' },
    ]) {
      expect(
        parseAgentTurnRequestV1({ ...request, journal: [invalid] }),
      ).toBeNull();
    }
  });
  it('accepts ordinary multiline goals while rejecting unsafe controls and bidi formatting', () => {
    expect(parseAgentTurnRequestV1({ ...request, goal: 'Fix exposure.\nThen denoise.' })).not.toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, goal: 'Fix exposure.\u0000Then denoise.' })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, goal: 'Fix exposure.\u202eThen denoise.' })).toBeNull();
  });
  it('accepts only a closed continuation context on a fresh run and never charges its mutations to the new budget', () => {
    const continuation = { version: 'agent-run-continuation-v2', finalRevision: 9, mutations: [{ tool: 'gimpshop.manage_selection', summaryCode: 'executed', outcome: 'ok' }, { tool: 'gimpshop.add_adjustment', summaryCode: 'executed', outcome: 'ok' }, { tool: 'gimpshop.manage_layer_mask', summaryCode: 'executed', outcome: 'ok' }, { tool: 'gimpshop.manage_effect', summaryCode: 'executed', outcome: 'ok' }] };
    const parsed = parseAgentTurnRequestV1({ ...request, budget: { ...request.budget, maxMutations: 0 }, continuation });
    expect(parsed?.continuation).toEqual(continuation);
    expect(parseAgentTurnRequestV1({ ...request, turn: 2, continuation })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, continuation: { ...continuation, mutations: [{ ...continuation.mutations[0], tool: 'gimpshop.unknown' }] } })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, continuation: { ...continuation, mutations: Array.from({ length: MAX_AGENT_MUTATIONS + 1 }, () => continuation.mutations[0]) } })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, continuation: { ...continuation, mutations: [{ ...continuation.mutations[0], summaryCode: 'free-text' }] } })).toBeNull();
  });
  it('rejects legacy provider-visible undo history fields', () => {
    expect(parseAgentTurnRequestV1({ ...request, observation: { ...observation, summary: { ...observation.summary, structure: { ...observation.summary.structure, historyCount: 73_191 } } } })).toBeNull();
  });
  it('rejects hostile objects, symbols, accessors and thenable prototypes', () => {
    const accessor = Object.create(null) as Record<string, unknown>; Object.defineProperty(accessor, 'kind', { enumerable: true, get: () => 'finish' }); accessor.outcomeCode = 'completed';
    expect(parseAgentProposalV1(accessor)).toBeNull();
    const thenable = Object.create({ then: () => undefined }); thenable.kind = 'finish'; thenable.outcomeCode = 'completed'; expect(parseAgentProposalV1(thenable)).toBeNull();
    expect(parseAgentProposalV1({ kind: 'finish', outcomeCode: 'completed', [Symbol('x')]: 1 })).toBeNull();
    expect(() => canonicalStableJson({ toJSON: () => 'nope' })).toThrow();
  });
  it('rejects accessors without consulting a poisoned array iterator', () => {
    const iterator = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator);
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'kind', { enumerable: true, get: () => 'finish' });
    accessor.outcomeCode = 'completed';
    let rejected = false;
    let accepted = false;
    try {
      Object.defineProperty(Array.prototype, Symbol.iterator, { configurable: true, value: () => ({ next: () => ({ done: true, value: undefined }) }) });
      rejected = parseAgentProposalV1(accessor) === null;
      accepted = parseAgentProposalV1({ kind: 'finish', outcomeCode: 'completed' }) !== null;
    } finally {
      if (iterator) Object.defineProperty(Array.prototype, Symbol.iterator, iterator); else delete (Array.prototype as { [Symbol.iterator]?: unknown })[Symbol.iterator];
    }
    expect(rejected).toBe(true);
    expect(accepted).toBe(true);
  });
  it('keeps canonical JSON and digest inputs intact under poisoned Array prototype methods', () => {
    const methods = ['map', 'filter', 'some', 'find', 'push', 'sort', 'join', 'toJSON'] as const;
    const originals: (PropertyDescriptor | undefined)[] = [];
    for (let index = 0; index < methods.length; index += 1) originals[index] = Object.getOwnPropertyDescriptor(Array.prototype, methods[index]!);
    const iterator = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator);
    let canonical = '';
    try {
      for (let index = 0; index < methods.length; index += 1) Object.defineProperty(Array.prototype, methods[index]!, { configurable: true, value: () => [] });
      Object.defineProperty(Array.prototype, Symbol.iterator, { configurable: true, value: () => ({ next: () => ({ done: true, value: undefined }) }) });
      canonical = canonicalStableJson({ version: 'agent-procedure-v2', roles: [{ key: 'base' }], steps: [{ id: 'hide' }] });
    } finally {
      for (let index = 0; index < methods.length; index += 1) { const original = originals[index]; if (original) Object.defineProperty(Array.prototype, methods[index]!, original); else Reflect.deleteProperty(Array.prototype, methods[index]!); }
      if (iterator) Object.defineProperty(Array.prototype, Symbol.iterator, iterator); else delete (Array.prototype as { [Symbol.iterator]?: unknown })[Symbol.iterator];
    }
    expect(canonical).toBe('{"roles":[{"key":"base"}],"steps":[{"id":"hide"}],"version":"agent-procedure-v2"}');
  });
  it('rejects an alias DAG before compatibility expansion can exceed protocol budgets', () => {
    let value: unknown = { leaf: 'bounded' };
    for (let index = 0; index < 12; index += 1) value = { left: value, right: value };
    expect(() => canonicalStableJson(value)).toThrow(/structural budget|output budget/);
  });
  it('retains the historical repeated-reference wire value for bounded compatibility inputs', () => {
    const shared = { leaf: 'bounded' };
    expect(canonicalStableJson({ right: shared, left: shared })).toBe('{"left":{"leaf":"bounded"},"right":{"leaf":"bounded"}}');
  });
  it('keeps V1 fingerprints and normalized array output intact under poisoned array construction helpers and numeric setters', async () => {
    const parsedObservation = parseAgentTurnRequestV1(request)!.observation;
    const baseline = await fingerprintAgentObservationV1(parsedObservation);
    const arrayFrom = Object.getOwnPropertyDescriptor(Array, 'from');
    const join = Object.getOwnPropertyDescriptor(Array.prototype, 'join');
    const zero = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    const journal = [{ turn: 1, actionId: 'observed-1', kind: 'observation', tool: 'gimpshop.get_status', outcome: 'ok', sideEffect: 'none', revisionBefore: 4, revisionAfter: 4, summaryCode: 'observed', errorCode: null }];
    const result = { digest: 'c'.repeat(64), metrics: { noise: { localResidual: 123 } }, sampleCount: 42, scope: 'document', version: 'agent-image-inspection-v1' };
    const readResults = [{ actionId: 'inspect-1', documentRevision: 4, observationDigest: hash, result }];
    let fingerprint = '';
    let requestAccepted = false;
    let recipeAccepted = false;
    try {
      Object.defineProperty(Array, 'from', { configurable: true, value: () => { throw new Error('poisoned Array.from'); } });
      Object.defineProperty(Array.prototype, 'join', { configurable: true, value: () => { throw new Error('poisoned join'); } });
      Object.defineProperty(Array.prototype, '0', { configurable: true, set: () => { throw new Error('poisoned numeric setter'); } });
      fingerprint = (await fingerprintAgentObservationV1(parsedObservation)).observationDigest;
      requestAccepted = parseAgentTurnRequestV1({ ...request, turn: 2, journal, readResults }) !== null;
      recipeAccepted = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_recipe', args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] } }) !== null;
    } finally {
      if (arrayFrom) Object.defineProperty(Array, 'from', arrayFrom); else Reflect.deleteProperty(Array, 'from');
      if (join) Object.defineProperty(Array.prototype, 'join', join); else Reflect.deleteProperty(Array.prototype, 'join');
      if (zero) Object.defineProperty(Array.prototype, '0', zero); else Reflect.deleteProperty(Array.prototype, '0');
    }
    expect(fingerprint).toBe(baseline.observationDigest);
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(requestAccepted).toBe(true);
    expect(recipeAccepted).toBe(true);
  });
  it('fails closed rather than trusting poisoned collection helpers during request, journal, and response validation', () => {
    const arrayMethods = ['forEach', 'some', 'every', 'includes', 'filter'] as const;
    const originals: (PropertyDescriptor | undefined)[] = [];
    for (let index = 0; index < arrayMethods.length; index += 1) originals[index] = Object.getOwnPropertyDescriptor(Array.prototype, arrayMethods[index]!);
    const originalValues = Object.getOwnPropertyDescriptor(Object, 'values');
    try {
      for (let index = 0; index < arrayMethods.length; index += 1) Object.defineProperty(Array.prototype, arrayMethods[index]!, { configurable: true, value: () => [] });
      Object.defineProperty(Object, 'values', { configurable: true, value: () => [] });
      expect(parseAgentTurnRequestV1(request)).not.toBeNull();
      const mutation = { turn: 1, actionId: 'mutation', kind: 'execution', tool: 'gimpshop.apply_recipe', outcome: 'ok', sideEffect: 'mutation', revisionBefore: 4, revisionAfter: 5, summaryCode: 'executed', errorCode: null } as const;
      expect(agentJournalHasPostMutationVisualEvidenceV1([mutation])).toBe(false);
      const nestedLocalId = turnResponse({ proposal: { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'local-doc-1', visible: false } } });
      expect(parseAgentTurnResponseV1(nestedLocalId, 'local-doc-1')).toBeNull();
    } finally {
      for (let index = 0; index < arrayMethods.length; index += 1) { const original = originals[index]; if (original) Object.defineProperty(Array.prototype, arrayMethods[index]!, original); else Reflect.deleteProperty(Array.prototype, arrayMethods[index]!); }
      if (originalValues) Object.defineProperty(Object, 'values', originalValues); else Reflect.deleteProperty(Object, 'values');
    }
  });
  it('rejects authority-bearing arguments and classifies visual work', () => {
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.get_status', args: { allowUi: true } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.get_status', args: { nested: { credential: 'x' } } })).toBeNull();
    const proposal = parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result' }); expect(proposal && proposalConsumesVisualBudgetV1(proposal)).toBe(true);
    const sparse: unknown[] = []; sparse[1] = 'x';
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.get_status', args: { sparse } })).toBeNull();
  });
  it('rejects removed generic editor-command tools while preserving typed recipe parsing', () => {
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.list_editor_commands', args: {} })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.preview_editor_command', args: { id: 'editor.view.fit-image' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.run_editor_command', args: { id: 'editor.view.fit-image' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_recipe', args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] } })).not.toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_recipe', args: { steps: [{ id: 'smuggled', type: 'fit-to-window' }] } })).toBeNull();
  });
  it('accepts only the strict opaque layer-property primitive', () => {
    const proposal = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-2', visible: false, opacityBps: 5000 } });
    expect(proposal).toMatchObject({ args: { layer: 'layer-2', visible: false, opacityBps: 5000 } });
    expect(proposal && proposalConsumesMutationV1(proposal)).toBe(true);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-2' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-2', visible: false, layerId: 'private' } })).toBeNull();
  });
  /**
   * IMP20 shipped `gimpshop.manage_layer_mask` wired everywhere except this
   * classifier, so mask mutations silently escaped both the mutation budget and
   * the post-mutation visual-review requirement while every gate stayed green.
   * Pin the whole surface: a new tool cannot land without someone declaring its
   * side effect here, which is the same exposure-by-omission rule the parity
   * table enforces for menu commands.
   */
  it('declares a side effect for every tool on the closed surface', () => {
    const classified = AGENT_TOOL_NAMES.map((tool) => [tool, proposalSideEffectV1({ kind: 'tool-call', tool, args: {} })] as const);
    expect(Object.fromEntries(classified)).toEqual({
      'gimpshop.get_status': 'none',
      'gimpshop.inspect_image': 'none',
      'gimpshop.inspect_rect': 'none',
      'gimpshop.validate_recipe': 'none',
      'gimpshop.apply_recipe': 'mutation',
      'gimpshop.set_layer_properties': 'mutation',
      'gimpshop.add_adjustment': 'mutation',
      'gimpshop.transform_layer': 'mutation',
      'gimpshop.revert_last_agent_change': 'mutation',
      'gimpshop.resize_canvas': 'mutation',
      'gimpshop.apply_portable_look': 'mutation',
      'gimpshop.add_text_layer': 'mutation',
      'gimpshop.update_text_content': 'mutation',
      'gimpshop.manage_effect': 'mutation',
      'gimpshop.manage_selection': 'mutation',
      'gimpshop.manage_layer_stack': 'mutation',
      'gimpshop.manage_layer_mask': 'mutation',
      'gimpshop.transform_raster_layer': 'mutation',
      'gimpshop.request_export': 'none',
    });
  });
  it('re-parses its own canonical output for every representative proposal (wire idempotency)', () => {
    // The companion wire carries the parser's canonical output and browser
    // admission re-parses it, so parse(canonical(x)) must succeed and be
    // stable. Color Range shipped (IMP20 C) violating this: its canonical
    // form gained default keys past the arg-record key cap and every wire
    // round trip was refused before a proposal card could render (IMP22 F).
    const representatives: readonly Record<string, unknown>[] = [
      { kind: 'tool-call', tool: 'gimpshop.get_status', args: {} },
      { kind: 'tool-call', tool: 'gimpshop.update_text_content', args: { layer: 'layer-1', content: 'New headline' } },
      { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { metrics: ['contrast'], scope: 'document' } },
      { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'color-range', reference: 'foreground', threshold: 24 } },
      { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { combine: 'replace', criterion: 'composite', feather: 0, operation: 'color-range', reference: 'foreground', threshold: 24 } },
      { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { combine: 'add', operation: 'selection-from-geometry', source: 'layer-bounds' } },
      { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'select-all' } },
      { kind: 'tool-call', tool: 'gimpshop.add_adjustment', args: { action: 'add', op: 'exposure', params: { exposure: 0.25 }, target: 'document' } },
      { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { action: 'add', op: 'brightness-contrast', params: { brightness: 0.1 }, target: 'document' } },
      { kind: 'tool-call', tool: 'gimpshop.manage_layer_mask', args: { operation: 'add-mask-from-selection' } },
      { kind: 'tool-call', tool: 'gimpshop.transform_layer', args: { anchor: 'bottom-right', layer: 'layer-1', operation: 'anchor', target: 'canvas' } },
      { kind: 'tool-call', tool: 'gimpshop.transform_layer', args: { layer: 'layer-1', operation: 'set-position', x: 12, y: -7 } },
      { kind: 'tool-call', tool: 'gimpshop.resize_canvas', args: { operation: 'flip-horizontal' } },
      { kind: 'tool-call', tool: 'gimpshop.resize_canvas', args: { anchor: 'center', height: 64, width: 64 } },
      { kind: 'tool-call', tool: 'gimpshop.revert_last_agent_change', args: {} },
      { kind: 'plan-proposal', steps: [{ targetKind: 'none', tool: 'gimpshop.inspect_image' }, { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' }] },
    ];
    for (const raw of representatives) {
      const parsed = parseAgentProposalV1(raw);
      expect(parsed, JSON.stringify(raw)).not.toBeNull();
      const reparsed = parseAgentProposalV1(JSON.parse(JSON.stringify(parsed)));
      expect(reparsed, `canonical form must re-parse: ${JSON.stringify(parsed)}`).not.toBeNull();
      expect(reparsed).toEqual(parsed);
    }
  });
  it('accepts only exact typed inspection, adjustment, transform, and same-run revert proposals', () => {
    const inspect = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { metrics: ['noise', 'edge-sharpness'], scope: 'document' } });
    expect(inspect).toMatchObject({ args: { metrics: ['noise', 'edge-sharpness'], scope: 'document' }, tool: 'gimpshop.inspect_image' });
    expect(proposalConsumesMutationV1(inspect!)).toBe(false);
    const adjustment = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.add_adjustment', args: { action: 'add', op: 'vibrance', params: { vibrance: 0.25 }, target: 'document' } });
    expect(adjustment && proposalConsumesMutationV1(adjustment)).toBe(true);
    const transform = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.transform_layer', args: { layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000 } });
    expect(transform && proposalConsumesMutationV1(transform)).toBe(true);
    const rasterFlip = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.transform_raster_layer', args: { layer: 'layer-1', operation: 'flip-horizontal' } });
    expect(rasterFlip).toMatchObject({ args: { layer: 'layer-1', operation: 'flip-horizontal' }, tool: 'gimpshop.transform_raster_layer' });
    expect(proposalConsumesMutationV1(rasterFlip!)).toBe(true);
    const revert = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.revert_last_agent_change', args: {} });
    expect(revert && proposalConsumesMutationV1(revert)).toBe(true);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { metrics: ['noise', 'noise'], scope: 'document' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.add_adjustment', args: { action: 'add', op: 'vibrance', params: { vibrance: 0.25 }, target: 'document', documentId: 'private' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.transform_layer', args: { layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000, x: 1 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.transform_raster_layer', args: { layer: 'layer-1', operation: 'rotate' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.transform_raster_layer', args: { layer: 'layer-1', operation: 'flip-horizontal', x: 1 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.revert_last_agent_change', args: { actionId: 'not-authority' } })).toBeNull();
    for (const proposal of [
      { args: { anchor: 'center', height: 800, width: 1200 }, tool: 'gimpshop.resize_canvas' },
      { args: { layer: 'layer-1', presetId: 'vivid' }, tool: 'gimpshop.apply_portable_look' },
      { args: { content: 'Summer sale', fontSize: 48 }, tool: 'gimpshop.add_text_layer' },
    ] as const) {
      const parsed = parseAgentProposalV1({ kind: 'tool-call', ...proposal });
      expect(parsed && proposalConsumesMutationV1(parsed)).toBe(true);
    }
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.resize_canvas', args: { anchor: 'center', height: 800, width: 1200, documentId: 'private' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_portable_look', args: { layer: 'layer-1', presetId: 'custom' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.add_text_layer', args: { content: 'safe', x: 12 } })).toBeNull();
  });
  it('accepts only the safe effect, non-spatial selection, and layer-stack contracts as mutations', () => {
    const zeroParameterEffect = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { action: 'add', op: 'invert-perceptual', target: 'document' } });
    expect(zeroParameterEffect).toMatchObject({ args: { action: 'add', op: 'invert-perceptual', target: 'document' }, tool: 'gimpshop.manage_effect' });
    expect(proposalConsumesMutationV1(zeroParameterEffect!)).toBe(true);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { action: 'add', op: 'noise-rgb', params: { seed: 1 }, target: 'document' } })).toBeNull();
    const selection = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'feather', radius: 4 } });
    expect(selection).toMatchObject({ args: { operation: 'feather', radius: 4 }, tool: 'gimpshop.manage_selection' });
    expect(proposalConsumesMutationV1(selection!)).toBe(true);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'select-all', x: 4 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'feather', radius: 513 } })).toBeNull();
    const layerStack = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_layer_stack', args: { action: 'rename', layer: 'layer-1', name: 'Retouch' } });
    expect(layerStack).toMatchObject({ args: { action: 'rename', layer: 'layer-1', name: 'Retouch' }, tool: 'gimpshop.manage_layer_stack' });
    expect(proposalConsumesMutationV1(layerStack!)).toBe(true);
  });
  it('bounds safe numerical read results and rejects pixels, local identity, accessors, and malformed metrics', () => {
    const result = { digest: 'c'.repeat(64), metrics: { noise: { localResidual: 123 } }, sampleCount: 42, scope: 'document', version: 'agent-image-inspection-v1' };
    expect(parseAgentImageInspectionResultV1(result)).toMatchObject({ metrics: { noise: { localResidual: 123 } }, sampleCount: 42 });
    const withResults = { ...request, readResults: [{ actionId: 'inspect-1', documentRevision: 4, observationDigest: hash, result }] };
    expect(parseAgentTurnRequestV1(withResults)?.readResults).toHaveLength(1);
    expect(parseAgentTurnRequestV1({ ...withResults, readResults: Array.from({ length: 5 }, (_, index) => ({ ...withResults.readResults[0], actionId: `inspect-${index}` })) })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...withResults, readResults: [{ ...withResults.readResults[0], result: { ...result, pixels: 'no' } }] })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...withResults, readResults: [{ ...withResults.readResults[0], documentId: 'local-doc-1' }] })).toBeNull();
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'result', { enumerable: true, get: () => result });
    accessor.actionId = 'inspect-1'; accessor.observationDigest = hash; accessor.documentRevision = 4;
    expect(parseAgentTurnRequestV1({ ...request, readResults: [accessor] })).toBeNull();
  });
  it('enforces journal order, budget, and preview binding', () => {
    expect(parseAgentTurnRequestV1({ ...request, journal: [{ turn: 1, actionId: 'a', kind: 'execution', tool: 'none', outcome: 'ok', sideEffect: 'none', revisionBefore: 4, revisionAfter: 4, summaryCode: 'ok', errorCode: null }] })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, budget: { maxTurns: 1, maxMutations: 4, maxVisualObservations: 3 }, turn: 2 })).toBeNull();
    const mutations = Array.from({ length: 9 }, (_, index) => ({ turn: 1, actionId: `mutation-${index}`, kind: 'execution', tool: 'gimpshop.apply_recipe', outcome: 'ok', sideEffect: 'mutation', revisionBefore: index, revisionAfter: index + 1, summaryCode: 'executed', errorCode: null }));
    expect(parseAgentTurnRequestV1({ ...request, turn: 2, journal: mutations })).toBeNull();
    const partialMutation = [{ turn: 1, actionId: 'partial', kind: 'execution', tool: 'gimpshop.apply_recipe', outcome: 'failed', sideEffect: 'mutation', revisionBefore: 4, revisionAfter: 5, summaryCode: 'no-safe-action', errorCode: 'execution-failed' }];
    expect(parseAgentTurnRequestV1({ ...request, budget: { ...request.budget, maxMutations: 0 }, turn: 2, journal: partialMutation })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, observation: { ...observation, localBinding: { ...observation.localBinding, width: 641 } } })).toBeNull();
    const preview = { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', sha256: hash, byteLength: 8, width: 1, height: 1 };
    expect(parseAgentTurnRequestV1({ ...request, observation: { ...observation, preview } }, true)?.observation.preview).toEqual(preview);
  });
  it('requires successful visual evidence after the latest mutation before completion', () => {
    const mutation = { turn: 1, actionId: 'mutation', kind: 'execution', tool: 'gimpshop.apply_recipe', outcome: 'ok', sideEffect: 'mutation', revisionBefore: 4, revisionAfter: 5, summaryCode: 'executed', errorCode: null } as const;
    const visual = { turn: 2, actionId: 'visual', kind: 'validation', tool: 'none', outcome: 'ok', sideEffect: 'visual-observation', revisionBefore: 5, revisionAfter: 5, summaryCode: 'review-required', errorCode: null } as const;
    expect(agentJournalHasPostMutationVisualEvidenceV1([])).toBe(true);
    expect(agentJournalHasPostMutationVisualEvidenceV1([mutation])).toBe(false);
    expect(agentJournalHasPostMutationVisualEvidenceV1([mutation, visual])).toBe(true);
    expect(agentJournalHasPostMutationVisualEvidenceV1([visual, mutation])).toBe(false);
  });
  it('keeps the ADR 0025 cost defaults distinct from authority ceilings', () => {
    expect(AGENT_RUN_DEFAULT_BUDGET_V1).toEqual({ maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 });
    expect(MAX_AGENT_TURNS).toBe(32);
    expect(MAX_AGENT_MUTATIONS).toBe(8);
    expect(MAX_AGENT_VISUAL_OBSERVATIONS).toBe(24);
    expect(MAX_AGENT_INTENT_CHARS).toBe(280);
    expect(MAX_AGENT_EXPECTATION_BYTES).toBe(1024);
    expect(MAX_AGENT_OPERATOR_FEEDBACK_CHARS).toBe(500);
  });
  it('sanitizes display-only intent narration and fails closed on empty or oversized text', () => {
    expect(sanitizeAgentIntentV1('Check the current\u202e contrast')).toBe('Check the current contrast');
    expect(sanitizeAgentIntentV1('  Verify \n the   result  ')).toBe('Verify the result');
    expect(sanitizeAgentIntentV1('\u200b\u200b\u202e')).toBeNull();
    expect(sanitizeAgentIntentV1('   ')).toBeNull();
    expect(sanitizeAgentIntentV1('a'.repeat(MAX_AGENT_INTENT_CHARS + 1))).toBeNull();
    expect(sanitizeAgentIntentV1('a'.repeat(MAX_AGENT_INTENT_CHARS))).toBe('a'.repeat(MAX_AGENT_INTENT_CHARS));
    expect(sanitizeAgentIntentV1(42)).toBeNull();
    expect(sanitizeAgentIntentV1('')).toBeNull();
    expect(sanitizeAgentIntentV1('lone surrogate \ud800')).toBeNull();
  });
  it('accepts only bounded well-formed plain-JSON expectation strings', () => {
    expect(parseAgentExpectationV1('{"metric":"contrast","predicted":{"p01ToP99":4500}}')).toBe('{"metric":"contrast","predicted":{"p01ToP99":4500}}');
    expect(parseAgentExpectationV1('"' + 'a'.repeat(MAX_AGENT_EXPECTATION_BYTES - 2) + '"')).not.toBeNull();
    expect(parseAgentExpectationV1('"' + 'a'.repeat(MAX_AGENT_EXPECTATION_BYTES - 1) + '"')).toBeNull();
    expect(parseAgentExpectationV1('not json')).toBeNull();
    expect(parseAgentExpectationV1('')).toBeNull();
    expect(parseAgentExpectationV1(7)).toBeNull();
    expect(parseAgentExpectationV1('{"lone":"\ud800"')).toBeNull();
  });
  it('carries operator feedback only with the literal consent acknowledgement', () => {
    const feedback = { consentAcknowledged: true, text: 'Focus on the sky; keep the boat unchanged.' };
    expect(parseAgentOperatorFeedbackV1(feedback)).toEqual(feedback);
    expect(parseAgentOperatorFeedbackV1({ ...feedback, consentAcknowledged: false })).toBeNull();
    expect(parseAgentOperatorFeedbackV1({ ...feedback, consentAcknowledged: 'true' })).toBeNull();
    expect(parseAgentOperatorFeedbackV1({ text: feedback.text })).toBeNull();
    expect(parseAgentOperatorFeedbackV1({ ...feedback, text: 'a'.repeat(MAX_AGENT_OPERATOR_FEEDBACK_CHARS + 1) })).toBeNull();
    expect(parseAgentOperatorFeedbackV1({ ...feedback, text: 'bidi \u202e attack' })).toBeNull();
    expect(parseAgentOperatorFeedbackV1({ ...feedback, text: '   ' })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, operatorFeedback: feedback })?.operatorFeedback).toEqual(feedback);
    expect(parseAgentTurnRequestV1({ ...request, operatorFeedback: { ...feedback, consentAcknowledged: false } })).toBeNull();
    expect(parseAgentTurnRequestV1({ ...request, operatorFeedback: { text: feedback.text } })).toBeNull();
    expect(parseAgentTurnRequestV1(request)?.operatorFeedback).toBeUndefined();
  });
  it('accepts only canonical sanitized narration on a turn response', () => {
    const response = turnResponse();
    expect(parseAgentTurnResponseV1({ ...response, intent: 'Check contrast before finishing' })?.intent).toBe('Check contrast before finishing');
    expect(parseAgentTurnResponseV1({ ...response, intent: ' padded ' })).toBeNull();
    expect(parseAgentTurnResponseV1({ ...response, intent: 'bidi\u202etext' })).toBeNull();
    expect(parseAgentTurnResponseV1({ ...response, intent: '' })).toBeNull();
    expect(parseAgentTurnResponseV1({ ...response, expectation: '{"revisionDelta":0}' })?.expectation).toBe('{"revisionDelta":0}');
    expect(parseAgentTurnResponseV1({ ...response, expectation: 'not json' })).toBeNull();
    expect(parseAgentTurnResponseV1({ ...response, intent: 'local-doc-1' }, 'local-doc-1')).toBeNull();
    expect(parseAgentTurnResponseV1(response)?.intent).toBeUndefined();
  });
  it('pins every response-correlation digest domain byte for byte', async () => {
    const finish = { kind: 'finish', outcomeCode: 'completed' } as const;
    const review = { kind: 'local-region-review', reasonCode: 'human-choice-required' } as const;
    const narration = { expectation: '{"revisionDelta":0}', intent: 'Finish: the requested edit is verified' };
    const rect = { disposition: 'local-region-review-required' as const, rect: { height: 24, width: 32, x: 8, y: 8 }, version: 'agent-select-rect-v2' as const };
    // Narration-free, non-spatial responses keep the plain V1 proposal digest.
    expect((await fingerprintAgentResponseCorrelationV2(finish)).actionDigest).toBe('b6d2473d34318528667fd6c3ba8d63eb132244c657a5b6fd2f24a9ae89bc60c2');
    expect((await fingerprintAgentResponseCorrelationV2(finish, undefined, narration)).actionDigest).toBe('10e3eb382187ac0e0639436b931562f7d8a6ad55f557ba0fcbcf1409037b8378');
    expect((await fingerprintAgentResponseCorrelationV2(review, rect)).actionDigest).toBe('27177e8189adbc6317e89a87d3699535aa4a6353145aa6b66bed7a50809f798d');
    expect((await fingerprintAgentResponseCorrelationV2(review, rect, narration)).actionDigest).toBe('29c60168ef8177aad8c5acedc4d12b0bfa79c680213c7919c3893d943730bfe2');
    expect((await fingerprintAgentResponseCorrelationV2(finish, undefined, undefined, 'autopilot')).actionDigest)
      .not.toBe((await fingerprintAgentResponseCorrelationV2(finish)).actionDigest);
  });
  it('rejects narration keys inside executable tool-call arguments', () => {
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'select-all', intent: 'select everything' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.get_status', args: { expectation: '{"ok":true}' } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.apply_recipe', args: { steps: [{ action: 'denoise', type: 'apply-photo-action', intent: 'smuggled' }] } })).toBeNull();
  });
  it('never accepts a response that echoes the local document id', () => {
    const response = turnResponse();
    expect(parseAgentTurnResponseV1(response, 'local-doc-1')).not.toBeNull();
    expect(parseAgentTurnResponseV1({ ...response, model: 'local-doc-1' }, 'local-doc-1')).toBeNull();
    expect(parseAgentTurnResponseV1(response, 'a')).not.toBeNull();
    const nested = { ...response, proposal: { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'local-doc-1', visible: false } } };
    expect(parseAgentTurnResponseV1(nested, 'local-doc-1')).toBeNull();
  });
});

describe('agent run protocol — ADR 0013 plan proposals', () => {
  const readStep = { targetKind: 'none', tool: 'gimpshop.inspect_image' } as const;
  const effectStep = { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' } as const;
  const plan = (steps: unknown) => parseAgentProposalV1({ kind: 'plan-proposal', steps });

  it('accepts a bounded closed-enum plan and freezes it', () => {
    const parsed = plan([readStep, effectStep]);
    expect(parsed).toEqual({ kind: 'plan-proposal', steps: [readStep, effectStep] });
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen((parsed as { steps: readonly unknown[] }).steps)).toBe(true);
  });

  it('round-trips operation-named selection, mask, and effect plan steps', () => {
    const recipePlan = [
      { operation: 'color-range', targetKind: 'document', tool: 'gimpshop.manage_selection' },
      { operation: 'add-mask-from-selection', targetKind: 'active-layer', tool: 'gimpshop.manage_layer_mask' },
      { operation: 'vignette', targetKind: 'document', tool: 'gimpshop.manage_effect' },
    ] as const;
    const parsed = plan(recipePlan);
    expect(parsed).not.toBeNull();
    expect(parseAgentProposalV1(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it('refuses a too-short or too-long plan rather than truncating it', () => {
    expect(plan([])).toBeNull();
    expect(plan([readStep])).toBeNull();
    expect(plan([readStep, effectStep, readStep, effectStep])).not.toBeNull();
    expect(plan(Array.from({ length: 9 }, (_, index) => index % 2 === 0 ? readStep : effectStep))).toBeNull();
    expect(AGENT_PLAN_MIN_STEPS_V1).toBe(2);
    expect(AGENT_PLAN_MAX_STEPS_V1).toBe(8);
  });

  it('refuses an unknown tool, an unknown target, extra keys, and a non-array', () => {
    expect(plan([{ targetKind: 'none', tool: 'gimpshop.propose_plan' }, effectStep])).toBeNull();
    expect(plan([{ targetKind: 'layer-handle', tool: 'gimpshop.manage_effect' }, effectStep])).toBeNull();
    expect(plan([{ ...readStep, note: 'why' }, effectStep])).toBeNull();
    expect(plan('two steps')).toBeNull();
    expect(plan({ 0: readStep, 1: effectStep, length: 2 })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'plan-proposal', steps: [readStep, effectStep], cursor: 0 })).toBeNull();
    expect(plan([{ operation: 'gaussian-blur', targetKind: 'none', tool: 'gimpshop.inspect_image' }, effectStep])).not.toBeNull();
    expect(plan([{ operation: 7, targetKind: 'active-layer', tool: 'gimpshop.manage_effect' }, readStep])).toBeNull();
  });

  it('rejects hostile step shapes without invoking an accessor', () => {
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'tool', { enumerable: true, get: () => 'gimpshop.inspect_image' });
    accessor.targetKind = 'none';
    expect(plan([accessor, effectStep])).toBeNull();
    expect(plan([{ ...readStep, [Symbol('x')]: 1 }, effectStep])).toBeNull();
  });

  it('mints no budget for any plan, and keeps plan proposals outside the executable vocabulary', () => {
    const parsed = plan([readStep, effectStep])!;
    expect(proposalSideEffectV1(parsed)).toBe('none');
    expect(proposalConsumesMutationV1(parsed)).toBe(false);
    expect(proposalConsumesVisualBudgetV1(parsed)).toBe(false);
    // The plan function is declared to the provider without being a
    // browser-executable tool, so the provider-visible journal enum is unchanged.
    expect(AGENT_TOOL_NAMES).toHaveLength(19);
    expect([...AGENT_TOOL_NAMES] as readonly string[]).not.toContain('gimpshop.propose_plan');
  });

  it('rides the existing digest domains and distinguishes different plans', async () => {
    const first = plan([readStep, effectStep])!;
    const second = plan([effectStep, readStep])!;
    const firstDigest = (await fingerprintAgentProposalV1(first)).actionDigest;
    expect(firstDigest).toMatch(/^[a-f0-9]{64}$/);
    expect((await fingerprintAgentProposalV1(second)).actionDigest).not.toBe(firstDigest);
    // A narration-free response keeps the plain V1 proposal digest, exactly as
    // every pre-existing kind does (ADR 0009 invariant 5 is untouched).
    expect((await fingerprintAgentResponseCorrelationV2(first)).actionDigest).toBe(firstDigest);
    const finish = parseAgentProposalV1({ kind: 'finish', outcomeCode: 'completed' })!;
    expect((await fingerprintAgentResponseCorrelationV2(finish)).actionDigest)
      .toBe((await fingerprintAgentProposalV1(finish)).actionDigest);
  });

  it('carries a plan through the full response envelope', () => {
    const response = turnResponse({ proposal: { kind: 'plan-proposal', steps: [readStep, effectStep] } });
    expect(parseAgentTurnResponseV1(response)?.proposal.kind).toBe('plan-proposal');
    const malformed = turnResponse({ proposal: { kind: 'plan-proposal', steps: [readStep] } });
    expect(parseAgentTurnResponseV1(malformed)).toBeNull();
  });
});
