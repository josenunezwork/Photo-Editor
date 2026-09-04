import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Document } from '@/model/Document';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';

import {
  CIRCLE_IT_APPLY_COPY,
  CIRCLE_IT_BACK_TO_REVIEW_COPY,
  CIRCLE_IT_CANCEL_COPY,
  CIRCLE_IT_PREVIEW_UNAVAILABLE_COPY,
  CIRCLE_IT_TITLE_COPY,
  circleItPlanChipCopy,
  circleItPreviewAnnouncement,
  circleItPreviewBodyCopy,
} from './circleItReviewCopy';

/**
 * CR7 Cut 1 — the CR1-slot consumer.
 *
 * This component does exactly two things: it admits the **exact** preview, and
 * it renders the labelled controls that resolve it. It owns neither the slot
 * nor the peek strip — CR1 owns both, and CR7 registers an identity/summary
 * plus a caller-supplied primary label into them.
 *
 * "Exact" is not a word this component is allowed to use loosely, so admission
 * is two ordered steps against **one** lease:
 *
 *   1. CR1's `previewTransientDocument({kind:'show'})` returns a lease for the
 *      speculative Document — the duplicate, its mask metadata, and the effect.
 *   2. CR7's `previewTransientResources` then installs, under that same lease,
 *      the duplicate's raster and the exact approved mask bytes.
 *
 * Only `{code:'shown'}` followed by `{code:'installed'}` is an exact preview.
 * Either failing clears the other and shows nothing: a Document-only ghost
 * renders the adjustment over the *whole* duplicate, which is the opposite of
 * the region under review, and a CSS-blue polygon is not a preview of what an
 * adjustment does inside a region. Shipping either as "the exact preview"
 * would be the one lie this feature cannot afford.
 *
 * No gesture resolves anything here (AX33 §3.5). The only handlers are
 * `onClick` on labelled `type="button"` controls, plus Escape, which cancels
 * and never approves.
 */

export interface CircleItReviewStripPreviewV1 {
  /** The exact committed Document object CR1's fence compares against. */
  readonly sourceDocument: Document;
  /** The derived after-shape: original + masked duplicate + the effect. */
  readonly previewDocument: Document;
  /** The duplicate's raster and the approved mask bytes, in install order. */
  readonly resources: readonly TransientLayerResourceRequestV1[];
  /** Effect node ids whose caches must be dropped before the first render. */
  readonly affectedEffectNodeIds: readonly string[];
}

export interface CircleItReviewStripProps {
  /** A stable fingerprint of the plan; never a lease, never persisted. */
  readonly ownerToken: string;
  /** "Exposure", "Vibrance" — the operator's word for the adjustment. */
  readonly adjustmentLabel: string;
  readonly preview: CircleItReviewStripPreviewV1;
  /** Called only from the labelled primary press. */
  readonly onApply: () => void;
  /** Called from Cancel and from Escape. */
  readonly onCancel: () => void;
  /** CR1's fixed secondary control; CR7 renders it and does not name it. */
  readonly onBackToReview: () => void;
  /** Announced through CR1's one shared transient announcer. */
  readonly onAnnounce?: (sentence: string) => void;
}

type AdmissionState =
  | Readonly<{ code: 'idle' }>
  | Readonly<{ code: 'shown'; leaseToken: string }>
  | Readonly<{ code: 'unavailable' }>;

