# ADR 0070: Keyless Instant Sessions With Restore-Backed Review Windows

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is not chosen by scanning this directory: 0070 is assigned to the cr4 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which fixes the mint order as ADR 0069 (cr3) → this record → the
nine existing-ADR amendments below → 0071 (cr5). The title is the schedule's identity for 0070
and the cr4 draft heads the same text identically.

The body below is the `### ADR draft` of `.codex/cr4-undo-is-the-consent.md` § 2, minted
verbatim; only headings, this Status section and the References are the orchestrator's. Two
changes of status, both directed rather than editorial: the draft's own status line read
"Proposed. Owner confirmation is required before implementation." — the record is minted
**Accepted (2026-09-03)** per north-star § 11 item 9, and the draft's `#### Amendments` heading
is retitled *Amendments to existing records*, because it lists what this record amends elsewhere
rather than later amendments to this record. Those nine amendments are appended, dated the same
day, to ADRs 0010, 0013, 0014, 0020, 0025, 0023, 0061, 0065 and 0066. Per the same item the
persisted-`ask` clause is minted **unconditional**: a stored `ask` on any of the five admissible
classes makes Instant unavailable for that plan and is never overridable by the Instant gesture.
CR4 drafts no AX27 § 1D.3 amendment; that one is consolidated and orchestrator-owned, and is
appended to `.codex/ax27-taste-ledger.md`.

## Context

The deterministic local planner has no provider egress, but it currently inherits preview-generation consent, per-mutation pauses, a 30-minute operation grant, a four-mutation run cap, and Keep-as-terminal semantics from provider-capable Agent Run. Native History makes each mutation reversible, but native undo is session-bound and autosave can persist an unseen edit before a reload. A keyless posture may remove repeated pauses only if it adds durable pre-edit recovery, keeps the decision narrowly scoped and counted, and makes exit and reversal continuously available.

## Decision

> **AMENDED by [ADR 0088](0088-one-agent-surface.md) decision 18 (2026-09-17, milestone M6).** The
> intake asks about tempo once, with a pace of three positions. On the keyless local seat the
> default position, *Don't stop*, is Instant: Make It saves the restore point first and applies the
> same bounded work; the explicit gesture is Make It, not a separate *Run Instantly* control, and the
> visible exit is the pace's *Review each edit* position, kept operable while a window is live.
> Clauses 1–4 and 7 are unchanged: the seat, the work, the durable admission, the child windows and
> the persisted-policy rule stand verbatim; only the control that reaches them is one.

1. **Narrow — exact eligible seat.** Instant exists only after an explicit operator gesture in a workspace whose locked run source is local-planner and whose browser-provider, hosted-proxy, and companion transports are absent. It never becomes a build default. Ask before each edit remains the default on every workspace open.
2. **Narrow — exact work.** Instant admits only non-destructive-effects, layer-properties, selection-algebra, layer-mask-authoring, and text-creation, the five plan-scoped classes already enumerated by ADR 0021, plus closed inspect reads needed by the accepted plan. It admits no export, file, browser, network, UI, treatment, spatial/destructive-region, generic command, script, or provider authority. Existing parsers, command allowlists, mutation checkpoints, commit witnesses, and document fences remain live.
3. **Count — durable admission.** Before the first unreviewed mutation, and before each later window, the client must atomically save exactly one editable Library version without evicting an existing version. Admission awaits proof of a changed write, then revalidates exact document object, id, revision, publication generation, and window epoch. Any refusal or drift applies zero unreviewed edits and falls back to Ask.

   > **CLARIFICATION (implementation, 2026-09-04; Canvas Reply cr4-restore, under [north-star](../../.codex/north-star-canvas-reply.md) § 11.25).** "Exactly one" is a ceiling on the run, not only on the admission. As landed by cr4-window an Instant run wrote **two** Library versions — this clause's awaited admission (`agentInstantRestoreCoordinator.ts`) and AX21's ordinary per-run-id trigger (`AgentRunRestorePoint.tsx`), measured stable at `versionsBefore + 2` — spending two of the five capacity slots per run and bringing this clause's own `version-slots-full` refusal twice as close. That is a defect against this decision, not a second safeguard: the AX21 trigger now RECOGNISES the version the admission already minted for the same run and the same tracked document, records it as that run's restore point, and mints nothing. The trigger is unchanged for every non-Instant run, which still saves its own single version. Proven in Chromium: exactly one new version after an Instant window (one edit and four), and exactly one after an ordinary consented run — `tests/e2e/instant-local.agent-run.browser.spec.ts`.
