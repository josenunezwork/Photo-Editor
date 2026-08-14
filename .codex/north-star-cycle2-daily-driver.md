# North star, cycle 2: the Daily Driver (IMP48–53)

**Status (2026-08-13).** The defect wave is complete and verified. IMP48 is the next unstarted
lane; no IMP48–53 product implementation was present in Claude's handoff.

**Thesis.** Cycle 1 (IMP43–47) made the agent see. Cycle 2 makes the app the tool you reach for
every day: it saves like a real app, selects like 2026, retouches without ceremony, and the agent
surface sheds its word-weight. Strategy anchor (market scan, cited in the research record):
competitors credit-meter exactly the features that need servers; our client-side position is
"all of it, free, offline, with an auditable agent." The subject-segmentation model ALREADY SHIPS
(`src/assets/models/selfie_multiclass_256x256.tflite`, used only by Local Region Treatment) —
cycle 2 spends existing assets before buying new ones.

Research record: five reports (market scan, UX friction audit + two deep evidence children,
capability-gap recon) delivered 2026-08-13 in-session; the ranked lists below are their
synthesis. The defect-fix wave (quad/move undo fence, composite remainder, focus handoff,
workspace-close guard, plan copy, transfer disclosure) runs ahead of this program.

## Invariants (unchanged)
No backend; no canvas2d compositing; GEGL-style non-destructive adjustments; bundle gates
(precached ≤1080 — currently ~1078.7 — new weight goes to on-demand segments; the ~54 MB tflite
stays on-demand); ADR-before-authority; "a value the operator never typed can never execute";
exact-shape readers get optional-key admission + parity tests; one worktree per lane, no stash.

## Lanes

**IMP48 — It saves like an app (the structural bet). L. Branch `imp48-save-in-place`.**
Rebuild the document lifecycle on persisted file handles. Cmd+S writes back to the opened file on
Chromium (handles are ALREADY captured for Recents — see USER_GUIDE "reopen" flow); download flow
remains the cross-browser fallback and the export path. Scope: write-in-place with permission
re-prompt handling; truthful saved-state ("Saved to photo.gimpshop · on disk" vs "Downloaded —
the browser owns the copy"); dirty-dot + Close-Document dialog gains a real **Save and Close**
path (today it's Cancel-or-discard only — CloseDocumentDialog.tsx:14-55); recovery/autosave
re-anchored on the handle when one exists; Library copy stops implying durability it doesn't
have. ADR required (new persistence surface + permission model). Do NOT touch export encoders.

**IMP49 — Select Subject everywhere. M. Branch `imp49-select-subject`.**
`Select ▸ Subject` (+ Background, Sky — the model already yields all classes) producing ordinary
Float32 selections; from there every existing verb works (mask from selection, feather, boolean).
One-click "Remove Background" command = subject → mask on the active layer. Lazy on-demand
segment for the runtime (CanvasView must not eagerly reach src/lib/automation — IMP13 fence);
fix `commandAliases` "subject/cut out/select object" to route here; post-selection contextual
chips (market-scan task-bar seed): after any selection lands, offer Feather / Invert / Mask /
Treat-region as quiet inline actions. Agent: `manage_selection` gains a `subject` op ONLY if the
closed-vocab addition is small; else record as follow-up.

**IMP50 — Tone & color pro pass. M aggregate. Branch `imp50-tone-color`.**
(a) Curves editor: point delete (double-click/Backspace), numeric In/Out fields, arrow-key
nudge, focusable points, alpha channel (shader already supports it — ToneWidgets.tsx:87-190 is
the whole surface). (b) Gradient Map upgraded to consume the existing multi-stop `GradientStop[]`
ramp (new `ParamKind: 'gradient'` + 1D ramp texture; same change feeds gradient-overlay style).
(c) Mask verbs: Invert Mask, Mask→Selection, plus Select ▸ Luminosity (zone-ramp stack, not
point-threshold). (d) 3D LUT import (.cube → TEXTURE_3D op node; parser small, LUTs are user
data). Each is its own commit; each stays a non-destructive node.

**IMP51 — Retouch without ceremony. M. Branch `imp51-retouch`.**
(a) Spot Heal mode on the heal tool: auto-source (best-match ring search reusing patchMatch
machinery) — no alt-click; bounded working resolution as HealOptions already does. (b) Patch
tool: drag selection to source, Poisson-blend commit. (c) Red-eye removal command (S — detect
red-channel dominance in selection/click region, desaturate+darken). (d) Frequency Separation
guided command (macro over existing high-pass/gaussian/stamp — creates the two layers + group,
names them, sets blend modes). All destructive-with-history, allowed by contract.

**IMP52 — The agent sheds its weight. M–L. Branch `imp52-agent-diet`.**
Evidence-anchored (deep-audit report): (a) Consent diet: after a session's first full consent,
collapse the invariant boilerplate behind "Same terms as before — view" (the 29-word enumerated
parts sentence STAYS always-visible; semantics and per-generation consent untouched; e2e consent
specs updated to match). (b) First-run progressive disclosure: idle workspace shows Ask + goal +
starters + Prepare only; Watch/Decide regions, Run source, Settings, History, Ledger appear when
they first have content (the shipped `.cq-*` container idiom; region components already render
empty — gate them). (c) Plan card gains per-step "Agent predicts:" lines where an expectation
template exists (data already flows on approval — surface it pre-approval). (d) Keyless
qualitative goals: the local planner matches goal text against `agentPlanPresets` labels/terms so
"warm this up" plans KEYLESSLY through the same ADR 0021 channel (the preset table is
system-shipped values — same authority story as the provider path; ADR 0034 amendment note).
(e) bp leak fixes: `AGENT_OUTCOME_ASSERTION_COPY` never renders on the decision surface
(humanize or generic line), Measurement-details uses humanized metric names, StepExplanationCard
humanizes `operationClass`. (f) Repair journal rows humanized (tool label + plain outcome, raw
codes in a data-attr/disclosure). (g) Guided framing: rename nothing; add the one-line "watch
each step" vs "review at milestone" framing the Session Review Policy already implements —
copy-only.

**IMP53 — Record edits as a recipe. M–L. Branch `imp53-recipe-recorder`.**
"Save these steps as a recipe": map a History range (or since-open) onto the closed mint-only
step grammar (ADR 0030) — emit only already-admitted step forms; unmappable commands are listed
honestly by name (the IMP40 refusal pattern). Feeds the custom-recipe library and the batch lane.
Frequency separation (IMP51d) becomes its showcase preset. ADR amendment to 0030 (new trusted
mint source: operator-initiated history minting; same `minted-*` namespace, same ingestion
refusals).

**Docs/quick-wins slate (rides with lanes or as a tail lane):** USER_GUIDE.md Agent Run truth
pass (it still says "local development only"); remove/redirect the lying "straighten" alias;
menu-bar overflow affordance at narrow widths; label the narrow panel drawer with panel names;
"Export for Web…" → "Export As…"; mask-mode indicator below 1280px (chip near the canvas or in
Essentials status bar — the 1px thumbnail ring is the only signal today).

## Sequencing
Defect wave landed first. Next: IMP48 ∥ IMP49 ∥ IMP50 ∥ IMP51 in worktrees (disjoint
surfaces: file-io / selection+segmentation / panels+registry / tools). IMP52 after 49 (contextual
chips touch shared workspace surfaces) ∥ IMP53. Merge train smallest-risk-first, full gates,
PLAN/CHANGELOG closeout, push. Narrow-viewport program (real phone floor) is recorded as cycle-3
candidate — it wants its own research pass on touch grammar (Affinity model) rather than a lane
here.
