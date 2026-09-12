# Creative Studio and the Designer Team

> Historical record, editorially revised on 2026-09-12 from the `PLAN.md` content at
> `ecf9920c7af20e19a1ec2885aa25741a86d1c656`. The entries remain oldest first and retain their
> original milestone headings, dates, evidence, acceptance criteria, status markers, and open work.
> Relative terms such as “now”, “today”, and “next” describe the period recorded by the entry; they
> are not present-day product claims. The live plan is [`PLAN.md`](../../PLAN.md), which also indexes
> these archives.

The zero-authority design surface and the DT0–DT8 program that turned it into a measured design team.

---

## Creative Studio — the design surface (2026-08-17) ⚪

*Status note (2026-09-02): the built surface landed and is green. The unbuilt remainder (CS1, CS2, CS3b/c, CS5–CS7) is tracked in `.codex/creative-studio-finish-plan.md`, not here.*

Spec: **`.codex/north-star-creative-studio.md`** (written retroactively — the program was built
without one, contrary to `CLAUDE.md`; that is recorded as a process failure, not excused).

A separate local workspace that supplies what Agent Run structurally lacks — a brief, several
distinct directions, visible verification, and explicit human selection — while Agent Run remains
the protected transaction kernel underneath. The governing rule (**ADR 0035**): the model may author
exact design values, but only inside zero-authority candidate specifications that cannot mutate a
document. Specs are compiled and rendered locally into disposable artifacts; the person sees the
exact preview and its evidence; only then may a one-use activation reach the checked executor.

