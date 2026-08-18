# DT4 — Brand kit, reference board and taste memory

Lane spec for `.codex/north-star-designer-team.md` DT4. Branch: `dt4-brand-memory`, cut from DT0's
tip. Authority boundary: `docs/adr/0042-brand-kit-and-reference-board-assets.md`.

## Goal

The harness remembers nothing. `brandPolicy` is `null` from the workspace, reference images are
reduced to `{digest, filename}` and influence nothing, and no record of what the person chose
survives the session. DT4 makes the brand kit and the reference board **first-class local assets**
and fills the two ports DT0 pinned but left empty: `BrandKitFactsV1` (the evaluator port's brand
shape) and `ReferenceFactsV1` (the reference-analysis port).

Nothing in this lane grants authority. Nothing it writes can be written by a provider. No pixels
leave the browser: reference *facts* are computed locally and are text; image egress is a separate
itemised consent that this lane does not implement.

## Deliverables

### 1. `studioStorageIntegrity.ts` gets a test file — first, and as a gate

ADR 0042 makes wiring the integrity module conditional on it gaining a test file: its sign/verify
path has never had an assertion run against it, and *adopting an untested integrity primitive is
worse than adopting none, because it looks like a guarantee*. So the test lands before the wiring:

- sign/verify round trip for every closed `kind`;
- tamper detection on every field of a signed statement (added key, removed key, changed value,
  reordered array, type substitution);
- **kind separation** — a tag signed for one kind never verifies under another;
- **key separation** — two integrity instances over different database names never cross-verify;
- key persistence — a second instance over the same database reuses the stored key, so tags survive
  a reload;
- refusal on malformed input: a non-hex tag, a short tag, an uppercase tag, a non-string tag, and a
  statement that cannot be canonicalised all return `false`/`null` rather than throwing;
- degraded environments: no `IDBFactory` (in-memory key) and no `crypto.subtle` (sign returns
  `null`, verify returns `false`) — a missing primitive must fail closed, never silently pass.

### 2. Brand kit grammar — `studio/brand/brandKit.ts`

`BrandKitV1`: a closed, exact-key, bounded, refusing grammar for what a person types about their
brand.

```
BrandKitV1 {
  version: 'brand-kit-v1', kind: 'brand-kit',
  name,                                        // bounded, NFKC, printable
  colors:       [{ slot: <8 closed ids>, hex }] ≤ 8,   // ARRAY POSITION is the index
  fonts:        [{ slot: <4 closed ids>, family }] ≤ 4,
  typeScale:    [{ id: <DesignTypeStepIdV2>, sizePm, lineHeightBp, trackingBp, weight }] ≤ 6,
  spacingScale: [{ id: <6 closed ids>, pm }] ≤ 6,
  voice:        [<8 closed ids>] ≤ 6,
  doNot:        [<8 closed ids>] ≤ 6,
}
```

Structural rules, all refuse-whole:

- every list is in **canonical id order** (an order-preserving subset of the shipped id list), so a
  positional index is legible from the set alone and one kit has exactly one digest;
- slot ids unique; `hex` is lowercase `#rrggbb` only — an uppercase hex is refused, not lowered;
- the type scale is a **ladder**: `sizePm` strictly decreases down the canonical id order, because a
  scale whose steps are not ordered is not a scale;
- the spacing scale strictly increases for the same reason;
- units are V2 units exactly (`sizePm` permille of the canvas min edge, quantum 10; `lineHeightBp`
  bp of size; `weight` 100…900 step 100), so DT1 can lift a kit step into a `DesignTypeStepV2`
  without a conversion that could drift.

Why positional colour indices: `DesignColorSourceV2` names `{ source: 'brand', index }`. The index
is the array position, so reordering a kit changes what an already-authored spec means — which is
exactly why a spec pins `brandKitDigest`. Documented, tested, and the reason the canonical-order
rule exists.

