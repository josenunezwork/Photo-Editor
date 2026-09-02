import type { AgentAssignmentRecordV1, AgentAssignmentLifecycleV1 } from '@/lib/automation/agent/delegation/agentAssignmentRecord';

export interface AssignmentsStripCard {
  readonly id: string;
  readonly title: string;
  readonly lifecycle: AgentAssignmentLifecycleV1;
  readonly segmentCount: number;
}

export interface AssignmentsStripProps {
  /** Parsed assignment records; only non-`closed` entries render as cards. */
  assignments: readonly AgentAssignmentRecordV1[];
  /** Draft the assignment's brief into the goal composer (owned by the caller). */
  onStartSegment: (assignmentId: string) => void;
}

const LIFECYCLE_LABELS: Readonly<Record<AgentAssignmentLifecycleV1, string>> = {
  draft: 'Draft',
  active: 'Active',
  parked: 'Parked',
  closed: 'Closed',
};

/** Non-closed assignments as cards, most recently updated first. */
export function assignmentsStripCards(assignments: readonly AgentAssignmentRecordV1[]): readonly AssignmentsStripCard[] {
  return assignments
    .filter((record) => record.lifecycle !== 'closed')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((record) => ({
      id: record.id,
      title: record.title,
      lifecycle: record.lifecycle,
      segmentCount: record.segments.length,
    }));
}

/**
 * The "Assignments" strip — the Project Hub face of the durable Assignment
 * record (ADR 0058), a sibling of `ContinueStrip`, not a fourth hub section.
 * One card per non-closed Assignment: title, lifecycle, and segment count.
 * Clicking a card asks the caller to draft the brief into the goal composer —
 * **it starts nothing**: no run begins and no authority of any kind moves.
 * Renders nothing when no open Assignment exists (an unavailable store simply
 * passes an empty list).
 *
 * NOTE (AX6, §3.5 branch 2): shipped unmounted. Mounting it in
 * `ProjectHub.tsx` requires the `agent-project` manual-chunk pin in
 * `vite.config.ts` (AX3's file) so its bytes land in `agent-project-lazy/`
 * instead of install precache; that pair of edits is a follow-up seam.
 */
export function AssignmentsStrip({ assignments, onStartSegment }: AssignmentsStripProps) {
  const cards = assignmentsStripCards(assignments);

  if (cards.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Assignments"
      className="animate-slide-up-fade border-b border-border bg-panel px-4 py-3"
      data-hub-assignments="true"
    >
      <div className="mb-2 text-[11px] font-medium uppercase tracking-normal text-muted">Assignments</div>
      <div className="flex flex-wrap gap-2">
        {cards.map((card) => (
          <button
            aria-label={`Continue assignment ${card.title}`}
            className="group focus-ring flex min-w-0 max-w-[220px] items-center gap-2 rounded border border-border bg-input px-3 py-2 text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover active:bg-active"
            data-hub-assignment-card={card.id}
            key={card.id}
            onClick={() => onStartSegment(card.id)}
            type="button"
          >
            <span className="truncate text-[12px] font-medium text-primary">{card.title}</span>
            <span className="shrink-0 text-[11px] text-muted">
              {LIFECYCLE_LABELS[card.lifecycle]}
              {card.segmentCount > 0 ? ` · ${card.segmentCount} run${card.segmentCount === 1 ? '' : 's'}` : ''}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
