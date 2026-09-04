import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { HistogramData } from '@/model/Histogram';
import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { verifyAgentMutationCheckpointTransition } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import type { AgentLookFindingV1, AgentLookFixIdV1 } from '@/lib/automation/agent/agentLookFinding';
import {
  AGENT_LOOK_COMMAND_LABELS,
  agentLookBindingIsExactV1,
  commitAgentLookFixV1,
  stageAgentLookFixV1,
  type AgentLookExecutionPortsV1,
  type AgentLookSourceBindingV1,
} from './agentLookExecution';

/** A deterministic, non-degenerate histogram: a narrow band per channel. */
function histogram(offset = 0): HistogramData {
  const bins = 256;
  const luminance = new Uint32Array(bins);
  const red = new Uint32Array(bins);
  const green = new Uint32Array(bins);
  const blue = new Uint32Array(bins);
  for (let index = 40; index < 200; index += 1) {
    luminance[index] = 10 + ((index + offset) % 7);
    red[index] = 12 + ((index + offset) % 5);
    green[index] = 9 + ((index + offset) % 3);
    blue[index] = 7 + ((index + offset) % 11);
  }
  let sampleCount = 0;
  for (let index = 0; index < bins; index += 1) sampleCount += luminance[index] ?? 0;
  return { bins, luminance, red, green, blue, max: 32, sampleCount };
}

function bridge(capture: (layer: unknown) => HistogramData | null): LayerResourceBridge {
  const noop = () => null;
  return new Proxy(Object.create(null) as LayerResourceBridge, {
    get: (_target, property) => (property === 'captureHistogram' ? capture : noop),
  });
}

function installDocument(): Document {
  const layer = createRasterLayer({ name: 'Photo', width: 64, height: 48 });
  useEditorStore.getState().setDocument(createDocument({ name: 'Look', width: 64, height: 48, layers: [layer] }));
  const installed = useEditorStore.getState().document;
  if (!installed) throw new Error('fixture document did not install');
  return installed;
}

function bindingFor(document: Document): AgentLookSourceBindingV1 {
  return {
    activeTabId: 'tab-1',
    sourceDocument: document,
    sourceHistory: useEditorStore.getState().history,
    documentReplacementEpoch: 1,
    documentId: document.id,
    revision: document.revision,
    activeLayerId: document.activeLayerId ?? '',
    width: document.width,
    height: document.height,
    resourceBridge: Object.freeze({}),
    compositorGeneration: 1,
    operationGeneration: 1,
  };
}

function finding(actionId: AgentLookFixIdV1): AgentLookFindingV1 {
  return Object.freeze({
    version: 'agent-look-finding-v1',
    id: `agent-look-test-${actionId}`,
    ordinal: 1,
    cellIndex: 4,
    rect: Object.freeze({ x: 0, y: 0, width: 21, height: 16 }),
    anchor: Object.freeze({ x: 10, y: 8 }),
    code: actionId === 'editor.image.auto-white-balance' ? 'gray-world-cast-estimate' : 'highlight-clipping-present',
    actionId,
    observedBp: 400,
    thresholdBp: 100,
    severityRatioBp: 40_000,
    expectation: Object.freeze({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: Object.freeze([Object.freeze({ metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: Object.freeze([1, 6_000]) })]),
    }),
    executionAuthority: 'none',
  }) as AgentLookFindingV1;
}

