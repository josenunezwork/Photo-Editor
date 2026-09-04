/*
 * CR8 §3.4 — the editor-side Guard evidence cache.
 *
 * WHY A CLASS AND NOT A HISTORY INDEX. The obvious cache is "evidence per
 * history index", and it is wrong. History indices derive from the current
 * stack length: a new command clears redo, coalescing replaces the top command,
 * and trimming drops old commands, so index 1 can name three different edits in
 * one session. `historyVisuals.ts` already states the invariant this module is
 * built on — command identity survives undo/redo, index does not survive
 * branching — so every entry here is keyed by the exact `Command` OBJECT the
 * store pushed, and `entryIndexAtCapture` is retained only so a line can say
 * which row it is talking about.
 *
 * WHAT A "SESSION" IS. One opened document. Replacing the document, switching
 * tabs, or clearing history ends the session and discards every entry: an
 * entry's predecessor inspection describes pixels that no longer exist, and a
 * cache that outlived them would attach a true measurement to the wrong photo.
 * Reopening a document with the same id starts a NEW session, so ABA cannot
 * resurrect stale evidence.
 *
 * PURE. No storage, no timers, no store reads, no DOM. The controller owns
 * pointer idleness, readback and the dynamic evaluator import; this module owns
 * only what may be remembered and for how long.
 */
import type { AgentEditCriticReportV1 } from '@/lib/automation/agent/agentEditCritic';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { Command } from '@/state/history';

import type { EditorGuardEntryV1 } from './editorGuardTypes';

/**
 * A bound on retained entries. History itself is capped far higher, but the
 * Guard only ever speaks about the newest committed command, so retaining a
 * long tail buys nothing and holds inspection objects alive. The oldest
 * *recorded* entry is evicted first; eviction is not a correctness event —
 * an evicted command simply reads "not measured".
 */
export const EDITOR_GUARD_CACHE_MAX_ENTRIES_V1 = 32;

export interface EditorGuardRecordInputV1 {
  readonly command: Command;
  readonly entryIndexAtCapture: number;
  readonly documentRevision: number;
  readonly afterInspection: AgentImageInspectionV1;
  readonly checkpointDiff: AgentCheckpointDiffResultV1 | null;
  readonly report: AgentEditCriticReportV1;
  readonly generation: number;
  /**
   * Set when the store COALESCED this command over a previous one (a slider
   * drag publishing repeatedly under one History row). The replaced command's
   * predecessor evidence transfers to the replacement — it is still the exact
   * state before the whole gesture — and only the after evidence is replaced.
   */
  readonly replaces?: Command;
}

export class EditorGuardHistoryCacheV1 {
  readonly #maxEntries: number;
  readonly #entries = new Map<Command, EditorGuardEntryV1>();
  #sessionId: string | null = null;
  /** The exact committed state the NEXT command is compared against. */
  #baseline: AgentImageInspectionV1 | null = null;

  constructor(options?: Readonly<{ maxEntries?: number }>) {
    const requested = options?.maxEntries;
    this.#maxEntries = Number.isSafeInteger(requested) && (requested as number) > 0
      ? (requested as number)
      : EDITOR_GUARD_CACHE_MAX_ENTRIES_V1;
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }

  /** The retained predecessor for the next commit, or null while unseeded. */
  get baseline(): AgentImageInspectionV1 | null {
    return this.#baseline;
  }

  get size(): number {
    return this.#entries.size;
  }

  /**
   * Seeds (or re-seeds) the session with the exact current committed state.
   *
   * Re-seeding the SAME session id keeps the entries and only moves the
   * baseline — that is a legitimate re-read after an aborted capture. A
   * different session id is a different document and discards everything.
   */
  beginSession(documentSessionId: string, inspection: AgentImageInspectionV1): void {
    if (this.#sessionId !== documentSessionId) {
      this.#entries.clear();
      this.#sessionId = documentSessionId;
    }
    this.#baseline = inspection;
  }

  /** Document replace, tab/session switch, `clearHistory`, unmount. */
  clear(): void {
    this.#entries.clear();
    this.#sessionId = null;
    this.#baseline = null;
  }

  entryFor(command: Command): EditorGuardEntryV1 | null {
    return this.#entries.get(command) ?? null;
  }

  /**
   * Binds one committed command to the evidence pair around it.
   *
   * Refuses — returning null and leaving the cache untouched — when there is no
   * session, no retained predecessor, or the coalesce target is unknown. A
   * refusal means the line reads "not measured"; it never means an invented
   * baseline.
   */
  record(input: EditorGuardRecordInputV1): EditorGuardEntryV1 | null {
    const sessionId = this.#sessionId;
    if (sessionId === null) return null;

    const replaced = input.replaces === undefined ? null : this.#entries.get(input.replaces) ?? null;
    if (input.replaces !== undefined && !replaced) return null;

    // A coalesced command inherits the predecessor of the gesture it continues.
    // Anything else compares against the retained committed baseline.
    const predecessorInspection = replaced ? replaced.predecessorInspection : this.#baseline;
    if (!predecessorInspection) return null;

    if (replaced) this.#entries.delete(input.replaces as Command);

    const entry: EditorGuardEntryV1 = Object.freeze({
      afterInspection: input.afterInspection,
      checkpointDiff: input.checkpointDiff,
      command: input.command,
      documentRevision: input.documentRevision,
      documentSessionId: sessionId,
      entryIndexAtCapture: input.entryIndexAtCapture,
      generation: input.generation,
      predecessorInspection,
      report: input.report,
    });
    this.#entries.delete(input.command);
    this.#entries.set(input.command, entry);
    this.#baseline = input.afterInspection;
    this.#evict();
    return entry;
  }

  /**
   * Purges every entry whose command is no longer on the live timeline.
   *
   * This is the one call that handles branching and trimming together: a
   * divergent push drops the cleared redo commands, and a trim drops the oldest
   * ones. Passing the live undo+redo commands is enough — the caller never has
   * to work out WHICH of the two happened.
   */
  retain(commands: Iterable<Command>): void {
    const live = commands instanceof Set ? commands : new Set(commands);
    for (const command of [...this.#entries.keys()]) {
      if (!live.has(command)) this.#entries.delete(command);
    }
  }

  #evict(): void {
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done) return;
      this.#entries.delete(oldest.value);
    }
  }
}
