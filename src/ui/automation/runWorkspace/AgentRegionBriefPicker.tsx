import {
  agentRegionBriefSlotPhraseV1,
  appendAgentRegionBriefPhraseV1,
  inspectAgentRegionBriefBindingV1,
} from '@/lib/automation/agent/agentRegionBriefBinding';
import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from '@/lib/automation/agent/agentGoalPreflight';
import {
  savedSelectionSummary,
  type SavedSelection,
} from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';

import { IntakeDisclosure } from './intakeDisclosure';

/**
 * AX14 — the region-brief picker: spatial delegation on ordinal slots.
 *
 * A person looking at a photograph knows *where* the work is, and the one
 * grounding mechanism the run policy accepts is a saved selection addressed
 * by a bare ordinal. This disclosure closes the gap between the two without
 * moving either: each row is one stored selection, labeled with the same
 * `Slot N · name — summary` three-part line the Select ▸ Load Selection
 * dialog already shows, and clicking it APPENDS the canonical sentence for
 * that slot to the goal — `agentRegionBriefSlotPhraseV1`, the exact phrasing
 * the policy suite pins as accepted. The person's own words survive verbatim.
 *
 * What deliberately does not happen here:
 *
 * - **No stored name ever reaches the goal.** The entry's name renders in
 *   this component's DOM beside the ordinal and nowhere else; the only value
 *   written back through `onChange` is the appended canonical phrase.
 * - **No durable write.** Saving stays a human menu command (it is a
 *   local-storage write with no document revision, no History entry, and no
 *   rollback path), so the save control opens the same Select ▸ Save
 *   Selection dialog the menu opens — `openSavedSelectionDialog('save')` —
 *   and nothing else.
 * - **No new authority.** The agent's reach is unchanged: it can load a slot
 *   the person filled, exactly as before. This surface only helps the person
 *   write the ordinal and read what it currently points at.
 *
 * Like `SavedSelectionDialog`, this component owns its store access instead
 * of taking workspace props: the stored-selection list lives in the editor
 * store, the workspace does not carry it, and reading it here is what makes
 * the labels re-derive live when a delete renumbers the slots.
 */

const EMPTY_SAVED_SELECTIONS: readonly SavedSelection[] = Object.freeze([]);

export function AgentRegionBriefPicker({
  onChange,
  readOnly,
  value,
}: {
  /** The workspace's own goal handler, including its consent teardown. */
  readonly onChange: (next: string) => void;
  /** Mirrors the goal textarea's locked-run state. */
  readonly readOnly: boolean;
  /** The current goal text; a row appends to it and never replaces it. */
  readonly value: string;
}) {
  const hasDocument = useEditorStore((state) => state.document !== null);
  // Stable-reference selector with a module-level frozen empty array — a
  // selector that called `savedSelectionsForDocument` would return a fresh
  // array per render and loop the subscription.
  const savedSelections = useEditorStore(
    (state) =>
      state.savedSelections[state.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS,
  );
  // Idempotence by check, not by string search: a slot the policy already
  // accepts under this goal has nothing to gain from a second append.
  const binding = inspectAgentRegionBriefBindingV1(value);
  const rows = savedSelections.flatMap((entry, index) => {
    const slot = index + 1;
    const phrase = agentRegionBriefSlotPhraseV1(slot);
    const appended = appendAgentRegionBriefPhraseV1(value, slot);
    if (phrase === null || appended === null) return [];
    return [
      {
        alreadyBound: binding.state === 'bound' && binding.slots.includes(slot),
        appended,
        crossesCap: appended.length > AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP,
        entry,
        phrase,
        slot,
      },
    ];
  });
  const someRowCrossesCap = rows.some((row) => row.crossesCap);
  const someRowAlreadyBound = rows.some((row) => row.alreadyBound);

  return (
    <IntakeDisclosure
      className="mt-2"
      id="agent-run-region-brief-disclosure"
      summaryLabel="Stored selections this goal can name"
      supporting={
        hasDocument
          ? `${rows.length.toString()} stored for this document · drafting only`
          : 'Open or create a document to point the goal at a stored selection'
      }
      testId="agent-run-region-brief"
      title="Point at a Stored Selection"
    >
      <div className="grid gap-2">
        <p className="text-[11px] leading-4 text-secondary">
          The agent can load a selection you saved and work inside it. Each row
          appends its slot’s exact sentence to the end of your goal; nothing
          you typed is changed. The stored name stays on this screen — only
          the slot number enters the goal.
        </p>
        {!hasDocument ? (
          <p className="rounded border border-border bg-input px-2 py-2 text-[11px] leading-4 text-secondary">
            Open or create a document to point the goal at a stored selection.
          </p>
        ) : rows.length === 0 ? (
          <p className="rounded border border-border bg-input px-2 py-2 text-[11px] leading-4 text-secondary">
            No selections are stored for this document yet. Make a selection,
            then save it below to give the goal a region it can name.
          </p>
        ) : (
          <ul className="grid gap-1">
            {rows.map((row) => (
              <li key={row.entry.id}>
                <button
                  className="focus-ring block min-h-11 w-full rounded border border-border bg-input px-2 py-2 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                  data-slot-already-bound={row.alreadyBound}
                  data-slot-crosses-cap={row.crossesCap}
                  data-testid={`agent-run-region-brief-slot-${row.slot.toString()}`}
                  disabled={readOnly || row.crossesCap || row.alreadyBound}
                  onClick={() => onChange(row.appended)}
                  type="button"
                >
                  <span className="block">
                    Slot {row.slot} · {row.entry.name} —{' '}
                    {savedSelectionSummary(row.entry)}
                  </span>
                  <span className="mt-1 block text-[11px] leading-4 text-secondary">
                    Appends “{row.phrase}”
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {someRowCrossesCap ? (
          <p className="text-[11px] leading-4 text-muted">
            Disabled rows would cross the {AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
            -character goal limit; shorten the goal to add them.
          </p>
        ) : null}
        {someRowAlreadyBound ? (
          <p className="text-[11px] leading-4 text-muted">
            Slots this goal already names are disabled.
          </p>
        ) : null}
        {/*
          The renumbering caveat is non-optional: slots are positions, and the
          empty-slot refusal cannot catch a slot occupied by a different entry
          than the person had in mind. The honest mitigation is the name
          rendered beside the number, re-read from the store on every render.
        */}
        <p
          className="text-[11px] leading-4 text-secondary"
          data-testid="agent-run-region-brief-caveat"
        >
          Slot numbers are positions. Deleting a stored selection renumbers the
          ones after it, so check the name beside the number before you run.
        </p>
        <button
          className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          data-testid="agent-run-region-brief-save"
          disabled={!hasDocument}
          onClick={() =>
            useEditorStore.getState().openSavedSelectionDialog('save')
          }
          type="button"
        >
          Save Current Selection…
        </button>
        <p className="text-[11px] leading-4 text-muted">
          Opens the same Select ▸ Save Selection dialog as the menu. Saving and
          deleting stored selections stay manual steps; the agent only loads a
          slot you filled.
        </p>
      </div>
    </IntakeDisclosure>
  );
}
