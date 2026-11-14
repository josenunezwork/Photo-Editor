# ADR 0073: Reviewed Region Capability for Keyless Selection-Scoped Adjustments

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is not chosen by scanning this directory: 0073 is assigned to the cr7 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which fixes the mint order as ADR 0072 (cr6) → this record. The cr7
draft was numbered `<NNNN>` and then, briefly, "0070 or later after checking the ADR index" — a
rule that would have collided with cr4, cr5 or cr6, none of which had minted its file when the
spec was written. The correction is recorded in the spec's own review blockquote
(`.codex/cr7-circle-it.md` § 2.2).

The body below is the `### ADR draft` of `.codex/cr7-circle-it.md` § 2, minted very nearly
verbatim; only the headings, this Status section, the Context, the Consequences, the Alternatives
and the References are the orchestrator's. Two changes of status, directed rather than editorial:
the draft's own line read "Provisional until owner approval", and the owner's 2026-09-03
delegation ("go with your decisions, I agree") plus the lane assignment make this record
**accepted as drafted**. Its scope line is the one § 11 item 9 fixes — it narrows ADR 0004
§ spatial and **ADR 0018**, and leaves ADR 0008's ≤ 50 % destructive coverage cap intact — which
supersedes the older § 5 row 5 wording that named "ADR 0004 §spatial / 0008".

**Amends narrowly:** ADR 0004 § spatial and ADR 0018.

**Clarifies without widening:** ADR 0008 — its ≤ 50 % coverage cap is scoped to
`ApprovedMaskAuthority`'s Regional Blur envelope
([`0008-graduated-agent-authority.md`](0008-graduated-agent-authority.md)), which this ADR never
mints, so a reviewed non-destructive selection above 50 % is outside that cap rather than an
exception to it.

**Does not amend:** ADR 0008's destructive envelope, ADR 0032, or ADR 0066.

## Context

GIMPshop Web ships every piece of a local, reviewed, spatial adjustment and joins none of them.
The local planner refuses any goal carrying a part word and diverts it to Local Region Review
(ADR 0004 § spatial). The exact adjustment executor refuses outright while a selection is live,
because an ordinary effect has no immutable selection scope. ADR 0018 already permits adding a
layer mask from an existing selection as a reversible operation, but its agent executor writes
document metadata only — the compositor resolves mask bytes through the ResourceManager, so a
`hasMask: true` layer with no mask resource renders unmasked. Segmentation ships as a manual-only
Select ▸ Subject/Background/Sky flow, its candidates already exact-binding and one-use.

The result is that the one thing a person most obviously wants to ask for — "make just this part
brighter" — is the thing the product is furthest from answering, while every ingredient of a
correct answer is already in the tree. Closing that gap without a decision record would silently
create a general spatial authority: a mask the agent chose, a duplicate verb in the shared
layer-stack grammar, a provider-visible selection scope, or a coverage cap quietly bypassed. This
record is the narrow alternative.

## Decision

GIMPshop Web may admit one keyless-local composite that applies a non-destructive adjustment to a
human-reviewed live selection. The composite is not a provider tool and grants no generic spatial,
selection, layer, or pixel authority.

**Narrow.** Admission requires one active, editable raster layer; an exact live-selection
snapshot; a human or repository-preset adjustment value; an exact transient preview; and explicit
approval of that preview. The approved result is a duplicated active raster layer, a pixel-backed
layer mask copied from the reviewed selection, and a non-destructive adjustment appended to the
duplicate. Provider plans, destructive operations, fills, generic effects, arbitrary layer-stack
edits, and unreviewed semantic masks remain outside the exception.

**Human region.** A region is reviewed only when it was drawn through a direct selection gesture
or explicitly accepted from a local candidate. A noun match, model output, pointer-up, cached
candidate, or live-selection flag alone is not approval. Face has no automatic candidate. Sky is
always labelled "Sky Estimate (Experimental)" and described as a top-edge estimate rather than a
model class.

**Capability.** Preview approval mints an opaque, non-serializable, one-use capability held in a
module-private `WeakMap`. It binds run/source, exact Document identity and id, document revision,
canvas generation, active layer handle, selection dimensions and digest, adjustment
operation/parameters, and current stage. It cannot be reconstructed from JSON or accepted from a
provider.

**Count.** Execution contains exactly three native mutation units: (1) duplicate the active raster
and its resources, (2) add and upload a mask whose readback digest equals the approved selection,
and (3) append the approved adjustment to that duplicate. Each unit consumes its stage token
before awaiting work and must produce a revision change, History entry, its **own** mutation
checkpoint whose revert range covers that stage alone, a command witness, and any required
resource witness before the next stage capability is minted. The sequence has History cost three,
checkpoint cost three, and no compound-command discount.

**Revoke.** Reject, Cancel, run end, source change, document replacement, revision change,
canvas-generation change, active-layer change, selection digest change, adjustment change, preview
replacement, transient-resource-lease loss, stage failure, capability consumption, or reload
revokes the current capability. A stale result may be displayed only as stale; it cannot be
accepted or executed. Later stages are never pre-minted.

**Failure.** All knowable preconditions are checked before stage 1. If a later resource or witness
check fails, execution stops. Already committed stages remain truthful, individually undoable
History entries; the product must not claim atomic rollback or silently erase them.

**Destructive boundary.** This amendment does not widen `ApprovedMaskAuthority`, its ≤ 50 %
destructive coverage cap, Regional Blur, fill, erase, remove-background, or any destructive
command. It does not add speech, provider capability, durable approval, or general layer
duplication.