4. **Count — child windows.** One in-memory Instant session may contain sequential child runs. Every child has a fresh runId, journal, receipt, checkpoint epoch, restore point, and before-source comparison checkpoint. A child may hold at most four unresolved witnessed mutations; the existing maxMutations = 4 parser budget and all wire ceilings are unchanged. No counter reset inside one run is valid.
5. **Narrow — local consent.** The explicit Run Instantly gesture is consent for the exact keyless child window described above. Prepare and the consent checkbox may be omitted only inside that admitted branch. Provider-capable and Ask branches retain their current copy and preview-generation consent.
6. **Revoke — visible exit.** “Ask before each edit” remains visible while Instant is active. Activating it revokes future Instant authority immediately; an already executing atomic edit may finish, but no next edit dispatches. Stop, source or document change, policy Block, unreadable policy, restore/checkpoint failure, capacity exhaustion, foreign commit, execution drift, live rewind, unmount, and reload also revoke. No timer grants or preserves Instant.
7. **Narrow — persisted policy.** Persisted Block always wins. No durable setting, trust profile, graduation row, run history, Library version, or taste record carries Instant authority. **A persisted `ask` on any of the five admissible classes makes Instant unavailable for that plan; admission refuses with `persisted-ask-not-overridable`.** The Instant gesture never rewrites, shadows, suspends or creates a policy row, and there is no interpretation under which it narrows a stored `ask`.

   > **REVISION (review, 2026-09-03): The earlier clause said a persisted Ask "may be temporarily narrowed by the explicit Instant gesture only if the owner approves that interpretation". That is an ADR-0014-breaking bend that north-star § 5's ADR 0010 + 0013 + 0014 row does not renegotiate — the row loosens only the per-mutation pause and guarantees persisted policy never expands (north-star:154-155). ADR 0014 makes the prohibition structural, not stylistic: `ask` "always reaches an exact human review before it executes, even when an ADR 0010 session grant would otherwise have deferred it", and "there is no value, and no code path reading the policy, that can produce less", because the evaluator's return type `'no-policy-opinion' | 'policy-forces-review' | 'policy-blocked' | 'policy-unreadable-forces-review'` has no member meaning "defer" (docs/adr/0014-tighten-only-agent-policy.md:30-58). Implementing the bend would require widening `AgentOperationPolicyEvaluationV1`. A Decision clause conditioned on "only if the owner approves that interpretation" also decides nothing, which made the ADR unmintable as drafted. Per north-star § 11 item 9 the clause is now unconditional. The safe branch was already present as the refusal code `persisted-ask-not-overridable` in § 3.1; it is now the only branch. § 14 keeps the topic only as a request for a separate future ADR.**

8. **Count — settlement.** Explicit Keep records kept for the exact unresolved witnessed commands and settles the current child; in Instant it need not finish the parent session. The next unrelated same-document commit settles still-applied unresolved commands as kept and revokes Instant. Abandonment and timers record nothing.
9. **Narrow — observed undo.** Undone may be attributed only after native History undoes the exact marked agent Command. While native Redo can restore it, the outcome is pending and non-durable; Redo cancels it. A later divergent command that retires that redo branch may make it durable. Taste rows contain aggregate closed classes only and never authority, names, prompts, free text, or command ids.
10. **Narrow — live rewind proof.** Ordinary run rollback remains terminal-only. A distinct opaque Instant-live proof may rewind a selected contiguous suffix only while execution is quiescent, redo is empty, the exact document/window fence matches, every top History Command carries commit-witness provenance for that child, and a shared execution gate re-proves the plan. A successful rewind terminates Instant and preserves native Redo. Any foreign or hand command greys checkpoints beyond that boundary and refuses agent rewind; native History remains available.
11. **Revoke — gesture semantics.** Press-and-hold on the visible chip may compare; frame drag, hover, focus, arrow keys, and frame selection may preview or select a target. None executes Undo. Rewind requires the labelled “Rewind to This Point…” control and a second explicit confirmation, satisfying AX33 and ADR 0066.

## Amendments to existing records

**ADR 0010 — session operation allowlists.** Narrow its per-operation pause only for an admitted Instant child to the same five closed classes later established by ADR 0021. Count the exception to four unresolved mutations and one exact plan/child/document fence. Revoke it through decision 6. Do not modify or extend the ordinary 30-minute allowlist record.

**ADR 0013 — Agent Plan Mode.** Narrow the requirement to pause before each admissible local step only when the operator has explicitly chosen Instant for the accepted plan and durable admission has succeeded. Count authorization by exact child run, plan digest, action id, operation class, and remaining window slot. Revoke on any mismatch, refusal, foreign change, or exit; plan edits require a new admission.

