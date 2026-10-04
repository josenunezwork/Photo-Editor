# Reviewed procedures

A reviewed procedure is a saved list of already-typed local editor operations that
you import as JSON, audit before it runs, bind to layers you pick yourself, and
then step through one edit at a time with an exact preview in front of you.

It is not a script. An imported procedure cannot name a file, path, URL,
credential, layer ID, or editor handle. It describes the intended operation; the
editor decides whether that operation is admissible, and you choose each layer
and review each committed edit.

Three formats exist — `agent-procedure-v1`, `agent-procedure-v2`, and
`agent-procedure-v3`. They are separate languages with separate parsers. The app
dispatches on the literal `version` string and never converts, upgrades, or
cross-binds them.

The authoritative design records are
[ADR 0005](../adr/0005-reviewed-agent-procedures.md) (V1),
[ADR 0006](../adr/0006-reviewed-procedure-v2-symbolic-authority.md) (V2), and
[ADR 0007](../adr/0007-adaptive-project-analysis-and-procedure-v3-foundation.md)
(V3 / Procedure M).

## Where reviewed procedures live

A reviewed procedure is the **Steps** rung of the one **Agent Run** intake. It has no workspace,
tab, or authority profile of its own: you open the steps **pause** from the intake, admit a
procedure there, and the run is minted under the `checked-local` proof rule ([ADR 0088](../adr/0088-one-agent-surface.md)).

**To reach Agent Run**, first open Ask with any of:

- The **Ask** button in the top bar (its accessible name is
  *Open Ask*).
- **Window ▸ Panels ▸ Ask…**
- The command palette (`Cmd+K` / `Ctrl+K`) — search for **Ask**; *agent run*
  still matches it. The command is `editor.window.agent-run`, in the **Window**
  group.

Then, in Ask, open **Advanced Details** and choose **End Ask & Open Agent Run** — the one door.

Agent Run has its own full-height workspace. Opening it does **not** switch you to
the Pro workspace, and closing it does not switch you back — Essentials stays
Essentials. (The separate **Automation** panel, with recipes and Jobs, genuinely
is Pro-only; its menu entries say "in Pro Workspace" before you pick them.)

**To reach the procedure surface** inside Agent Run, press **Steps** under the goal field. The
steps pause renders the import and admission surface described in this chapter in place, above
the intake; **Run Settings & Privacy** and the **Ledger** drawer's run history remain available
below. Everything from import to the runner's terminal proof happens inside the pause, and the
pause settles the run only on that proof — never on a button. **Close Steps** is the pause's one
host control.