**Local candidates.** Segmentation can only propose an ordinary selection. Pointer-up stages; a
labelled action accepts. Abort detaches a caller but does not prove inference stopped, so stale
document/revision/generation/source bindings must be rechecked before presentation and acceptance.

**Transient resources are presentation, not authority.** The exact preview is rendered by a
lease-keyed transient resource plane on the canvas: GPU-side duplicate and mask entries that exist
only for the life of one preview lease, are never written to the Document, ResourceManager-of-record,
History, a receipt, a checkpoint, or any durable store, and are released when the lease clears.
Holding a lease authorises nothing; approval is the labelled action, and every stage re-checks its
own bindings.

**Compatibility and rollback.** With no valid reviewed-region capability, ADR 0004's spatial
diversion and the existing live-selection refusals remain unchanged. Removing the local compiler
branch, capability registry, transient resource plane, and preview controls restores prior
behavior without migrating documents because the final document uses existing raster layer, mask,
effect, History, and checkpoint structures.

## Consequences

- The keyless local planner gains exactly one new disposition. Everything that does not satisfy
  every clause of "Narrow" above still takes the Local Region Review divert it takes today, with
  its existing copy unchanged.
- The result is a **masked duplicate carrying a non-destructive adjustment**, not a masked
  adjustment layer. The compositor samples raster-family layer masks in its texture-layer branch
  and does not consume a layer mask in the adjustment-layer branch; naming the result an
  "adjustment layer" would be a false promise about rendering and a migration ambiguity later.
- History cost is three, visibly. The product says "3 History steps" and offers ordinary Undo; it
  never claims a transactional rollback it cannot perform.
- `editor.select.subject` and `editor.select.background` move from `manual-only` to
  `reviewed-local` parity, because a person explicitly accepts an exact candidate before this
  adjustment-only composite can use it. `editor.select.sky` stays `manual-only`: it is a
  heuristic estimate, not a model class. No command gains a provider or transport row.
- The canvas gains one additive, agent-agnostic seam — the transient resource plane — on the eager
  path. It is governed by north-star § 4.9's measured eager rule, not by a byte-identity claim.

## Alternatives considered

- **Add a `duplicate` verb to the shared layer-stack grammar** (`AGENT_LAYER_STACK_ACTIONS_V1`):
  rejected because that union is provider-visible. A general duplication verb widens authority
  far beyond this composite and changes provider payloads, which the program forbids outright.
- **Reuse the shipped visual-treatment composite**: rejected on source. It selects a colour range,
  adds that selection as a mask, clears the selection, and adds a document vignette — a different
  recipe with a pinned id and order. Renaming it would break its tests and lie about what runs.
- **Let the metadata-only `manage_layer_mask` executor stand in for a rendered mask**: rejected
  because the compositor treats a missing mask resource as no usable mask. A green metadata test
  over an unmasked render is a release failure, not a passing one.
- **Show a CSS-blue polygon, or a Document-only ghost, as "the exact preview"**: rejected. A
  duplicate rendered without its mask shows the adjustment over the whole layer — the opposite of
  the region under review. Either the preview carries the real mask bytes or there is no preview.
- **Execute in an isolated branch to obtain the preview frame**: rejected by ADR 0004's
  exact-preview discipline. Nothing lands, even reversibly, before approval.
- **Treat the initial Lasso/Wand gesture as an ADR 0066 centaur window**: rejected as unnecessary
  and lossy. The human region is complete before the first agent mutation, so the three stages
  stay ordinary counted automation with no discount.
- **A `reviewed-candidate` parity tier**: rejected because no such tier exists. The union is fixed
  at `agent-run | reviewed-local | manual-only` by a `satisfies` clause against the capability
  catalog, and inventing a fourth tier to describe this path would change every consumer of it.
- **A general derived-document or resource snapshot API on the canvas**: rejected. The transient
  plane is the narrow, lease-keyed pair of resource kinds an exact preview needs — a duplicate
  raster and a mask with bytes. It exposes no snapshot, readback, export, or arbitrary-texture
  install surface.
- **Speech ("Circle & Say")**: rejected outright. Browser recognisers transit vendor servers,
  which is an undisclosed egress channel in a product whose consent sentence says nothing leaves
  the browser.

## References

- [ADR 0004: Bounded local Agent Runs](0004-agent-runs.md) — the § spatial divert this record narrows
- [ADR 0008: Graduated Agent Authority](0008-graduated-agent-authority.md) — the destructive cap this record leaves intact
- [ADR 0018: Agent Layer-Mask Authoring](0018-agent-layer-mask-authoring.md) — the mask-from-selection permission this record narrows
- [ADR 0027: Local Planner Clause Synthesis](0027-local-planner-clause-synthesis.md)
- [ADR 0032: Stable Goal-Independent Tool Declarations](0032-stable-goal-independent-tool-declarations.md)
- [ADR 0034: Shipped-Preset Plan Steps For Qualitative Goals](0034-shipped-preset-plan-steps.md)
- [ADR 0066: The Centaur Turn — a Scoped Human Edit Window Inside a Live Run](0066-centaur-turn-human-step.md)
- `.codex/cr7-circle-it.md` § 2 — the drafting lane; `.codex/north-star-canvas-reply.md` § 5, § 11.6, § 11.9 — the schedule, the mask-plane decision and the mint order
