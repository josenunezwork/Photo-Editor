# ADR 0072: Gesture-Bound Local Look Suggestions

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is not chosen by scanning this directory: 0072 is assigned to the cr6 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which fixes the mint order as ADR 0070 (cr4) → 0071 (cr5) → this
record → 0073 (cr7). The cr6 draft was numbered 0070 throughout its first revision, because every
planning lane asked for 0070; the renumbering is recorded in the spec's own review blockquote.

The body below is the `### ADR draft` of `.codex/cr6-marks-on-the-photo.md` § 2, minted verbatim;
only headings, this Status section and the References are the orchestrator's. One change of
status, directed rather than editorial: the draft's own line read "Proposed; the owner must
confirm the Look placement and the orchestrator must mint this ADR before implementation." Both
questions were answered in north-star § 11.17 under the owner's 2026-09-03 delegation — the door
is the blank idle keyless Agent Run intake, immediately after the existing primary action and
before Plan Mode, and this record is **accepted as drafted**, with one-press automatic treatment
choice rejected. Decision 10 already refuses that variant in the draft's own words.

## Context

GIMPshop Web already has local numeric inspection, histogram-derived Auto Levels / Auto Contrast /
Auto White Balance commands, revision-neutral canvas previews, exact command witnesses, mutation
checkpoints, a bounded post-commit heatmap, and human-only Pixel Provenance. It does not have one
authority contract joining them. Treating a diagnostic finding, visual pin, or harness verdict as
an Agent proposal would silently create selection, treatment-choice, review-timing, and
persistence ambiguities.

## Decision

1. **Narrow.** A control labelled “Look,” rendered only in the blank idle keyless intake, may start
   one browser-local diagnostic against one exact current Document object, ID, revision, active
   tab, history object, replacement epoch, active raster target, renderer bridge, and canvas
   generation. It has no provider seat and cannot be called by a provider, plan, recipe, job,
   persisted policy, automation command, or document-open lifecycle.
2. **Count.** One Look operation contains exactly nine row-major 3×3 rect reads capped at 3,640
   sampled RGBA pixels each, plus one whole-document expectation-baseline read capped at 32,768;
   the complete ten-read batch is capped at 65,528 pixels. It requests only clipping, white-balance,
   and contrast, runs sequentially, retries zero times automatically, and publishes at most three
   findings—at most one per closed action ID in {editor.image.auto-levels, editor.image.auto-contrast,
   editor.image.auto-white-balance}.
3. **No finding authority.** Every finding and hotspot carries executionAuthority: 'none'. Opening
   Look, loading, measuring, ranking, drawing, hover, focus, and the first phone tap are read or
   presentation acts. A mark never becomes a Selection, mask, crop, annotation, region brief,
   ordinal provider slot, proposal, plan step, recipe step, command argument, consent record, or
   durable record.
4. **One audition.** At most one finding may occupy CR1's transient-document preview slot. The
   audition is bound to the exact source and active target plus the finding ID, action ID,
   generated node ID, canonical parameter fingerprint, expectation fingerprint, and publication
   generation. Preview creates no document revision, history command, checkpoint, run mutation,
   autosave input, or observation.
5. **Separate human command.** Desktop click or Enter/Space after focus/hover audition, or a second
   phone tap on the same still-current finding, may request exactly one reviewed-local command. The
   executor revalidates every binding under the automation execution lock, recaptures the
   active-layer histogram, requires its canonical parameters to equal the preview fingerprint,
   publishes the exact staged after-model as one native History command, proves the exact commit
   witness, and captures one mutation checkpoint. A first phone tap, swipe, drag, pin focus,
   verdict, caption, timeout, or idle callback can never commit.
6. **Failure.** Drift or refusal before publication changes nothing. A publication whose
   witness/checkpoint cannot be proven is commit-state-uncertain: it is never retried or
   automatically undone, and the user is told to review the current document. Missing post-edit
   measurement makes the Look check unavailable; it never fabricates a pass.
7. **Expectation boundary.** A Look finding may author one whole-image AgentOutcomeExpectationV1
   solely for a surface labelled “Look check.” It is never presented as model prediction, never
   becomes repairTargetKey, never discharges the inspect→act→verify fence, and never controls Keep,
   Undo, revert, retry, or another mutation. ADR 0067 decision 3 remains unchanged.
8. **Post-edit marks.** On the keyless seat only (runSource === 'local-planner'), one exact
   witnessed mutation may publish at most three local hotspots bound to its action ID, revisions,
   checkpoint digest, and publication generation. A hotspot can focus its caption or open the
   existing human-only Pixel Provenance inspector. It cannot alter the document or run. Companion,
   hosted-proxy and BYO-key seats keep their current post-commit surface; provider multipart roles,
   declaration order, saved-selection ordinals, and request bytes remain unchanged on every seat.
9. **Revoke.** The diagnostic, audition, findings, hotspots, and provenance sidecar are revoked on
   Escape/dismissal, workspace close/unmount, Stop, retry, rollback, Keep/Undo completion,
   document/history/active-layer change, active tab or replacement-epoch change, Hub/Creative
   Studio/Zen entry, busy/transition/isolation/quarantine, renderer/context generation change,
   window hidden/blur while auditioning, or any later unrelated commit. A stale cleanup is
   owner-token scoped and cannot clear a newer presentation.
