import { useId, useRef, useState } from 'react';
import type { CreativeAssignmentDispatchResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentInputContextV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { eligibleTasteCoordinatesV1, tasteCoordinateValueV1, type TasteAxisV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { useCloseAskOptions } from '@/ui/automation/agentRun/creative/partner/askOptionsClose';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

export interface TasteComparisonBinding {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly viewRevision: number;
  readonly branchId: string;
  readonly graphDigest: string;
  readonly context: CreativeAssignmentInputContextV1;
}
interface PropertyChoice {
  readonly instanceId: string;
  readonly axis: TasteAxisV1;
  readonly value: number;
}
interface ShownChoices {
  readonly binding: TasteComparisonBinding;
  readonly properties: readonly PropertyChoice[];
}

/** A displayed choice never borrows a later session, branch or input context. */
export function tasteComparisonBindingMatchesView(binding: TasteComparisonBinding, view: CreativeAssignmentViewV1): boolean {
  const context = view.inputContext;
  return view.sessionId === binding.sessionId && view.assignmentId === binding.assignmentId
    && view.viewRevision === binding.viewRevision
    && view.currentDraft?.branchId === binding.branchId && view.currentDraft.graphDigest === binding.graphDigest
    && context !== null && context.sourceDigest === binding.context.sourceDigest
    && context.intentRevision === binding.context.intentRevision && context.workEpoch === binding.context.workEpoch
    && context.parentBranchId === binding.context.parentBranchId && context.decisionId === binding.context.decisionId;
}

function propertyLabel(axis: TasteAxisV1): string {
  return axis === 'exposure' ? copy.compareExposure : copy.compareWarmth;
}
function propertyValue(property: PropertyChoice): string {
  return property.axis === 'exposure' ? copy.currentExposure(property.value) : copy.currentWarmth(property.value);
}

function comparisonRefusal(reason: keyof typeof ASK_REFUSAL_COPY): string {
  return reason === 'proof-unavailable' ? copy.comparisonUnavailable : ASK_REFUSAL_COPY[reason];
}

/** Only scalar choices are retained; opening and dismissal never dispatch an activity. */
export function TasteComparisonLauncher({ view, onStart }: Readonly<{
  view: CreativeAssignmentViewV1;
  onStart: (binding: TasteComparisonBinding, instanceId: string) => CreativeAssignmentDispatchResultV1;
}>) {
  const ids = useId();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [state, setState] = useState<Readonly<{ choices: ShownChoices | null; failure: string | null }>>({ choices: null, failure: null });
  const closeOptions = useCloseAskOptions();
  const properties: readonly PropertyChoice[] = view.currentDraft
    ? eligibleTasteCoordinatesV1(view.currentDraft.graph).map(operation => ({
      instanceId: operation.instanceId, axis: operation.kind, value: tasteCoordinateValueV1(operation),
    })) : [];
  const binding: TasteComparisonBinding | null = view.currentDraft && view.inputContext ? {
    sessionId: view.sessionId, assignmentId: view.assignmentId, viewRevision: view.viewRevision, branchId: view.currentDraft.branchId,
    graphDigest: view.currentDraft.graphDigest, context: { ...view.inputContext },
  } : null;
  const availability = view.actions['start-taste'];
  const available = availability.enabled && binding !== null && properties.length > 0;
  const choices = state.choices;
  const stale = choices !== null && !tasteComparisonBindingMatchesView(choices.binding, view);
  const unavailable = availability.enabled ? copy.comparisonUnavailable : comparisonRefusal(availability.reason);
  const message = stale ? copy.staleChoice : state.failure ?? (!available ? unavailable : null);

  function close(owner: HTMLButtonElement | null) {
    if (owner && document.activeElement === owner) trigger.current?.focus({ preventScroll: true });
    setState({ choices: null, failure: null });
  }
  function start(shown: ShownChoices, property: PropertyChoice, owner: HTMLButtonElement) {
    if (!tasteComparisonBindingMatchesView(shown.binding, view)) {
      setState({ choices: shown, failure: copy.staleChoice }); return;
    }
    if (!available) { setState({ choices: shown, failure: unavailable }); return; }
    // Keep focus on the mounted trigger before synchronous dispatch can remove the choices.
    if (document.activeElement === owner) trigger.current?.focus({ preventScroll: true });
    try {
      const result = onStart(shown.binding, property.instanceId);
      setState({ choices: result.code === 'accepted' ? null : shown,
        failure: result.code === 'accepted' ? null : result.code === 'refused' ? comparisonRefusal(result.reason) : copy.startUnconfirmed });
      // The comparison is now the decision; a refusal stays here, in view, with More Options open.
      if (result.code === 'accepted') closeOptions();
    } catch { setState({ choices: shown, failure: copy.startUnconfirmed }); }
  }

  // UX10 A2: an unavailable comparison is not offered, and its explanation goes with it. Once a person has opened the
  // choices or a start was refused, the launcher stays so that outcome remains in view.
  if (!choices && !available && state.failure === null) return null;

  return <section className="grid min-w-0 gap-2" aria-label={copy.compare} onKeyDown={event => {
    if (!choices || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault(); event.stopPropagation();
    trigger.current?.focus({ preventScroll: true }); setState({ choices: null, failure: null });
  }}>
    <button ref={trigger} type="button" className={`${TASTE_BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
      aria-disabled={!choices && !available} aria-expanded={choices !== null || properties.length > 1 ? choices !== null : undefined}
      aria-controls={choices ? `${ids}-choices` : undefined}
      aria-describedby={message ? `${ids}-status` : properties.length === 1 ? `${ids}-value` : undefined}
      onClick={event => {
        if (choices) { close(event.currentTarget); return; }
        if (!available || !binding) return;
        const shown = { binding, properties };
        if (properties.length === 1) start(shown, properties[0]!, event.currentTarget);
        else setState({ choices: shown, failure: null });
      }}>{choices ? copy.closeChooser : properties.length === 1 ? propertyLabel(properties[0]!.axis) : copy.compare}</button>
    {!choices && properties.length === 1 ? <p id={`${ids}-value`} className="text-[11px] leading-4 text-secondary">{propertyValue(properties[0]!)}</p> : null}
    {choices ? <div id={`${ids}-choices`} className="grid min-w-0 gap-2 rounded border border-border p-2"
      role="group" aria-label={copy.chooseProperty}>
      <p className="text-[12px] leading-5 text-secondary">{copy.propertyMeaning}</p>
      {choices.properties.map(property => <div key={property.instanceId} className="grid min-w-0 gap-1">
        <button type="button" className={`${TASTE_BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
          aria-disabled={stale || !available} aria-describedby={`${ids}-${property.axis}-value${message ? ` ${ids}-status` : ''}`}
          onClick={event => { if (!stale && available) start(choices, property, event.currentTarget); }}>{propertyLabel(property.axis)}</button>
        <p id={`${ids}-${property.axis}-value`} className="text-[11px] leading-4 text-secondary">{propertyValue(property)}</p>
      </div>)}
    </div> : null}
    <p id={`${ids}-status`} role="status" className="text-[11px] leading-4 text-secondary">{message}</p>
  </section>;
}