**Assembled on `codex/creative-studio-integration`** — 41 commits, 240 files, +15,643 / −1,095 vs
`main`. Contracts and artifact grammar; the creative council (three directions, each candidate
validated against its direction's bounded preset set); the candidate compiler and renderer sharing
one percentage-to-pixel mapping with verification so the two cannot drift; the artifact controller
and its canvas host; the five-stage workspace reached from `AppShell`/`MenuBar`; bounded creative
evidence and its ladder. Alongside it the editor lanes that shipped in the same wave: editable
layout frames and bounded text, local 3D LUT assets (**ADR 0038**), tonal controls, checked heal,
checked local segmentation, exact in-place saving (**ADR 0036**), the exact recipe recorder, and
first-use-only bundle boundaries for the workspace and segmentation.

**Committed but not integrated**, one branch each: publication capability boundary
(`codex/studio-contracts` `729f405`), reviewed publication authority and **ADR 0037**
(`codex/studio-publication-authority` `fcd154d`), integrity-tagged storage
(`codex/studio-storage-rebase` `c71978b`), publication preparation
(`codex/studio-materializer-final` `aa0a2c3`), the evidence ladder (`codex/studio-evidence`
`26ed828`), brief intake (`codex/studio-brief` `46bae8c`), the coordinator
(`codex/studio-candidates` `88166f1`), and an alternate workspace UI (`codex/studio-ui` `c667d23`).

**Reconciled on `codex/studio-finish`** (forked from the integration tip, so the lanes could be
merged without disturbing a concurrently active worktree). The publication chain — activation,
authority, host, witness, issuer, canvas executor, materializer, preparation, integrity-tagged
storage — now compiles and tests together on one branch, alongside brief intake. Three ambiguities
were decided rather than deferred: `publicationActivation` had three versions and the 114-line
contracts-lane copy is canonical; the duplicated cover crop resolves to the stack's
`coverCropStudioRgba8V1`, which samples bilinearly through the linear/sRGB conversion where the
lane's copy did not; and `ui/creativeStudio/CreativeStudioRoot.tsx` is the front door, with the
`codex/studio-ui` alternate dropped.

**Why this remains 🔵 rather than ✅:**

1. **Nothing calls the publication chain.** Wiring it is the step that grants new authority, so it
   needs ADR 0037 review before, not after.
2. The **coordinator** (`codex/studio-candidates`) is deliberately not integrated: it wants
   `publicationActivation` re-exported from the studio barrel, which was deliberately removed so
   the inert grammar cannot drag publication authority into an ordinary workbench, and it expects a
   `render` port and `activationLifetimeMs` budget that no longer exist.
3. The **evidence restructure** (`codex/studio-evidence`) is deferred — genuine new capability, but
   it restructures working code another session is actively building on.
4. The Deliver stage is honestly disabled and says so — the Studio does not publish yet.
5. **The bundle byte budget is red** (below).

**Verified on `codex/studio-finish`:** `tsc` clean; full Vitest **9,296 passing / 3 skipped across
746 files**; `docs:check` (81 Markdown files, 45 mirrored tokens, 61 ops); `ui:contract:check`;
`automation:artifacts:check`; `agent:parity:check` (**416 decisions · 198 Agent Run · 135
reviewed-local · 83 manual-only**); `hosted:check` (19 artifacts); production build clean. Two
suites red since the hardening landed were repaired (`bab6445`).

**The bundle gate was red because of the program, not the reconciliation.** `main` is green
(install-precached 1104.05/1115.00). The stack is over on two classes, and the numbers are the same
before and after the reconciliation: install-precached 1115.04 → **1115.06** kB, and non-Agent
on-demand **340.63 / 320.00** kB, unchanged. The whole publication merge costs **0.02 kB gzip**. The
overage arrives with the `creative-studio-lazy` class the Studio program introduced. It should not
be papered over by editing the constants: the in-flight LiteRT lane drops the unreachable JSPI and
threaded runtimes and retunes this class to a 192.12 kB baseline, which fixes it honestly.

**Browser suites:** `privacy:inspect:dist` passes and the `chromium-desktop` editor canary is
**20/20** on `codex/studio-finish`.

### ⚠️ Agent Run browser suite is red on `main` — cause established (2026-08-17)

`npm run test:e2e:agent-run` fails on `main`. **21 failures were reproduced and attributed**; an
earlier entry here said 23 with no cause, and both the count and the attribution below supersede it.

**This entry records two earlier errors; both corrections are retained rather than overwritten.**
(1) It first claimed PLAN's last recorded agent-suite state (IMP47, **81/0 on 2026-08-13**) was
"stale". Wrong — that record was *true when written*, and later work simply was never re-run against
this suite. (2) It then blamed `92f6bf2`, from a `git bisect`. Also wrong, and bisect is why: it
finds the commit where a symptom *starts failing*, which is not the commit that *introduced the
mechanism*.

**Owner: `d7e02ca` "wip(agent-ux): IMP30 lane A container + region slots (checkpoint)"**
(2026-08-12). `git log -S` places every piece of the portal machinery in that one commit —
`data-agent-run-ledger` in `AgentRunRegion.tsx`, `useAgentRunLedgerHost` in
`AgentWorkspaceShell.tsx`, and both `AgentRunLedgerRegion` wrappers in `AgentRunWorkspace.tsx` — with
no later commit touching any of them. And `git show 92f6bf2^:src/ui/layout/AppShell.tsx:449` already
reads `agentWorkspaceActive && AgentWorkspaceShell ?`, so the shell was **already** the mount before
`92f6bf2`. This is **not** Studio debt, **not** the reconciliation's, and **not** `2c180c4` /
`0d902b9`.

**The drawer is intentional and documented; it is not a regression.** Four independent
sources, checked directly: `AgentRunRegion.tsx:1-23` names the surface as three stacked regions
"plus a full-width ledger drawer" and documents the portal and its rationale at length;
`.codex/imp30-agent-ux-foundation.md:46` carries it as a named lane in the layout diagram;
`agentWorkspaceLayout.ts:83` states the default-closed choice outright — *"The ledger drawer is
closed until asked for: it is history, not the run."* — so `raw === 'true'` is a considered default,
not an accident; and `docs/manual/agent-run.md:89` documents the toggle, its tooltips, and that the
drawer starts closed. `AgentWorkspaceShell.tsx:581-595` even explains why the host stays mounted and
hidden with `display:none` rather than unmounting: *if it unmounted, the portal would lose its target
and a closed drawer would show the very thing it is meant to put away* — which is precisely the
failure mode the specs were tripping over. Adapting the specs is therefore correct; changing the
product would have been the error.

**Cluster A — 20 failures, one mechanism.** Every failing assertion targets content that
`AgentRunLedgerRegion` (`src/ui/automation/runWorkspace/AgentRunRegion.tsx:123`) React-portals *out
of* `region "Interactive Agent Run"` and *into* the shell's sibling `region "Run ledger"` drawer,
which is additionally collapsed by default (`loadAgentWorkspaceLedgerOpen()` returns
`raw === 'true'`, and a fresh Playwright profile has no `localStorage` entry). The specs scope every
locator to `page.getByRole("region", { name: "Interactive Agent Run", exact: true })`, and a
workspace-scoped locator cannot cross a portal's DOM boundary. This single mechanism explains all
three symptom shapes: `toContainText` mismatches on timeline detail copy, element-not-found on
`list "Full bounded Agent Run journal"` and `button "Copy Run Receipt"`, and the 120 s timeout on
`getByTestId("agent-run-history")`. The elements exist on the page under their exact accessible
names. This is a **role/DOM-boundary** synthetic-input blind spot: a spec defect rather than a
product defect.

**Cluster B — 1 failure** (`runs Color Range, selection mask, then a whole-image effect across
reviewed goals`). The shared helper `approvePendingAgentProposal`
(`tests/e2e/agent-run.browser.spec.ts:330`) asserts `toHaveCount(0)` over *every* Approve control
after clicking one. In a multi-step goal the successor proposal — with its own Approve — appears
immediately, so a correctly consumed one-use authority is indistinguishable from a leaked one. The
authority *is* consumed correctly (an "Applied — Review Result" card is present in the failure
snapshot), so this is an over-strict assertion, not a safety defect: the **transient-publish
identity-watcher** blind spot. The durable fix binds the exact Approve element before spending it
and requires that element to detach. It was trialled earlier and reverted unapplied because a
23-red baseline could not validate a shared helper; with the cause now known, it can be applied
deliberately.

**Repair landed** on `codex/cs1-browser-suite-repair` (worktree `/private/tmp/gimpshop-cs1-browserfix`,
branched from `main`), two commits kept separate so they revert apart: `c83481a` (Cluster B) and
`f2b092d` (Cluster A). 165 insertions / 51 deletions in `tests/e2e/agent-run.browser.spec.ts` only;
`waitForTimeout` count 0; typecheck green with a verified 0-delta on the spec's own diagnostics.

Cluster A was fixed with two shared helpers (`openAgentRunLedger` / `closeAgentRunLedger`) rather
than 20 copy-pasted edits, driving the **real labelled "Ledger" button** and reading its published
`aria-expanded` first so a persisted open state cannot invert the toggle — never `localStorage`,
because driving the control is what proves the control works. No string, count, role, testid, or
click changed; only the locator root moved to the drawer that now contains the node.

Two hazards the triage had not seen. Six specs failed on a *status-copy* assertion, not a ledger
locator: the workspace WATCH region renders only the **current** status and had already advanced, so
the historic line survives only in the portalled timeline — same boundary, different symptom. And
two specs compare canvas pixels across a run; the drawer is a grid participant, so holding it open
resized the canvas between captures (239 px vs 318 px) and the artifact check failed on
**dimensions, not pixels**. Fixed by opening the drawer only around those specs' ledger assertions.

**Verified: 8 passed / 1 failed** across a 6-spec sample spanning all three Cluster A symptom shapes
plus the Cluster B spec, and a 3-spec collateral probe of unmodified specs that call the rewritten
shared helper (which ~28 tests use). **The remaining ~15 failures were not run and are unproven** —
the pattern generalises but "the suite is green" has not been earned.

**One spec is left red on purpose, and it is an owner call.** `runs Color Range, selection mask,
then a whole-image effect across reviewed goals` now advances past the false Cluster B failure onto a
**real product refusal**: the journal records `gimpshop.manage_layer_mask · rejected ·
no-safe-action · validation-failed` and `activeLayerHasMask` stays false. `2c180c4` added
`goalExplicitlyAllowsLayerMask` at `agentExecutionPolicy.ts:1319` as a pure insertion, demanding
`add|create … mask from the active|current selection to|on <target>`; the spec's goal says only
*"…then add a mask from the selection."* So the over-strict helper had been **hiding** a pre-existing
product/spec mismatch, and repairing the helper unmasked it. Either widen the grammar to admit that
phrasing when a selection is live and the layer is already active, or re-author the goal. It was not
massaged to green and the helper was not re-loosened to re-bury it.

Cluster B's fix **strengthens** the safety property. `toHaveCount(0)` over every Approve control
could not answer the question per-proposal — `AgentConversationThread` renders one section whose
heading is the literal constant "Agent Run Conversation", and the workspace renders exactly one
thread at a time, so a successor's fresh Approve is indistinguishable from a leaked one by role or
name. The repair binds the exact element handle before spending it and polls that *that node*
detached, which is the actual consent property and stays fail-closed. Known dependency: React must
unmount the button between proposals (the observed proposal → "Applied — Review Result" → successor
path does). The durable fix is to stamp `data-agent-proposal-action-id` from the turn's existing
`actionId` so identity comes from the proposal rather than the DOM; that is unimplemented.

### ✅ CS0 — publication reconciliation (2026-08-17)

Two publication designs existed under the same ADR number 0037, built concurrently on diverged
branches. `codex/cs0-reconcile` keeps exactly one.

**Winner: the local-publication design** — `ui/canvas/creativeStudioCanvasPublication.ts` and its
Canvas / `CreativeStudioRoot` / `AppShell` wiring, landed by the peer session as `1964252`. It is a
complete call graph from a human gesture to a synchronous mutation tail under a cross-tab Web Lock,
with rollback, quarantine, and postcondition audits.

**Deleted: the reviewed-publication chain, 13 files.** It was not merely unwired; it was
*unreachable by construction*. `mintStudioCanvasPostconditionCapabilityV1` was
`void reservation; return null;`, its `postconditions` WeakMap was declared and read but never
written anywhere in the tree, and `publicationAuthority.test.ts` asserted that `null` twice. The
receipt capability, the persistence ledger, and `completeReservedStudioPublicationV1` could
therefore never execute. The parallel activation chain had zero callers and zero tests, and
`studioCandidateMaterializer.ts` was a two-line re-export whose only referent was the file it
re-exported. **Applied rule:** a reachable caller establishes the implementation path; an uncalled
chain remains a draft.

Nothing was ported. `preparePublication.ts` went because `prepareCandidate.ts` already enforces five
limit fields against its looser three; `documentFileHandleRegistry` went because its only importer
was itself being deleted and the winner uses Canvas-owned handle maps.

**Surviving and deliberately unwired — inert by design:**
`storage/creativeStudioDatabase.ts`, `storage/studioStorageIntegrity.ts`, `intake/localIntake.ts`.
They import only contracts/evidence/idb/exactData, never the authority lattice. Note that `5824152`
claimed durable rows "carry an HMAC tag"; `studioStorageIntegrity` has no importers, so none do.

**ADR:** the losing document was removed rather than renumbered — it never governed reachable code,
and placing it after 0038 would misrepresent it as a later decision. Its reasoning and fate are
recorded in a "Superseded parallel design" section of the surviving ADR; its text remains in git
history.

Both merges were **conflict-free**: the two committed sides touched strictly disjoint file sets
(20 files vs 46, empty intersection), and `contracts.ts` was the only contended file.

**Gates on `codex/cs0-reconcile`:** `tsc` clean · Vitest **9352 passed / 3 skipped across 746 files**
· bundle **GREEN** (entry 304.06/340, boot 517.39/520, install-precached 1111.98/1115, Agent
on-demand 246.87/300, non-Agent on-demand 207.89/220; WASM and install-precache clean) · `docs:check`
(81 files, 45 tokens, 61 ops) · `ui:contract:check` · `automation:artifacts:check` ·
`agent:parity:check` (416 decisions) · `hosted:check` (19 artifacts) · `privacy:inspect:dist` ·
Agent Run browser suite **87/87**.

The bundle gate is worth a note: it was **red on both input branches and green on the merge**,
because the peer's `b27d39d` tightened the fences (non-Agent on-demand 320 → 220 kB, WASM
38,500/11,800 → 19,100/5,850 kB) rather than relaxing them. No budget constant was hand-tuned.

