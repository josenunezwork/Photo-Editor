/**
 * CR9 (`.codex/cr9-do-this-to-the-rest.md` § 3C) — the rehearsal derivation, and
 * why it is an adapter rather than a second implementation.
 *
 * A rehearsal tile has to answer one question honestly: what will this kept
 * look do to that photo? The only way to answer it without lying is to build
 * the same node stack the exact run will build. CR1 already owns that
 * derivation — `deriveAgentProposalPreviewDocumentV1` produces the exact
 * prospective `Document` the checked executor would publish — so this module
 * translates a minted rollout step into the request shape CR1 accepts and
 * folds the steps in order. It re-derives nothing.
 *
 * Two things make the translation safe rather than approximate:
 *
 * 1. The step grammar is already closed. The rollout compiler admits only
 *    whole-image, document-scoped `minted-effect-add` / `minted-adjustment-add`
 *    steps over a hand-checked pointwise op subset, so the shapes below are the
 *    only shapes that reach here.
 * 2. Refusal is per-RECIPE, not per-step. One step CR1 will not derive refuses
 *    the whole rehearsal, because a sheet showing three of a look's four edits
 *    would be a picture of something the run will never produce.
 *
 * It is pure: no store, no GL, no scheduling, no Blob, no timer. The host that
 * renders these documents lives beside it and owns every resource.
 */

import { splitOpVersionedParams } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import {
  deriveAgentProposalPreviewDocumentV1,
  type AgentProposalPreviewDocumentRejectionV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import type { ProjectLookMutationStepV1 } from '@/lib/automation/recipe/libraryVersionOutput';

/** The longest edge any rehearsal raster may have, on either side of the wipe. */
export const PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX = 192;

/** At most one canary plus 23 others are ever rehearsed. */
export const PROJECT_LOOK_REHEARSAL_MAX_TILES = 23;

export type ProjectLookRehearsalRefusalV1 =
  | 'no-steps'
  | 'unsupported-step'
  | AgentProposalPreviewDocumentRejectionV1;

export type ProjectLookRehearsalDerivationV1 =
  | Readonly<{ status: 'derived'; document: Document }>
  | Readonly<{ status: 'refused'; reason: ProjectLookRehearsalRefusalV1 }>;

/**
 * The bounded tile size for one source document, preserving aspect ratio.
 *
 * The cap is on the LONGEST edge, so a panorama is bounded by its width and a
 * portrait by its height; both stay under the per-tile memory the sheet
 * budgets for. A degenerate size clamps to one pixel rather than throwing:
 * a corrupt header is the host's refusal to make, not this function's.
 */
export function projectLookRehearsalTileSizeV1(
  width: number,
  height: number,
  maxEdge: number = PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX,
): Readonly<{ width: number; height: number }> {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 1;
  const longest = Math.max(safeWidth, safeHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}

/** A document-scoped add appends one adjustment layer holding the new node; it gets the recorded hidden settings. */
function withVersionedOnAddedNode(document: Document, op: string, versioned: Readonly<Record<string, unknown>>): Document {
  const added = document.layers.at(-1);
  const node = added?.effects.at(-1);
  if (!added || !node || node.type !== op) return document;
  const effects = [...added.effects.slice(0, -1), { ...node, params: { ...node.params, ...versioned } as typeof node.params }];
  return { ...document, layers: [...document.layers.slice(0, -1), { ...added, effects }] };
}

/**
 * Folds one rollout look over one source document.
 *
 * Each step is bound to the document it is applied to, so a fold that produced
 * a different document than CR1 expects refuses instead of drifting. The
 * derived documents share a revision because a derivation is one revision
 * short of committing: nothing here publishes, so nothing here advances.
 */
export function deriveProjectLookRehearsalDocumentV1(
  source: Document,
  steps: readonly ProjectLookMutationStepV1[],
): ProjectLookRehearsalDerivationV1 {
  if (steps.length === 0) return { status: 'refused', reason: 'no-steps' };
  let current = source;
  for (const step of steps) {
    if (step.scope !== 'document') return { status: 'refused', reason: 'unsupported-step' };
    const documentBinding = { documentId: current.id, revision: current.revision };
    // The provider grammar never admits an op's hidden versioned settings (edge-safe Sharpen); the recorded node
    // keeps them, so they are checked against the registry, held back here and put on the added node below.
    const { settings, versioned } = splitOpVersionedParams(step.op, step.params ?? {});
    const proposal = {
      action: 'add' as const,
      target: 'document' as const,
      op: step.op,
      ...(Object.keys(settings).length > 0 ? { params: settings } : {}),
      ...(step.opacityBps !== undefined ? { opacityBps: step.opacityBps } : {}),
    };
    const result = step.type === 'minted-effect-add'
      ? deriveAgentProposalPreviewDocumentV1(current, { family: 'manage-effect', documentBinding, proposal })
      : deriveAgentProposalPreviewDocumentV1(current, {
        family: 'add-adjustment',
        documentBinding,
        // The adjustment parser requires the key even when it is empty.
        proposal: { ...proposal, params: settings },
      });
    if (result.code !== 'derived') return { status: 'refused', reason: result.reason };
    current = Object.keys(versioned).length > 0 ? withVersionedOnAddedNode(result.document, step.op, versioned) : result.document;
  }
  return { status: 'derived', document: current };
}