function ports(overrides: Partial<AgentLookExecutionPortsV1> = {}): AgentLookExecutionPortsV1 {
  return {
    getState: () => useEditorStore.getState(),
    captureHistogram: () => histogram(),
    commandForDocument: commandPublishedForDocument,
    bindingIsLive: () => true,
    ...overrides,
  };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('staging is revision-neutral and refuses before any node exists', () => {
  it('produces one node, one retained id, and a source-revision after model', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 3);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(staged.staged.afterDocument.revision).toBe(document.revision);
    const layer = staged.staged.afterDocument.layers[0]!;
    expect(layer.effects).toHaveLength(1);
    expect(layer.effects[0]!.id).toBe(staged.staged.nodeId);
    expect(staged.staged.parameterFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(staged.staged.actionDigest).toMatch(/^[a-f0-9]{64}$/);
    // Staging touched nothing.
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses an unavailable or empty histogram exactly as the shipped command does', async () => {
    const document = installDocument();
    const unavailable = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports({ captureHistogram: () => null }), 1);
    expect(unavailable).toEqual({ ok: false, reason: 'histogram-unavailable' });
    const empty = await stageAgentLookFixV1(
      finding('editor.image.auto-levels'),
      bindingFor(document),
      ports({ captureHistogram: () => ({ ...histogram(), sampleCount: 0 }) }),
      1,
    );
    expect(empty).toEqual({ ok: false, reason: 'histogram-empty' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a stale source and an out-of-model generation change', async () => {
    const document = installDocument();
    const binding = bindingFor(document);
    const copied: Document = { ...document };
    const stale = await stageAgentLookFixV1(finding('editor.image.auto-levels'), { ...binding, sourceDocument: copied }, ports(), 1);
    expect(stale).toEqual({ ok: false, reason: 'stale-source' });
    const revoked = await stageAgentLookFixV1(finding('editor.image.auto-levels'), binding, ports({ bindingIsLive: () => false }), 1);
    expect(revoked).toEqual({ ok: false, reason: 'stale-source' });
  });
});

describe('the staged model equals what the shipped store command produces', () => {
  /**
   * §10 criterion 6. The adapter reproduces two non-exported editorStore
   * closures, so this is an assertion, not an assumption: the only admitted
   * difference is the generated node id.
   */
  const normalize = (document: Document) => ({
    ...document,
    revision: 0,
    layers: document.layers.map((layer) => ({
      ...layer,
      effects: layer.effects.map((effect) => ({ ...effect, id: 'node' })),
    })),
  });

  const cases: readonly [AgentLookFixIdV1, 'applyAutoLevels' | 'applyAutoContrast' | 'applyAutoWhiteBalance'][] = [
    ['editor.image.auto-levels', 'applyAutoLevels'],
    ['editor.image.auto-contrast', 'applyAutoContrast'],
    ['editor.image.auto-white-balance', 'applyAutoWhiteBalance'],
  ];

  for (const [actionId, command] of cases) {
    it(`matches ${command} from the same histogram`, async () => {
      const fixed = histogram();
      const document = installDocument();
      useEditorStore.getState().setResourceBridge(bridge(() => fixed));
      const staged = await stageAgentLookFixV1(finding(actionId), bindingFor(document), ports({ captureHistogram: () => fixed }), 1);
      expect(staged.ok).toBe(true);
      if (!staged.ok) return;

      // The SAME installed document, so the only remaining difference between
      // the two models can be the generated node id.
      useEditorStore.getState()[command]();
      const published = useEditorStore.getState().document!;
      expect(published).not.toBe(document);
      expect(published.revision).toBe(document.revision + 1);
      expect(normalize(staged.staged.afterDocument)).toEqual(normalize(published));
    });
  }
});

describe('commit is exact, once, and never retried', () => {
  it('publishes one command with one exact witness and one mutation checkpoint', async () => {
    const document = installDocument();
    const binding = bindingFor(document);
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), binding, ports(), 5);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    const result = await commitAgentLookFixV1(staged.staged, ports(), staged.staged.finding.expectation);
    expect(result.code).toBe('committed');
    if (result.code !== 'committed') return;
    const state = useEditorStore.getState();
    expect(state.document!.revision).toBe(document.revision + 1);
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.history.undoStack[0]!.label).toBe(AGENT_LOOK_COMMAND_LABELS['editor.image.auto-levels']);
    expect(state.document!.layers[0]!.effects.map((effect) => effect.id)).toEqual([staged.staged.nodeId]);
    expect(verifyAgentMutationCheckpointTransition(result.checkpoint, document, state.document!, state.history)).toBe(true);
  });

  it('copied source plus histogram drift refuses before publication', async () => {
    // The named case §11 arm B neutralises. BOTH guards are removed together
    // there, because either one alone still refuses this input and would make
    // the surviving guard an equivalent mutant.
    const document = installDocument();
    const binding = bindingFor(document);
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), binding, ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;

    const copied: Document = { ...document };
    const drifted = { ...staged.staged, binding: { ...binding, sourceDocument: copied } };
    const result = await commitAgentLookFixV1(drifted, ports({ captureHistogram: () => histogram(3) }), staged.staged.finding.expectation);
    expect(result.code).not.toBe('committed');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a parameter fingerprint that moved under the audition', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    const result = await commitAgentLookFixV1(staged.staged, ports({ captureHistogram: () => histogram(4) }), staged.staged.finding.expectation);
    expect(result).toEqual({ code: 'parameter-drift' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a revoked binding and an expectation that is not the audited one', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(await commitAgentLookFixV1(staged.staged, ports({ bindingIsLive: () => false }), staged.staged.finding.expectation))
      .toEqual({ code: 'stale-source' });
    const other = {
      ...staged.staged.finding.expectation,
      assertions: [{ metric: 'clipping-highlights' as const, comparator: 'decrease' as const, rangeBp: [1, 100] as readonly [number, number] }],
    };
    expect(await commitAgentLookFixV1(staged.staged, ports(), other)).toEqual({ code: 'parameter-drift' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses an unavailable histogram at activation without mutating', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(await commitAgentLookFixV1(staged.staged, ports({ captureHistogram: () => null }), staged.staged.finding.expectation))
      .toEqual({ code: 'histogram-unavailable' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('does not double-commit when the same activation is dispatched twice', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    const first = await commitAgentLookFixV1(staged.staged, ports(), staged.staged.finding.expectation);
    const second = await commitAgentLookFixV1(staged.staged, ports(), staged.staged.finding.expectation);
    expect(first.code).toBe('committed');
    // The staged binding names the pre-commit document object, which is no
    // longer live, so the second dispatch cannot reach the executor at all.
    expect(second).toEqual({ code: 'stale-source' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('reports commit-state-uncertain without retrying when the checkpoint cannot be proven', async () => {
    const document = installDocument();
    const staged = await stageAgentLookFixV1(finding('editor.image.auto-levels'), bindingFor(document), ports(), 1);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    const commandForDocument = vi.fn(() => null);
    const result = await commitAgentLookFixV1(staged.staged, ports({ commandForDocument }), staged.staged.finding.expectation);
    expect(result).toEqual({ code: 'commit-state-uncertain' });
    // Publication already happened. Nothing retried it and nothing undid it.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(commandForDocument).toHaveBeenCalledTimes(1);
  });
});

describe('the live-binding predicate', () => {
  it('refuses every identity axis independently', async () => {
    const document = installDocument();
    const binding = bindingFor(document);
    const base = ports();
    expect(agentLookBindingIsExactV1(binding, base)).toBe(true);
    expect(agentLookBindingIsExactV1({ ...binding, revision: binding.revision + 1 }, base)).toBe(false);
    expect(agentLookBindingIsExactV1({ ...binding, documentId: 'other' }, base)).toBe(false);
    expect(agentLookBindingIsExactV1({ ...binding, width: binding.width + 1 }, base)).toBe(false);
    expect(agentLookBindingIsExactV1({ ...binding, height: binding.height + 1 }, base)).toBe(false);
    expect(agentLookBindingIsExactV1({ ...binding, activeLayerId: 'other' }, base)).toBe(false);
    expect(agentLookBindingIsExactV1({ ...binding, sourceHistory: { ...binding.sourceHistory, undoStack: [] } }, base)).toBe(false);
    expect(agentLookBindingIsExactV1(binding, ports({ getState: () => ({ document: null, history: useEditorStore.getState().history }) }))).toBe(false);
  });
});
