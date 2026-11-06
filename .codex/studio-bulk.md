# Local Studio Bulk Jobs

Read first: [AGENTS.md](../AGENTS.md), [PLAN.md](../PLAN.md), and the
[asset workflow](../docs/STUDIO_ASSETS.md). The independent client workflow is
[Studio Proof](../docs/CLIENT_SELECTS.md).

## Scope and ownership

Base `042ca2b0a`; checkout `astra-studio-batch`, branch
`codex/studio-batch-20261106`. The batch lane owns `scripts/studioAssets/`
except `pixels/`, this spec, `docs/STUDIO_ASSETS.md`, and exactly two additive
npm registrations: `studio:assets` and `studio:proof`. Pixel transforms and
client proof have independent owners. Central indexes, PLAN, qualification,
and merge belong to the orchestrator. No pinned producer is modified.

The requested jobs add exact transparent trim/padding, actual native-scale
logo marking, and independent client proof/selection collection. Existing
`graphicsPack` primitives supply strict source admission, straight-RGBA decode,
exclusive output writes and bounded filesystem access; `graphicsIntake`
supplies ordered snapshots. These are reused without changes.

## Contract

Flat operator-approved folders only. Source/container/colour admission, explicit
sRGB assumptions where needed, bounded entries/bytes/pixels/work/storage,
case/Unicode/basename collision refusal, no symlinks/hardlinks, fresh external
output directory, no overwrite or resampling of delivered images. Record
ordered skipped/held/delivered entries, source and logo SHA identities, native
crop/placement/dimensions and visibility evidence. Resource and identity failures
are fatal. Held rows require explicit partial opt-in. A completion marker is
written last after source and output fences; unsuccessful runs are incomplete.

The offline proof shows every outcome, non-white transparency checkerboards,
native coordinates and before/after mark crops. Current verification recomputes
derivation from original bytes, checks exact output inventory and receipt/proof
bytes, and detects changed input sets. It is integrity checking, not signed
provenance or semantic approval of a logo's appearance.

## Validation and handoff

Use Node 24 first in PATH; run focused script typechecking, lint and bounded
Vitest suites, including changed sources, tampered outputs/receipts, dirty
folders, extra files, strict/partial holds and source identity changes. External
real inputs and visual samples stay under the supplied research qualification
folder. No binary fixtures, generated outputs or temporary sibling copies are
committed. No full gate, provider, server, new dependency, push or deployment.
Report local commands and outcomes separately from orchestrator qualification.

## Local implementation evidence — 2026-11-06

The pixel dependency is the sibling lane's real implementation at `ef4eace72`;
its source was temporarily copied for local tests and is not owned or committed
by this lane. The proof CLI was likewise copied only to smoke-test its exact npm
registration. Integrate the pixel commit before this lane and integrate the proof
lane for `studio:proof`. The two npm commands are registered exactly as requested.

- Focused Vitest: 22 wrapper cases plus 32 sibling pixel cases, 54 passing.
- Focused TypeScript closure and owned-file ESLint pass. The broad scripts
  typecheck reports 43 errors in unchanged General Image files; no studio error.
  This lane does not claim a green repository gate and does not alter those files.
- Two guard mutations (strict completion and source identity) cause the intended
  regression tests to fail; source restoration was checked by SHA-256.
- Final real-input samples: 24 native photographs marked and current-verified;
  15 trim images produced and current-verified. All 15 decoded output RGBA hashes
  match the frozen independent oracle. All 24 source/logo identities, native
  dimensions and placements match frozen expectations. Qualifications explicitly
  exercise `--assume-srgb`; no profile conversion is claimed.
- Chromium `file://` review: all 24 mark and 15 trim rows present, no page errors,
  native mark crops and 2× view usable, actual artwork native checkerboard view,
  and no page overflow at 390 CSS pixels. Samples remain outside Git.

Evidence directory:
`/Users/josenunez/Projects/Photo Editor Research/studio-bulk-20261106/qualification/batch/`.
Use `mark-final/` and `trim-final/`; earlier folders are provisional outputs from
before proof-layout changes. The external records contain timing/RSS, frozen
oracle comparisons, mutation logs, browser screenshots and focused test logs.
Production marking measured about 18 seconds for 24 photos and about 924 MB peak
RSS; trim production measured about 6 seconds and 510 MB. These are local samples,
not universal performance promises. The 1.5 GiB RSS and 15-minute guards are checked
between bounded operations, not preemptive operating-system limits.

> **DEVIATION (implementation, 2026-11-06):** Existing pack output checking is
> opaque-only and inherits the 32 MiB source limit. Native marked photos and
> transparent artwork instead use the existing `encodeRgba8Png` / `decodeRgba8Png`
> roundtrip directly, with exact expected-artifact comparison and wrapper-owned
> bounds. No pinned producer was edited. Recoverable quality failures come from
> the pixel contract or source admission; decoder/allocation failure is fatal.

Central indexes (`scripts/README.md`, `docs/README.md`, `.codex/README.md`), PLAN,
changelog and combined qualification remain with the orchestrator as assigned.
No provider/server/new dependency/full gate/push/deployment was used.
