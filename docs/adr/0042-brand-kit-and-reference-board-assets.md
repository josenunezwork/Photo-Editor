# ADR 0042: Brand Kit and Reference Board Are First-Class Local Assets

## Status

Accepted for the Designer Team program (DT0). Implemented by DT4; DT0 decides the
authority shape and the privacy boundary first.

## Context

Three facts about the current build sit badly together. `BrandPolicyV1` exists in the
Studio grammar with colours, font families and rules — and the workspace passes
`brandPolicy: null`, so it is never populated. Reference images are validated, hashed,
and reduced to a digest plus a filename, so they influence nothing at all. And three
modules that would fix both — `storage/creativeStudioDatabase.ts`,
`storage/studioStorageIntegrity.ts`, `intake/localIntake.ts` — are complete, tested (with
one gap noted below), and deliberately unwired.

Meanwhile nothing persists between sessions: no brand, no references, no record of what
the person chose last time. An assistant that cannot remember the brand cannot be anyone's
designer.

## Decision

The brand kit and the reference board become **first-class local assets**: persisted,
integrity-tagged, editable in the app, and readable by the Studio and the council.

**They are written by human action only.** A provider response can never create or amend a
kit (ADR 0041). Import is a human gesture; edits are human edits; deletion is human.

**Storage is local and integrity-tagged.** Rows live in the existing IndexedDB database
module and carry an HMAC tag from `studioStorageIntegrity.ts`. Wiring that module is
conditional on it gaining a test file: its sign/verify path has never had an assertion run
against it, and adopting an untested integrity primitive is worse than adopting none,
because it looks like a guarantee.

**Reference images stay local by default.** DT0 ships `ReferenceFactsV1` — a closed,
bounded, locally computed description (ranked palette with coverage, luminance
percentiles, contrast class, warmth, chroma, saliency box, aspect) with a stated legend.
Facts carry no pixels, so sending them to a provider is ordinary text egress. Sending an
*image* remains a separate, itemised consent under the ADR 0023 pattern, and the copy must
name the image and its role.

**Reference facts are a value source, not a value channel.** `DesignColorSourceV2` can
name `{ source: 'reference', digest, rank }`, which resolves to a colour extracted from
the operator's own image. A model selects a rank; it never states a colour.

**Taste memory is closed and local.** Selections and rejections are recorded as
`{ briefDigest, chosenSpecDigest, rejectedSpecDigest, findingsSnapshot }` and summarised
into closed preference facts for a council prompt ("prefers high-contrast type"; "rejected
centred layouts 4 of 5"). Free-text notes about the person are never synthesised, and the
memory never carries a design value — only which bounded option won.

**The kit travels with the work.** A project file may carry its design system, so
reopening a document reopens its brand. Nothing about that grants the file authority: it
is data the app reads, exactly like a layer.

## Consequences

The Studio's brief stops being four fields with a null brand, and candidates can be
measured against a real palette rather than a two-colour system fallback.

Persistence adds a privacy surface that did not exist. It is local-only (no backend
beyond the existing hosted proxy, which never sees kits), it is deletable from the UI, and
`privacy:inspect:dist` continues to gate what may reach the network.

The three inert modules stop being mystery dead code. Until DT4 lands they remain
inert-by-design and PLAN.md must keep saying so.