**Quality claim:** none. The evidence ladder proves contracts, bounds, and refusals. It does not
prove taste, brand fidelity, or client readiness, and no blinded professional review has been run.

---

## CS3a-1 bundle repair — two red lines, no budget constant touched ✅

CS3a-1 (rich text runs) landed with the bundle gate red on **two** lines, not one:
boot **520.10/520** (+0.10) and install-precached **1117.96/1115** (+2.96). The second one
matters more than its size suggests, because `main` was already at **1114.62/1115** — 0.38 kB
of headroom, 0.03% — so precache was going to trip on whatever landed next. Rich text runs
were the occasion, not the cause: their +3.34 kB is live, reachable feature code across
`Layer.ts`, `text.ts`, the three persistence surfaces, and the PSD text-run mapping.

**No constant in `scripts/check-bundle-budget.ts` was changed.** The only edits to that file
*tighten* it (one new forbidden prefix).

### Why splitting alone could not fix it

Install-precache sums all of `dist/assets`, so relocating a module is a no-op there and the
per-chunk framing penalty is *positive* — measured at +0.79 kB for the boot fix below. The
lever had to be **fewer bytes or fewer chunks**, not a different arrangement of the same ones.
Three things were ruled out by measurement, not assumption:

- **Duplication: none.** All 74 emitted chunks attributed; zero modules present in two chunks.
- **Dead code: none.** A no-non-test-importer scan found 37 candidate modules; every one is
  already tree-shaken out of the shipped graph. Rollup had left nothing behind.
