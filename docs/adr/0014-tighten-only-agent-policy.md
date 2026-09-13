# ADR 0014: Tighten-Only Agent Operation Policy

## Status

Accepted. This ADR is an explicit **amendment to ADR 0008 (Graduated Agent
Authority)** and a **companion to
[ADR 0010 (Session Operation Allowlists)](0010-session-operation-allowlists.md)**.
It adds a local, persisted, per-operation-class preference that can only ever
ask for **more** human review than the no-policy baseline. It changes nothing
else: profile budgets, per-mutation checkpoints, witnesses, consent, receipt
redaction, and every ADR 0008 and ADR 0010 boundary remain literal and
unchanged.

## Context

Every relaxation in the Agent Run harness is session-scoped and ephemeral by
design, and that is correct. ADR 0010 gives an operator one direction of
control: a live, in-memory, document- and run-scoped grant that defers review
for one of exactly two non-destructive classes
(`agentOperationAllowlist.ts:60–63`). There is no counterpart in the other
direction. An operator who wants *this browser* to always stop before a canvas
resize, or to never let an agent propose text creation at all, has nowhere to
say so — and nothing they can say survives a reload.

The vocabulary a preference could speak about already exists and is
contractually stable: `AGENT_OPERATION_CLASS_IDS_V1`
(`agentOperationAllowlist.ts:21–43`) is a frozen literal of **21 operation
class ids**, pinned sorted-equal to the capability catalog ids by
`agentOperationAllowlist.test.ts:31–36`. So the harness today has a knob for
2 of those 21 classes, it only ever loosens, and it dies on reload.

## Decision

### A policy is a monotone tightening, never a grant

An **agent operation policy** assigns each of the 21 operation classes exactly
one of three values:

- **`allow`** — the catalog default. It means **no policy opinion**: evaluation
  proceeds exactly as it would with no policy at all. It is deliberately not
  named `permit`, has no expiry, mints nothing, and satisfies no gate.
- **`ask`** — this class always reaches an exact human review before it
  executes, even when an ADR 0010 session grant would otherwise have deferred
  it to a milestone.
- **`block`** — the harness refuses this class before any review surface
  exists.

Strictness ranks `allow < ask < block` (0 / 1 / 2). Every value the policy can
hold moves a class toward **more** review than the baseline; there is no value,
and no code path reading the policy, that can produce less. This is structural,
not a convention: the evaluator's return type
(`'no-policy-opinion' | 'policy-forces-review' | 'policy-blocked' |
'policy-unreadable-forces-review'`) has **no member meaning "defer"**, so no
branch of it can introduce a `defer-to-milestone` that the baseline would not
have produced on its own.

### Why persisting this does not violate ADR 0010's persistence prohibition

This is the load-bearing claim of the change, so it is stated plainly.

ADR 0010 forbids persisting a **grant** — an object that moves review timing
from `review-every-change` toward `review-at-milestones`. Persisting one would
let a relaxation survive a reload, which is exactly the harm the ADR names in
code: *"Bounded in-session lifetime; an abandoned tab must not hold a live
grant."* (`agentOperationAllowlist.ts:93`).

The policy is the opposite object. Every value it can hold moves a class toward
more review, so a **stale persisted policy cannot resurrect authority**. Its
worst case is that the operator is asked to review something they would have
been content to defer — an annoyance in the safe direction, and the exact
inverse of the harm ADR 0010 names.

The two objects also never touch. Separate module, separate type, separate
store, no shared state, and a **one-way import rule**:
`agentOperationPolicy*` may import from `agentOperationAllowlist`;
`agentOperationAllowlist.ts` must **never** import from the policy modules. That
rule is not stylistic. The persistence-prohibition test at
`agentOperationAllowlist.test.ts:188–228` stubs `localStorage` and `indexedDB`
with recording proxies and asserts `expect(touches).toEqual([])` across a full
grant → revoke → expire cycle; a single convenience helper parked in the
allowlist file would pull a persisted store into the module graph that test
guards and break it. This change therefore makes **zero edits** to
`agentOperationAllowlist.ts` and its test, and the prohibition keeps its exact
meaning, unchanged and still passing.

