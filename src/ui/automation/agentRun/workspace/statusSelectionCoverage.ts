/**
 * ADR 0031 — harness-computed selection coverage for the observation summary.
 *
 * `agentObservation`'s provider summary discloses `selection.coverageBps` only
 * when the host status carries a valid basis-point integer; this is the host
 * computation. It samples the live `Selection` model on the same bounded grid
 * as the inspection primitive (pure, no GPU, no pixels) and reports coverage
 * of the whole document. The status object is never mutated — a copy with the
 * enriched selection record is returned, and any failure returns the original
 * status unchanged (the summary then simply omits the optional field).
 */
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { Document as EditorDocument } from '@/model/Document';
import { readAgentSelectionCoverageV1 } from '@/ui/canvas/agent/agentSelectionCoverageCompute';

export function withAgentSelectionCoverageV1(
  status: AutomationEditorStatus,
  document: EditorDocument | null,
): AutomationEditorStatus {
  const statusSelection = status.selection;
  if (!document || !statusSelection || statusSelection.bounds === null) return status;
  let coverage: ReturnType<typeof readAgentSelectionCoverageV1> = null;
  try {
    coverage = readAgentSelectionCoverageV1(document);
  } catch {
    return status;
  }
  if (!coverage) return status;
  if (coverage.coverageOfDocumentBp === 0) {
    if (!('coverageBps' in statusSelection)) return status;
    const { coverageBps: _ignoredCoverageBps, ...selectionWithoutCoverage } = statusSelection;
    return { ...status, selection: selectionWithoutCoverage };
  }
  return {
    ...status,
    selection: { ...statusSelection, coverageBps: coverage.coverageOfDocumentBp },
  };
}
