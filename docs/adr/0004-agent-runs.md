# ADR 0004: Bounded local Agent Runs

- Status: Accepted
- Date: 2026-07-29

## Context

Recipe planning is useful for a single bounded treatment, but some requests need
an inspect → act → inspect loop. For example, “remove all red logos or text from
the background” may need discovery, a safe whole-image adjustment, a visual
check, and a decision that exact local region work is required. Giving a remote
model unrestricted browser, file, pixel, or scripting access would violate the
local-first editor boundary and make a provider response an execution authority.

## Decision

Ship **Agent Run V2** as an explicitly enabled, loopback-development feature
that requires Vite `serve`. The user-facing surface identifier is
`agent-run-v2`; the browser-to-companion wire protocol remains
`agent-run-v1`.
The visible browser controller owns the goal, exact preview, consent, local
observation, execution, history, and recovery. The Node Vite companion owns the
Keychain-backed provider credential and reduces one Gemini response to one
strictly validated proposal. It is fixed to `gemini-3.6-flash` with medium
thinking; the browser cannot choose a model, provider endpoint, credential, or
thinking level. The model sees no generic editor-command catalog, script host, or
tool router. General browser automation remains separate.

### Current provider surface

The current local protocol has exactly these 15 canonical names:

```text
gimpshop.get_status                 gimpshop.inspect_image
gimpshop.validate_recipe            gimpshop.apply_recipe
gimpshop.set_layer_properties       gimpshop.add_adjustment
gimpshop.transform_layer            gimpshop.transform_raster_layer
gimpshop.revert_last_agent_change   gimpshop.resize_canvas
gimpshop.apply_portable_look        gimpshop.add_text_layer
gimpshop.manage_effect              gimpshop.manage_selection
gimpshop.manage_layer_stack
```

`gimpshop.validate_recipe` and `gimpshop.apply_recipe` are local-only protocol
calls, not provider functions: validation is read-only, while apply remains
behind the local document fence and execution policy. The provider's
`gimpshop_apply_photo_action` proposal is normalized to the local
`gimpshop.apply_recipe` envelope before that local policy decides whether it is
valid, whole-image, and executable. A provider cannot invoke local validation
or apply directly.

The companion owns a closed catalog of 17 API-safe function names:

```text
gimpshop_get_status                 gimpshop_inspect_image
gimpshop_apply_photo_action         gimpshop_set_layer_properties
gimpshop_add_adjustment             gimpshop_transform_layer
gimpshop_transform_raster_layer     gimpshop_revert_last_agent_change
gimpshop_resize_canvas              gimpshop_apply_portable_look
gimpshop_add_text_layer             gimpshop_manage_effect
gimpshop_manage_selection           gimpshop_manage_layer_stack
gimpshop_request_agent_review       gimpshop_finish_agent_run
gimpshop_report_agent_capability_gap
```

It sends a deterministic, goal-relevant subset of at most 14 declarations per
request. Privacy-safe status, bounded numeric inspection, and the review,
finish, and capability-gap terminals are always present; up to nine action
families are selected from the current goal, with limited continuity for the
most recent applicable prior action. The available actions include atomic layer
properties, non-destructive adjustments and effects, bounded layer transforms,
the checked whole-raster horizontal or vertical flip, bounded resize, portable
looks, exact text, whole-document non-spatial selection algebra, reversible
layer-stack changes, and same-run revert. The raster flip requires a current
editable raster-layer handle, no active selection, checked local source and mask
snapshots for undo/redo, and a fresh visual review before another edit. Effects,
selection, and layer-stack tools remain local-policy-gated proposals: they do
not grant the provider pixels, mask content, regions, coordinates, files, or
local IDs. A review request can require a fresh local visual check or local
human region review; it never selects a region or treatment.

The V1-only capability enumeration below is retained as historical decision
context. It is superseded as a complete provider-surface listing by this V2
section and the generated Agent Run capabilities manifest; it does not expand
provider authority or change the consent and execution boundaries that follow.

Consent covers a bounded segment of eight turns, four local mutations, and five
visual observations: one initially reviewed exact preview and one fresh exact
recapture after each permitted mutation. Inspection is capped at four latest-first numeric results
in a request; each inspection samples at most 65,536 local pixels and returns
only its scope and selected numeric measurements. Each UI turn has one proposal
request and may use one
same-turn format repair: at most 16 provider requests/run. The preview-bearing
turn may resend the exact preview once. Calls are paced for the local one-second
companion gate, use stateless `store:false`, and never retry transport
automatically. A fresh preview, goal edit, Stop, or end of run breaks the segment
and fresh preview needs fresh consent. GIMPshop Web does not persist raw provider
output, but `store:false` does not control Google project logging or account terms.
The turn budget limits provider decisions; the mutation budget independently
limits local edits, so read-only inspection does not consume an edit.