### `ask` beats a session grant, by composition order

Composition, not conjunction. At the one call site, the ADR 0010 grant
evaluation is *guarded by* the policy result rather than combined with it:

```ts
const deferredToMilestone =
  policyDecision === "no-policy-opinion"
  && proposalConsumesMutationV1(response.proposal)
  && evaluateAgentProposalReviewV1(/* … unchanged … */) === "defer-to-milestone";
```

That single leading conjunct is the whole mechanism, and it is the monotonicity
proof at the call site: the policy can only **remove** a `defer-to-milestone`,
never introduce one. When it is `no-policy-opinion` the expression is
byte-equivalent to the ADR 0010 behaviour that preceded it.

### `block` refuses before a review exists

A blocked class is refused at proposal admission, before the review card
renders and before an Approve control exists — not by disabling a button on a
card the operator can already see. There is no proposal card, no preview, and
no approve path for a blocked class.

**A block is not a mutation.** It consumes no budget, counts no mutation, takes
no checkpoint, claims no consent, and invents no new terminal stage. It is
routed through the existing journal + timeline + repeated-rejection machinery,
so a provider that loops on a blocked class terminates the run on the second
identical refusal exactly like any other repeatedly-rejected proposal.

### A null class is not a blocked class

`gimpshop.revert_last_agent_change` deliberately maps to `null`
(`agentStepExplanation.ts:265–267`): native undo of the previous agent edit is
run machinery, not a catalog capability. **No class means no policy entry means
no policy opinion.** The baseline already reviews it; the policy does not
over-block it, and an unknown, non-string, or absent class resolves the same
way.

### Malformed policy fails toward more review, never toward denial or silence

"Fail closed" for a *grant* document means grant nothing. The naive mirror for
a *revocation* document would be revoke everything — but block-everything on
one corrupt string turns a storage glitch into total denial of Agent Run, and
pushes the operator to clear the value to get unstuck, landing them with
**less** review than they had configured. That is a fail-closed rule that fails
open in practice.

The honest closed direction here is: **never less review than the no-policy
baseline, and never a block the operator cannot see.** It is implemented as a
single resolution, `policy-unreadable-forces-review`:

- nothing is blocked;
- every class is forced to review-now, so deferral is suppressed globally and
  the ADR 0010 grant route cannot fire either;
- the stored value is **not rewritten** — a malformed document stays on disk so
  the operator can inspect or export it, and only an explicit human edit or
  **Reset to Catalog Defaults** overwrites it;
- a persistent, non-dismissable notice naming the exact refusal code sits in
  the policy editor and in Run Settings & Privacy until the operator repairs or
  resets.

"Until the operator repairs or resets" means *until the stored document was
actually replaced*, not until the operator tried. The host attempts the write
first and clears the degraded resolution only on `ok`, because a failed write —
quota, private mode, a dead channel — repaired nothing. Flipping to `ready`
regardless would let one toggle, made in order to *add* review, silently retire
the notice and hand milestone deferral back to all 21 classes while the
unreadable bytes are still on disk and return on the next reload. A fail-closed
state is cleared by repair, never by a gesture.

Strictly tighter than baseline on the one axis the policy controls; never
looser; never silent.

The same resolution covers a storage channel that cannot be read at all
(`policy-storage-unavailable`). A browser whose `localStorage` is absent or
throws cannot tell the harness whether a policy was configured, and an
uncertain state resolves to a coded refusal rather than a guess. The named
trade-off: in such a browser Agent Run loses ADR 0010 milestone deferral, and
the operator cannot repair the state because writes fail through the same dead
channel. That is strictly tighter than baseline and blocks nothing, so the
invariant holds; the notice says so in words rather than leaving the operator
to infer it.

### Storage: `localStorage`, and why that choice is the erase-path argument

The policy lives in `localStorage` under `gimpshop:agentOperationPolicy`. The
reason is the local erase path, not convenience: `isGimpshopKey`
(`src/lib/hosted/localPrivacy.ts:26–28`) is

```ts
return key.startsWith('gimpshop:') || key.startsWith('gimpshop.');
```

