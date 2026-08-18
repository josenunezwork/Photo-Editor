# North star: Creative Studio (written retroactively 2026-08-17)

## Why this file exists late

`CLAUDE.md` requires the spec before the implementation. This program did not get one: the
Creative Studio lanes were built across ~24 worktrees on 2026-08-17 with no committed spec and no
`PLAN.md` entry. This file records the contract the code already implements, so the program stops
being undocumented while it is still unfinished. It is a description of built work, not a plan for
unbuilt work — where the two differ, the code is authoritative and this file is the bug.

## Read first

Binding, in order:

1. `AGENTS.md`
2. `CLAUDE.md`
3. `PLAN.md` — the Creative Studio program entry
4. `docs/adr/0035-creative-studio-zero-authority-candidates.md` — the load-bearing authority ADR
5. `docs/adr/0037-creative-studio-local-publication.md` — publication (SHIPPED and wired). The
   earlier `0037-creative-studio-reviewed-publication.md` was deleted with its unreachable chain;
   see that ADR's "Superseded parallel design" section.
6. `docs/adr/0036-user-initiated-file-system-access-write-back.md`
7. `docs/ARCHITECTURE.md` — Agent Run's authority boundary, which this must not widen

## The thesis

Agent Run is a good pair of hands and a poor art director. It executes bounded, reversible,
consented operations against exact targets, and it has no vocabulary for a brief, a direction, a
critique, or a deliverable. Adding those to the Agent Run modal would produce a larger control
panel, not a better designer.

Creative Studio is a separate surface that supplies the missing layer — structured intake,
several genuine directions, visible reasoning, explicit human selection — while Agent Run stays
underneath as the protected transaction kernel. The Studio proposes; only the person selects; only
the existing checked executor mutates.

## The authority rule (the whole point)

The model may author **exact** design values — coordinates, boxes, palettes, type scales — but only
inside **zero-authority candidate specifications**. A specification cannot mutate a document. It is
compiled and rendered locally into a disposable artifact. The person sees the exact preview and its
verification record, and only then may a one-use activation carry that exact candidate to the
checked executor.

Consequences the code already enforces:

- A serialized Studio DTO never carries authority. Capabilities are private and unforgeable; there
  is no public token constructor.
- The candidate executor is importable only from the canvas boundary
  (`ui/canvas/studioCandidateMaterializer`), so a DTO can never name it.
- Publication targets a **new** document. `studioEditorPublicationWitness` holds state-owned proof
  of that, and `documentFileHandleRegistry` supplies the negative fact that a new tab has no
  backing handle.
- Preview and evidence must be *presented* before approval is accepted; approval binds to the
  exact candidate digest and source revision, and a stale source refuses.
- Studio bytes stay off the install path: the workspace and artifact modules are pinned to
  on-demand chunks by exact module path, and the chunk policy names them explicitly so a future
  similarly named module is not silently admitted.

## Shape

```
brief + references  →  council directions  →  candidate specs (zero authority)
                                                     ↓
                                        local compile + render (disposable)
                                                     ↓
                                    evidence pack + local QA  →  human selection
                                                     ↓
                                    one-use activation  →  checked executor  →  new document
```

## Lanes and where they live (2026-08-17)

Assembled on `codex/creative-studio-integration` (41 commits ahead of `main`):

- **Contracts and grammar** — `studio/contracts.ts`, zero-authority artifact grammar.
- **Council** — `council/creativeCouncil.ts` plans three directions and validates that each
  candidate uses only its direction's bounded preset set.
- **Candidates** — `candidates/compiler.ts` + `render.ts`, canonical direction presets, and one
  shared percentage-to-pixel mapping (`frameMapping`) used by both authoring and verification so
  the two cannot drift.
- **Materialization** — `prepareCandidate`, `coverCrop`, `materializationMapping`,
  `creativeStudioArtifactController` (review lifecycle, zero authority),
  `creativeStudioCanvasArtifactHost` (binds the controller to the WebGL compositor).
- **Workspace** — `ui/creativeStudio/CreativeStudioRoot.tsx`, a five-stage local workspace
  (Brief → References → Directions → Refine → Deliver) reached through `AppShell`/`MenuBar`.
- **Evidence** — bounded creative evidence and its ladder.
- **Editor lanes that shipped alongside** — editable layout frames and bounded text, local 3D LUT
  assets, tonal controls, checked heal, checked local segmentation, exact in-place saving,
  the exact recipe recorder, plus the first-use-only bundle boundaries.

Committed but **not** integrated, one branch each:

| Lane | Branch | Head |
|---|---|---|
| Publication capability boundary | `codex/studio-contracts` | `729f405` |
| Reviewed publication authority + ADR 0037 | `codex/studio-publication-authority` | `fcd154d` |
| Integrity-tagged storage | `codex/studio-storage-rebase` | `c71978b` |
| Publication preparation | `codex/studio-materializer-final` | `aa0a2c3` |
| Creative evidence ladder | `codex/studio-evidence` | `26ed828` |
| Brief intake | `codex/studio-brief` | `46bae8c` |
| Coordinator | `codex/studio-candidates` | `88166f1` |
| Alternate workspace UI | `codex/studio-ui` | `c667d23` |