Before execution, the browser compares the proposal's provider-safe observation
digest, document id/revision, exact local `Document` object, and fixed
closed-surface generation against current local state. It repeats the exact
object check inside the shared automation lock. Exact previews are likewise
captured and retained against that exact object, not ID/revision alone. The provider receives an opaque
document graph with order/nesting, transforms, mask/clipping flags, allowlisted
effect/style types, registry-validated scalar **effect parameters** (`effectParams`,
index-aligned with `effectTypes`), a **`contentKind`** marker saying whether a layer carries live
text/vector content, visibility, lock state, opacity, and blend mode, but no
names, text content, local IDs, paths, or per-layer pixels.

> **Amended 2026-09-01 (IMP62 A2 + the sidecar agent half).** This paragraph previously said the
> graph carries "no … parameters". That was false of the shipped wire: `effectParams` has been sent
> since ADR 0031, and the system instruction was telling the model its own applied parameter values
> did not exist. `contentKind` was added so the agent can see what it is about to act on rather than
> treating a text or vector layer as plain raster. Both are now enumerated in the model teaching,
> and `agentProviderTurn.test.ts` set-compares the teaching against every emitted key scope — so a
> future wire field cannot be added without being taught.
Later turns may also receive up to 24 sanitized run-progress receipts containing
only tool type, outcome, side-effect class, document revision numbers, and fixed
summary/error codes. Undo-history counts, local IDs, names, pixels, provider
prose, and raw errors never enter that journal.

`apply_photo_action` can run only one goal-supported global action on a document
with exactly one active unlocked raster layer. Layered, grouped, adjustment, and
locked documents are capability gaps. After any yield, the runtime rechecks the
exact document object, resource, and layer; uses checked readback, transactional
backup/final state, rollback proof, and a commit witness; and stops on an
unverified pixel failure. `set_layer_properties` is one atomic undoable
visibility/opacity/blend change on the observed active layer, using its exact
requested value and a handle that must not collide with a local ID. The bounded
surface can also add one registry-backed non-destructive brightness/contrast,
exposure, vibrance, color-temperature, or sharpen adjustment; transform one
active unlocked raster layer with its exact permitted geometry operation; resize
the canvas within conservative limits; apply only the audited Vivid, Matte Fade,
or Sepia snapshot; or add one exact bounded text layer. Natural explicit text
requests use deterministic local placement without requiring position wording or
provider coordinates. The only named colors are white `#ffffff`, black
`#000000`, red `#ff0000`, green `#008000`, blue `#0000ff`, yellow `#ffff00`,
cyan `#00ffff`, magenta `#ff00ff`, and gray/grey `#808080`; ambiguous, multiple,
comparative, or unknown colors stop for user input instead of being inferred.
Every explicitly requested supported option—font size, closed named color,
left/center/right alignment, bold/regular, or italic/roman—must appear exactly
in the proposal; local policy rejects an omission rather than silently falling
back. When placement is omitted, the local default is deterministic. A requested
non-default, custom, corner, or `x`/`y` placement is unrepresentable and requires
user input rather than defaulting.
The V1 text path is one anchored closed command, optionally preceded by one exact
inspection before Add. Text containing ASCII or curly double quotation marks is
unavailable because those marks delimit the exact payload; it stays with the
manual editor or **Needs User Input** rather than being escaped or inferred.
Each is a single local action, not a provider-authored recipe or script, and
must prove one adjacent history command under the shared Web Lock. A memory-only checkpoint can invoke
native Undo exactly once for only the immediately preceding same-run mutation;
any human/intervening edit invalidates it. Every mutation needs later exact visual
evidence; the final turn cannot start one, and missing final evidence produces a
local-only preview. A non-user-stop provider, observation, or local orchestration
failure after a receipt-confirmed mutation also attempts that local-only preview
before stopping, but only while the same exact document object, ID, and revision
remain current. Later failed/partial mutations and uncertain pixel actions fail
closed without being relabeled as trusted visual evidence. It does not expose
Python, shell/PSD tools, exports, files, projects, project queues, jobs, general
browser automation, or a general backend. The active run lives only in component
memory and is interrupted on reload. Raw reasoning, provider prose, thought
signatures, and raw errors never become Agent Run UI or later-turn context. If a
closed recipe action has committed its exact document/history command but the
renderer is unavailable before confirmation, the committed edit remains
undoable, but the run pauses without a trusted visual observation or another
provider dispatch. It may recover only by a fresh exact local preview after the
renderer returns; it never automatically Undoes that committed command.
Terminal and local-region capture errors announce a concrete recovery target,
including preparing a new exact preview, using the manual editor, or reviewing
the selected project and current document before retrying capture. If the same
locally rejected proposal is repeated, the run stops after its second rejection
instead of spending remaining turns on it.

