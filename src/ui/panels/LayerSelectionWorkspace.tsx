import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';

import { X } from 'lucide-react';

import type { Document } from '@/model/Document';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipIconButton } from '@/ui/primitives';
import {
  LAYER_SELECTION_WORKSPACE_COPY as COPY,
  layerSelectionCoveredBy,
  layerSelectionGroupScope,
  layerSelectionRemoveLabel,
} from './layerSelectionWorkspaceCopy';
import {
  layerSelectionContextIsCurrent,
  layerSelectionIntent,
  performLayerSelection,
  projectLayerSelection,
  type LayerSelectionRequest,
  type LayerSelectionWorkspaceContext,
} from './layerSelectionWorkspaceModel';

/** What Find's menu asks for; the list and what it says stay here. */
export interface LayerSelectionActions {
  readonly collect: (kind: 'select' | 'add') => void;
  readonly review: () => void;
}

interface Props {
  readonly context: LayerSelectionWorkspaceContext & { readonly document: Document };
  readonly matchingLayerIds: ReadonlySet<string>;
  readonly displayedLayerIds: ReadonlySet<string>;
  readonly filterActive: boolean;
  readonly filterKey: string;
  readonly setLayerSelection: (ids: readonly string[], activeId?: string) => void;
  readonly actionsRef: Ref<LayerSelectionActions>;
  /** Closing the list removes the button that had focus; the panel then puts the keyboard back on Find's menu. */
  readonly onReviewClosed: () => void;
}

interface SelectionWitness extends Omit<LayerSelectionWorkspaceContext, 'document'> {
  readonly document: WeakRef<Document>;
}

interface Outcome {
  readonly text: string;
  readonly confirmed: boolean;
  readonly sequence: number;
  readonly witness: SelectionWitness;
  readonly filterKey: string;
}

interface RemovalFocus {
  readonly source: HTMLButtonElement;
  readonly host: HTMLElement;
  readonly oldIds: readonly string[];
  readonly removedId: string;
  readonly filterKey: string;
  witness: SelectionWitness | null;
}

interface SelectionAttempt {
  phase: 'executing' | 'settled';
  focus: RemovalFocus | null;
}

function captureWitness(context: LayerSelectionWorkspaceContext): SelectionWitness | null {
  if (!context.document) return null;
  return {
    document: new WeakRef(context.document), documentReplacementEpoch: context.documentReplacementEpoch,
    activeLayerId: context.activeLayerId, selectedLayerIds: [...context.selectedLayerIds],
    activeEditTarget: context.activeEditTarget ? { ...context.activeEditTarget } : null,
  };
}

function witnessIsCurrent(witness: SelectionWitness, context: LayerSelectionWorkspaceContext): boolean {
  return layerSelectionContextIsCurrent({ ...witness, document: witness.document.deref() ?? null }, context);
}

function focusVisible(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || element.getClientRects().length === 0) return false;
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
    const style = view.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

function restoreRemovalFocus(claim: RemovalFocus, context: LayerSelectionWorkspaceContext, filterKey: string): void {
  const dom = claim.source.ownerDocument;
  if (!claim.witness || !witnessIsCurrent(claim.witness, context)
    || !witnessIsCurrent(claim.witness, useEditorStore.getState()) || filterKey !== claim.filterKey
    || claim.source.isConnected || !claim.host.isConnected || dom !== globalThis.document
    || claim.host.ownerDocument !== dom || dom.visibilityState !== 'visible' || !dom.hasFocus()
    || !focusVisible(claim.host) || dom.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
    || (dom.activeElement !== null && dom.activeElement !== dom.body)) return;
  const removedIndex = claim.oldIds.indexOf(claim.removedId);
  const remaining = new Set(context.selectedLayerIds);
  const nextId = claim.oldIds.slice(removedIndex + 1).find((id) => remaining.has(id))
    ?? claim.oldIds.slice(0, removedIndex).reverse().find((id) => remaining.has(id));
  const target = [...claim.host.querySelectorAll<HTMLButtonElement>('[data-selection-remove-id]')]
    .find((button) => button.dataset.selectionRemoveId === nextId)
    ?? claim.host.querySelector<HTMLButtonElement>('[data-selection-close]');
  if (target && !target.disabled && target.ownerDocument === dom && focusVisible(target)) {
    target.focus();
  }
}