so **Erase Local Data covers the policy with zero edits to any file outside
this change**. An IndexedDB store would instead require appending a name to the
hand-maintained `PRIVATE_DATABASES` list (`localPrivacy.ts:16–24`) — a list
that is easy to forget, in a file this change deliberately does not touch. The
document is 21 enum values; it does not need a database.

### Import and export

An exported document is `{ schemaVersion, classes, checksum }` — 21 enum values
and a checksum. No timestamps, no ids, no document names, no goal text, no
run data. Import applies a byte cap **before** `JSON.parse`, then strict
validation: known schema version, exactly the 21 known class ids, only the
three known state values, no unknown keys, no duplicate or prototype-polluting
keys, and a recomputed checksum. Every failure is a coded refusal from a closed
set with no repair, truncation, or coercion.

The checksum is `fnv1a64` over the canonical JSON of the class map. It is a
**non-cryptographic corruption check, not an authenticity proof**, and this ADR
does not claim otherwise: it detects a truncated paste or a mangled copy, and
it does not detect a determined forgery. That limitation costs nothing here for
the same reason the receipt argument below holds — the document carries no
secret and confers no authority. A synchronous checksum is also what the
purity split requires: the repo's SHA-256 helpers (`core/digest.ts:31`,
`:46`) are `async` WebCrypto, and a policy parser that must stay pure and
synchronous cannot await one. The existing precedent for exactly this framing
is `projectIntentPlan.ts:454` and its siblings.

Because a document **replaces** the local policy, and a replacement can loosen
the operator's own settings, import lands only after a confirm that names
exactly which classes would move toward **less** review. Monotone tightening
constrains the policy against the catalog baseline, not against the operator's
previous policy: loosening one's own settings is legitimate, but it stays a
deliberate human gesture rather than a side effect of opening a file.

### Receipts get nothing

`AgentRunReceiptV1` and its parser (`agentRunReceipt.ts:22–54`) are
byte-unchanged. The round contract permits a digest of a local structure only
if the change explicitly argues why the digest cannot leak content, and here
the argument fails in **both** directions, so the permission is declined:

- **It hides nothing.** A digest of a 21-slot ternary vector has
  3²¹ ≈ 1.05 × 10¹⁰ preimages — seconds of brute force. Publishing the digest
  is equivalent to publishing the policy.
- **It is a tracking surface.** A stable per-operator policy vector carries up
  to log₂(3²¹) ≈ 33 bits of cross-run linkable identity, riding on every
  receipt that would carry it.

A field that cannot be argued safe in either direction does not ship. The
policy is likewise never placed in a provider request, a companion POST, a
fetch body, or a URL: it is a local review preference, not a planner input, and
this change adds no new outbound content of any kind.

**One honest qualification.** "No new field" is exact, but it is not the same
claim as "a receipt carries no trace of the policy". A run that a looping
blocked proposal terminates writes the existing closed terminal status
`repeated-policy-blocked-proposal` into `terminal.status`, and the run's
journal already records the refused tool. So an exported receipt for *that
particular run* asserts roughly one bit — "this operator's policy blocks the
class behind this tool" — rather than the 33-bit standing vector this section
declined. That is the same shape as the terminal statuses the harness already
publishes for a budget exhaustion or a repeated rejection: it describes what
happened in this run, it is absent from every run the policy did not stop, and
it does not accumulate into a stable cross-run identity. It is accepted on that
basis; a digest, which would ride on every receipt whether or not the policy
did anything, is not.

## Consequences

Policy evaluation is one pure, synchronous, total function
`(resolution, operationClass) → 'no-policy-opinion' | 'policy-forces-review' |
'policy-blocked' | 'policy-unreadable-forces-review'` over a closed union, so
every branch is unit-testable without DOM, storage, timers, or UI. The store is
a separate thin module; the editor and the capability gallery are renderers
over already-resolved props and never read storage themselves.

Two operator-visible consequences follow from the tighten-only shape. A live
ADR 0010 grant on a class the operator has set to `ask` will visibly not defer
— that is the intended outcome, and the run surfaces a `policy-required-review`
timeline entry so it never reads as a grant that silently failed. And a
persisted policy is per-browser-profile, not per-account: it does not sync, and
it is cleared by Erase Local Data along with every other `gimpshop:` key.