export function CircleItReviewStrip({
  ownerToken,
  adjustmentLabel,
  preview,
  onApply,
  onCancel,
  onBackToReview,
  onAnnounce,
}: CircleItReviewStripProps): React.JSX.Element {
  const actions = useCanvasActions();
  const { effectiveSheetMode, peekHost } = useAgentWorkspacePeek();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const [admission, setAdmission] = useState<AdmissionState>({ code: 'idle' });
  const leaseRef = useRef<string | null>(null);
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  /**
   * Ends both halves, in the reverse of the order they were admitted.
   *
   * Releasing the plane first is deliberate: the Canvas releases it anyway on
   * the lease's clear, and doing it here as well means a caller that clears
   * only one half never leaves GPU entries addressable behind a frame nobody
   * can see.
   */
  const release = useCallback((): void => {
    const leaseToken = leaseRef.current;
    leaseRef.current = null;
    if (!leaseToken) return;
    actionsRef.current?.previewTransientResources?.({ kind: 'release', ownerToken, leaseToken });
    actionsRef.current?.previewTransientDocument?.({ kind: 'clear', ownerToken, leaseToken });
  }, [ownerToken]);

  useEffect(() => {
    const canvas = actionsRef.current;
    const shown = canvas?.previewTransientDocument?.({
      kind: 'show',
      ownerToken,
      sourceDocument: preview.sourceDocument,
      previewDocument: preview.previewDocument,
      affectedEffectNodeIds: preview.affectedEffectNodeIds,
      presentation: {
        announceShown: circleItPreviewAnnouncement(adjustmentLabel),
        announceCleared: '',
        visualLabel: CIRCLE_IT_TITLE_COPY,
      },
    });
    if (shown?.code !== 'shown') {
      setAdmission({ code: 'unavailable' });
      return undefined;
    }
    const leaseToken = shown.leaseToken;
    const installed = canvas?.previewTransientResources?.({
      ownerToken,
      leaseToken,
      resources: preview.resources,
    });
    if (installed?.code !== 'installed') {
      // Half a preview is not a preview. Clear the lease we just took rather
      // than leaving a Document-only ghost on screen calling itself exact.
      canvas?.previewTransientDocument?.({ kind: 'clear', ownerToken, leaseToken });
      setAdmission({ code: 'unavailable' });
      return undefined;
    }
    leaseRef.current = leaseToken;
    setAdmission({ code: 'shown', leaseToken });
    announceRef.current?.(circleItPreviewAnnouncement(adjustmentLabel));
    return () => { release(); };
  }, [adjustmentLabel, ownerToken, preview, release]);

  const cancel = useCallback((): void => {
    release();
    onCancel();
  }, [onCancel, release]);

  /**
   * In effective phone peek the whole review column is `inert`, so a control
   * rendered inline there is reachable by nobody: not the pointer, not the tab
   * order, not assistive technology. The strip therefore renders into the
   * Shell's peek host — a sibling of that subtree, never a descendant — and
   * inline everywhere else. It is the same element either way, mounted once,
   * so there is exactly one Apply control in the document at any width.
   */
  const present = (element: React.JSX.Element): React.JSX.Element => (
    effectiveSheetMode === 'peek' && peekHost !== null ? createPortal(element, peekHost) : element
  );

  if (admission.code === 'unavailable') {
    return present(
      <div
        className="flex flex-col gap-2 rounded border border-border bg-panel p-3"
        data-testid="circle-it-review-strip"
        data-circle-it-preview="unavailable"
      >
        <p className="text-xs text-text-secondary">{CIRCLE_IT_PREVIEW_UNAVAILABLE_COPY}</p>
        <button
          type="button"
          className="min-h-[44px] rounded border border-border px-3 text-xs text-text-primary hover:bg-hover"
          onClick={cancel}
        >
          {CIRCLE_IT_CANCEL_COPY}
        </button>
      </div>,
    );
  }

  return present(
    <div
      className="flex flex-col gap-2 rounded border border-border bg-panel p-3"
      data-testid="circle-it-review-strip"
      data-circle-it-preview={admission.code === 'shown' ? 'exact' : 'idle'}
      // Escape cancels the transient preview and returns focus to the invoking
      // control. It can never approve: the primary is a press, always.
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        cancel();
      }}
    >
      <p className="text-xs font-medium text-text-primary" data-circle-it-summary="true">
        {circleItPlanChipCopy(adjustmentLabel)}
      </p>
      <p className="text-xs text-text-secondary">{circleItPreviewBodyCopy(adjustmentLabel)}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-[44px] rounded border border-action-border bg-action px-3 text-xs font-medium text-white hover:bg-action-hover"
          data-circle-it-action="apply"
          onClick={onApply}
        >
          {CIRCLE_IT_APPLY_COPY}
        </button>
        <button
          type="button"
          className="min-h-[44px] rounded border border-border px-3 text-xs text-text-primary hover:bg-hover"
          data-circle-it-action="back-to-review"
          onClick={onBackToReview}
        >
          {CIRCLE_IT_BACK_TO_REVIEW_COPY}
        </button>
        <button
          type="button"
          className="min-h-[44px] rounded border border-border px-3 text-xs text-text-primary hover:bg-hover"
          data-circle-it-action="cancel"
          onClick={cancel}
        >
          {CIRCLE_IT_CANCEL_COPY}
        </button>
      </div>
    </div>,
  );
}