Spatial or sensitive requests are a separate boundary. Recognized spatial goals
go directly to the human-marked local-region workflow before companion or
consent. The app captures the current editor state as a fresh Library snapshot
even for a linked document. A selected Cloud-backed project may upload that
snapshot according to its existing setting: backup is attempted asynchronously
after capture and neither capture nor handoff claims the upload completed. A
newly created review project stays local. The memory-only handoff transfers no mask, rectangle, treatment, consent,
approval, provider result, or execution authority. Only a normalized goal of at
most 512 characters can prefill the optional suggestion query; the exact reviewed
goal remains visible up to 2,000 characters, and longer values are not truncated
or sent as the query. At capture, the handoff stages the current edited workspace
goal, never a goal retained from an earlier terminal run.

### Clarification — exact committed successors (AC1, 2026-09-10)

An immutable document produced by the run's own checked mutation is an adjacent
successor, not an external document replacement. The closed executor must identify
that exact committed object and its revision synchronously at the proven native
publication boundary, before returning across an asynchronous execution boundary.
Sampling whichever document the store holds after an `await` is not commit proof.

The workspace may provisionally track only that checked successor while the local
executor finishes its history/checkpoint proof. Acceptance cross-checks the captured
object and revision against the successful execution result and the exact
`acceptedMutationLedgerRef` identity captured at publication. The subsequent append
must retain the matching tool/revision entry, or the existing bounded recorder's
explicit overflow state. ADR 0026 refunds may outlive that recorder cap; overflow
continues to poison Procedure export only, never the mutation budget. A different
object, including a clone with identical ID/revision, an extra revision, an
unproven publication, or a mismatched ledger cannot
be adopted as the run's own edit. Genuine external changes still stop with
`document-changed-during-action`; reentrant mutation still requires attention.
The existing continuation and pre-dispatch exact-object fences remain in force.

This clarification grants no additional mutation or transfer authority. After turn
one, the two-step authoring workflow prepares a fresh exact preview and **turn two
still requires explicit consent**. No consent is inferred from a commit or ledger
entry, and no standing grant is created. ADR 0061's explicit opt-in scopes, preview
invalidation, checkpoint epochs, budgets, counters, and receipt meanings remain
unchanged. Verification must cover both the own-commit consent path and a concurrent
external edit, and mutation-test the exact-successor adoption guard.

## Alternatives considered

### Give Gemini general browser, file, or script tools

Rejected. It would let remote output choose files, export data, and make
destructive or ambiguous edits without the document/revision fence and explicit
review required by this editor.

### Let the Node companion own the agent loop

Rejected. The browser is the only component that can accurately observe the
open document, preserve undo/history, display the exact preview, obtain consent,
and apply the local execution policy. Node only has the credential/provider role.

### Make Agent Runs durable Jobs

Rejected for V1. A partially completed interactive run has no safe generic
replay contract. A reload, Stop, stale response, changed document, or catalog
drift stops the run; the user begins a new run after reviewing current state.
Stop prevents new local actions and discards late results, but cannot retract a
goal, preview, or observation already sent to Google. Its guard is checked again
inside queued execution before another local action can start.

### Resume a stopped post-commit renderer recovery

Rejected. A committed edit without a trusted result preview has a narrow local
recovery path, not retained remote authority. For a non-Stop renderer failure,
only a fresh exact preview bound to the same document object and revision can
resume the review flow, and it begins a fresh unchecked consent segment. When
Stop or abort reaches that state, any retained exact capture is local-only and
terminal: it may support human inspection or ordinary Undo, but cannot resume
the run or dispatch Gemini.

### Allow provider-selected spatial edits

Rejected. A model's visual suggestion is not authority to mark a local region or
select a treatment. The existing regional lane remains human-selected,
source-bound, and independently reviewed.

## Consequences