**ADR 0014 — tighten-only agent policy.** Persisted Block remains a permanent tightening. **A persisted `ask` also remains absolute for Instant: it makes Instant unavailable for that plan and admission refuses with `persisted-ask-not-overridable`.** The Instant gesture creates no policy row, shadows none, and cannot survive the session; the evaluator's four-member return type is unchanged and gains no "defer" member. An unreadable policy fails closed. This amendment adds no loosening to ADR 0014 — it only records that a session posture cannot reach past a stored `ask`.

**ADR 0020 and ADR 0025 — mutation economics and authority budgets.** Keep maxMutations = 4 for every run. Permit a parent Instant session to start another fresh child only after settling the previous child and completing another durable restore/checkpoint admission. Count every child independently in its journal/receipt; wire and cost ceilings do not roll over. Revoke at the fifth unresolved mutation until a new child is admitted.

**ADR 0023 and ADR 0061 — standing and segment-scoped preview consent.** Narrow preview-generation consent on the no-egress local-planner seat to the explicit Run Instantly gesture plus the exact restore/document/plan proof. Count it to one child window and at most four mutations. Revoke it on any fresh visual-preview requirement, document/source/policy drift, or window boundary. Provider, hosted-proxy, BYO-key, companion, and Ask paths retain the checkbox and current sentence byte-for-byte.

**ADR 0065 and ADR 0066 — durable trust and consent doctrine.** Record that Instant is a non-durable, non-graduating posture. Its decision is narrowed, counted, and continuously revocable; no ambient gesture resolves reversal; and any disclosed loss of agent rewind caused by a hand edit is accepted by that hand edit while native History remains.

## Consequences

- Keyless work can continue across short, visible windows without pretending one protocol run has more authority than it does.
- Library capacity becomes a hard admission constraint. An operator with five versions uses Ask until they free a slot.
- A restore point provides durable recovery by reopening a version, while native History provides immediate undo/redo in the live tab; UI copy must not conflate them.
- Live agent rewind becomes stricter than terminal rewind, not a removal of its fence.
- The installed History label changes eager bytes. That is expected under the measured eager-byte rule: fences stay green, the boot shape guard and precache root set are unchanged, and the delta is reported under the 2 kB gzip threshold. Authority never justifies a byte-fence change.
- A stored `ask` on any admissible class simply removes Instant from that plan. Reaching past it would need a separate ADR widening the policy evaluator's return type, which this ADR does not do.

## Rejected alternatives

- Persist Instant or derive it from a trust profile: rejected because a durable record would carry authority.
- Let the Instant gesture temporarily narrow a persisted `ask`: rejected because ADR 0014 makes `ask` structurally irreducible — the policy evaluator has no member meaning "defer" — and north-star § 5 renegotiates only the per-mutation pause.
- Treat a null provider client as local: rejected because it does not prove source.
- Let the existing AX21 effect race dispatch: rejected because the durable precondition would be advisory.
- Call the raw version push after a precheck: rejected because it can evict after a race.
- Reset mutation accounting inside one run: rejected by the protocol parser and audit trail.
- Execute rewind on drag release or long press: rejected by AX33.
- Infer agent origin from a label or by calling agentRunHistoryCommandId during render: rejected because both can misclassify.
- Persist undone immediately on Undo: rejected because Redo can make that preference claim false.
- Reconstruct exact frames from 112 px History thumbnails: rejected because visual cache entries are presentation, not rollback proof.

## References

- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0013: Agent Run Plan Mode](0013-agent-plan-mode.md)
- [ADR 0014: Tighten-Only Agent Operation Policy](0014-tighten-only-agent-policy.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0021: Plan-Scoped Step Authority ("one rich goal")](0021-plan-scoped-step-authority.md)
- [ADR 0023: Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md)
- [ADR 0025: Cost Budgets Are Not Authority Budgets](0025-cost-budgets-are-not-authority-budgets.md)
- [ADR 0061: Segment-Scoped Preview Consent](0061-segment-scoped-preview-consent.md)
- [ADR 0065: Durable Trust Graduation](0065-durable-trust-graduation.md)
- [ADR 0066: The Centaur Turn — a Scoped Human Edit Window Inside a Live Run](0066-centaur-turn-human-step.md)
- `.codex/cr4-undo-is-the-consent.md` § 2 — the drafting lane; `.codex/north-star-canvas-reply.md` § 5, § 11.9 — the schedule and mint order