10. **No ambient variant.** On-open inspection, automatic correction choice, one-press “Look and
    Apply,” cross-tab scanning, pin drag/re-measure, and automatic segmentation are refused by this
    ADR. Any one of them needs a separately reviewed amendment.

> **IMPLEMENTATION NOTE (Canvas Reply cr6b, 2026-09-04).** Decision 8 is now **implemented**. The
> note this replaces recorded that cr6 stopped before Cut B under the § 11.17 byte clause (the
> shared `agent-lazy` charge measured 2.13 kB against a 2.00 kB stop, of which the component pass
> alone was 1.29 kB); north-star § 11.27 accepted CR6b at that measured charge and lane `cr6b`
> built it. As shipped: `agentCheckpointDiffHotspots.ts` reduces the checkpoint diff's own two
> sample buffers to at most three connected components — no second render and no second readback —
> and `AgentRunWorkspace` publishes them as marks through the landed agent-agnostic marks layer
> when, and only when, the LIVE run's recorded source is `local-planner`. Activating a pin opens
> the existing human-only Pixel Provenance inspector with a display-only agent-step marker matched
> on exact layer/node identity and the revision the publication produced; any drift omits the
> marker. Every other decision here remains live.
>
> Two clauses of decision 8 read differently against the shipped code, and the difference is
> recorded rather than glossed. A hotspot's caption is its pin's accessible name, so its
> activation **opens the reading** rather than focusing a separate caption row — on a phone in
> peek the review column that would hold such a row is `inert`, so "focus the caption" would leave
> the operator with nothing. And the `checkpointDigest` bound to a publication is the run's own
> `actionDigest` for that turn, which is the digest the mutation checkpoint is itself keyed to.

## Consequences

CR6 adds a human-operated local editor affordance, not a new Agent tool. Auto commands remain
reviewed-local. There is no provider parity row, consent deletion, restore-point waiver, durable
grant, or spatial authority. The contract is narrow (one exact document/target and three commands),
counted (nine reads, three findings, one audition, one explicit command, three hotspots), and
revocable (all non-document state has named teardown).

## Alternatives considered

- Inspect the photograph when a document opens: rejected because the gesture-only rule and the
  document-open bundle contract both forbid it, and because measurement the operator did not ask
  for is measurement they cannot decline.
- Choose the correction automatically and apply it in one press: rejected by decision 10. It is a
  new treatment-selection authority with its own restore-point obligation, and it would need a
  separately reviewed amendment rather than a wider reading of this one.
- Reuse the shipped post-commit edit critic as a pre-edit classifier: rejected because that module
  deliberately measures whether an edit moved pixels, not whether a photograph needs one; its
  codes and 100/250 bp constants are delta thresholds. Look's grammar is absolute and lives beside
  it.
- Bind a composited cell finding to the active-layer auto command on any document: rejected
  because the composite and the active raster's histogram describe different populations the
  moment a second layer, a mask, a transform, a style, a blend or a live selection exists. V1
  admits only the envelope in which they are defensibly equivalent.
- Publish through `applyAutoLevels` / `applyAutoContrast` / `applyAutoWhiteBalance`: rejected
  because those commands publish their own history command with no exact witness and no mutation
  checkpoint. The staged model goes through the exact agent command path instead, and its
  equivalence with the shipped math is asserted by test rather than assumed.
- Promise that Auto Levels recovers clipped highlights: rejected because the shipped channel map
  stretches a histogram and clamps output. It cannot reconstruct detail that is already clipped,
  and any “recover” copy is a release blocker.
- Put the Look door on the canvas edge or in the Command Palette: rejected by north-star § 11.17.
  It changes the importer, the budget family and the accessibility mount, and would reclassify the
  root out of the Agent family into the nearly full non-Agent one.
- Let a mark become a Selection, a region brief or a saved-selection ordinal: rejected by decision
  3. A display mark carries no spatial authority, and local presentation ordinals never cross a
  wire.

## References

- [ADR 0004: Bounded local Agent Runs](0004-agent-runs.md)
- [ADR 0008: Graduated Agent Authority](0008-graduated-agent-authority.md)
- [ADR 0031: Model-Facing Outcome/Policy Feedback And Baseline Persistence](0031-model-facing-outcome-and-policy-feedback.md)
- [ADR 0034: Shipped-Preset Plan Steps For Qualitative Goals](0034-shipped-preset-plan-steps.md)
- [ADR 0066: The Centaur Turn — a Scoped Human Edit Window Inside a Live Run](0066-centaur-turn-human-step.md)
- [ADR 0067: Numeric Verification Evidence](0067-numeric-verification-evidence.md)
- [ADR 0068: Deliberate largeness: the seven biggest files earn their size](0068-deliberate-largeness.md)
- `.codex/cr6-marks-on-the-photo.md` § 2 — the drafting lane; `.codex/north-star-canvas-reply.md` § 5, § 11.9, § 11.17 — the schedule, the mint order and the four owner answers