## Assembly status (2026-08-17)

`codex/studio-finish` forks the integration tip and carries the reconciliation:

- **Publication chain integrated** — activation, authority, host, witness, issuer, canvas
  executor, materializer, preparation, and integrity-tagged storage now compile and test together
  on one branch. It is still **wired to no caller**, so no new mutation authority is live.
- **`publicationActivation.ts` resolved.** Three distinct versions existed (82, 105, 114 lines);
  the 114-line contracts-lane version is canonical, being the only one built alongside the rest of
  the chain. Porting it needed the two opaque publication tokens restored to `contracts.ts` and
  `documentReplacementEpoch` carried through `immutableRuntime` — and `sameRuntime` now compares
  that epoch, which can only refuse more, never admit more.
- **`coverCrop` / `materializationMapping` resolved.** The assembled stack's
  `coverCropStudioRgba8V1` wins over the lane's `coverCropRgba8V1`: it samples bilinearly through
  the linear/sRGB conversion and validates its byte budget, where the lane's copy did neither.
- **Front door resolved.** `ui/creativeStudio/CreativeStudioRoot.tsx` is the live one; the
  `codex/studio-ui` alternate is dropped, not merged.
- **Intake integrated.** Storage integrated with its HMAC integrity tag.

## Known open work (updated 2026-08-17, after the CS0 reconciliation)

> The five items previously listed here are resolved or obsolete. The reconciliation deleted the
> unreachable reviewed-publication chain and the peer's local-publication design shipped wired, so
> "nothing calls the publication chain" and "the Studio does not yet publish" are no longer true.
> `publicationActivation.ts` no longer exists. What follows is what is actually open.

1. **The Deliver stage publishes.** A human gesture mints a one-use intent, and a synchronous
   mutation tail under a cross-tab Web Lock installs a **new** unsaved editable tab, leaving the
   source untouched. Rollback and quarantine are implemented and tested.
2. ~~**`creativeStudioAgentRunHandoff.ts` has no production caller.**~~ **RESOLVED — wired.** The
   Delivery stage's placeholder button is now live as "Draft This Direction as an Agent Run Goal",
   calling `offerCreativeStudioSelectionToAgentRunV1` over a new non-consuming controller read,
   `readCreativeStudioSelectedDecisionEvidenceV1`. It drafts a goal and starts nothing, and it does
   not spend the approval — Create Editable Document remains the only document-changing gesture.
   Proven end to end against a real review in `src/app/creativeStudioAgentRunHandoffWiring.test.ts`;
   see ADR 0037 for the reasoning and the three asserted properties.
3. **Three modules survive deliberately unwired and inert:** `storage/creativeStudioDatabase.ts`,
   `storage/studioStorageIntegrity.ts`, `intake/localIntake.ts`. They import only
   contracts/evidence/idb/exactData, never an authority lattice. `studioStorageIntegrity.ts` has
   **no test file** — its sign/verify path has never had an assertion run against it, which must be
   fixed before anything adopts it.
4. **The coordinator lane (`codex/studio-candidates`) is still unresolved.**
5. **The evidence lane's restructure is deferred** (`codex/studio-evidence`).
6. **The council is still deterministic local presets.** CS4a makes a layout a parsed, digested
   artifact rather than a preset whitelist entry, but `verifyDirections` still requires byte-identity
   with a locally regenerated set, so only regenerable local provenance is admitted. Genuine
   independent directions are CS4b.

## Verification (branch `codex/studio-finish`)

Green: `tsc`; Vitest **9,296 passing / 3 skipped across 746 files**; `docs:check` (81 Markdown
files, 45 mirrored tokens, 61 ops); `ui:contract:check` (7 rules); `automation:artifacts:check`;
`agent:parity:check` (**416 decisions · 198 Agent Run · 135 reviewed-local · 83 manual-only**);
`hosted:check` (19 artifacts); production build.

**Red: the bundle byte budget**, and it is pre-existing stack debt, not this reconciliation.

| | install-precached | non-Agent on-demand |
|---|---|---|
| `main` | 1104.05 / 1115.00 kB ✅ | within budget ✅ |
| stack at `bab6445` (baseline) | 1115.04 ❌ (+0.04) | 340.63 / 320.00 ❌ (+20.63) |
| `codex/studio-finish` | 1115.06 ❌ (+0.06) | 340.63 ❌ (+20.63) |

The whole publication reconciliation costs **0.02 kB gzip**. The overage arrives with the Studio
program itself, which introduced the `creative-studio-lazy` class. Do not hand-tune the constants
to hide it: the in-flight LiteRT lane removes the unreachable JSPI and threaded runtimes and
retunes this class to a 192.12 kB baseline, which resolves it properly.

Not yet run: privacy-dist and both Chromium browser suites.

## What this program deliberately does not claim

It does not claim senior-designer quality. The evidence ladder proves contracts, bounds, and
refusals; it cannot prove taste, brand fidelity, or client readiness. Any such claim needs blinded
professional review, which has not happened. Generated assets, cloud collaboration, CMYK and
prepress, multiple autonomous writers, and automatic winner selection are all out of scope.