This adds a useful local agentic loop without presenting it as unrestricted
automation. It is available only when both local flags are enabled under Vite
`serve`; static and hosted builds install no Agent Run route or provider path,
even if those flags are present during `vite build`. A dedicated Agent Playwright
CI canary covers its mounted browser boundary. Evidence is intentionally
classified: provider/protocol tests cover the closed transport and local policy;
deterministic synthetic tests cover local control flow; the explicit external
Gemini synthetic evaluator has zero actual editor mutations or visual captures;
and the opt-in live browser evaluator is the separate provider-backed mounted
editor lane. Run that last lane only through:

    ~/.config/ai-keys/run.zsh npm run automation:agent-gemini-browser-eval -- --live --allow-remote-content --grep "live Gemini flips the active raster layer horizontally with one checked revision"

Both literal flags and the exact allowlisted full-title `--grep` are required
before its wrapper resolves the Keychain-backed credential and launches the
isolated Chromium suite; selectorless, partial, or other-title invocations fail
before launch. Two exact cases have passed
in separate live observations: an earlier active-layer opacity-to-42% case, and,
after the mirror-oracle and admission-fuse hardening, a later 1/1 whole-raster
horizontal-flip case. Each observed a native revision 1 → 2/history 0 → 1
witness and a fresh unchecked review. The later flip run had one successful
companion turn and a closed receipt scorer whose paused status agreed with the
visible DOM status; it verified the decoded 64 × 48 exact reviewed PNG against
the row-local mirror of its pre-mutation preview. An earlier viewport
screenshot/checkerboard comparison was invalid under zoom/pan, so it was
replaced by that document-preview oracle rather than weakened. The evaluation
server accepts only its status and turn routes, admits each scenario once, caps
upstream Gemini dispatches at two, blocks unrelated browser network paths, and
keeps Playwright artifact capture off. This real browser evidence is distinct
from external Gemini review of sanitized packets, which remains supplementary
feedback only. Neither evidence type is proof of broad quality, availability,
cost, compatibility, or deployment.

Narrow earlier live evidence from this run
includes a Keychain-backed isolated `gemini-3.6-flash` /
`agentic-reasoning-v1` run with two HTTP 200 turns: a local numeric image
inspection followed by the exact non-destructive document Exposure adjustment
`exposure: 0.35`, `blackLevel: 0.02`. It advanced revision 1 → 2 with one Undo
entry, then required a fresh unchecked review. A separate authorized V3 text
canary made one provider-backed turn for `Add a text layer “Fresh” in white at
font size 48.` On a 1448 × 1086 document it created canonical `#ffffff` text at
deterministic local `x=116`, `y=413`, advanced revision 1 → 2 and history 0 → 1,
then paused at a fresh unchecked review. Native Undo and Redo restored the exact
text states; the composite differed at 1,641 pixels and the browser recorded no
errors. Redacted durable evidence is
`ai-treatment-runs/agentic-harness-live/canary-20260729T-live-text-v3-policy/`
(report SHA-256 `04d111694288bc306feb4ef94e5092a9252d8a6ca06d4f64991e5d5a6b86f579`).
These proofs do not establish broad text quality, cost, availability, deployment,
or spatial-removal behavior.
See [Automation and LLM Tooling](../AUTOMATION.md#bounded-local-agent-runs-v2-surface).


## Existing editable text content amendment — implementation pending

The owner-authorized [content-update contract](../../.codex/gia-existing-text-update.md)
adds `gimpshop.update_text_content` through the existing Agent transport. Its only
proposal data are the active observed editable-text opaque handle and exact
user-requested replacement content. The initial slice replaces whole content only
when effective typography is uniform and paragraph formatting compatible; mixed
or ambiguous runs refuse. No raw style, coordinate, local ID, script, inferred
selection or broad partial-text setter is admitted.

The host derives a canonical splice and uses existing splice semantics in a
checked native Edit text resource transaction equivalent to `commitTextSplices`.
Exact document/layer/text owner, revision, base content, replacement epoch, Stop,
resource bridge and publication guards remain mandatory. Captured BEFORE backing
pixels and rendered AFTER pixels support one exact Undo/Redo entry; a raw helper
that skipped missing-bridge rasterization cannot establish success. No-op content
creates no history or resources. Preserve layer identity, transform, text box,
effects and unrelated metadata. Actual layout supplies fit/overflow evidence;
longer text is not guaranteed to fit and no silent auto-fit/style change is granted.

Only actual `layer.text` content qualifies, including supported imported editable
text. Raster-text editing, PSD file access and editable PSD export are not granted.
Existing observation, consent, review, local-mutation and history limits apply;
no new session allowlist or General Image task authority is implied. This extends
the narrow observed-layer mutation grammar, not a universal editor bridge.
Implementation and browser/resource/editability qualification remain pending.
