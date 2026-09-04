import { beforeEach, describe, expect, it, vi } from 'vitest';

import { verifyAgentMutationCheckpointTransition } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import type { Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { commitEditorGuardCorrectionV1, resetEditorGuardCommitLoadersV1 } from './editorGuardCommit';
import { compileEditorGuardCorrectionV1 } from './editorGuardCorrectionV1';

const DIGEST = 'a'.repeat(64);

const HISTOGRAM: HistogramData = {
  bins: 3,
  blue: new Uint32Array([1, 1, 2]),
  green: new Uint32Array([1, 2, 1]),
  luminance: new Uint32Array([1, 2, 1]),
  max: 2,
  red: new Uint32Array([2, 1, 1]),
  sampleCount: 4,
};

function resourceBridgeMock(): LayerResourceBridge {
  const noop = () => {};
  return new Proxy({} as LayerResourceBridge, {
    get: (_target, property) => {
      if (property === 'captureHistogram') return () => HISTOGRAM;
      if (property === 'getPerfStats' || property === 'runBenchmark' || property === 'captureCompositeSample') {
        return () => null;
      }
      return noop;
    },
  });
}

function installed(): { document: Document; layerId: string } {
  const document = useEditorStore.getState().document;
  if (!document || !document.activeLayerId) throw new Error('fixture document did not install');
  return { document, layerId: document.activeLayerId };
}

function staged(code: 'white-balance-drifted' | 'zone-contrast-collapsed' = 'white-balance-drifted') {
  return compileEditorGuardCorrectionV1(code, HISTOGRAM);
}

describe('editorGuardCommit — the one out-of-run checked commit', () => {
  beforeEach(() => {
    resetEditorGuardCommitLoadersV1();
    useEditorStore.setState({
      automationIsolationQuarantine: null,
      documentByteAdmissionWarning: null,
      historyMemoryWarning: null,
      resourceBridge: null,
    });
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().newDocument(64, 64, 'transparent');
    useEditorStore.getState().setResourceBridge(resourceBridgeMock());
  });

  it('publishes exactly one History row carrying the shipped command label', async () => {
    const { document, layerId } = installed();
    const correction = staged();
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST,
      correction,
      expectedDocument: document,
      layerId,
    });

    expect(result.code).toBe('committed');
    const state = useEditorStore.getState();
    expect(state.history.undoStack).toHaveLength(depthBefore + 1);
    expect(state.history.undoStack[state.history.undoStack.length - 1]?.label).toBe('Auto White Balance');
    expect(state.document?.revision).toBe(document.revision + 1);
    expect(state.history.redoStack).toHaveLength(0);
  });

  it('commits the exact node that was staged, byte for byte', async () => {
    const { document, layerId } = installed();
    const correction = staged();

    await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction, expectedDocument: document, layerId,
    });

    const layer = useEditorStore.getState().document?.layers.find((entry) => entry.id === layerId);
    const committed = layer?.effects.find((effect) => effect.id === correction.node.id);
    expect(committed).toBeDefined();
    expect(JSON.parse(JSON.stringify(committed?.params)) as unknown)
      .toEqual(JSON.parse(JSON.stringify(correction.node.params)) as unknown);
    expect(committed?.type).toBe(correction.node.type);
  });

  it('captures one active mutation checkpoint bound to that exact transition', async () => {
    const { document, layerId } = installed();
    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction: staged(), expectedDocument: document, layerId,
    });

    expect(result.code).toBe('committed');
    if (result.code !== 'committed') return;
    const state = useEditorStore.getState();
    expect(verifyAgentMutationCheckpointTransition(
      result.checkpoint, result.beforeDocument, result.publishedDocument, state.history,
    )).toBe(true);
    // A checkpoint is bound to ONE transition; it does not verify another.
    expect(verifyAgentMutationCheckpointTransition(
      result.checkpoint, result.publishedDocument, result.beforeDocument, state.history,
    )).toBe(false);
  });

  it('leaves exactly one ordinary native Undo behind', async () => {
    const { document, layerId } = installed();
    await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction: staged(), expectedDocument: document, layerId,
    });

    useEditorStore.getState().undo();
    const layer = useEditorStore.getState().document?.layers.find((entry) => entry.id === layerId);
    expect(layer?.effects).toHaveLength(0);
    expect(useEditorStore.getState().document?.revision).toBe(document.revision);
  });

  it('a second press on a consumed correction publishes no second mutation', async () => {
    const { document, layerId } = installed();
    const correction = staged();
    await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction, expectedDocument: document, layerId,
    });
    const afterFirst = useEditorStore.getState();

    // The staged document object is gone; the executor's expected-document
    // fence is what refuses, with no second History row.
    const second = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction, expectedDocument: document, layerId,
    });
    expect(second.code).toBe('stale-source');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterFirst.history.undoStack.length);
    expect(useEditorStore.getState().document).toBe(afterFirst.document);
  });

  it('refuses when the node no longer fingerprints as the node that was shown', async () => {
    const { document, layerId } = installed();
    const correction = staged();
    const drifted = { ...correction, nodeFingerprint: 'not-the-shown-parameters' };
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction: drifted, expectedDocument: document, layerId,
    });

    expect(result.code).toBe('parameter-drift');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depthBefore);
  });

  it('refuses a stale expected document without touching History', async () => {
    const { layerId } = installed();
    const stale = { ...installed().document, revision: 999 } as Document;
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction: staged(), expectedDocument: stale, layerId,
    });

    expect(result.code).toBe('stale-source');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depthBefore);
  });

  it('refuses when the target layer is no longer the active layer', async () => {
    const { document } = installed();
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST, correction: staged(), expectedDocument: document, layerId: 'not-the-active-layer',
    });

    expect(result.code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depthBefore);
  });

  it('refuses an inactive surface before it loads anything', async () => {
    const { document, layerId } = installed();
    const executor = vi.fn();
    const checkpoint = vi.fn();

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST,
      assertActive: () => false,
      correction: staged(),
      expectedDocument: document,
      layerId,
      loaders: { checkpoint, executor } as never,
    });

    expect(result.code).toBe('stale-source');
    expect(executor).not.toHaveBeenCalled();
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it('an unresolvable dynamic import is "unavailable", never a fallback commit', async () => {
    const { document, layerId } = installed();
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST,
      correction: staged(),
      expectedDocument: document,
      layerId,
      loaders: {
        checkpoint: () => Promise.reject(new Error('offline')),
        executor: () => Promise.reject(new Error('offline')),
      } as never,
    });

    expect(result.code).toBe('unavailable');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depthBefore);
  });

  it('rejects an action digest the checkpoint cannot accept, and reports uncertainty rather than success', async () => {
    const { document, layerId } = installed();

    const result = await commitEditorGuardCorrectionV1({
      actionDigest: 'not-a-64-hex-digest', correction: staged(), expectedDocument: document, layerId,
    });

    // The publication itself succeeded; the checkpoint did not. That is the
    // terminal uncertain state, never a retry prompt and never a silent pass.
    expect(result.code).toBe('commit-state-uncertain');
  });

  it('commits the Auto Contrast candidate under its own shipped label', async () => {
    const { document, layerId } = installed();
    const result = await commitEditorGuardCorrectionV1({
      actionDigest: DIGEST,
      correction: staged('zone-contrast-collapsed'),
      expectedDocument: document,
      layerId,
    });

    expect(result.code).toBe('committed');
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Auto Contrast');
  });

  it('names the executor and the checkpoint only through literal dynamic imports', async () => {
    const source = await import('node:fs').then((fs) => fs.readFileSync(
      new URL('./editorGuardCommit.ts', import.meta.url), 'utf8',
    ));
    // A static value import would bind an Agent-family graph into this
    // editor-side first-use root and charge the wrong fence.
    expect(source).not.toMatch(/^import\s+(?!type\s)[^;]*agentExactStoreCommand/m);
    expect(source).not.toMatch(/^import\s+(?!type\s)[^;]*agentMutationCheckpoint/m);
    expect(source).toMatch(/import\('@\/lib\/automation\/agent\/execution\/agentExactStoreCommand'\)/);
    expect(source).toMatch(/import\('@\/lib\/automation\/agent\/run\/agentMutationCheckpoint'\)/);
    // The commit module must never reach the critic evaluator (spec §3.1).
    expect(source).not.toMatch(/agentEditCritic/);
  });
});