/** The selected-member list is independent of the layer treegrid and never navigates its rows. */
export function LayerSelectionWorkspace({
  context, matchingLayerIds, displayedLayerIds, filterActive, filterKey, setLayerSelection, actionsRef,
  onReviewClosed,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const focusRef = useRef<SelectionAttempt | null>(null);
  const hostRef = useRef<HTMLElement>(null);
  const projection = useMemo(() => expanded ? projectLayerSelection(
    context.document, context.selectedLayerIds, context.activeLayerId, displayedLayerIds, filterActive,
  ) : null, [expanded, context.document, context.selectedLayerIds, context.activeLayerId, displayedLayerIds, filterActive]);
  const outcomeCurrent = outcome && outcome.filterKey === filterKey && witnessIsCurrent(outcome.witness, context);

  useLayoutEffect(() => () => { focusRef.current = null; }, []);
  useLayoutEffect(() => {
    const attempt = focusRef.current;
    // Native dispatch can render synchronously; only its observed settlement may own focus.
    if (attempt?.phase !== 'executing') {
      focusRef.current = null;
      if (attempt?.focus) restoreRemovalFocus(attempt.focus, context, filterKey);
    }
  });
  useLayoutEffect(() => {
    if (outcome && !outcomeCurrent) setOutcome(null);
  }, [outcome, outcomeCurrent]);

  const retireFocus = () => {
    const attempt = focusRef.current;
    if (attempt?.phase === 'executing') attempt.focus = null;
    else focusRef.current = null;
  };

  /** `button` is the list's own Remove; a request from Find's menu has none, and that menu is still open when it asks. */
  const runSelection = (request: LayerSelectionRequest, button?: HTMLButtonElement) => {
    if (focusRef.current?.phase === 'executing') return;
    focusRef.current = null;
    const host = hostRef.current;
    if (!host) return;
    const dom = host.ownerDocument;
    if (button && (!button.isConnected || !focusVisible(host) || dom !== globalThis.document
      || dom.visibilityState !== 'visible' || dom.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR))) return;
    const claim: RemovalFocus | null = request.kind === 'remove' && button && dom.activeElement === button
      ? { source: button, host, oldIds: projection?.members.map((member) => member.id) ?? [], removedId: request.layerId,
        filterKey, witness: null }
      : null;
    const attempt: SelectionAttempt = { phase: 'executing', focus: claim };
    focusRef.current = attempt;
    const intent = request.kind !== 'remove' && !filterActive
      ? { refusal: COPY.noFilters }
      : layerSelectionIntent(context, matchingLayerIds, request);
    const settlement = performLayerSelection(context, intent, setLayerSelection);
    const witness = captureWitness(settlement.context);
    if (focusRef.current === attempt) {
      attempt.phase = 'settled';
      if (settlement.confirmed && witness && attempt.focus) attempt.focus.witness = witness;
      else focusRef.current = null;
    }
    if (witness && host.isConnected) {
      const { confirmed, text } = settlement;
      setOutcome((previous) => ({ confirmed, text, witness, filterKey, sequence: (previous?.sequence ?? 0) + 1 }));
    }
  };

  useImperativeHandle(actionsRef, () => ({
    collect: (kind) => runSelection({ kind }),
    review: () => {
      setExpanded(true);
      // The menu that asked is still closing; it leaves the keyboard where this puts it.
      requestAnimationFrame(() => hostRef.current?.querySelector<HTMLButtonElement>('[data-selection-close]')?.focus({ preventScroll: true }));
    },
  }));

  // The rows show a selection that worked, so it is only announced; a refusal is also written.
  const written = Boolean(outcomeCurrent && !outcome?.confirmed);
  return (
    <section aria-label={expanded ? COPY.list : undefined} className={expanded || written ? 'shrink-0 overflow-hidden rounded bg-control-fill' : 'sr-only'} data-layer-selection-workspace="true"
      onFocusCapture={retireFocus} onKeyDownCapture={retireFocus} onPointerDownCapture={retireFocus} ref={hostRef}>
      {expanded && projection ? (
        <div>
          <div className="flex items-center justify-between gap-2 pl-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.list}</h3>
            <TooltipIconButton className="btn btn-ghost" data-selection-close="true" label={COPY.closeList} onClick={() => {
              retireFocus();
              setExpanded(false);
              onReviewClosed();
            }} side="left" size="sm" tooltip={COPY.closeList}>
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
          </div>
          <p className="px-2 pt-1.5 text-[11px] leading-4 text-secondary">{COPY.targetScope}</p>
          {projection.hasSelectedGroup ? <p className="px-2 pt-1 text-[11px] leading-4 text-secondary">{COPY.groupScope}</p> : null}
          {!projection.scopeResolved ? <p className="mx-2 mt-1 rounded border border-warn-border bg-warn-surface p-1.5 text-[11px] text-primary">{COPY.unresolvedScope}</p> : null}
          <ul aria-label={COPY.list} className="max-h-40 overflow-y-auto overscroll-contain p-2">
            {projection.members.map((member) => (
              <li className="mb-1 flex items-start gap-1 rounded bg-control-fill py-1.5 pl-2 pr-1 last:mb-0" data-selection-member-id={member.id} key={member.id}>
                <div className="min-w-0 flex-1">
                  <div className="break-words text-[12px] font-medium text-primary">{member.name}</div>
                  <div className="break-words text-[11px] leading-4 text-secondary">{member.path}</div>
                  <div className="flex flex-wrap gap-x-2 text-[11px] text-secondary">
                    {member.active ? <span>{COPY.active}</span> : null}
                    {member.outsideFilters ? <span>{COPY.outside}</span> : null}
                    {member.group ? <span>{COPY.group}</span> : null}
                  </div>
                  {projection.scopeResolved && member.group ? <p className="text-[11px] leading-4 text-secondary">{layerSelectionGroupScope(member.descendantCount)}</p> : null}
                  {member.coveredBy ? <p className="break-words text-[11px] leading-4 text-secondary">{layerSelectionCoveredBy(member.coveredBy)}</p> : null}
                </div>
                {/* Not `disabled`: the last member's Remove stays a focusable button, so its tooltip reaches the keyboard. */}
                <TooltipIconButton aria-disabled={projection.members.length <= 1}
                  className="btn btn-ghost aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary"
                  data-selection-remove-id={member.id} label={layerSelectionRemoveLabel(member.name, member.path)}
                  onClick={(event) => runSelection({ kind: 'remove', layerId: member.id }, event.currentTarget)} side="left" size="sm"
                  tooltip={projection.members.length <= 1 ? COPY.lastMember : COPY.remove}>
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </TooltipIconButton>
              </li>
            ))}
          </ul>
          {projection.members.length === 0 ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.empty}</p> : null}
        </div>
      ) : null}
      <div aria-atomic="true" aria-live="polite" className={written ? 'border-t border-border px-2 py-1.5 text-[11px] leading-4 text-secondary' : 'sr-only'} data-selection-outcome="true">
        {outcomeCurrent && outcome ? outcome.text + (outcome.sequence % 2 === 1 ? '\u200B' : '') : ''}
      </div>
    </section>
  );
}
