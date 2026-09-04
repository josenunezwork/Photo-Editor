/**
 * CR4 § 3.9 — the one dynamically installed bridge between the Agent Run
 * surface and the generic slots the eager shell exposes.
 *
 * The direction of the dependency is the whole point. `HistoryPanel` is
 * statically mounted through `PanelDock`, so it is installed on every visit,
 * including visits that never open Agent Run. It therefore learns nothing: it
 * publishes a nullable slot that takes a `Command` and may return two strings,
 * and this module — which lives on the Agent Run side of the lazy boundary and
 * loads only when that surface does — fills it in.
 *
 * Consequently every agent-shaped word, type and identifier stays on this side
 * of the line. The badge text and the accessible suffix below are DATA handed
 * across it; the eager panel appends what it is given and never writes an
 * agent word, parses a label, or reads an id.
 *
 * Zero authority. Installing a projection cannot approve, keep, undo, execute,
 * or unlock anything: the only power it holds is to add a marker to a row that
 * a commit witness already proved was agent-authored, and its default — the
 * state the application ships in until Agent Run is opened — is no surface at
 * all.
 */
import {
  readAgentRunHistoryCommandProvenanceV1,
  type AgentRunCommandProvenanceV1,
} from '@/automationRuntime/agentRunDocumentWitness';
import {
  installHistoryRowAnnotationSourceV1,
  type HistoryRowAnnotationV1,
} from '@/ui/panels/HistoryPanel';
import type { Command } from '@/state/history';

/** The visible marker on a proven agent row. */
export const AGENT_INSTANT_HISTORY_ROW_BADGE_V1 = 'Agent';

/**
 * What assistive technology is told, appended to the row's existing command
 * label rather than replacing it: the operator still needs to know *what* the
 * edit was, and only then who made it.
 */
export const AGENT_INSTANT_HISTORY_ROW_ACCESSIBLE_SUFFIX_V1 = 'Agent edit';

/**
 * The read-only projection.
 *
 * It calls the provenance READER, never `agentRunHistoryCommandId`: that mint
 * hands an `agent-history-<n>` spelling to any command it is shown, so calling
 * it here would christen every hand command History rendered and then label
 * it. Origin is only ever what was written at a proven commit boundary.
 */
export function agentInstantHistoryRowAnnotationV1(
  command: Command,
): HistoryRowAnnotationV1 | null {
  const provenance: AgentRunCommandProvenanceV1 | null =
    readAgentRunHistoryCommandProvenanceV1(command);
  if (!provenance) return null;
  return Object.freeze({
    badge: AGENT_INSTANT_HISTORY_ROW_BADGE_V1,
    accessibleSuffix: AGENT_INSTANT_HISTORY_ROW_ACCESSIBLE_SUFFIX_V1,
  });
}

/**
 * Installs the projection into the eager History slot and returns its
 * uninstall. Idempotent per caller: uninstalling twice, or after a newer owner
 * has installed, is a no-op rather than a blanking of someone else's surface.
 */
export function installAgentInstantHistorySurfaceV1(): () => void {
  return installHistoryRowAnnotationSourceV1(agentInstantHistoryRowAnnotationV1);
}
