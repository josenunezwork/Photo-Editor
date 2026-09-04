/*
 * CR8 §3.5 / §2.1 constraint 2 — the out-of-run checked commit.
 *
 * THIS IS THE ONLY MODULE IN THE PRODUCT THAT COMMITS A DOCUMENT COMMAND
 * OUTSIDE A RUN, and it is the whole safety argument for Cut B. Every other
 * committing path in the tree belongs to a run, a plan, or a human menu
 * gesture. A Guard correction has none of those: it follows a hand edit, it is
 * compiled from a measurement, and the operator presses one labelled button.
 *
 * So it borrows the strictest primitive the repo has instead of inventing a
 * weaker one. `executeExactAgentDocumentCommand` takes the exact document the
 * preview was derived from, a pure synchronous `build`, and publishes at most
 * once under the automation execution lock — refusing unless its own
 * `isExactAgentCommitWitnessV1` proof holds. This module adds two fences of its
 * own on top: the node it publishes must fingerprint identically to the node
 * that was staged and shown, and the publication must bind to exactly one fresh
 * History command, which `captureAgentMutationCheckpoint` proves by identity.
 * The result is one History row carrying the shipped command's own label, one
 * mutation checkpoint, one commit witness, one ordinary native Undo.
 *
 * WHAT IT WILL NOT DO. It never calls a Zustand mutation, never calls the
 * editor's own auto-enhance action (that path captures its own histogram and
 * would publish a node the operator never saw), and never reaches
 * `executeAgentAddAdjustmentV1` — whose op allowlist excludes the map-shaped
 * `levels` and `channel-mixer` nodes this correction is made of. Once
 * publication may have occurred nothing is retried and nothing is
 * automatically undone: `commit-state-uncertain` is a terminal answer with no
 * retry prompt (§3.5).
 *
 * WHY EVERY AGENT-FAMILY EDGE IS A LITERAL DYNAMIC IMPORT. This module lives in
 * `editor-coach-lazy`. A static value import of the executor or the checkpoint
 * would bind an Agent-family graph into an editor-side first-use root, charging
 * the wrong fence and defeating the root's whole point. Types come through
 * `import type`, which `isolatedModules` guarantees emits nothing.
 *
 * IT NEVER TOUCHES THE CRITIC EVALUATOR. Staging and verification happen in the
 * controller; by the time anything reaches this file the decision is made and
 * the only question left is whether the exact staged node can be published.
 */
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { updateLayer, type Document } from '@/model/Document';
import type { AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import type { HistoryState } from '@/state/history';

import { fingerprintEditorGuardNodeV1 } from './editorGuardCorrectionV1';
import type { EditorGuardCorrectionV1 } from './editorGuardTypes';

type ExecutorModule = typeof import('@/lib/automation/agent/execution/agentExactStoreCommand');
type CheckpointModule = typeof import('@/lib/automation/agent/run/agentMutationCheckpoint');

export interface EditorGuardCommitLoadersV1 {
  readonly executor: () => Promise<ExecutorModule>;
  readonly checkpoint: () => Promise<CheckpointModule>;
}

/**
 * The one place either module is named. Memoised so a repeated press does not
 * refetch, and literal so the bundle gate's textual scan can see the shape.
 */
let executorPromise: Promise<ExecutorModule> | null = null;
let checkpointPromise: Promise<CheckpointModule> | null = null;

export const EDITOR_GUARD_COMMIT_LOADERS_V1: EditorGuardCommitLoadersV1 = Object.freeze({
  checkpoint: () => {
    checkpointPromise ??= import('@/lib/automation/agent/run/agentMutationCheckpoint');
    return checkpointPromise;
  },
  executor: () => {
    executorPromise ??= import('@/lib/automation/agent/execution/agentExactStoreCommand');
    return executorPromise;
  },
});

export type EditorGuardCommitCodeV1 =
  | 'committed'
  /** The document, layer, revision or command moved under the staged preview. */
  | 'stale-source'
  /** The node no longer fingerprints as the node that was shown. */
  | 'parameter-drift'
  /** The automation execution lock is held elsewhere. */
  | 'lock-unavailable'
  /** The executor refused before publishing anything. */
  | 'refused'
  /** Publication may have happened and could not be proven. Terminal. */
  | 'commit-state-uncertain'
  /** The `editor-coach` → agent-family dynamic import did not resolve. */
  | 'unavailable';

export type EditorGuardCommitResultV1 =
  | Readonly<{
      code: 'committed';
      checkpoint: AgentMutationCheckpoint;
      beforeDocument: Document;
      publishedDocument: Document;
      nodeId: string;
    }>
  | Readonly<{ code: Exclude<EditorGuardCommitCodeV1, 'committed'> }>;

export interface EditorGuardCommitStateV1 {
  readonly document: Document | null;
  readonly history: HistoryState;
}

export interface EditorGuardCommitInputV1 {
  readonly correction: EditorGuardCorrectionV1;
  /** The exact document object the staged preview was derived from. */
  readonly expectedDocument: Document;
  readonly layerId: string;
  /**
   * A 64-hex local action digest. The checkpoint refuses anything else, and
   * the shape is deliberately incapable of carrying a name, a path or a label.
   */
  readonly actionDigest: string;
  readonly assertActive?: () => boolean;
  /** Injected in tests only; production always uses the memoised literals. */
  readonly loaders?: EditorGuardCommitLoadersV1;
  /** Injected in tests only; production reads the live store. */
  readonly getState?: () => EditorGuardCommitStateV1;
}

function refuse(code: Exclude<EditorGuardCommitCodeV1, 'committed'>): EditorGuardCommitResultV1 {
  return Object.freeze({ code });
}

/**
 * Appends the exact staged node to the same active layer the shipped command
 * would target, and restores the SOURCE revision.
 *
 * `updateLayer` bumps the revision through `replaceLayers`, but the executor's
 * canonical-after predicate requires the planned model to carry the before
 * revision — the store owns the N → N+1 increment. Restoring it here is what
 * lets one object be both the auditioned preview and the published plan.
 */
function appendStagedNode(current: Document, input: EditorGuardCommitInputV1): Document | null {
  const layer = current.layers.find((candidate) => candidate.id === input.layerId);
  if (!layer || layer.type === 'group' || current.activeLayerId !== input.layerId) return null;
  const bumped = updateLayer(current, input.layerId, (target) => ({
    ...target,
    effects: [...target.effects, input.correction.node],
  }));
  if (bumped === current) return null;
  return { ...bumped, revision: current.revision };
}

/**
 * Commits one staged Guard correction, or refuses with a reason.
 *
 * The three fences, in the order they fire:
 *   1. the node still fingerprints as the node the operator saw;
 *   2. the executor publishes against the exact expected document, or not at
 *      all — its own witness proof gates the `committed` code;
 *   3. `captureAgentMutationCheckpoint` binds the published document to exactly
 *      one fresh History command by identity, inside `onExactPublication`.
 *
 * All three are load-bearing and none is a restatement of another: (1) catches
 * a correction recompiled from a moved histogram, (2) catches a document that
 * changed under the preview, (3) catches a publication that landed somewhere
 * other than one new labelled row.
 */
export async function commitEditorGuardCorrectionV1(
  input: EditorGuardCommitInputV1,
): Promise<EditorGuardCommitResultV1> {
  const loaders = input.loaders ?? EDITOR_GUARD_COMMIT_LOADERS_V1;
  const readState = input.getState ?? (() => useEditorStore.getState());

  if (fingerprintEditorGuardNodeV1(input.correction.node) !== input.correction.nodeFingerprint) {
    return refuse('parameter-drift');
  }
  if (input.assertActive?.() === false) return refuse('stale-source');

  let executor: ExecutorModule;
  let checkpointModule: CheckpointModule;
  try {
    [executor, checkpointModule] = await Promise.all([loaders.executor(), loaders.checkpoint()]);
  } catch {
    return refuse('unavailable');
  }

  const before = input.expectedDocument;
  let historyBefore: HistoryState;
  try {
    const state = readState();
    if (state.document !== before) return refuse('stale-source');
    historyBefore = state.history;
  } catch {
    return refuse('stale-source');
  }

  let capture: ReturnType<CheckpointModule['captureAgentMutationCheckpoint']> | null = null;
  const outcome = await executor.executeExactAgentDocumentCommand<{ readonly nodeId: string }>({
    assertActive: () => input.assertActive?.() !== false,
    build: (current) => {
      if (current !== before) return Object.freeze({ code: 'plan-rejected' as const, ok: false as const });
      const after = appendStagedNode(current, input);
      return after
        ? Object.freeze({ after, ok: true as const, receipt: { nodeId: input.correction.node.id } })
        : Object.freeze({ code: 'plan-rejected' as const, ok: false as const });
    },
    expectedDocument: before,
    // Read from the shipped command's own label, never retyped here.
    label: input.correction.source.commandLabel,
    onExactPublication: (publication) => {
      const state = readState();
      const published = state.document;
      // The editor's local weak map is the final tie between the exact
      // published object and the command that created it. A same-label command
      // substituted at the same revision cannot satisfy it.
      const expectedCommand = commandPublishedForDocument(published);
      const undoStack = state.history.undoStack;
      if (!published || !expectedCommand || undoStack[undoStack.length - 1] !== expectedCommand) return;
      capture = checkpointModule.captureAgentMutationCheckpoint({
        actionDigest: input.actionDigest,
        afterDocument: published,
        beforeDocument: publication.before,
        beforeHistory: historyBefore,
        expectedCommand,
        state,
      });
    },
  });

  if (outcome.code === 'commit-state-uncertain') return refuse('commit-state-uncertain');
  if (outcome.code === 'lock-unavailable') return refuse('lock-unavailable');
  if (outcome.code === 'document-changed') return refuse('stale-source');
  if (outcome.code !== 'committed') return refuse('refused');

  const captured = capture as ReturnType<CheckpointModule['captureAgentMutationCheckpoint']> | null;
  const published = readState().document;
  if (!captured || !captured.ok || !published) return refuse('commit-state-uncertain');

  return Object.freeze({
    beforeDocument: before,
    checkpoint: captured.checkpoint,
    code: 'committed' as const,
    nodeId: input.correction.node.id,
    publishedDocument: published,
  });
}

/** @internal Test-only: drops the memoised module promises. */
export function resetEditorGuardCommitLoadersV1(): void {
  executorPromise = null;
  checkpointPromise = null;
}