Produced from a kit: `brandKitFactsV1(kit) → BrandKitFactsV1` (the evaluator port's shape),
`resolveBrandColorV1(kit, index)`, `resolveBrandFontV1(kit, index)` (null, never a fallback value,
when an index does not resolve), `canonicalBrandKitV1`, `digestBrandKitV1`, and
`describeBrandKitV1` — the deterministic, self-describing text form a council prompt carries.

### 3. `computeReferenceFactsV1` — `studio/references/computeReferenceFacts.ts`

A **pure** function from straight sRGB pixels + dimensions + role to the `ReferenceFactsV1` DT0
pinned. New module beside `referenceFacts.ts`; that file is read-only for this lane.

- deterministic sampling: one integer stride derived from the pixel count, no randomness anywhere;
- ranked palette by coverage via median-cut over a 5-bit histogram, total-ordered comparators, ties
  broken by packed key then hex, boxes with an identical rounded hex merged;
- `coverageBp` floored so the ranks stay non-increasing and the sum stays within the whole;
- luminance mean and p05/p50/p95 (WCAG relative luminance), contrast class from the p95−p05 spread;
- signed warmth from the mean linear red−blue difference;
- chroma p95 plus an **upper-trimmed** mean (see below);
- `saliency: null`. The segmentation-backed version is recorded as a follow-up, not attempted: that
  model is heavy and human-review-gated, and DT4 is a data lane.

Output must satisfy DT0's parser by construction, and the test asserts it does.

**The trimmed mean is a deliberate, documented choice.** `parseReferenceFactsV1` refuses
`meanChromaBp > p95ChromaBp`. A plain mean can legitimately exceed its own 95th percentile on a
near-monochrome image with one saturated accent — a very common reference board image. Clamping the
plain mean would be repair, and repair is banned. So the produced statistic is the mean over the
samples at or below p95, which satisfies the invariant *by construction* rather than by correction.
Recorded as a follow-up for DT0's grammar to either bless or relax.

### 4. Persistence — durable, integrity-tagged, deletable

`creativeStudioDatabase.ts` gains three **session-independent** stores at schema v3, beside the four
session-scoped v2 stores it already owns:

`brand-kits-v3`, `reference-assets-v3`, `taste-events-v3` — all digest-keyed, all carrying an
`studioStorageIntegrity` tag over `{kind, digest, canonical, createdAt}`.

- one shared private helper backs all three, so three concerns do not become three hand-copied
  transaction bodies in a file that is already dense;
- **no tag, no row**: if `sign` returns null the write fails rather than storing an untagged row, so
  the tag is a guarantee and not decoration;
- a row whose tag does not verify, whose canonical form does not re-parse, or whose digest does not
  recompute reads back as `corrupt` and is not returned;
- caps are enforced and reported as `quota-exceeded`, never as a silent eviction of an asset a
  person typed;
- everything is deletable (`deleteBrandKit`, `deleteReferenceFacts`, `clearTasteMemory`);
- the ephemeral (no-IndexedDB) path mirrors the persistent one, as the existing stores do.

Human-written only is enforced two ways: nothing under `automation/provider/**` or `studio/council/**`
imports these modules, asserted by a source-scanning boundary test in the house style; and the write
methods admit only parser-produced records.

### 5. Taste memory — `studio/memory/tasteMemory.ts`

Records `{ briefDigest, chosenSpecDigest, rejectedSpecDigest, findingsSnapshot }` plus a **closed
attribute projection** of both specs, and summarises a history into closed preference facts.

The attribute projection is the part the prompt's shape implies but does not state: "rejected centred
layouts 4 of 5" cannot be derived from two digests. So at record time each spec is projected into a
closed `TasteAttributeIdV1` vocabulary (`centred-headline`, `high-type-size-contrast`, `dark-ground`,
`gradient-fill`, `brand-palette-only`, …) by a pure function over the V2 spec and the DT3 findings.
The memory therefore stores **which bounded option won**, never a design value and never free text
about the person.

- retention and expiry mirror `project/memory`'s outcome exemplars (90 days, `expiresAt` derived and
  re-checked on parse);
- `summariseTastePreferencesV1` emits a fact only with ≥3 events of evidence and a ≥60 % margin;
  ties never emit; ordering is deterministic; output is capped;
- `rankSpecsByTasteV1` re-orders candidate directions from those facts, scoring by evidence weight,
  tie-broken by digest — the same deterministic, closed-classification-only discipline as
  `rankOutcomeExemplarsV1`;
- `describeTastePreferenceFactsV1` renders the facts through a frozen system-authored label table.

**Why a parallel store rather than `project/memory`'s.** The ranking *precedent* is extended: same
retention model, same expiry-on-parse, same closed-classification-only rule, same deterministic
tie-break shape, same "digest recomputed on verify" integrity. The *store* is not shared, because
`OutcomeExemplarV1`'s grammar is Agent-Run-shaped end to end — `taskPack`, `assetClass`, `effects`,
`capabilityId`, `mutationBand` — and none of those describe a design choice. Reusing the row type
would mean widening a shipped Agent Run grammar with design fields that its own readers would then
have to admit and ignore, which is exactly the parity-regression shape this repo has been bitten by
three times. Sharing the Studio's own database keeps the assets in one deletable place.

## Non-goals

- No UI. The data layer is the deliverable; a Brand panel is recorded as follow-up work.
- No image egress, no consent copy, no provider call, no council prompt assembly (DT2 owns that).
- No saliency box (needs the segmentation model; recorded).
- No per-project design-system file inside `.gimpshop` (needs the project-file schema, its migration
  and its round-trip suite; recorded).
- No evaluator implementations (DT3), no compiler or renderer (DT1).
- No change to Agent Run, its policy, or its authority.

## Acceptance criteria

- `studioStorageIntegrity.ts` has a test file that fails if sign, verify, kind separation, key
  separation, or the fail-closed paths regress.
- A brand kit round-trips: parse → canonical → digest → store → load → identical value; every
  structural rule has a table-driven refusal case.
- `computeReferenceFactsV1` is deterministic (same pixels twice, and a copied buffer, produce
  byte-identical canonical facts) and its output is admitted by `parseReferenceFactsV1`.
- A stored asset with one flipped byte in any field reads back `corrupt`, not `loaded`.
- Taste summarisation respects its evidence floor, its margin, its cap and its ordering, and emits
  nothing from a single event.
- Gates green: `npm run typecheck`, `npm run test`, `npm run docs:check`, `npm run build`,
  `npx vite-node scripts/check-bundle-budget.ts`. The bundle is unchanged: every module this lane
  adds is inert — no production importer — exactly as DT0's grammar is.