Admitting a step list is what declares the rung. The intake then reports **Procedure M** under
**Automation Authority** ("Runs locally · up to 16 edits · review after every edit by default;
separately approved checked-local spans may include up to four edits"), and the Session Review
Policy's **Review At Milestones** becomes available only where that admitted procedure carries a
verified schedule; with no admitted procedure the dial explains why milestone review is
unavailable.

A saved skill reaches the same pause: **Review Saved Skill** on a settled run's card and **Load
for Fresh Reviewed Procedure** in the Skill Library each hand it an opaque, one-use locator.

### Only one automation can run at a time

Every run and every pause shares a single synchronous execution lease. While a run holds it the
steps pause cannot start a procedure, and while a procedure holds it the intake is locked until
the procedure finishes or is stopped. If you try to start a procedure while a run holds the lease
you get: **"Another reviewed automation run is active."**

## Availability

| Thing | Where it works |
| --- | --- |
| The Agent Run workspace, including the steps pause | Any build, including a hosted static build. It is lazily fetched when you open it. It can be compiled out with `GIMPSHOP_AGENT_RUNS=0`. |
| Provider/companion requests (Gemini) | Local `vite serve` only, and only with `GIMPSHOP_LOCAL_AI=1`. Reviewed procedures never use this path in any build. |
| Procedure execution | Requires the browser's Web Locks API in a secure context. Without it every run control is disabled and the workspace says: "Execution is unavailable until the editor enables local automation." |
| Persistence of a run | None. Procedure state is in-tab only and does not survive a reload. |
| Persistence of a procedure *source* | Optional, via the **Procedure Skill Library** (local IndexedDB), and only for V3 sources. |

Note that earlier revisions of `docs/CAPABILITY_MATRIX.md` (and the retired monolithic user guide)
described Reviewed Procedure as local-development only. That predates
[ADR 0024](../adr/0024-keyless-agent-run-ships.md), which ships the Agent Run UI
in production builds. Reviewed Procedures remain provider-free in every artifact; the companion,
hosted, and `agentic` BYO-key sources belong only to the task, marked-region and reviewed-run rungs; a step list never uses one. The authority boundaries those
documents describe are unchanged.

Every reviewed procedure surface states its own limits in the UI:

- V1: "Local-only import. No data is sent to Gemini and nothing is saved to
  Jobs."
- V2: "Local-only symbolic role binding. No data is sent to Gemini and nothing
  is saved to Jobs."
- V3: "Provider contacted: no. Jobs created: no. Authority and checkpoints remain
  only in this tab."

## The three formats at a glance

| | V1 | V2 | V3 (Procedure M) |
| --- | --- | --- | --- |
| `version` literal | `agent-procedure-v1` | `agent-procedure-v2` | `agent-procedure-v3` |
| How a step picks a layer | `"target": "active-layer"`, resolved freshly at execution | a symbolic **role** you bind by hand | a symbolic **role** you bind by hand, plus loop variables |
| Tools admitted | a closed 14-entry registry (status, image inspection, reviewed photo-action recipes, layer properties, adjustments, layer transform, canvas resize, portable look, text layer, effects, selection, layer stack, layer mask, raster transform) | three only: `gimpshop.get_status`, `gimpshop.inspect_image`, `gimpshop.set_layer_properties` | `gimpshop.inspect_image` for reads, `gimpshop.set_layer_properties` for calls |
| Control flow | none — a flat step list | none — a flat step list | `if` / `else`, one static `foreach` over a target set, typed postconditions |
| Structural parser limits | 32 steps, 16 mutations | 32 steps, 16 mutations, 16 roles | 64 instructions, 64 AST nodes, 32 primitives, 32 worst-case executions, 16 mutations, 16 inspections, 16 assertions, 16 roles, 16 target sets, control depth 4, one level of `foreach` |
| Mutations the workspace will actually admit | 4 | 4 | 4 by default; 16 only for a source that requests checked-local milestones and whose compiled calls qualify |
| Review cadence | after every mutation | after every mutation | after every mutation, unless you approve a Procedure M schedule (then up to four checked-local mutations per span) |
| Can be saved to the Skill Library | no | no | yes |

All three parsers share the same import ceilings: **262,144 canonical JSON
bytes**, **8,192 traversed nodes**, and **131,072 text units**. The file picker
enforces the same 262,144-byte limit before reading a file.

All three reject, before anything else happens: getters and setters, symbols,
non-plain prototypes, cycles and shared object references, control characters,
unknown fields, and any key that looks authority-bearing or identity-bearing
(anything resembling `layerId`, `documentId`, `runId`, `providerId`, `path`,
`url`, `token`, and similar).

## How do I run a reviewed procedure?

The shape is the same in all three formats: **import → audit → bind → preview →
run one step → review → continue**.

### 1. Import

In the steps pause, either:

- Paste JSON into the **Reviewed procedure JSON** field (its placeholder reads
  *Paste reviewed procedure JSON*) and choose **Review Imported Procedure**; or
- Choose **Choose Reviewed Procedure JSON File…** and pick a local `.json` file.

The file never leaves your machine — it is read with the browser's own file API
and admitted in the tab.

On success the raw text you pasted is discarded; only the parser-normalized,
frozen procedure remains. The status line tells you which format was admitted:

- V1: "Procedure admitted locally. It contains *N* of 4 allowed edits; provider
  contacted: no; retained only in this tab."
- V2: "Procedure admitted locally. Bind every symbolic layer role before
  preparing a preview."
- V3: "Procedure V3 admitted locally. Bind roles, acknowledge the review
  schedule, and prepare an exact preview before execution."

On failure you get "Procedure import was rejected: *code*." The codes are
`invalid-json`, `unsupported-version`, `invalid-procedure`,
`compilation-rejected`, `mutation-budget-exceeded`,
`checkpoint-capacity-exceeded`, `invalid-expected-digest`, `digest-unavailable`,
and `digest-mismatch`.

### 2. Read the audit

**V1** shows a line reading `<title> · <N>/4 edits · provider contacted: no ·
in-tab only`, followed by a numbered list. Each step shows its title, its tool,
whether it is a `read` or a `mutation`, whether its target is
`no-layer-target` or `rebound-at-execution`, and its canonical arguments as
JSON.

**V2** shows **Reviewed Steps**: "*N* local mutations in *M* reviewed steps", then
each step's title, tool, target role, and canonical arguments.

**V3** shows a summary line with the review policy and the source digest, for
example `Policy: after every mutation · source <digest>`, or, for a qualifying
milestone source, `Approval required for checked-local milestones · up to 4
mutations per review · checked: opacity, visibility`.

### 3. Bind roles (V2 and V3)

See [Role bindings](#role-bindings) below. V1 has no bindings — steps marked
`active-layer` resolve against the currently active layer at the moment they
execute.

### 4. Acknowledge (V1 and V2)

Tick **I acknowledge that mutations are local, review-gated, and undoable.** The
preview and run controls stay disabled until you do. In V1 the checkbox sits
directly under the audit; in V2 it does not appear at all until **Confirm Role
Bindings** has succeeded, so binding comes first. V3 does not use this checkbox;
its gate is the role binding plus the exact preview.

### 5. Prepare the exact local preview

- V1 and V2: **Prepare Local Preview**
- V3: **Prepare Exact Preview**

The preview is captured from the live renderer and fenced to the exact in-memory
document object, its revision, the epoch, the procedure digest, and (V2/V3) the
binding digest.

- V1 reports "Preparing an exact local preview. No data leaves this tab." while
  it captures, then "Exact local preview ready. You can run until the next
  review." Its image carries a caption with the exact pixel size, for example
  `Exact local preview · 1024 × 683`.
- V2 reports the same "Exact local preview ready…" line on success. Its image
  has no caption.
- V3 reports "Capturing and validating the exact local preview…", then "Exact
  local preview reviewed. Run can commit at most one native mutation." Its
  caption names the stage instead of the size — `Reviewed revision 42`, `Exact
  local result at revision 42`, `Exact local recovery result at revision 42`, or
  `Final local result`.

If you change the document after preparing a preview, the preview is invalidated
and you must prepare it again.

### 6. Run one step

The primary button is:

| State | Label |
| --- | --- |
| Nothing committed yet, review-after-every-mutation | **Run Until Next Review** |
| Nothing committed yet, approved Procedure M schedule (V3) | **Run Approved Milestone** |
| A checkpoint is retained, V1/V2 | **Keep Result & Continue Procedure** |
| A checkpoint is retained, V3 | **Keep Result & Continue** |
| V3, all work done, final review pending | **Accept Final Result** |

Running executes read-only steps freely, then commits **at most one** native
editor mutation (or, under an approved Procedure M schedule, up to four
checked-local mutations in one span) and stops.

A mutation is accepted only when both the executor and a fresh observation prove
that the exact same in-memory document advanced its revision by exactly one. A
failed, cancelled, malformed, or no-op operation cannot advance the procedure.

### 7. Review, then continue

After a committed mutation the workspace captures a *new* exact preview and
stops. V1 reports: "Edit applied locally. Review the exact preview before
continuing." A local receipt line appears, for example "Local receipt: step
committed at revision 42."

In V2 you must additionally tick **I reviewed this exact local checkpoint.**
before the continue button is enabled.

The retained checkpoint is evidence that the edit happened. It is **not**
permission to run the next one. Each further mutation needs its own fresh
preview and its own review.

Applied edits are ordinary editor commands. The V1 surface says so directly:
"Applied edits are native, local editor commands. Use Undo in GIMPshop Web to
revert them." Normal **Undo** and **Redo** work on them, and they appear in
History like any other edit.

### 8. Finish or stop

- **Stop Procedure** (V1/V2) or **Stop** (V3) ends the run cooperatively. An edit
  that already committed stays committed and stays undoable. V1 reports
  "Stopped. Any applied local edits remain undoable." V2 distinguishes the two
  cases: "Stopped after a proven local edit. The receipt remains available for
  review." or "Stopped. No local edit was proven; any earlier edits remain
  undoable."
- **Clear / Replace Procedure** (V1/V2) or **Clear Procedure** (V3) drops the
  procedure from the tab: "Procedure cleared from this tab. No procedure data
  was saved."
- V1 completion: "Procedure complete. All local steps finished."
- V3 completion requires you to press **Accept Final Result**; final human review
  is mandatory. On success: "Procedure complete. The final exact local preview is
  ready."

## Role bindings

A role is a *name in the procedure*, never a layer identifier. `{"key":
"artwork", "label": "Artwork", "accepts": ["raster"]}` says "somewhere in this
document there is a raster layer that plays the part of Artwork". Which one is
entirely your decision.

### Binding a V2 procedure

The binding block is a fieldset titled **Bind Layer Roles**, with the standing
note: "Choose each layer yourself. Layer names are shown only for review and are
never matched automatically."

Each role gets its own control labelled `Layer for “<role label>” role`, above
the explanation "Select one reviewed layer candidate. This selection is explicit
and is not inferred from the layer name." The dropdown starts on **Choose a
layer** and lists candidates in a fixed review format:

```
Portrait base — Raster; Root; candidate 1; Available
```

That is: layer name, layer type, a reviewer-readable path, the occurrence
number, and the candidate's state. The state is one of `Available`, `Locked`,
`Incompatible with this role`, or a specific unavailability reason. Only
`Available` candidates can be chosen — the rest are present so you can see them,
but disabled.

The values behind these entries are opaque tokens (`candidate-1`, `candidate-2`,
…). They are UI choices only; the map from a token to a real `Document` and
`Layer` stays in a module-private store and is never exposed to the procedure,
to a receipt, or to any export.

A running status line tells you where you are: "*N* of *M* roles bound. Confirm
Role Bindings." When something is wrong, the same "*N* of *M* roles bound."
prefix is followed by the problem instead of the invitation:

- "Choose a layer for every role before confirming."
- "Each role must use a different layer before confirming."
- "A selected layer is locked. Choose an unlocked layer before confirming."
- "A selected layer is unavailable. Choose another layer before confirming."
- "A selected layer is incompatible with its role. Choose a compatible layer before confirming."
- "A selected layer is no longer a reviewed candidate. Choose it again before confirming."

If no document is open: "Open or create a document before binding layer roles."
If the document has no candidate of the required type: "No compatible reviewed
layer candidates are available for this role."

Choose **Confirm Role Bindings** when every role is bound. The status becomes
"Role bindings confirmed." To change your mind, use **Change Role Bindings**;
after a document change the same button reads **Rebind Layer Roles**.

You cannot change bindings while a review checkpoint is live: "A live review
checkpoint must be completed or stopped before changing role bindings."

### Binding a V3 procedure

V3 uses a compact fieldset titled **Explicit Role Binding**: one select per role,
each labelled `Bind <role label>`, starting on **Choose a layer…** and listing
candidates as `<name> · <type>`. Locked candidates and candidates whose type the
role does not accept are disabled. Choose **Bind Roles** to confirm. On success:
"Roles bound to exact local layers. Prepare and review the exact preview."

### What invalidates a binding

A binding is a short-lived local capability, not saved configuration. It is
fenced by all of:

- the exact in-memory `Document` object — not merely its ID or revision;
- a document **epoch** that advances on every published object replacement,
  including an A → B → A undo/redo sequence that lands back on an identical-looking
  state;
- a private, monotonic capability generation;
- the expected revision;
- the continued presence, type, lock state, and object identity of every bound layer.

If any of those changes, the binding dies and you rebind by hand. The app never
re-matches a role by layer name, position, similarity, or your previous choice.
The messages you will see:

- "Bindings are stale because the document changed. Rebind Layer Roles before continuing."
- "The document changed while bindings were confirmed. Rebind Layer Roles."
- "Layer bindings could not be confirmed. Rebind Layer Roles and choose each layer again."
- "The document or its publication epoch changed. Bind roles again." (V3)

After a successful mutation a *successor* capability may be minted, but only for
the same document lineage, exactly one adjacent revision and epoch, and the next
generation — and only when the closed mutation operation privately proves it
committed a native command.

## Workspace policy: what the app will actually admit

The parsers describe what the *format* can express. The workspace applies its own,
stricter admission on top.

- **V1 and V2** are admitted at a maximum of **four mutations**, regardless of the
  16-mutation structural ceiling in the grammar. Over that, admission is rejected
  with `mutation-budget-exceeded`.
- **V3** is admitted at **four mutations** by default. A V3 source can request
  `"review": "human-approved-checked-local-milestones"`, which raises the
  admission envelope to **16 mutations** — but only if the compiler can prove
  that *every* compiled call is checked-local. A call qualifies only when it
  carries exactly one argument, and that argument is either `visible` (a boolean)
  or `opacityBps` (a safe integer from 0 to 10,000). Any `blendMode` argument, any
  multi-argument call, or any out-of-range value disqualifies the whole source and
  it falls back to four mutations with review after every edit.
- **V3 checkpoint capacity**: at most 16 receipts and 16 numeric environment
  entries across the whole procedure. A source that cannot be represented within
  that is rejected with `checkpoint-capacity-exceeded` at import, rather than
  offering a Run control that could only fail later.

The **Automation Authority** profile that governs this surface is **Procedure M**:
surface `reviewed-procedure-v3`, up to 16 mutations, a maximum milestone span of
4, and a `checked-local` proof rule. The profile is a description of policy, not
consent; selecting it grants nothing on its own.

### Procedure M schedules and milestones

When a qualifying milestone source is admitted, a second button appears:
**Approve Procedure M Schedule**. Once approved it reads **Procedure M Schedule
Approved**, and the primary action becomes **Run Approved Milestone**.

Approving a schedule is deliberately *not* execution authority. It permits you to
prepare an exact preview. The reviewed preview is what mints a one-use local
activation, bound to the compiled procedure, the role binding, the checkpoint,
the cursor, the document, the revision, the epoch, the generation, and that exact
preview. Running consumes the activation. A later milestone needs a fresh preview
and a fresh review.

If you press the primary action before approving: "Approve this exact Procedure M
schedule before preparing its activation preview."

The schedule survives ordinary milestone document, revision, and checkpoint
changes for the same compiled import, binding, and schedule. It does not survive a
different import, a different execution plan, a different binding, or a different
schedule.

Within an approved span the run still stops early for exact review at a milestone
boundary, after a trailing read, on a postcondition result, on document/History
drift, or on an uncertain settlement.

**History depth is a precondition.** Procedure M refuses to start a span it could
not fully revert: "Procedure M needs enough retained History depth for its
complete reviewed span. Inspect History, then prepare again."

## The V3 language

A V3 document has exactly six top-level fields: `version`, `title`, `policy`,
`roles`, `targetSets`, and `body`.

`policy.review` is `after-every-mutation` or
`human-approved-checked-local-milestones`. `policy.assertionFailure` must be
`stop-for-review`.

`body` holds instructions of four kinds:

- **`inspect`** — a read. `tool` is `gimpshop.inspect_image`; `args.scope` is
  `document`, `active-layer`, or `selection`; `args.metrics` is drawn from
  `luminance-percentiles`, `channel-means`, `clipping`, `contrast`, `noise`,
  `edge-sharpness`, and `alpha-coverage`. `bind` names the variable the result is
  stored under.
- **`call`** — a mutation. `tool` is `gimpshop.set_layer_properties`; `target` is
  `{ "kind": "role", "role": "<key>" }` or, inside a `foreach`, `{ "kind":
  "loop-target", "variable": "<loop variable>" }`. An optional `postcondition`
  re-inspects and asserts a numeric condition, with `onFailure: "stop-for-review"`.
- **`if`** — a branch with `when`, `then`, and `else`.
- **`foreach`** — one static loop over a declared target set: `targetSet` names
  the set, `as` names the loop variable, `body` holds the loop's instructions. Only
  one level of nesting is allowed, and the compiler statically expands the whole
  permitted target set before anything runs.

A `when` or `assert` is either a single comparison or a compound
`{ "op": "all" | "any", "conditions": [ … ] }` over at most eight comparisons.
Comparisons use `op` values `lt`, `lte`, `eq`, `gte`, `gt`. The left side is
usually an `inspection-value` naming a variable, a metric, and one of that
metric's fields — `contrast` has `p01ToP99`, `luminance-percentiles` has `p01`,
`p50`, `p99`, `channel-means` has `red`, `green`, `blue`, `clipping` has
`shadows`, `highlights`, `noise` has `localResidual`, `edge-sharpness` has
`adjacentRgbDelta`, and `alpha-coverage` has `meanOpacity` and `nonTransparent`.
The right side is typically `{ "kind": "basis-points", "value": N }`.

The compiler expands the whole program before anything runs, and the expanded
program — not the source's intent — is what the workspace admits and bounds. The
V3 workspace keeps that review compact: it shows the policy and source-digest
line described in [Read the audit](#2-read-the-audit), then one receipt line per
committed operation. It does not display the compiled instruction list.

## How do I record a procedure from a run?

An interactive Agent Run can be turned into a V3 procedure document.

When a run reaches a terminal stage (idle, finished, or stopped) and has a
receipt, a **Reuse This Run** card appears in the **Decide** region of the Agent
Run workspace. If the run can be expressed exactly, it reports the accepted
step, symbolic-role, and adjustable-value counts. The source contains no layer
identity, goal text, pixels, or run authority.

For a fully finished, settled run, the card also offers **Save to Skill
Library**. Enter an explicit local lineage name such as `portrait-polish`;
GIMPshop Web does not silently group unrelated runs under a generic name. Saving
atomically creates the next immutable local version, or selects the already
verified version when the exact artifact exists. It does not switch workspaces,
bind a target, prepare a preview, or run anything.

After a successful save, the exact name and version appear beside a separate
**Review Saved Skill** button. That gesture sends only an opaque, one-use local
locator to the steps pause. The destination
reloads the durable row, verifies its digest, and admits the source from scratch.
It starts with empty role bindings and still requires any schedule
acknowledgement, an exact preview, one-use activation, and human review.

Every exact recording, including a proven partial run that is not eligible for
the Library, still offers **Download Procedure JSON** (saved as
`recorded-run.agent-procedure-v3.json`) and **Copy Procedure JSON** under
**Portable Procedure JSON**. Portable source never imports or runs itself.

What the recorder emits: a `after-every-mutation` V3 document, one `role-N` per
distinct target layer (labelled `Target layer 1`, `Target layer 2`, …), and one
`call` step per accepted edit, titled from its arguments (for example `Step 1:
Set opacity and blend mode`). Your typed goal, your layer names, layer IDs,
indices, and handles are **not** included.

### Why a run sometimes cannot be recorded

Recording is all-or-nothing: a procedure that silently dropped a step would be a
trap. If any accepted edit cannot be expressed exactly, the whole export refuses
with one closed reason, shown verbatim:

| Situation | Message |
| --- | --- |
| No accepted, proven edits | "This run has no accepted, proven local edits to save as a procedure." |
| An edit lacks its exact `+1` proof | "An accepted edit lacks its exact one-revision proof, so no procedure was produced." |
| A tool V3 cannot express (recipes, adjustments, portable looks, text layers, effects, selections, layer-stack management) | "An accepted edit uses a tool the Procedure V3 language cannot express, so no partial procedure was produced." |
| Arguments V3's grammar cannot express | "An accepted edit carries arguments the Procedure V3 grammar cannot express, so no partial procedure was produced." |
| A spatial or authority-bearing edit (rectangle selection, layer transform, raster transform, canvas resize, agent revert) | "An accepted edit is spatial or authority-bearing and can never enter an exportable procedure." |
| A target that cannot be reduced to a role | "An accepted edit's target could not be reduced to a symbolic layer role, so no procedure was produced." |
| More edits than V3 review limits allow | "The recorded run does not fit within the Procedure V3 review limits, so no procedure was produced." |
| The in-tab record is incomplete or inconsistent | "The in-tab record of accepted edits is incomplete or inconsistent for this run, so no procedure was produced." |

The ledger the recorder reads lives only in the Agent Run workspace's memory. It
is never written to storage, never added to a receipt or a provider request, and
is cleared whenever the run identity resets — a new run, an edited goal, Clear,
Revise, a document change, a checked Undo, or recovery hydration.

## The Procedure Skill Library

The **Procedure Skill Library** panel sits at the bottom of the steps pause.
It stores **V3 sources only**, in local IndexedDB. Its standing
description: "Versioned local V3 sources with bounded scalar parameters. No
cloud, Jobs, provider, binding, preview, or execution authority is saved."

The panel is present in every state of the pause — the import screen and all three
admitted formats. Only the **save** half depends on the format: with a V3
procedure admitted you get the slug field and **Save New Version**; on the import
screen or with a V1 or V2 procedure admitted you get only the loader, above the
line "Load a saved procedure to begin a fresh review, or import and admit a V3
procedure before saving a new skill."

**To save a skill**, either use **Save to Skill Library** on an eligible finished
Agent Run or admit a V3 procedure here, type a slug into **Save reviewed
procedure as skill** (lowercase letters, digits, and hyphens — the placeholder is
`portrait-polish`), and choose **Save New Version**. Version allocation is atomic
across tabs and never overwrites an existing row. Messages you may see:

- "Saved “*slug*” version *N* locally."
- "Use a local skill name with lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved."
- "That exact procedure is already saved as “*slug*” version *N*."
- "The skill could not be saved locally. No review authority was retained."

**To reuse a skill**, search **Find a Saved Procedure** by local name or procedure title, then pick
an entry from **Saved local version**. Entries include `slug · vN · procedure title`, with matching
and total version counts. Search does not select a version, prepare source or discard the current
draft; a selected version remains below even when the filter hides it.

**Tailor for Fresh Review** shows the procedure title, declared roles and up to 16 bounded scalar
parameters: opacity percentages, blend modes and visibility toggles. Actual layer binding happens
later in the fresh review. Compare **Saved** and **Draft**, use an individual **Reset**, or choose
**Reset All Parameters**. Percentage controls are decimal text fields, preserving incomplete input
until you finish it; they accept 0–100% with up to two decimal places and have no browser spinner.
An unfinished percentage blocks loading. **Advanced artifact details** shows the immutable digest
and internal slot names.

Choosing another exact version while the draft has changes opens **Review Version Change**.
**Keep Editing** preserves the draft; **Discard Changes and Switch** rechecks that exact destination
before switching. A changed or missing saved artifact retires the draft and requires a fresh choice.
There is one active draft, not a draft cache for each version. Saving the reviewed procedure does
not persist these tailored assignments; a dirty draft survives Save and requires the same explicit
decision before switching to a different saved version.

**Load for Review** verifies the saved artifact and instantiates fresh source using the draft values.
**Preparing Source…** remains single-flight until preparation settles. You can edit meanwhile, but
that retires the earlier pending handoff; load again after it settles. Preparation failure leaves
the draft available. A source handoff is not proof that the destination admitted or ran it: continue
there with fresh source admission, role binding, schedule review and an exact preview. No saved
binding, preview, schedule approval or execution authority is restored, and loading runs no edits.

If the stored row no longer verifies: "This saved version is stale, corrupt, or
has invalid parameters. It was not loaded."

**Export Source** and **Export with Provenance** use the saved source and its original parameter
values; tailored draft values are used only by **Load for Review**. **Export Source** downloads the
authored procedure JSON as
`<slug>-v<N>.procedure.json`, with the caveat: "Exported authored procedure
source. It can contain your local role labels; no run authority was exported."

**Delete Local Version** asks for confirmation in a dialog titled *Delete Local
Skill Version?* — "Delete local skill “*slug*” version *N*? Its derived local
outcome memory records will also be deleted. This cannot be undone." — with
**Keep Local Version** and **Delete Local Version**.

### Outcome records

When a V3 procedure that was loaded from a skill completes, is proven settled,
is accepted by you in final review, and has zero failed assertions, an anonymous
outcome exemplar is recorded against that skill version's lineage. It stores
counts and bands — a mutation band of `1`, `2-4`, `5-8`, or `9-16`, assertions
passed, milestone reviews — and the parameter values you chose. It stores no
pixels, no document identity, no goal text, and no provider output. Incomplete,
uncertain, reverted, or unaccepted runs record nothing.

### Loading a skill from Full Project Request

**Full Project Request** can rank up to three of your verified local skills against a typed goal.
You choose exactly one yourself, then set its bounded scalar assignments by hand.
(**Ask Local Companion for Parameter Suggestions** — the only thing that
*suggests* values for you — is a development-build-only control. The companion receives the goal
and an anonymous structural summary of the bounded scalar slots — not the skill's source or name,
its roles, an image, a preview, document identity, binding, consent, or authority. A hosted or
static build says so in its place: "Offline/static build: local scalar editing
and fresh review are available; Local Companion suggestions are not included.")
Then the button **Load for Fresh Reviewed Procedure** issues a one-use, opaque, in-page
handoff to the steps pause. Only an opaque locator crosses that
boundary — no procedure source, review state, role binding, preview, lease, or
authority. The receiving pause reloads the stored row, rechecks its digest, and
re-admits from scratch.

If it fails: "The selected local procedure skill is missing, stale, invalid, or
was already loaded. Nothing was restored."

## Reverting and recovery

### Undo

Every committed procedure edit is a native editor command. Use ordinary **Undo**
and **Redo**. Nothing about the procedure surface changes that, and the workspace
never auto-undoes a committed edit on your behalf.

### The V3 revert control

The V3 workspace can offer a targeted revert when it holds an exact History
witness for what it committed:

- **Revert Native Edit** — one committed edit.
- **Revert Unreviewed Span** — more than one committed edit in the current
  unreviewed span.

On success: "Native edit reverted with History Undo. Bind roles again before
running." The control disappears when the witness no longer matches:

- "Revert is unavailable because the exact document, checkpoint, or History witness changed."
- "Revert is unavailable because the unreviewed History span changed."
- "Revert is unavailable because the exact History vectors or retention depth changed."

### Recovery preview

If the renderer or the preview capture fails *after* an edit has already
committed, the workspace does not pretend the edit was reviewed. V1 and V2 show
**Prepare Recovery Preview**; continuation stays blocked until a recovery preview
can be captured for the same document object and revision.

- "Checkpoint retained. Prepare Recovery Preview before continuing."
- "Recovery preview ready. Review it before continuing."
- "Recovery preview is still unavailable."

### Detached-run recovery

If a procedure run is left in an unresolved state, Agent Run shows a banner above
the intake:

> **A previous Reviewed Procedure run needs exact recovery.**
> Further Gemini and Procedure acquisition is blocked. Revert the exact native
> History span, or inspect History if recovery becomes quarantined.

with a **Revert Exact Native Edit** button. While this notice is up, nothing
can acquire the execution lease.

If the History witness drifted or a revert only partially applied, recovery is
quarantined rather than retried:

> Reviewed Procedure recovery was quarantined because the exact History witness
> drifted or reverted only partially. Inspect History before any further
> automation.

There is no automatic replay and no automatic rollback. Recovery is you looking
at a fresh exact preview and at History.

## What can go wrong

These are the real failure states, with the app's own wording.

**The run controls are greyed out.**
"Execution is unavailable until the editor enables local automation." The
automation execution gate needs the Web Locks API in a secure context. This is a
browser/context limitation, not a setting inside the app.

**The intake or the pause is locked.**
Only one automation holds the shared execution lease at a time. Finish or stop
the active one first. Attempting to start anyway gives "Another reviewed
automation run is active."

**Import is rejected.**
"Procedure import was rejected: *code*." A `mutation-budget-exceeded` code means
the procedure has more mutations than this workspace admits (four, or sixteen for
a qualifying Procedure M source). `unsupported-version` means the `version` string
is not one of the three literals. `invalid-procedure` covers everything the closed
grammar refuses, including authority-shaped keys and identity-bearing values.
`compilation-rejected` is a V3 expansion the compiler will not perform.
Oversized input: "Procedure JSON exceeds the local import limit." An unreadable
file: "The local JSON file could not be read."

**The document changed under you.**
"The document changed. This procedure can no longer continue." (V1) — or, for a
binding, "Bindings are stale because the document changed. Rebind Layer Roles
before continuing." The app never guesses a replacement layer.

**The preview went stale.**
"The exact local preview became stale. Prepare it again before running." /
"The exact preview approval is stale. Prepare and review it again." / "The
one-use preview approval could not be consumed. Prepare it again."

**An edit committed but could not be verified.**
This is the attention-required family. It never claims review is complete:

- "Attention required. The edit committed, but its local review checkpoint could not be retained."
- "Attention required. The edit committed, but the updated document could not be verified."
- "Attention required. The action may have committed, but the document could not be rechecked. Inspect History and document state before further automation."
- "Attention required. The document revision changed during a failed local action."
- "Attention required. History changed after a native publication, so no exact recovery witness remains. Inspect History, then clear or bind roles again." (V3)
- "Attention required. Document or History changed while the native command settled. Inspect History, then bind roles again." (V3)

In all of these the committed edit is real, local, and undoable; what is missing
is proof, so nothing continues.

**A postcondition failed.**
"The native edit committed, but its numeric postcondition failed. Review the fresh
exact result or Revert Native Edit." Reviewed procedures have no repair loop and
no retry: `stop-for-review` is the only permitted failure policy, and the decision
is yours.

**Not enough History for a Procedure M span.**
"Procedure M needs enough retained History depth for its complete reviewed span.
Inspect History, then prepare again."

**Stop raced a commit.**
"Stop requested. Any possible native publication is being settled and
checkpointed before control returns." A cancellation cannot erase an edit that
already committed; a persisted checkpoint still requires review.

**You reloaded the tab.**
Everything in-tab is gone: the admitted procedure, the binding, the preview, the
schedule approval, the checkpoint, and the receipts. There is no resume path.
Committed edits remain in the document and in History. Saved skills in the
Procedure Skill Library survive, because they are source, not authority.

## What reviewed procedures cannot do

This list is a policy boundary, not a to-do list. None of it is reachable through
an imported procedure, in any format, in any build:

- Python, shell, or any general scripting.
- Filesystem access, file opening, or export/download authority.
- Photoshop/PSD tooling.
- Browser automation.
- Any provider or companion request. A V2/V3 procedure sends nothing to Gemini or
  the local companion, and its audit records `providerContacted: false`.
- **Jobs** records, Library records, or any durable run history.
- Project-scale or batch work.
- Spatial authority of any kind: a procedure cannot select a region, name a
  coordinate, author a mask, choose a regional treatment, or execute a pixel
  operation. Those go through the human-owned **Local Region Treatment**
  lane — the same intake's region pause — instead.
- Supplying its own layer handle. Opaque active-layer handles (V1) are resolved
  from a fresh local observation at each eligible step; role handles (V2/V3) are
  derived privately inside the closed mutation operation and are never handed to
  a caller, a receipt, or a UI.

Receipts reflect this. A V2 receipt carries the tool, step, target role,
side-effect class, and revision pair — never a layer ID, document ID, handle,
nonce, provider result, or pixel data. V3 receipts render as `mutation: show
(41 → 42)`.

## Keyboard

The Agent Run surface has its own keymap. Press `Alt+K` anywhere on the surface
to open the *Agent Run Keyboard Shortcuts* sheet; there is no separate button to
click, because the **Keyboard Shortcuts** button lives inside that sheet and is
mounted only while it is open. The bindings act on Agent Run's own controls:
`Cmd/Ctrl+Enter` approve the proposal under review, `Alt+R` start over instead of
approving, `Alt+F` move focus to the reject-with-feedback field, `Alt+P` prepare
or refresh the exact local preview, `Alt+S` stop the active run, and `Esc`
return from an open **Compare Options** sheet. **There are no
dedicated shortcuts for the controls inside the steps pause** — use `Tab` and
`Enter`. Every procedure control is a real button, checkbox, or select with a
44-pixel minimum target, and the status lines are live regions that announce
their own changes.

Keyboard shortcuts on this surface are inert while you are typing in a field and
while a modal dialog owns focus.

## Worked examples

A minimal V1 procedure with one non-targeted step:

```json
{
  "version": "agent-procedure-v1",
  "title": "Clear Current Selection",
  "steps": [
    {
      "id": "clear-selection",
      "title": "Clear Current Selection",
      "tool": "gimpshop.manage_selection",
      "args": { "operation": "clear" }
    }
  ]
}
```

A minimal V2 procedure with one symbolic role. After import, choose an eligible
candidate for “Artwork” and select **Confirm Role Bindings** before previewing:

```json
{
  "version": "agent-procedure-v2",
  "title": "Set Artwork Opacity",
  "roles": [
    { "key": "artwork", "label": "Artwork", "accepts": ["raster"] }
  ],
  "steps": [
    {
      "id": "set-opacity",
      "title": "Set Artwork Opacity",
      "tool": "gimpshop.set_layer_properties",
      "args": { "opacityBps": 4200 },
      "target": { "kind": "layer-role", "role": "artwork" }
    }
  ]
}
```

A V3 procedure that measures contrast, branches on it, and asserts the result:

```json
{
  "version": "agent-procedure-v3",
  "title": "Normalize visibility",
  "policy": {
    "review": "after-every-mutation",
    "assertionFailure": "stop-for-review"
  },
  "roles": [
    { "key": "subject", "label": "Subject", "accepts": ["raster"] }
  ],
  "targetSets": [
    { "key": "subjects", "label": "Subjects", "roles": ["subject"] }
  ],
  "body": [
    {
      "kind": "inspect",
      "id": "measure",
      "title": "Measure contrast",
      "bind": "before",
      "tool": "gimpshop.inspect_image",
      "args": { "scope": "document", "metrics": ["contrast"] }
    },
    {
      "kind": "if",
      "id": "decide",
      "title": "Decide visibility",
      "when": {
        "op": "lt",
        "left": {
          "kind": "inspection-value",
          "variable": "before",
          "metric": "contrast",
          "field": "p01ToP99"
        },
        "right": { "kind": "basis-points", "value": 5000 }
      },
      "then": [
        {
          "kind": "call",
          "id": "show",
          "title": "Show subject",
          "tool": "gimpshop.set_layer_properties",
          "target": { "kind": "role", "role": "subject" },
          "args": { "visible": true },
          "postcondition": {
            "id": "verify",
            "bind": "after",
            "inspect": { "scope": "document", "metrics": ["contrast"] },
            "assert": {
              "op": "gte",
              "left": {
                "kind": "inspection-value",
                "variable": "after",
                "metric": "contrast",
                "field": "p01ToP99"
              },
              "right": { "kind": "basis-points", "value": 5000 }
            },
            "onFailure": "stop-for-review"
          }
        }
      ],
      "else": []
    }
  ]
}
```

Because every call in that example carries exactly one argument and it is
`visible`, a version of it declaring `"review":
"human-approved-checked-local-milestones"` would qualify for a Procedure M
schedule. Adding a `blendMode` argument to any call would disqualify the whole
source and return it to review after every edit at four mutations.

## Related reading

- [`docs/manual/overview.md`](overview.md) — the manual's front door.
- [`docs/manual/history-and-undo.md`](history-and-undo.md) — History, undo, and the
  scrubbable history rows a procedure's edits land in.
- [`docs/manual/provenance-inspector.md`](provenance-inspector.md) — inspecting
  which stage produced a given pixel.
- [`docs/CAPABILITY_MATRIX.md`](../CAPABILITY_MATRIX.md) — the honest boundary of
  what is shipped, gated, and unsupported.
- ADRs [0005](../adr/0005-reviewed-agent-procedures.md),
  [0006](../adr/0006-reviewed-procedure-v2-symbolic-authority.md),
  [0007](../adr/0007-adaptive-project-analysis-and-procedure-v3-foundation.md),
  [0008](../adr/0008-graduated-agent-authority.md), and
  [0024](../adr/0024-keyless-agent-run-ships.md).