- **A source-level reachability audit** (import graph from `main.tsx`, stopping at every
  reviewed on-demand root) found exactly **one** precached module unreachable from the eager
  graph — the 117 B `.tflite` URL shim, deliberately left alone rather than edit a review
  allowlist for 117 bytes.

### What actually moved

| Change | Boot | Precache |
| --- | --- | --- |
| Whole-layer filter registry behind first use | **−11.99 kB** | +0.79 kB |
| Creative Studio leak → `creative-studio-lazy` | — | **−2.51 kB** |
| One first-use chunk for the CPU pixel-math family | — | **−0.38 kB** |
| One first-use chunk for the ICC-tagged flat-export writers | — | **−0.90 kB** |

1. **`WHOLE_LAYER_FILTERS` is loaded on first use.** The 22 CPU filters (CLAHE, non-local
   means, SLIC, low-poly, anisotropic Kuwahara, …) are pure pixel functions reachable only from
   a menu command, and 21 of them had exactly one importer tree-wide. The action factory now
   derives its key list from the already-eager `WHOLE_LAYER_FILTER_PARAMS` and awaits the
   registry inside each method, so the **public shape is unchanged**: all 22 keys are present
   synchronously, every method already returned `Promise<CanvasActionOutcome>`, and the
   `AgentCanvasGatewayCommands` assignment, the pinned command ids, and saved recipes are
   byte-identical. The exact key union is still the registry's, via a fully-erased
   `typeof import(...)` type. `medianCut` and `seamCarving` stay eager (second importers).
2. **Three Creative Studio modules were being install-precached by accident.** `layoutProjection`,
   `preparationLimits`, and `candidates/distinctness` are reachable *only* from
   `compiler.ts` / `prepareCandidate.ts` / `creativeCouncil.ts`, all of which live in the reviewed
   `creative-studio-artifacts` root — but because that list is exact-path and these three were
   never named, Rollup gave them their own chunk under `dist/assets/`. Every visitor downloaded
   2.51 kB of Studio scoring at install for a surface that is explicit first-use work by design.
   This is precisely the "newly-deferred sibling silently minting a precached chunk" failure the
   list's own comment warns about.
3. **Two over-split families were consolidated.** Layer > Merge's `exposureFusion` /
   `focusStack` / `imagePyramid` are awaited from the two arms of the *same ternary* and share
   the same pyramid — one user action paying three chunk framings. The ICC-tagged flat-export
   writers (`tiff`, `tiff16`, `srgbProfile`) are the same story: `tiff16` statically imports
   `tiff`, and `encode.ts` awaits the writer and the profile back to back. Both are now one
   chunk each. This is the sanctioned inverse of the gate's own note that each new chunk costs
   ~0.34 kB; both stay under `dist/assets/`, so every one of these commands still works offline
   on a cold first open.

### Guarding it

`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.` was added to **both** the entry- and
boot-forbidden source prefixes. Byte budgets cannot see one careless static import re-pinning the
family, and `CanvasView` already imports the module for its type — turning that `import type` into
a value import would put 11.99 kB back into every cold boot while staying under every fence.

`tests/e2e/whole-layer-filters.editor-canary.spec.ts` proves the boundary in both directions in a
real browser: an editor boot with a document open **never requests** the registry, and invoking
`editor.image.equalize` fetches it, completes, and advances the document revision with no console
error. (Requests are read from Playwright's request event, not `performance.getEntriesByType` —
the Resource Timing buffer caps at 250 entries and a dev boot blows past it.)

### Result

| Budget | Before (CS3a-1) | After | Fence |
| --- | --- | --- | --- |
| entry | 304.82 | **292.83** | 340 |
| boot | 520.10 🔴 | **508.03** | 520 |
| install-precached | 1117.96 🔴 | **1114.52** | 1115 |
| on-demand Agent Run | 246.87 | **246.87** | 300 |
| non-Agent on-demand | 208.74 | **210.90** | 220 |

**Gates:** `tsc --noEmit` clean · Vitest **9496 passed / 3 skipped across 749 files** · bundle
**GREEN** on all five JS fences plus WASM, install-precache membership, and the shape guard ·
`docs:check` · `ui:contract:check` · `agent:parity:check` (416 decisions) ·
`automation:check` · Playwright **chromium-desktop 103/103**.

**Open item for the owner:** precache is green by **0.48 kB**. Boot carries
11.97 kB of real headroom, but the install fence does not, and CS3a-2 / CS4b / CS5 will each hit
it on the day they land. Nothing at the 3 kB scale remains that is not a product decision the
codebase has already flagged as ADR-gated — the Automation panel's precached lazy graph
(~312 kB, ~27% of the fence, named in the gate's own comment) and `photoshop-vendor` (88.38 kB,
whose deferral means PSD open stops working offline before first use). Both trade an offline
promise for kilobytes. That trade wants an ADR, not another eviction.

## Designer Team (DT0–DT8) — from a pair of hands to a design team (2026-08-18) ✅

*Status note (2026-09-02): all 12 open defects were closed and re-verified — see the end of this entry.*

North star: **`.codex/north-star-designer-team.md`**. The program aims to move the harness beyond a
fixed-skeleton poster generator: a brief produces several independent model-authored directions;
those directions are measured, critiqued from those measurements, chosen by a person, delivered as
editable artboards and a production package, and retained as input to the next brief.

Grounded in three code-level audits (2026-08-18) of the Agent Run harness, the Creative Studio and
the editor substrate. The five walls the program exists to remove:

1. **It may not author design.** Agent Run's invariant is enforced by regex goal-proving
   (`agentExecutionPolicy.ts:742-758`); `add_text_layer` takes no coordinates, fonts are a 4-item
   enum, colours a 9-name map. The lawful escape — ADR 0035 zero-authority specs — is a grammar of
   five frames, one rectangle, one image and derived typography.
2. **No model is ever consulted about design.** The council is three frozen presets
   (`creativeCouncil.ts:80-146`); the critique port has no implementation; references become
   `{digest, filename}`; the UI passes `brandPolicy: null`.