The policy adds no wall-clock time, no ids, and no timestamps. A tighten-only
document needs none, and each one would be another fingerprint bit.

## Compatibility

ADR 0008 profile budgets, ADR 0010 session allowlists and their trust dial, the
per-mutation checkpoint and witness machinery, Procedure M / V1–V3 procedure
execution, and receipt redaction are all unchanged. With no policy stored — the
state of every existing installation on first load — evaluation returns
`no-policy-opinion` for every class and the harness behaves byte-identically to
its pre-policy self. The class vocabulary is ADR 0010's, unmodified: this ADR
adds no class, removes none, and does not change which classes are
allowlistable.

## Rollback

Stop offering the policy editor and stop reading the key. Evaluation then
returns `no-policy-opinion` for every proposal and the harness degenerates to
ADR 0010 behaviour exactly. The only durable artifact is one `localStorage`
key; leaving it in place is harmless (nothing reads it) and removing it is a
single `removeItem`, already covered by Erase Local Data. There is no
migration, because a policy that is never read cannot change an outcome.

## Evidence

Unit coverage exercises: the default policy covering exactly the 21 ids of
`AGENT_OPERATION_CLASS_IDS_V1`, all `allow`; monotonicity over all 21 classes ×
3 states, with `no-policy-opinion` the only non-tightening result; `null`,
unknown, and non-string classes resolving to `no-policy-opinion` and never to
`policy-blocked`; every closed parse-refusal code being reachable (bad shape,
unsupported version, unknown class, unknown state, oversized document,
checksum mismatch, `__proto__` key); a parse failure resolving to
`policy-unreadable-forces-review` for every class and never to
`policy-blocked`; frozen returns with no input mutation; export → import
round-tripping byte-identically and a one-character tamper failing the
checksum. Store coverage exercises: an absent key yielding catalog defaults
with **no write**; a corrupt value yielding the degraded resolution **without
rewriting the stored value**; `localStorage` undefined and `setItem` throwing
(quota) yielding coded results rather than throws. Editor coverage exercises:
21 rows rendered, the gallery badge copy for `ask` and `block`, the
non-dismissable degraded notice, and the loosening confirm listing exactly the
classes that move toward less review.

### Evidence Limitations

The tests described above were executed in the lane that introduced this ADR
and passed (37 assertions across the three files, plus the pre-existing
allowlist, step-explanation, receipt, capability-browser, and Agent Run
workspace suites over the same surfaces — notably the ADR 0010
milestone-deferral cases, which pass unchanged and are therefore evidence that
the new leading conjunct is a literal no-op when the policy holds no opinion).
The **full** suite, both Playwright suites, and the bundle gates were NOT run:
IMP18 shipped under an explicit owner verification waiver, and cross-lane
integration is verified after the merge train, not in-lane. This ADR makes no
claim about provider quality or about hostile-input coverage beyond the tests
that have actually passed, and no contract in this document is runtime
execution evidence — in particular, nothing here has been exercised against a
real browser's storage under quota pressure or with storage blocked. The
export checksum is explicitly not an authenticity or tamper-resistance claim.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0014 — tighten-only agent policy.** Persisted Block remains a permanent tightening. **A persisted `ask` also remains absolute for Instant: it makes Instant unavailable for that plan and admission refuses with `persisted-ask-not-overridable`.** The Instant gesture creates no policy row, shadows none, and cannot survive the session; the evaluator's four-member return type is unchanged and gains no "defer" member. An unreadable policy fails closed. This amendment adds no loosening to ADR 0014 — it only records that a session posture cannot reach past a stored `ask`.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> Only a live opaque ADR 0087 grant may satisfy a stored `ask` for its bound
> exact Autopilot call. Persisted `block` and unreadable policy remain absolute;
> no policy row is written, loosened, shadowed or reinterpreted, and
> `no-policy-opinion` keeps its existing meaning. Ordinary Ask and every other
> posture retain this ADR's current policy behavior.