3. **It cannot measure design.** Four of five Studio evaluators are hard-coded `pass`
   (`creativeStudioCanvasArtifactHost.ts:215-225`); the evidence ladder always executes 0 cases; no
   contrast, typography, alignment or brand metric exists anywhere.
4. **The substrate is a photo editor's.** No artboards, no layout/baseline grid, no distribute,
   solid-only vector fills, no gradients on shapes, one Studio font stack, no embedded fonts, no SVG
   export, RGB-only PDF.
5. **It remembers nothing, and it is single-model.** No brand, references or taste persist or reach
   a model; Agent Run is Gemini-only.

**Capability ladder at the time of this plan:** L0 skeleton generator → L1 authored directions (DT1, DT2) → L2
measured critique (DT3) → L3 personal designer (DT4, DT5) → L4 production studio (DT6, DT7) → L5
team with a track record (DT8).

**Standing invariants, unchanged by any lane:** Agent Run's "a value the operator never typed can
never execute"; design values are authored only inside zero-authority specs (ADR 0035) and reach a
document only through human selection + one-use activation + the checked executor (ADR 0037);
provider output that fails the grammar is refused, never repaired; findings are harness-computed and
not model-writable; itemised consent for any pixels that leave the browser (ADR 0023); bundle
budgets are never hand-tuned to green.

| Lane | Branch | Weight | Depends on |
| --- | --- | --- | --- |
| DT0 foundation | `main` (inert) | S–M | — |
| DT1 grammar v2 compiler + renderer | `dt1-design-grammar` | L | DT0 |
| DT2 real council | `dt2-real-council` | L | DT0, DT5 (transport), DT3 (findings, soft) |
| DT3 design evaluators | `dt3-design-evaluators` | M–L | DT0 |
| DT4 brand + reference + taste memory | `dt4-brand-memory` | M | DT0 |
| DT5 providers incl. Anthropic | `dt5-providers` | M | DT0 |
| DT6a–d designer substrate | `dt6-*` | L / M / XL / M | DT0 |
| DT7 delivery matrix | `dt7-delivery-matrix` | M–L | DT1 |
| DT8 quality lab | `dt8-quality-lab` | M | DT3, DT2 |

### DT0 — foundation ✅ (2026-08-18)

Spec: `.codex/dt0-foundation.md`. Pins every shared surface the eight lanes code against and adds
**zero** runtime behaviour — no authority, no provider call, no compiler/renderer/UI change.

- **ADR 0040 — Design Spec Grammar v2.** `DesignCandidateSpecV2` beside V1 (V1 untouched, cassettes
  valid). Palette tokens, a real type scale, explicit z-order, gradients, strokes, multiple images,
  rich text runs, a grid, artboards, and a stated rationale. The load-bearing rule is **values are
  referenced, never invented**: colour resolves only through a brand-kit slot, a rank in a reference
  image's locally extracted palette, or one of twelve frozen system colours; font only through a
  brand slot or one of the 15 shipped `fontCatalog` ids. A model chooses *which source*, never
  *what value* — the ADR 0034 shipped-preset channel generalised to design tokens, enforced by the
  parser rather than by a downstream check. Every element carries a stable id so findings and
  critiques ground on marks, not prose. Authored copy is admitted but must declare itself.
- **ADR 0041 — Council provider authority is propose-only.** A council call may return a spec and a
  critique and nothing else: executes nothing, publishes nothing, writes no storage, authors no
  value, grades nothing. Grammar-invalid output is refused, never repaired; egress is itemised;
  budgets are cost, not authority.
- **ADR 0042 — Brand Kit and Reference Board are first-class local assets.** Human-written,
  locally persisted, integrity-tagged; `ReferenceFactsV1` is what a council sees instead of pixels.
  Wiring `studioStorageIntegrity.ts` is made conditional on it finally getting a test file.
- **Modules:** `studio/grammar/designSpecV2.ts` (types, parser, canonical digest),
  `studio/evaluators/evaluatorPort.ts` (closed evaluator/metric/unit ids, unit legend, fail-closed
  registry, bounds-checked finding constructor, DT0 ships zero implementations with a written
  pending reason for each), `studio/references/referenceFacts.ts` (closed local description of a
  reference image plus its deterministic text form).
- **Bundle:** five reserved first-use roots — `design-grammar`, `design-council`,
  `design-evaluators`, `design-substrate`, `design-delivery` — registered in the chunk policy, the
  Vite output router, and all three budget lists (boot-forbidden, precache-on-demand,
  non-Agent on-demand). Separate roots so the auditor can attribute a move to a *lane*. No fence
  number changed: nothing is emitted into them yet.

**Verified:** `tsc --noEmit` clean · new suites **72 passed** (35 grammar, 20 evaluator port, 17
reference facts) · `chunk-policy` 19 · `check-bundle-budget` 54 · full battery and bundle gate below.
The V2 grammar has **no production importer** — inert by design until DT1.

### DT1–DT5 — wave one ✅ (2026-08-18)

Four lanes built in parallel isolated worktrees, each spec-first with the full gate battery run
in-lane, then each put through an **adversarial verifier** whose only job was to falsify the lane's
own report. All four came back `sound-with-defects`; none overclaimed outright. The verifiers
falsified **12 claims** and evidenced **10 defects** (3 major, 7 minor), every one of which was
fixed on the integration branch before this reached `main`, each with a regression test.

**The adversarial pass earned its cost.** Two of the three majors were the same failure this whole
program exists to delete — *a number that reports success about something visibly broken* — and both
would have shipped as "measured".

#### DT1 — Design Spec V2 compiler and renderer (`dt1-design-grammar`)

A `DesignCandidateSpecV2` now becomes real editor layers. `compileDesignCandidateV2` produces a
bounded, validated materialization plan with 17 closed refusal codes, each carrying the element id
it is about; every colour, font and line of copy is resolved against *this* context or the whole
compile is refused. `prepareDesignCandidateV2` builds the stack in authored z-order: a **background
layer** (V1 has none, which is why every V1 preset needed a full-bleed photograph), cover/contain
images with a focal-aware crop, shapes as live editable `VectorContent` with corner radii, gradient
and solid fills and strokes, text as real `TextContent` with ADR 0039 per-run styling driven by a
genuine type scale, and the treatment as a document-wide adjustment layer. Each text element returns
a typed `DesignTextRenderV2` record — the measured line boxes DT3's typography evaluators are
blocked on. `distinctnessV2` generalises V1's A1–A3 from "one rect per role" to "the union of the
rects of a kind" and adds type-scale, palette and element-count distance, importing V1's threshold
object so the gate is provably no weaker.

Defects found and fixed:
- **major** `compilerV2.ts` sized the `maxLines` box with `Math.round`. The renderer fits whole line
  boxes by floor division, so a box a fraction of a pixel short of N line boxes holds N−1: "at most
  3 lines" painted 2 and reported the missing line as a clip the author never asked for. Now
  `Math.ceil`, with the frame clamp still the hard bound.
- **major** `prepareV2.ts` reported the element **frame** as the text's box and measured overflow
  against it rather than against the box the text was laid out and clipped to. `overflowYPx` read
  0 px while lines were being dropped — a number saying "it fits" about text that does not, fed
  straight to DT3's copy-fit evaluator. Now both come from the layout box.

Both regression tests were checked by reverting each fix **independently** and confirming the
matching test fails — reverting both together masked the first, which is exactly how a
self-fulfilling test hides.

#### DT3 — Design evaluators (`dt3-design-evaluators`)

The four hard-coded `pass` results are gone. Shipped and registered: contrast (WCAG 2.2 SC 1.4.3
ratio **and** APCA Lc, measured against the actual rendered pixels behind each text frame, via Otsu
ink/ground separation), layout-alignment, spacing-rhythm, grid-conformance, safe-area (replacing the
5 % inset), brand-palette (CIEDE2000, reusing the shipped `agentColorDifference`), hierarchy,
colour-vision, small-size-legibility, image-subject-conflict. `typography` and `copy-fit` stay
**pending on purpose** with a written reason pointing at DT1's render record — synthesising them
from `maxLines` would be a guess wearing a number.

Defects found and fixed:
- The composition-wide `min-text-contrast` finding paired the **minimum observed ratio** with the
  **strictest target across elements**, so the two numbers could describe different pieces of text —
  producing a finding marked `pass` whose own window showed a shortfall. It now reports the element
  with the smallest margin against the target *it* was held to, grounded on that element's id.
- `image-subject-conflict` measured overlap on a 1 %-resolution coverage grid, so a real overlap
  narrower than one cell rounded to zero and was reported as `pass` — a pass that means "we did not
  look", the precise failure the lane exists to delete. Overlap is now exact geometry
  (`designExactUnionAreaV1`, coordinate-compressed union), and severity keys off whether overlap
  *exists*, not off the rounded number.
- The pending-table comment claimed a compile-time guarantee in both directions. Only one direction
  is the compiler's; the other is a runtime parity test. The comment now says which is which.

#### DT4 — Brand kit, reference facts and taste memory (`dt4-brand-memory`)

`studioStorageIntegrity.ts` finally has a test file — ADR 0042 made wiring it conditional on exactly
that, since its sign/verify path had never had an assertion run against it. A `BrandKit` grammar with
index-addressable colour and font slots (because `DesignColorSourceV2` names `{source:'brand',
index}`), producing `BrandKitFactsV1` for the evaluators. `computeReferenceFactsV1` derives a
deterministic ranked palette, luminance percentiles, contrast class, warmth and chroma from pixels
locally, satisfying DT0's parser. Kits, reference facts and taste events persist with integrity tags;
taste memory records which bounded option won and summarises into closed preference facts.

Defects found and fixed:
- **major** The taste-event cap counted **expired** rows and nothing ever pruned them. Every reader
  filters expired events, so once 128 choices were recorded the store was simultaneously full and
  empty: `recordTasteEvent` returned `quota-exceeded` forever while `listTasteEvents` returned
  nothing — and the symptom, "no preferences learned", is invisible. Expiry is now enforced by the
  writer that owns the cap, pruning inside the same transaction that counts, for both the
  IndexedDB and the no-IndexedDB paths. A store with no retention window is never pruned.
- `meanChromaBp` is an upper-trimmed mean (a deliberate, correct choice — a plain mean legitimately
  exceeds its own p95 on a near-monochrome image with one saturated accent, and clamping would be
  repair). But DT0's model-facing legend described a plain mean, so a council prompt could be told a
  reference is desaturated when it is not. The legend and the rendered description now name it.
- A test called "keeps durable assets when the session that used them is deleted" never created or
  deleted a session — it asserted that acquiring a capability for a session that never existed
  returns null, which is true and proves nothing. It now creates a real session, deletes it, and
  checks the durable rows survive.

#### DT5 — Provider layer and Anthropic (`dt5-providers`)

An Anthropic Messages transport translating the internal Responses-shaped wire both ways (system,
messages, tools, `tool_use`/`tool_result`, stop reasons, usage, images), `AutomationProvider`
extended to three vendors with mismatch refusals, a council-shaped parallel dispatch with per-call
budgets and honest partial success, structured-output enforcement that refuses rather than coerces,
and cassette coverage for all three vendors. **Scoped out deliberately:** the hosted Supabase proxy
and the vendored hosted core (they need a deno toolchain and an ADR 0029 amendment).

Defects found and fixed:
- **major** The new credential sentinel `/sk-[0-9A-Za-z_-]{20,}/` false-positived on ordinary
  hyphenated English, because `-` is inside its own character class: `"risk-averse-but-confident-
  brand-identity"` contains `sk-` followed by twenty-odd word and hyphen characters. That refused to
  record legitimate exchanges carrying a design brief — a regression on the **pre-existing** Gemini
  recording path, and design briefs are exactly the bodies the council must record. The sentinel now
  requires the `sk` to start a token and the tail to contain an unbroken 16+ alphanumeric run, which
  prose never has.
- `anthropicMessages` silently dropped unrecognised transcript items and content parts, sending a
  quietly different question than the caller assembled — while the same function refused a non-data
  image URL on exactly the grounds that dropping a part is "repair by another name". Every arm now
  refuses.

**Verifier claims that were themselves wrong, checked rather than accepted:** DT4's verifier reported
a full-suite failure in `scripts/ai-treatment-run.test.ts` (a Playwright 180 s timeout in a file the
diff does not touch). It did **not** reproduce on the merged tree across two full runs. It was
contention from eight agents sharing one machine, not a defect — recorded here so a future reader
does not go hunting for it.

**Verified on the merged tree:** `tsc --noEmit` clean · Vitest **9,959 passed / 3 skipped across 783
files** (+358 since DT0) · `docs:check` (85 Markdown files) · `automation:artifacts:check` ·
`agent:parity:check` (416 decisions · 198 Agent Run · 135 reviewed-local · 83 manual-only) ·
`ui:contract:check` (7 rules) · `hosted:check` (19 artifacts) · `privacy:inspect:dist` ·
production build · **bundle gate green**: entry 293.00 / 340, boot 508.20 / 520, install-precached
1090.21 / 1115, on-demand Agent Run 271.91 / 300, non-Agent on-demand 213.36 / 220 kB gzip. No fence
was touched; the five reserved `design-*-lazy` roots emit nothing yet because every module in these
four lanes is still inert by design.

**Still inert:** nothing in the UI imports the V2 grammar, the compiler, the evaluators, the brand
store or the Anthropic transport. Wiring is DT2 (council), DT6 (substrate), DT7 (delivery).

### DT2, DT6a, DT6b, DT7, DT8 — wave two 🔵 (2026-08-18)

Five lanes were built in parallel worktrees. **The process failed twice, and the recovery is
recorded here:** the orchestrating workflow lost all five agents to transient API errors after ~55
minutes, and a later fleet crashed the host machine twice. In both cases the worktrees survived
with their work intact, so each lane was RESUMED from disk rather than restarted — recorded in
`memory/workflow-agent-crash-recovery.md` because re-running would have orphaned the work and paid
the cost twice. The final integration was done serially, by hand, for the same reason.

| Lane | Branch | Landed |
|---|---|---|
| DT2 real council | `dt2-real-council` | 6 modules, 5 test files, ~4,100 lines |
| DT6a typography | `dt6a-typography` | paragraph model, named styles, run controls, ADR 0044 |
| DT6b vector | `dt6b-vector` | linear-light gradients, stroke align/cap/join/dash, radius, star |
| DT7 delivery | `dt7-delivery-matrix` | 29 files, deliverable catalogue, declared reflow, manifest, ADR 0043 |
| DT8 quality lab | `dt8-quality-lab` | 32-case corpus, scorecard, regression gate, blind-review apparatus |

**Verified on the merged tree:** `tsc` clean · Vitest **10,380 passed / 3 skipped across 805
files** (+421 since wave one) · `docs:check` (87 Markdown files) · `agent:parity:check` (416
decisions) · `ui:contract:check` · production build · **bundle green**: entry 293.93/340, boot
**513.71/520**, install-precached 1098.70/1115, Agent on-demand 271.92/300, non-Agent on-demand
213.35/220 kB gzip. No fence was touched.

**Two collisions only the merge could catch**, both recorded because each lane was green alone:
1. **ADR number collision.** DT6a and DT7 independently created ADR 0043. DT7 committed first, so
   DT6a renumbered to 0044 — the same failure the Creative Studio program already hit once with a
   duplicate 0037.
2. **`ResolvedRunStyle` break.** DT6a added four run-scoped fields; DT8's lab rasterizer test
   constructs that type as a literal and stopped compiling. Fixed in `08dbb53`.

**Boot budget:** DT6b and DT6a each spent from the same 9.42 kB of boot headroom independently.
They proved additive and fit, but the margin is now **6.29 kB** and the next lane touching the
eager editor path must measure before assuming room.

#### Adversarial verification — 17 defects found, 5 fixed, 12 OPEN

Four lanes were put through independent falsification. **The findings are recorded here as open
work rather than carried forward silently**, because each describes a result that reports success
for something that remains visibly broken.

**DT6b — verifier reproduced every gate number exactly and confirmed the core claims by mutation**
(it recomputed both asserted gradient pixel rows by hand, reverted the linear conversion to prove
the test falsifies, and broke 7 parity tests by injecting one materialized default). No blockers.
Open: a dashed stroke with a non-butt cap under inside/outside alignment paints dashes **25% too
long** because the doubled-width construction makes canvas extend each cap by `w` not `w/2`, and
the one test covering it asserts only that arguments reached the context; a closed self-intersecting
path measures zero area so alignment silently degrades to centred; a missing React dep; a
full-document scratch canvas allocated per outside-aligned stroke; `starInnerRatio` repairs instead
of refusing and is unreachable dead surface. Two overstatements to correct: "pixel-asserted" is
really "asserted against a modelled canvas", and "at 45° the axis lands on the box corners" holds
only for a square box.

**DT7 — 27 mutation probes; reflow-declared-never-inferred, no new authority, determinism, PDF
geometry, colour honesty and the catalogue all survived.** Open, and both are honesty defects:
(a) the lane's **headline claim is unpinned** — setting `findingsFail = false` leaves all 148 tests
green, and one deliverable in its own matrix is failing *only* because of a DT3 finding, so under
that mutation it prints `[passing]`; (b) a **refused deliverable is recorded without its reason** —
the outcome carries `code` and `elementId`, the manifest entry has nowhere to put them, so one
refusal reads with no cause at all in the artifact whose docblock calls it "a RECORD, not a
certificate". Also: `media-fit` cannot fail on anything it is asked about; no test ever fires a
`dropAt` through the real plan builder; the spec's required e2e is absent and ADR 0043 does not
record that.

**DT2 — 7 defects, one serious.** `previewDisposition: 'attached'` is documented as "whether the
reviewer saw pixels" and the prompt **tells the model the image is attached**, but DT2 implements
no image egress at all — if egress were completely broken the field would still read `attached`.
Also: a dead socket is reported as a bad-reply refusal (DT2's own board module gets this right and
says why; the critique path does not); `foldDesignCouncilLedgerV2` mixes a distinct-role count with
an entry count and dropped every validation the V1 fold performs; `seesFindings` is a hard-coded
`true` nothing reads; `too-many-items` is reachable at exactly one input length; the duplicate-role
board check is untested (its test passes for a different reason); a round that spent nothing is
reported as `budget-exhausted` and one invalid round locks the council out permanently.

**DT8 self-audit found and FIXED four defects in inherited work** before committing: a literal NUL
byte made `labBlindReview.ts` a binary file that `grep` silently skipped; a test recorded
`bytes.byteLength` instead of bytes, so it would have passed if every sheet were the same image;
the ink guard counted pixels *visited* rather than *painted*, so a fully transparent run would have
reported thousands of ink pixels. It also diagnosed `small-size-legibility` at 0.00% as an artifact
of the lab's coverage-bar rasterizer rather than of the designs, left DT3 untouched, and made the
scorecard print the method caveat beside the number.

**Standing state:** every wave-two lane is inert — nothing in the UI imports the council, the
delivery matrix, the lab, or the V2 compiler. The program does not claim designer quality; DT8
ships apparatus that could support such a claim only after further evidence.

#### Defect repair pass — 9 of 12 closed (2026-08-18)

Done serially, by hand, after the parallel agent fleet crashed the host machine twice. Every fix
below is **mutation-proven**: the buggy code was restored and the new test confirmed to fail before
being accepted. A test that passes with the bug present is not a regression test, and this program
has now caught that mistake three separate times.

**DT7 — both majors closed.**
- The manifest's headline claim is pinned. `statusFor` fails a deliverable for either a DT7 class
  check or a DT3 finding, and every acceptance-matrix spec trips a safe-area class check — so
  `findingsFail = false` left all 148 tests green. `cleanSpecV2` is the one fixture that separates
  the halves: all class checks pass, so the only thing that can fail it is what the evaluators
  measured. (The verifier's claim that `poster-a3-proof` had all-passing checks was itself wrong —
  checked against the data rather than taken on trust.)
- Every refusal now names its cause. `refusalCode` and `refusalElementId` reach the manifest entry
  and the text form, and are null exactly when the deliverable was produced.

**DT2 — all seven closed.**
- `previewDisposition: 'attached'` was a lie the module told about itself: DT2 sends no images, yet
  the prompt told the model the preview was "attached under an itemised consent grant". The arm is
  now `granted` — a fact about permission, not transmission — and **neither** arm tells the reviewer
  it saw anything.
- A dead socket is no longer reported as the model's bad reply (the sticky `lastRefusal()` across
  two attempts made an untyped catch blame the wrong party).
- The ledger score compared two different units — support by distinct role, concern by entry — and
  had dropped every validation V1's fold performs. Both fixed; a duplicate vote now throws rather
  than folding to a quietly wrong number.
- A sticky blocker no longer vanishes from `opposingRoles`, so a standing can no longer read
  `blocked` with nobody opposing.
- A round that spent nothing no longer closes the council forever; `already-run` is its own code.
- `too-many-items` was reachable at exactly one input length; now pinned at 8, 12 and 40.
- `seesFindings` (literal `true` on all five roles, read by nothing) deleted rather than wired.

**Two more NUL-byte files found and fixed.** `candidates/distinctness.ts` and
`council/designCouncilRevision.ts` used raw NUL as a composite map-key separator, which makes `grep`
silently skip the whole file — the same defect DT8 caught in its own module, and it cost several
searches here before the pattern was recognised. Escaped to `\u0000`: byte-identical at runtime.

**DT6b — all five closed** (`facc9e8`), each mutation-proven:
- A dashed stroke with a round or square cap painted dashes **25% too long** under inside/outside
  alignment. The construction strokes at double width and canvas extends a cap by `lineWidth / 2`,
  so each dash end overshot by `w` rather than `w / 2` — 6/2 at width 4 painted 14 on. The pattern
  is now authored down by `w` on every dash and up by `w` on every gap: painted lengths exact,
  period preserved, cap SHAPE unchanged. A dash no longer than the cap extension cannot be
  corrected and falls back to a centred stroke instead of painting a quarter-wrong dash. The one
  test covering this asserted only that arguments reached the context, so it passed throughout.
- `pathEnclosesArea` disagreed with the `nonzero` fill it gates: `Math.abs` ran per subpath AFTER
  the shoelace sum, so a bowtie's opposite-winding lobes cancelled to zero and alignment silently
  degraded to centred on a shape the renderer plainly fills. The gate now asks whether a closed
  subpath spans two dimensions; `pathEnclosedArea` keeps measuring exactly what it claims to.
- One scratch canvas per render rather than per outside-aligned stroke (~96 MB each at 6000×4000).
- The overlay effect's missing `shapeCornerRadius` dependency.
- `starInnerRatio` repaired out-of-range values instead of refusing, on an option with no caller,
  no tool option and no control — dead surface with a repair in it. Deleted.

Both prose overstatements corrected: the linear gradient axis lands on the box's **extent**, not its
corners (true only for a square — a 40×20 box at 45° puts the endpoints at (35,25) and (5,−5)), and
the gradient pixel assertions run against a **modelled** canvas, not a real rasteriser.

**All 12 open defects are now closed.** Program state: `tsc` clean · Vitest **10,395 passed / 3
skipped across 805 files** · docs:check (87 files) · build · bundle green (entry 293.93, boot
513.93/520, precached 1098.89, non-Agent on-demand 213.34). No fence was touched at any point.

**Verified after the repair pass:** `tsc` clean · Vitest **10,390 passed / 3 skipped across 805
files** · `docs:check` (87 files) · production build · **bundle unchanged and green** (entry 293.93,
boot 513.71/520, precached 1098.63, non-Agent on-demand 213.34).
