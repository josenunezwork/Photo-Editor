# Bundle fence history

The superseded reprice arguments for the four byte budgets in
[`scripts/check-bundle-budget.ts`](../../scripts/check-bundle-budget.ts). Each constant there
carries its **current** justification plus one line pointing here; every argument a constant has
outgrown lives in this file, verbatim as it was written, in date order.

The policy that produced the stacks — *"a fence carries every reprice it has had"* — was retired
on 2026-09-16 (TRIM1; `.codex/trim1-20260916-comment-conventions.md`). `AGENTS.md` asks for a
written justification for *a* change, singular and present tense; six arguments stacked above one
constant answered a question nobody was asking and made 56 % of a 2,689-line gate unreadable. The
permanence is the same here — `docs/plan/` is already the archive for exactly this kind of record.

Nothing in this file is a live rule. A rule that still binds is in the gate, in
the bundle-audit playbook (removed 2026-12-06), or in `AGENTS.md`.

Figures are gzip kilobytes (kB = 1000 bytes), matching the gate's own report.

## 1. `BOOT_GZIP_BUDGET_BYTES` — 520 → 521 → 522 → 524 → 528 → 531 → 700 kB

Current argument (700 kB, owner decision 2026-09-09): in the gate, above the constant.

### 520 → 521 kB (IMP53, the tool-registry consolidation)

```
IMP53 raised BOOT from 520 to 521 kB. The measured argument, per the rule above:

Consolidating the eleven duplicated per-tool metadata records into
`src/model/toolRegistry.ts` moved boot from 519.62 to 520.05 kB (+0.43). The
bytes are not new — they are relocated. Before, the tool metadata shipped
TWICE: one copy in editor-core (boot) and a second in EditorChrome (lazy),
verified by grepping both chunks for 'Magnetic Lasso'. Now one copy exists,
and it lands in boot because `keymap.ts` needs `toolForKey` at startup, so the
shared module resolves into a boot chunk. Total shipped JS moved +0.09 kB
while one duplicate copy of the labels was eliminated. That duplication was
not theoretical: the two copies had already drifted on Bucket Fill's name, and
a shortcut published in the help dialog dispatched to nothing.

Alternatives tried, with numbers:
  • Dropped 8 redundant `paintChipLabel` fields (all equalled the label): -0.02 kB.
  • Collapsed five derivation passes into one loop: 0.00 kB (gzip noise).
  • Replaced the three single-consumer 26-entry records (status, shortcut-help,
    paint-chip labels) with accessors: -0.03 kB. Kept — leaner and no worse to read.
  • Deriving the sentence-case shortcut-help labels from the canonical ones
    instead of storing them: rejected. It saves ~0.05 kB by making user-visible
    copy implicit, and 'Clone stamp' and 'Direct Selection (edit path anchors)'
    are not derivable anyway, so it buys a rule with two exceptions.

Recorded here as the identified follow-up, and WITHDRAWN at IMP55 after being
measured: `KEYBOARD_SHORTCUT_SECTIONS` is ~1 kB of help-dialog copy in boot,
and the note claimed its only non-test consumer, MenuBar, was lazy. It is not.
`dist/assets/index-*.js.map` lists `src/ui/layout/MenuBar.tsx` among the ENTRY
chunk's sources, so moving the table to its own module relocates bytes into a
module the entry still pulls: measured at IMP55, boot went 522.12 -> 522.24 kB,
i.e. 0.12 kB WORSE, and the split was reverted. Do not spend a day on this
again without first checking which chunk MenuBar is actually in.
```

### 521 → 522 kB (IMP55), with the install-precache reprices 1115 → 1116 → 1118 that shipped beside it

```
Repriced to 522 kB at IMP55 against a measured 521.22 kB, and precache to
1116 kB against 1115.04 kB. What was bought, and what each piece cost:
  • +1.02 kB precached (0.00 boot): `src/lib/export/pngWriter.ts`, an exact
    RGBA8 PNG writer. The project writers encoded layer pixels through a 2D
    canvas, whose backing store is premultiplied 8-bit, so straight-alpha RGB
    was quantized by alpha on every `.gimpshop` / `.ora` save — measured in
    Chromium on the produced PNG's IDAT, 25 of 33 samples came back wrong and
    `(200, 100, 37, 1)` came back as `(255, 0, 0, 1)`. It is precached but NOT
    booted: both project writers and the export path load it with a dynamic
    import, which took it out of the modulepreload set (7 preloads -> 6) and
    recovered 1.02 kB of the first measurement's 1.49 kB boot regression.
  • +0.11 kB boot: routing unscaled transparent PNG *export* through the same
    writer. Same defect, same fix, and nothing is resampled on that path so
    the canvas was pure loss. Scaled exports still use the canvas.
  • +0.11 kB boot: selection-mask byte accounting in `Selection.ts`, which the
    store bills at history-push time. Boot-resident because history push is.
    It stops a 512 MB undo budget from under-counting by a full-resolution
    Float32Array (96 MB on a 6000 x 4000 document) per selection state.
Alternatives measured and rejected: leaving the export path on the canvas
(saves 0.11 kB and boot is still over, so it buys nothing while keeping a
known data-loss path); folding the accounting into a lazy module (the store
is boot, so it would follow it back in).

Precache repriced again in the same milestone, 1116 -> 1118 kB against a
measured 1117.10 kB, for the `recipes.ts` decomposition. Splitting the
3,123-line god module into 13 modules named for what they hold cost
+2.06 kB gzip of install-time bytes for zero new code. Where it went, and
where it did not:
  • NOT per-chunk overhead. Rollup first emitted five extra chunks; naming
    the catalog back into one `recipe-catalog` chunk in vite.config.ts took
    the build 66 -> 62 chunks and moved the total by 0.03 kB. Kept anyway,
    for the request count.
  • NOT the ten internal symbols the split had to promote to cross-module
    exports (three numeric caps, two patterns, five small helpers).
  • It is the module boundaries themselves: what used to be one file Rollup
    could shake as a unit is now thirteen, and a consumer chunk that reached
    one corner of the old file now carries whole modules.
The trade is 2.06 kB gzip of install cost against a file that 42 non-test
importers had to read in full to use any part of, and whose contents ranged
from localStorage persistence to LLM prompt copy. Every importer is now
pointed at the specific module it needs, and `recipes.surfacePin.test.ts`
(831 kB of pinned schemas, capability tables, rendered markdown and exact
validation errors) went through the split byte-identical.
```

### 522 → 524 kB (owner, during the Agent-experience program)

The block's closing paragraph recorded an outstanding AX15a debt and demanded one of two
resolutions. The first happened: AX15b shipped on 2026-08-30
([`docs/plan/10-agent-experience-ax.md`](10-agent-experience-ax.md) § AX15b), so the bytes this
reprice paid for are reachable. The debt paragraph is therefore replaced here by the one sentence
that survives it, as it now reads in the gate.

```
Repriced 522 -> 524 kB by the owner during the Agent-experience (AX) program,
against a measured 521.25 kB (0.75 kB headroom). Boot is the budget this file
defends hardest and the reasons above stand, so the argument is recorded in the
same measured form:
  * What forced it: `assets/toolRegistry-*.js` is BOTH a modulepreload and an
    install-precached chunk (verified in `dist/index.html` and
    `dist/precache-manifest.json`), so a byte added there is charged twice. AX28's
    demonstration compiler must mint its witness synchronously at command commit
    inside `editorStore.ts`, which lands in exactly that chunk. Its forecast band
    is +0.63 to +0.89 kB, so at the expected figure BOOT goes red at 522.14 while
    PRECACHE, with 1.65 kB free, would still have passed. The prior amendment
    called install-precache "the real and larger overrun"; that is true of
    magnitude and false of which fence breaks first.
  * AX15a (the standing project brief) is built, verified, and measured at
    +0.79 kB boot. It is held back deliberately, but a 0.75 kB fence cannot even
    hold the decision open.
  * What it costs a user: 2 kB gzip more before first paint, once, then cached.
    On a slow connection that is tens of milliseconds; it is not free and it is
    not a rounding error either.
Alternatives measured and rejected: cutting AX28 to ~3 mint sites (~0.45 kB) still
overran the old fence and drops supersession, which is the feature's load-bearing
piece -- paying a real capability cost to save bytes we can afford; and there is no
lazy boundary to hide the synchronous mint behind, which is what makes this a
budget decision rather than a chunking one.
The +0.77 kB of AX15a persistence this reprice paid for became reachable when
AX15b shipped (docs/plan/10-agent-experience-ax.md § AX15b, 2026-08-30).
```

### 524 → 528 kB (RF1, owner authorization 2026-09-08)

```
RF1 owner authorization, 2026-09-08: raise 524 -> 528 kB after the exact
Node 24.20 integrated artifact bf2a3067 measured 524.73 kB (12 preloads).
The Library extractions already recovered 4.38 kB against their matched
control; further small chunk merges would couple unrelated cache units.
This changes only the acceptance threshold, not emitted bytes or residency.
The 4 kB allowance is 0.76% of the prior cap and leaves 3.27 kB of measured
headroom. Other aggregate, source-shape, privacy and WASM fences are unchanged.
```

### RF2's first-use moves, against the same authorization

```
RF2 follows the owner's authorization to raise justified size limits in this
refactor program. After the first-use moves (manual geometry planner and
inline text projection), final c49f3022 measured 528.92 kB standalone and
530.47 kB hosted. The synchronous native input/splice validation, styled
draft history, checked text replacement and manual command admission must
be ready when the edit arrives. The neutral geometry codec was separated
from optional Agent chunks, fixing offline manual editing without making
those optional graphs boot-reachable.
```

### 528 → 531 kB (calibration against the final three-mode artifacts)

```
Calibrate 528 -> 531 kB against the final three-mode artifacts: the largest
observed boot is 530.47 kB, leaving 0.53 kB of bounded headroom. This is not
permission to move first-use work into boot. Install, optional-family,
source-shape, privacy and WASM limits stay intact.
```

## 2. `PRECACHED_JS_GZIP_BUDGET_BYTES` — 1050 → 1080 → 1115 → 1116 → 1118 → 1120 → 1122 → 1124 → 1126 kB

Historical argument (1126 kB, owner decision 2026-09-01): below. The
1116 and 1118 steps were argued inside the BOOT stack and are in § 1 above, with IMP55.

### 1050 → 1080 → 1115 kB (IMP24 integration; then the 2026-08-14 shipped-artifact guard)

This ran as a bullet in the gate's header rather than above the constant, which is why it reads as
a definition and a history at once. The definition — *PRECACHED fences all JavaScript every
standalone visitor downloads at install* — stays in the gate.

```
install. It inherited the former TOTAL fence's 1050 kB, which had that
exact install-cost meaning. Repriced to 1080 kB at IMP24 integration
against a measured 1065.21 kB: shipping Agent Run (ADR 0024) moved
195.65 kB into the on-demand segment but left +32.45 kB behind — ~7 kB
of genuinely shared protocol/policy code that a precached consumer also
imports, and ~25 kB of chunk-fragmentation cost from carving a 190 kB
feature out of Rollup's automatic chunking pool. Both were traced to
live import chains; no dead code remained. Two alternatives were
measured and rejected: content-based agent-lazy routing (1246 kB, far
worse — Rollup merges agent modules into shared chunks without the
manualChunks force) and further splitting (adds ~0.34 kB overhead per
new chunk, so it costs more than it recovers). ~5.8 kB was recovered by
deferring procedure-skill instantiation.

Repriced to 1115 kB on 2026-08-14 after the shipped-artifact browser
guard proved that Rollup had named a boot-reachable Jobs/checkpoint
shared chunk `agentRunLimits` and the `agentRun*` prefix rule had hidden
it under `agent-lazy/`. The app therefore downloaded those bytes during
boot but excluded them from install precache, so an ordinary offline
reload could fail before Project Hub mounted. Replacing the prefix rule
with exact reviewed names and putting the interactive checkpoint parser
behind its real first-use boundary measured 1102.04 kB precached and a
3.24 kB on-demand checkpoint chunk. The rejected alternatives were to
weaken the early-request test, leave the boot dependency uncached, add a
path exception that made `agent-lazy/` lie, or defer the durable Jobs
coordinator and break automatic queued-job resume. 1115 kB leaves
12.96 kB measured headroom for ordinary churn. Do not raise this again
without the same measured justification.
```

### 1118 → 1120 kB (partway through the AX program)

```
Repriced again, 1118 -> 1120 kB, against a measured 1117.97 kB (0.03 kB headroom) partway
through the Agent-experience (AX) program. Nothing here is one lane's fault: AX13's shared
`icons` chunk growth (+0.09 kB, an unrelated new icon import), the ADR 0060 fourth authority
profile literal the orchestrator added to unblock AX17 (+0.09 kB), and the ordinary
content-hash cascade every merge causes across the ~65 precached URLs (a handful of hundredths
of a kB each, because renamed hashes shift the precache manifest's own string bytes) had, by
this point, spent all but three hundredths of a kilobyte of the last reprice's 0.90 kB
headroom. None of it is a new precached *feature* — no new precached chunk exists, and every
raw chunk byte count not named above is unchanged — it is accounting overhead from a program
landing 25+ lanes in series. Two kB of headroom buys the remaining AX lanes (AX17's authority
wiring, AX18, and five more queued) room to land without every one of them needing its own
stop-and-measure cycle over hundredths of a kilobyte. Alternative rejected: hold the line and
force each remaining lane to prove a 0.00 kB precache delta — already tried for AX13 and AX17,
and it makes an ordinary icon import or a type-union literal an escalation-worthy event, which
is a worse trade than two kilobytes of one-time install cost across the whole program.
```

### 1120 → 1122 kB (the same owner decision)

```
Repriced 1120 -> 1122 kB in the same owner decision, against a measured 1118.35 kB.
The AX28 witness bytes land in the dual-membership `toolRegistry` chunk described
above, so they are charged here as well as to boot; raising boot alone would move
the red line here instead of removing it. This keeps the two fences moving together
for the one chunk that belongs to both.
```

### 1122 → 1124 kB (owner decision, 2026-09-01)

```
Repriced 1122 -> 1124 kB (owner decision, 2026-09-01), against a measured 1123.39 kB.
What bought it: IMP62 wave 4a's three correctness fixes — scopes no longer plot transparent
pixels as opaque black (a false 0-IRE floor colorists read as black point), the four Auto
enhance commands no longer silently no-op on adjustment layers, and library size figures no
longer omit archived version tiles while a delete now frees bytes in-session. Total 1.53 kB
gzip. No new precached chunk exists — the bytes landed inside `index`, `toolRegistry`, and
`ProjectAutomationWorkspace`, so there was nothing structural to evict. Alternative rejected:
claw back 1.5 kB by deferring a boot-resident module, which trades a hot-path indirection for
hundredths of a kilobyte — the same trade the 1120 -> 1122 note already rejected. The gate did
its job here: it forced this to be a recorded decision instead of silent drift.
```

## 3. `ON_DEMAND_JS_GZIP_BUDGET_BYTES` — 300 → 355 → 430 → 487 → 637 → 642 kB

Historical sequence through the 642 kB Creative Partner ceiling; later reprices follow below.

### 300 → 355 kB (AX3)

```
── Where 355 came from (AX3, kept as history) ──

The Agent-experience (AX) program repriced ON_DEMAND from 300 to 355 kB.
The measured argument, per the rule above:

Measured at the reprice: 293.29 kB across the five `agent-*-lazy/` roots,
after seventeen AX lanes landed. Forecast for the seventeen remaining lanes:
53.04 kB expected (41.17 low / 69.10 high), priced lane by lane against the
landed lanes' own measured bytes-per-line rather than estimated — the model
reproduces `agent-brief-lazy` to within 0.9% and AX5/AX6 to within 4%.
293.29 + 53.04 = 346.33, plus 8.67 kB of margin = 355.

Where the bytes go. ~41 kB is the seventeen specced lanes. ~12 kB is code
ALREADY WRITTEN and sitting unmounted: AX22's verification pair, AX24's
autonomy pair, AX7's track record, AX27's taste ledger, AX30's critic,
AX6's `AssignmentsStrip`, AX11's `RunRefineCard`. That half is not
speculation — it is a bill with a due date. AX6 measured 0.00 kB at landing
and charged 3.10 kB two lanes later when AX9 wired it. Unmounted is
deferred, not free, and a fence that ignores the deferred half goes red for
reasons already known today.

The margin is sized from where the error actually lives. Compression
modelling is accurate; line-count estimation for unwritten code is not, and
in this repo it errs low in one direction — three lanes forecast 2-4.5x
their own spec estimates. Four lanes (AX13, AX17, AX29, AX32) forecast above
3.78 kB, the largest AX lane ever landed, so they are extrapolations beyond
the calibration range; 8.67 kB covers those four coming in ~44% over.

What this trade buys, and its honest cost. Every `agent-*-lazy/` root is on
PRECACHE_ON_DEMAND_PATH_SEGMENTS and none is preloaded by index.html, so this
chunk costs ZERO at install and ZERO at boot: only an operator who opens
Agent Run pays it. That operator's first Agent Run fetch grows by up to 55 kB
gzip — about 19%, roughly half a second on a slow connection, on a click that
already fetches 293 kB. Real, and not excused by nobody else paying it.

Alternatives measured and rejected:
  • Staging to 330 kB for Rounds 3-4 and re-measuring: two fence arguments
    where the evidence supports one, and the second would arrive with less
    information than this one has.
  • Holding at 300 by deferring the AX25 and AX26 mounts: recovers ~2.5 kB,
    but concentrates a ~6.9 kB indivisible charge onto a lane with no spec —
    the AX6 shape at scale, which is what put this fence under pressure.

Two things this reprice deliberately does NOT do. It does not raise
PRECACHED (0.20 kB free) or BOOT (0.86 kB free): seven forecast lanes overrun
those, and NOT ONE of their overrunning bytes lands on this fence — they are
structural placement errors that a bigger number here would only ratify, and
they need routing and spec fixes instead. And it does not excuse any lane
from its own stop-and-escalate clause: a lane that measures 2.94 kB against
its own 2.0 kB trigger still stops and reports. The fence having room is not
permission.
```

### 355 → 430 kB (owner decision, 2026-09-03, Canvas Reply)

This block opened with the sentence that generated all of these stacks — *"The AX 300 -> 355
argument that follows it is kept as the history the measurement is taken against, on the PRECACHED
precedent above: a fence carries every reprice it has had."* That policy is retired; the argument
it kept is above, and the rest of the block is below.

Two sentences from it still bind and stay in the gate, at the constant: `bundle-audit` § 5.2's
stop-and-escalate rule is unchanged by any reprice, and *the fence having room is not permission*.

```
── ON_DEMAND, 355 -> 430 kB. Owner decision, 2026-09-03 (Canvas Reply). ──

The governing argument for the number below. The AX 300 -> 355 argument that
follows it is kept as the history the measurement is taken against, on the
PRECACHED precedent above: a fence carries every reprice it has had.

Measured at the reprice: the Agent on-demand family totals **350.81 kB of
355.00** gzip with CR3b's canvas rail landed and pinned — agent-lazy 333.06,
agent-review-lazy 4.91, agent-brief-lazy 4.70, agent-learn-lazy 8.14. That is
4.2 kB of headroom.

Eviction was done first, not skipped. A sourcemap audit of the whole family
found **no module duplication anywhere in it** and no dead code worth
deleting — the largest removable candidate measured 0.26 kB. CR3b's own new
code is 5.6 kB; another 3.7 kB is CR3a substrate (release token, taste ledger
V2) that had already shipped and only became reachable when the rail imported
it. There is nothing left to take out.

The remaining Canvas Reply lanes' own estimates sum to roughly 50-80 kB
(cr3c <=1, cr4 5-8, cr6 7.5, cr7 ~5, cr5a 8-13, cr8 4-7, cr9 23-39) against
those 4.2 kB. So the playbook's fix order (docs/agents/bundle-audit.md §5.7:
move the module behind a real first-use gesture -> delete duplication ->
escalate with the measurement, never raise the number in-lane) is **exhausted
at step 2 for this family**: every module here already sits behind the Agent
Run open gesture and is runtime-cached by the service worker after first use.
Step (iii) is the escalation, and this is it.

What the fence actually prices, and therefore what 430 buys. Every
`agent-*-lazy/` root is on PRECACHE_ON_DEMAND_PATH_SEGMENTS and none is
modulepreloaded by index.html, so these bytes are the **first-use fetch cost
of a surface the visitor has explicitly opened** — not install cost, and not
boot cost. A visitor who never opens Agent Run pays zero, on every load, and
a visitor who opens it once pays it once. That is a different kind of byte
from the two fences this reprice deliberately does NOT move:
PRECACHED_JS_GZIP_BUDGET_BYTES stays at 1126 and BOOT_GZIP_BUDGET_BYTES stays
at 524. Boot is the binding fence for this program (CanvasView.tsx,
CanvasActionsContext.tsx and AppShell.tsx are boot-resident, and no
on-demand eviction buys boot a single byte); raising this number does not
give any lane permission to spend there.

And it does not dissolve the per-lane discipline. bundle-audit §5.2's
stop-and-escalate rule is unchanged: a lane measuring **more than 2 kB gzip**
on any fence stops and escalates to the orchestrator before landing,
whatever headroom this constant reports. The fence having room is not
permission — that sentence survives every reprice this file has had.
```

### 430 → 487 kB (Creative Continuity, 2026-09-06)

```
Creative Continuity, 2026-09-06: 430 -> 487 kB. The owner delegated all
program decisions to the integrating root; this is the measured owner-level
decision after all six waves are mounted, not speculative feature headroom.
Same Node 26.3 / npm 11.16 baseline 47bf4888 -> product a65b4cf4:
entry 291.842 -> 292.805; boot 518.708 -> 523.606; install 1028.640 ->
1042.403; Agent 405.090 -> 483.900; non-Agent 348.038 -> 348.692 kB gzip.
Production/dependency sources in the later main baseline 22720d98 match
47bf4888. The Agent delta is +78.810 kB, principally agent-run +51.800
and agent-project +22.857 for continuous correction, native proof/lifecycle,
instruments/directions, explicit examples and complete per-photo series.
The real emitted sourcemap inventory contains no duplicated source module.
Fix order: these graphs already load through the user's Agent first-use
gesture; splitting again only relocates this aggregate. No duplicate graph
is available to delete. All shape, static-precache, source and WASM checks
pass. The new constants leaf remains under the existing agent-lazy root
and fixes actual artifact initialization; it creates no eager import edge.
Accept ceil(483.900 + 2.5) = 487 for build/hash churn. Opening Agent Run
pays the added optional bytes. The measured +4.898 boot and +13.763 install
kB are separately charged under their unchanged fences; this reprice never
excuses eager residency. Entry, boot, install, non-Agent and WASM budgets
remain unchanged. Evidence: .codex/north-star-creative-continuity.md.
```

### 487 → 637 kB (Creative Partner, 2026-09-07)

```
Creative Partner, 2026-09-07: 487 -> 637 kB. Owner decision (“up ceiling”)
after the CP00–CP19 continuation landed on codex/creative-partner at b2bf1cbb.
Same Node 24.20 gate: entry 200.85; boot 523.45 (green, unchanged 524 fence);
install 1069.09 (green); Agent 633.66; non-Agent 349.66 kB gzip. The Agent
delta since the pre-CP baseline 3e291cfe (485.00) is +148.66 kB and is live
Creative Partner code: the Ask host, assignment coordinator/lifecycle/modes,
canonical contracts, native proof and streaming, regions, taste, provider
adapter and covered exploration, context storage/UI, series runtime/review,
demonstration and Activity. Read-only sourcemap attribution
(.codex/cp-execution-ledger.md, finding R34): zero source modules
ship in more than one chunk; every candidate cut re-lands inside this same
fence because the code is fetched only when Ask opens; the jobs database
already sits in install precache; the only other exits are precache
(forbidden for an optional surface) or the non-Agent root with 1.54 kB of
headroom, which would misname the fetcher. Boot was repaired to green by
first-use loading instead (approved-mask authority, palette synonyms,
regional blur), so this reprice never excuses eager residency. Legacy
creative surfaces stay until public parity (no route is retirement-ready).
Accept ceil(633.66 + 2.5) = 637 for build/hash churn. Entry, boot, install,
non-Agent and WASM budgets remain unchanged. Evidence:
.codex/cp-execution-ledger.md § final gate and closeout.
```

## 4. `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` — 201 → 220 → 232 → 240 → 348 → 351 → 356 kB

Historical argument (356 kB, owner 2026-09-16, FIX1 lane BUNDLE's attribution): retained in the
superseded non-Agent attribution in § 22. What the aggregate *is* — a fence on optional editor surfaces
rather than a per-feature exemption, with every first-use root named explicitly — also stays in the gate.

### 201 → 220 kB (2026-08-17, the aggregate's first fence)

Written as part of the constant's definition rather than as a reprice, which is why it read in the
present tense against a constant six values later.

```
The 2026-08-17 baseline is 201.13 kB gzip after the exact no-options LiteRT call proved its
threaded and JSPI pairs unreachable and the local Batch Treatment matcher moved behind first use.
A 220 kB fence preserved routine headroom without erasing either distribution win.
```

### 220 → 232 kB (owner decision, 2026-09-03; the whole-layer CPU filter relocation)

```
── 220 -> 232 kB. Owner decision, 2026-09-03 (Canvas Reply, north-star
§11.14). This one is NOT the usual reprice, and the difference is the whole
argument: it does not buy room for new code. ──

The same change that raises this number lowers PRECACHED_JS by more than it
raises this one. The 22 whole-layer CPU filters (CLAHE, non-local means,
SLIC, low-poly, anisotropic Kuwahara, …) and the 21 pixel-op modules only
they import were already behind a first-use `await import()` — CS3a-1's
single door in `pixelOps/wholeLayerFilterActions.ts` — but with no on-demand
route they still emitted into `assets/` and were warmed into every install.
Reserving `whole-layer-filters` (chunk-policy.ts) and pinning them into it
measured, on this tree:

  install-precache   1123.03 -> 1110.81 kB gzip  (-12.22)
  non-Agent on-demand 216.42 ->  229.12 kB gzip  (+12.70)

So this is a **relocation from install cost to first-use cost, not a size
win**: the 0.48 kB the sum grew is per-chunk framing, exactly as
docs/agents/bundle-audit.md §3 says splitting always behaves. What changes
for a person is that a visitor who never opens Image > Filters stops paying
~12 kB gzip at install, and a visitor who does opens it pays one fetch that
the service worker then runtime-caches. The honest cost is the other half of
that sentence: a COLD first open with no network now degrades where the
filters previously worked offline. Layer > Merge is deliberately NOT part of
the trade — `exposureFusion`, `focusStack` and `imagePyramid` stay in the
install-precached `whole-layer-pixel-ops` chunk.

Why the fence has to move at all, given that the totals barely did: at 220
the moved bytes simply do not fit (229.12 > 220.00), and the alternative to
moving the fence is not moving the code — which leaves the 12 kB in every
install for no benefit. 232 restores roughly the headroom this aggregate had
before the move (2.88 kB measured here, against 3.58 kB before it), and
deliberately not more: it is sized for routine chunk-hash churn, not for the
next feature.

It is therefore NOT a budget for pending work. `editor-coach-lazy` (CR8's
Guard) is charged to this same aggregate and estimates 4-8 kB; 2.88 kB does
not cover it, and this reprice does not pretend to. CR8 still stops and
escalates under bundle-audit §5.2's 2 kB rule, and its room has to come from
an eviction or its own owner decision.

Alternatives measured and rejected:
  • Leave the registry install-precached. Costs every visitor ~12 kB of
    install for a menu most never open, and gives up the only clean precache
    unlock the byte-runway audit found (north-star §11.14).
  • Move the Merge trio too, to reach the 14.84 kB the whole
    `whole-layer-pixel-ops` chunk weighed. Rejected: those three are reached
    from CanvasView's own merge `await import()`, not through the registry
    door, so they are not covered by this argument — and un-precaching them
    would break a cold offline merge for 2.53 kB.
  • Reprice to a rounder 240 and stop thinking about it. Rejected for the
    reason the PRECACHED comment above gives: a ceiling that only ever rises
    is not a budget, and the next lane should meet a fence, not a cushion.
```

### 232 → 240 kB (owner decision, 2026-09-04; `editor-coach-lazy`)

```
── 232 -> 240 kB. Owner decision via north-star §11.31, 2026-09-04 (Canvas
Reply CR8c, `editor-coach-lazy`). This one DOES buy room for new code, and
says so. ──

`editor-coach-lazy` — the editor Guard: its command-keyed evidence cache, the
two verified auto-enhance correction candidates, the keyless suppression
memory and the one line that renders them — was reserved on 2026-09-03 in
both `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and `NON_AGENT_ON_DEMAND_JS_ROOTS`,
with the note above that the then-2.88 kB of headroom "does not cover it, and
this reprice does not pretend to". Measured at CR8c's base the aggregate was
229.45 of 232.00 — 2.55 kB free. The root measures 7.62 kB gzip
(23,668 raw, one chunk), and the family measures 237.24 after the lane, so
0.17 kB is chunk-hash churn outside the root.

Fix order first, per docs/agents/bundle-audit.md §5.7.
  (i) Move it behind a first-use gesture — already true. The whole graph is
      reached through exactly one door, CanvasView's
      `lazy(() => import('./editor-coach-lazy/EditorGuardSurface'))`, taken
      only after a committed editor edit. Nothing here is warmed at install
      and nothing is modulepreloaded.
 (ii) Delete duplication — audited 2026-09-04 over the sourcemaps of every
      chunk in this family. Absent: no source path appears in two chunks
      anywhere in the build, the dead `studio/delivery/` graph is already
      tree-shaken to 0.00 kB, and the new root's own sourcemap contains
      exactly its nine pinned modules and nothing else.
(iii) Escalate — this comment.

What the fence is actually holding. 133.38 kB of the 229.45 (58%) is
`litert-wasm/`: two hash-pinned emscripten glue files, one relaxed-SIMD and
one compat, selected at runtime by LiteRT's own `loadWasmOnce`. No browser
fetches both and no lane can shrink either. The next 42.86 is Creative
Studio, 17.38 local segmentation, 12.69 the CPU filters moved here on
2026-09-03. Authored, lane-influenceable code is ~87.6 kB, so the old
headroom was 2.9% of the movable half.

The only >= 5 kB eviction available, and why it is refused. Dropping the
compat LiteRT pair frees 66.72 kB gzip of JS and 9.33 MB of WASM — and
removes local segmentation from every browser without relaxed SIMD. A byte
gate does not get to make that call.

N is measured, not forecast. CR8's spec estimated 4-7 kB and this repo's
estimates err low (the AX reprice recorded three lanes at 2-4.5x their own
figure), so the estimate was never pre-approved. N = ceil(229.45 + 7.79 +
2.55) = 240 — today's headroom carried forward unchanged, so the reprice is
headroom-neutral: sized for chunk-hash churn, not for the feature after CR8.

What a person pays. Zero at boot and zero at install: `editor-coach-lazy/`
is on `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and no `<link rel=modulepreload>`
names it. An editor user's first Guard interaction fetches one 7.62 kB chunk,
which the service worker then runtime-caches. The honest cost is the one the
filters move accepted: a cold first Guard with no network degrades — to no
Guard line at all, never to an unmeasured claim.

Alternatives measured and rejected.
  - Hold at 232 and evict 5 kB. No such set exists above 1 kB except the
    LiteRT compat cut; every intra-family move is fence-neutral by
    construction (ten roots, one number) and costs ~0.17 kB of framing per
    new chunk.
  - Charge the Guard to `agent-lazy` (36.69 kB free). Dishonest: §5.3 routes
    by fetcher, and no Agent Run workspace is open when a hand edit commits.
  - Charge it to install-precache (3.42 kB free after this lane). Makes an
    optional coach mandatory for everyone, reversing the 2026-09-03 trade.

What this reprice deliberately does not do. It does not move
`PRECACHED_JS_GZIP_BUDGET_BYTES` or `BOOT_GZIP_BUDGET_BYTES`, and it does not
relax §5.2: a lane measuring above 2 kB on the SHARED parts of this aggregate
still stops and escalates. CR8c's own shared-part delta was 0.17 kB, and its
install-precache delta 0.93 kB — both under the stop, and the second only
after the three pins the lane's own commit records. The
fence having room is not permission. A later, separate decision splits this
constant into a vendor-runtime fence (`litert-wasm` + `raw-wasm`, ~135 kB)
and an editor-first-use fence (the ten `*-lazy` roots, ~100 kB), so a LiteRT
security patch and an editor feature stop consuming each other's room.
```

### 240 → 348 kB (owner decision, 2026-09-05; the install-precache eviction lane)

```
── 240 -> 348 kB. Owner decision via north-star §11.38, 2026-09-05 (Canvas
Reply cr-precache-evict). This one pays for a RELOCATION, like the 220 -> 232
argument two blocks above and unlike the 232 -> 240 one — at eight times the
scale, and this time the install fence is what moves. ──

Why it was done at all. cr9's inert half adds +3.23 kB to install precache and
its reachable half about +1.67 kB more; with cr8's +0.93 the 1126 kB install
fence would have been crossed before Phase D. A read-only attribution of the
precached family at cr8's build found ZERO duplicated modules across the whole
build and no dead code, so docs/agents/bundle-audit.md §5.7's step (ii) was
exhausted — and the PRECACHED constant's own stacked comment had already said
that a third reprice must do the eviction lane first, because "a ceiling that
only ever rises is not a budget". This is that lane. The install fence stays
at 1126 and gains ~103 kB of room; this constant pays for it.

The two graphs that moved, and why each was honest to move.

  • `project-automation-lazy/` — the project automation workspace and the
    three treatment surfaces it hosts (AI Treatment, Full Project Request,
    Local Region Cleanup), 96.16 kB gzip in one chunk over 35 pinned modules.
    It was ALREADY behind `AutomationWorkspaceHost`'s
    `lazy(() => import('@/ui/automation/projectMission/ProjectAutomationWorkspace'))`
    and had been since it shipped; it was warmed into every install only
    because a chunk with no on-demand route emits into `assets/`. Exactly the
    `whole-layer-filters` shape, at eight times the weight.
  • `agent-provider-lazy/` — the OpenAI-shaped provider seat
    (`responsesProtocol`, `openaiSmoke`, `openaiBrowser`,
    `openaiBrowserApiResult`, `visionGrid`), 11.95 kB gzip in one chunk. This
    one needed real work rather than a pin: seven static import sites in
    `AutomationPanel.tsx` and `AutomationBridge.tsx` became `await import()`
    at their asynchronous call sites, and the two things those consumers need
    SYNCHRONOUSLY moved to always-precached homes instead of being awaited —
    the model name to `provider/providerDefaults.ts` and the run-event guard
    to `recipe/bridge.ts`, beside the event name it validates.

Measured on this tree, before -> after both evictions:

  install-precache   1123.42 -> 1020.51 kB gzip  (-102.91)
  non-Agent on-demand 237.38 ->  345.43          (+108.05)
  entry               289.35 ->  289.36          (+0.01)
  boot                515.84 ->  515.85          (+0.01)
  Agent on-demand     393.96 ->  394.01          (+0.05)

So this is a **relocation from install cost to first-use cost, not a size
win**: the sum grew 5.14 kB, which is per-chunk framing for two new roots plus
the re-grouping around them, exactly as bundle-audit §3 says splitting always
behaves. Neither entry nor boot moved, and no precache eviction ever buys boot
a byte.

N is measured, not forecast: N = ceil(345.43 + 2.55) = 348. The 2.55 kB is the
headroom this aggregate had before the lane (237.38 of 240.00 = 2.62) carried
forward, so the reprice is headroom-neutral — sized for chunk-hash churn, not
for the next feature. cr9 gets its room from the INSTALL fence this lane
opened (~103 kB), and still owes its own §5.2 accounting there.

What a person pays, stated plainly because it is the real cost. Zero at boot
and zero at install: both roots are on `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and
no `<link rel=modulepreload>` names either. The honest half is the same one
the filters move accepted, and it is larger here: a COLD FIRST open of the AI
Treatment, Full Project Request or Local Region Cleanup workspace with no
network now fails until the browser has been online once, and so does a cold
first use of the Automation panel's mock provider harness. After one online
visit the service worker runtime-caches both roots and offline behaviour is
what it was. This is not a new shape for that surface: Local Region's LiteRT
engine and the Batch Treatment matcher (`project-mission-lazy/`) were already
un-precached, and `ProjectMissionWorkspaceBoundary.tsx` already catches
exactly this failure one level down with "The local matcher needs to load once
while you're online."

Alternatives measured and rejected.
  - Raise `PRECACHED_JS_GZIP_BUDGET_BYTES` a third time instead. Refused by
    that constant's own comment, which is the reason this lane exists.
  - Pin only the six workspace entry modules. MEASURED on this lane's first
    build: it moves 63.48 kB and leaves the other 38 members of the one
    baseline chunk in install precache, because Rollup does not follow a
    manual chunk's exclusive dependencies into it. The pin list is 35.
  - Pin the nine members of that chunk that a precached consumer statically
    imports (`referenceImages/types`, `referenceImages/encodedImage`,
    `image/encodedDimensions`, `provider/localPlanningFailure`,
    `project/projectVisualAnalysis`, `spatial/regionSuggestionText`,
    `project/memory/procedureSkillRetrieval`, `projectMission/projectMissionModel`,
    `shared/BatchTreatmentJourney`). Refused: each has a precached fetcher, so
    pinning them reds `evaluatePrecacheStaticImportBoundary` — correctly. They
    stay warmed, which is why the drop is 102.91 and not the chunk's 100.57
    plus the seat's 9.52 in isolation.
  - Charge `agent-provider-lazy` to the Agent family (36 kB free there).
    Dishonest by §5.3: the seat's reason for existing is the Automation
    panel's harness, reached with no Agent Run workspace open. Stated in full:
    `agent/agentProviderTurn.ts` — emitted under `agent-lazy/` — is a SECOND
    static consumer of the Responses protocol, so an opened Agent Run also
    fetches this root. That is a shared fetcher, not an Agent-family root, and
    pricing it against the Agent fence would charge Agent Run for a harness it
    does not own.
  - Take the `.psd` graph too. It measures 103.58 kB gzip here
    (`photoshop` 15.20 + `photoshop-vendor` 88.38) behind one static importer
    in `bulkIngest.ts`, and it is the next eviction if one is ever needed. NOT
    taken now: this lane's job was to open room for cr9, that is done, and
    un-precaching PSD import is a separate product decision about a file
    format people open offline.

What this reprice deliberately does not do. It does not move
`PRECACHED_JS_GZIP_BUDGET_BYTES` or `BOOT_GZIP_BUDGET_BYTES` — it exists so
the first of those does not have to move — and it does not relax §5.2: a lane
measuring above 2 kB on the shared parts of this aggregate still stops and
escalates. The fence having room is not permission.
```

### 348 → 351 kB (2026-09-05, Canvas Reply wave 1, orchestrator; superseded 2026-09-16)

The eviction lane sized 348 as ceil(345.42 + 2.5): the measured aggregate after the two
install-precache evictions plus a 2.5 kB margin for chunk-hash churn. In the same wave
cr7c's Cut 2 (the ring assist on the segmentation root) charged +2.58 kB — above its own
≤ 1.8 kB estimate and the 2 kB per-lane clause, reported and accepted — and consumed that
margin exactly: the stacked wave measured 348.01. So the constant is set once more from the
measured stack, by the same rule (N = ceil(348.01 + 2.5) = 351): headroom-neutral, sized
for churn, not for the next feature. Nothing here excuses the next lane's 2 kB clause.
Prior values (201 -> 220 -> 232 -> 240 -> 348) and their arguments, including the two
install-precache relocations that produced them: docs/plan/18-bundle-fence-history.md § 4.


## 5. Final workflow closeout: measured owner-approved repricing (2026-10-03)

The owner explicitly authorized increasing size budgets where justified. Independent source-map
reviews found reachable editor, recovery, job-review and Ask workflows behind the growth, with
no new vendor dependency or duplicated emitted module. No chunk routing, exclusion category,
compression setting or offline behavior changes accompany this policy update.

| Fence | Previous cap | Diagnostic standalone | Diagnostic Agentic | New cap |
|---|---:|---:|---:|---:|
| Installed JavaScript | 1126 kB | 1198.703 kB | 1199.39 kB | 1220 kB |
| Agent family | 642 / 668 kB | 657.256 kB | 691.64 kB | 675 / 710 kB |
| Entry | 340 kB | 227.885 kB | Within existing cap | 340 kB |
| Boot | 700 kB | 571.712 kB | Within existing cap | 700 kB |

All values are gzip decimal kB. Standalone was built at `64b3f30a6`, Agentic at `f96a59737`,
with Node 26.3.0 and zlib 1.2.12. These are diagnostic measurements before the last native
resource cleanup repair; final frozen-tree gate measurements supersede them as landing proof.
Receipts: `/private/tmp/photo-editor-closeout-20261003/build-diagnostic-2.log`,
`bundle-diagnostic.log`, `build-agentic-diagnostic.log` and `bundle-agentic-diagnostic.log`.

The install cap leaves about 20.6 kB after the larger diagnostic. Editor chrome, entry, Jobs,
tool/store state, Project detail and export account for most attributed growth. An old main
artifact provides supporting attribution only because its exact build provenance was not
recorded. Full startup residency grew too; unchanged entry and boot limits do not mean unchanged
startup performance. Moving this cost into another optional aggregate would exhaust its roughly
6.2 kB headroom and only relocate the cost.

The Agent caps leave about 17.7 kB standalone and 18.4 kB Agentic. The standalone Agent family
contains 536 distinct source modules across eight chunks, with no third-party modules or
repeated module. Workspace, context adapters and explicit review/retention controls explain the
largest growth. No safe measured removal covers the overage without removing shipped workflow
behavior. Agentic is measured separately rather than inheriting an outdated fixed mode premium.

Entry, boot, non-Agent aggregates (356 / 357 kB), source-shape rules, privacy boundaries and
WASM/resource budgets remain fixed. Literal policy pins and over-cap rejection tests move
with the authorized constants. This grants bounded allowance for the accumulated workflows;
it does not qualify behavior or authorize further feature work.


## 6. Accumulated workflow closeout (2026-10-04)

The owner authorized a justified size-budget increase during the UX255–UX269 closeout.
An independent source and emitted-graph audit found reachable workflow growth, no new
dependency and no duplicated source beyond the established four main/Worker copies.
Thirty-four new optional roots account for 136.681 kB of the initial non-Agent aggregate.
Resident controllers also increase startup work; deferring those safely requires preserving
subscriptions, cancellation, admission and focus ownership. This allowance pays for accepted
workflows and is not a performance improvement or permission for additional features.

The audit removed an orphan Cloud-recovery stub by restricting its manual source pin to hosted
builds. Standalone and agentic tree-shake that unavailable backend path. The sourcemap-source
rejection, source pins, first-use boundaries and precache exclusions remain enforced.

Fresh diagnostic builds at `28816fcaa`, Node 26.3.0 / zlib 1.2.12, measured the following
decimal gzip kB after that correction. These precede remaining qualification fixes; the final
closeout receipt records the frozen release measurements.

| Artifact | Install | Agent | Non-Agent |
| --- | ---: | ---: | ---: |
| Standalone | 1433.32 | 713.67 | 486.53 |
| Agentic | 1433.51 | 748.10 | 490.28 |
| Hosted | Not installed | 713.51 | 489.92 |

The install cap changes from 1220 to **1460 kB** (26.49 kB above the larger offline artifact).
Agent changes from 675/710 to **735/770 kB**, retaining the 35 kB artifact premium and
21.90 kB or more headroom. Non-Agent changes from 356/357 to **510/511 kB**, leaving
20.08 kB or more headroom. Entry stays **340 kB**, boot **700 kB**; WASM hashes/bytes,
privacy and all source-shape guards remain unchanged.

The initial pre-correction build measured 1025.74 kB startup residency versus 865.11 kB in
the qualified `94eb32eaf` receipt. That comparison uses recorded baseline evidence, not a
new matched rebuild. Entry plus HTML preloads measured 633.11 kB versus 572.23 kB.
The greater startup/install cost is disclosed rather than hidden by optional aggregate splitting.
Browser timing, cold loading and offline behavior require their own acceptance evidence.


Final UX255–UX269 measurements at qualified `ff13e0f54` supersede the diagnostic values
above: standalone install/Agent/non-Agent **1434.17 / 713.77 / 486.86 kB**;
Agentic **1434.18 / 748.14 / 490.58 kB**. The smallest respective margins are
**25.82 / 21.23 / 20.42 kB**. Entry remains 269.89 kB in both modes; boot is
631.12/631.10 kB. Full startup residency is 1022.94/1022.89 kB, retaining the disclosed
growth over the preceding round. Both fresh artifacts pass the unchanged source-shape,
precache, privacy and WASM checks. See the [shared receipt](../../.codex/ux269-closeout.md)
for exact commands, browser/offline evidence and limits. No additional budget increase
was needed after the diagnostic decision.


## 7. Steerable image assignments

The owner explicitly approved raising the agentic Agent-family limit from **770 to 785 kB**
and landing the verified round. This changes only `AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES`.
The standalone/hosted Agent limit remains **735 kB**; every entry, boot, install, non-Agent,
source-shape, privacy, precache and WASM rule remains in force. Artifact classification still
comes from the emitted CSP markers, and a one-byte-over test retains the fail-closed boundary.

Fresh builds use Node **24.19.0** and zlib **1.3.2.1-motley-3246f1b**. The official checker
measures baseline `40d6fdc76` at **771.20 kB**, already 1.20 kB above the former cap, and
implementation `de1498e5e` at **782.32 kB**. This round adds **11.12 kB**: safe holds and
queued directions, request ownership and telemetry, native comparison modes, persistent task
controls, and the Ask workspace integration. The image-task chunk grows from **19,406** to
**29,455** gzip bytes, the main Agent Run chunk from **676,334** to **677,380**, and remaining
chunks vary slightly with content hashes. The new cap leaves **2.68 kB** of headroom.

The task remains behind the existing explicit first-use gesture. Independent source/map
inspection found no duplicate source module across the Agent-family maps and no supported
bounded removal sufficient to recover the overage. Diagnostic string interning increased gzip
size. Moving roots would relocate cost; broader optimization needs its own measured work.
The approved allowance pays for the retained feature set and is not a performance improvement.

The [steering qualification record](../../.codex/gia-steerable-assignment.md#implementation-and-qualification-checkpoint--2026-10-25)
retains the original red measurements, functional evidence and final acceptance checks.


## 8. SAM 2.1 manual selection command — 2026-10-31

The owner selected SAM 2.1 for local use. Its native runtime and checkpoint remain
outside the browser, and its prompt/preview UI belongs to the existing non-Agent
segmentation root. Adding the manual-only editor command also adds its required
Agent parity record and changes shared chunk references.

Matched Node 24.20 builds measured baseline `e687b1c50` at **784.99 kB** Agent-family
gzip and the integrated SAM candidate at **785.15 kB**. The unchanged 785 kB gate
correctly refused the latter. Root assigns **786 kB** to the Agentic Agent-family
ceiling for this bounded feature addition, leaving less than 1 kB for content-hash
churn. The original red and baseline measurements are retained in the SAM integration
artifacts. The change is a root implementation decision within the requested feature;
it does not represent a separate owner approval of a numeric budget.

Entry, boot, install-precache, non-Agent, standalone/hosted Agent-family, privacy,
source-shape and WASM gates are unchanged. SAM remains a charged first-use module,
not a feature-category exemption. The boundary tests retain the exact new ceiling
and refuse a one-byte overage. Broader optimization would change unrelated qualified
code to recover a sub-kilobyte addition and is outside this selection slice.


## 9. Task-bound SAM regions and native compositions — 2026-10-31

The requested still-image integration adds autonomous region operations, private mask
resources, local previews, selection intake and editable native compositions behind
the existing explicit General Image first-use route. Native SAM implementations and
weights remain outside every browser artifact.

Matched Node 24.20.0 builds (zlib 1.3.2.1-motley-42c2f19) measure baseline
`7d1c3b369` at **785,189 bytes** and artifact `790a47333` at **796,169 bytes**
for the official agentic Agent family. The original 786 kB check correctly refuses
the 10,169-byte overage. The image-task chunk grows from **33,316 to 43,959 bytes**
gzip, accounting for 10,643 of the 10,980-byte increase. Other chunk references
account for the remaining 337 bytes. The separately charged provider root is not
included in these Agent-family totals.

The source-map comparison found no duplicated source modules across the Agent-family
chunks and no native SAM 3.1 implementation in any browser chunk. Moving the modules
behind another gesture or splitting their current chunk would not reduce this
aggregate. Removing enough code would remove requested region, validation or native
composition behavior; broad unrelated optimization is outside this bounded change.

Root assigns **797 kB** to the agentic Agent-family allowance for this feature,
leaving **831 bytes** of headroom. This is an implementation decision within the
requested feature, not a separate owner approval of a numeric budget. Entry, boot,
install-precache, standalone/hosted Agent, non-Agent, privacy, source-shape and WASM
limits remain unchanged. Exact-limit and one-byte-over tests retain the boundary.
The original red build and matched baseline evidence remain in the local SAM
qualification artifacts; the allowance is not a loading-speed improvement.
The owner resumed after the native browser demos. The final measurement includes
the structural-cutout button correction and shared count formatting. Full landing
gate, built-agentic browser suite, both privacy policies and final artifact checks
passed; the bounded GIA-G spec records their exact source and receipt bindings.

## 10. SAM-aware repair and independent review evidence — 2026-10-31

The owner-requested autonomy follow-up adds bounded native repair, truthful staged
resource availability and cleanup, phase-aware plan grammar, independent region
measurements, and zero-visible-text refusal. These remain in the explicit first-use
Agent family; native inference and model weights remain outside browser artifacts.

Baseline `9a210c54d` measures **796,169 bytes**. The combined follow-up at
`abbea2d13`, built on Node 24.20.0 and zlib 1.3.2.1-motley-42c2f19, measures
**797,635 bytes**: **1,466 bytes** of measured growth. The existing 797 kB ceiling
correctly refuses the **635-byte** overage. The original red and subsequent builds
are retained in the local quality qualification artifacts. Shared review settlement,
local rejection handling, canonical decoding and fresh source/region verification
remove source duplication, but do not recover enough compressed bytes. Merely
splitting this already optional graph cannot reduce its aggregate.

Root assigns **799 kB** within the requested quality feature, following the bounded
implementation decision in section 9. This prices the measured first-use cost;
it does not exempt a feature category or imply faster loading. Entry, boot,
install-precache, standalone/hosted Agent, non-Agent, source-shape, privacy and WASM
limits remain unchanged. Exact-limit and one-byte-over tests continue to enforce
the new finite boundary. Final artifact measurements and headroom belong in the
quality spec and qualification receipt, including the final planner-feedback fix.


## 11. Disclosed model routing and request receipts — 2026-10-31

The owner requested implemented model routing, then emphasized speed and quality,
looser configurable allowances and parallel independent model requests. The
reachable image-task surface now discloses routine and repair models, accepts a
separate model allowance, validates exact routing receipts and preserves unknown
spend across Stop and continuation. These controls and protocol parsers remain
inside the explicit first-use Agent family; provider catalog checks, token
preflight and concurrent network supervision remain Node-only.

Matched quiet builds on Node 24.20.0 / zlib 1.3.2.1-motley-42c2f19 measure
**797,646 bytes** at baseline `8b66561eb` and **800,222 bytes** for the combined
routing implementation: **2,576 bytes** of compressed growth. The image-task
chunk accounts for 2,563 bytes; changed chunk-reference compression accounts for
the remaining 13. The same eleven Agent chunks are measured. The existing
799 kB fence correctly rejects the 1,222-byte overage; the red build and matched
source/chunk inventories are retained in the routing qualification artifacts.

The added bytes implement current visible sharing/cost decisions and exact
validation of paid-call receipts. Moving these already optional callers to
another chunk does not reduce the measured family aggregate, and removing these
checks would discard requested behavior. Root assigns a finite **802 kB** Agentic
Agent ceiling within the requested feature, leaving **1,778 bytes** at the measured
snapshot. This is an implementation decision, not a claim of separate owner
approval of a numeric budget or of improved loading speed. Entry, boot,
install-precache, standalone/hosted Agent, non-Agent, privacy, source-shape and
WASM limits remain binding and unchanged. Exact-threshold and one-byte-over tests
continue to enforce the finite Agentic boundary. Final measurements and source
bindings belong to the routing specification and qualification receipt.


## 12. Tested image methods and project reuse — 2026-10-31

The owner requested autonomous method creation, testing and reuse across varied
image tasks. The reachable General Image workspace now admits immutable Python
and native method definitions, verifies invocation bindings, records host-owned
trials, independently reviews each new candidate, and offers explicit local
project retention. Automatic project-method discovery freezes a disclosed
collection at Start. The inspector remains lazy; no inference weights, provider
credentials or Node transport enter the browser.

Node 24.20.0 / zlib 1.3.2.1-motley-42c2f19 measure the qualified routing baseline
`d210cf394` at **800,231 bytes** and the method implementation `1f3829eaf` at
**810,008 bytes** for the same eleven Agent chunks: **9,777 bytes** growth. The
image-task chunk grows from 47,982 to 57,613 bytes, accounting for **9,631 bytes**;
changed references and compression in the other ten chunks account for 146.
The prior qualified routing snapshot was 800,218 bytes; the freshly rebuilt
matched baseline above is the comparison used here.
The source maps place method contracts, lifecycle and reachable optional
controls in the existing first-use image-task graph. Splitting those callers
further would not shrink this aggregate.

Root assigns a finite **812 kB** Agentic Agent ceiling for the requested feature,
leaving **1,992 bytes** at this measured snapshot. This prices reachable behavior;
it is not separate owner approval of a numeric allowance or a speed claim.
The existing 802 kB fence correctly rejects the 8,008-byte overage. Exact-limit
and one-byte-over tests continue to enforce the new finite limit. Entry, boot,
install-precache, standalone/hosted Agent, non-Agent, privacy, source-shape and
WASM fences remain binding. Full final qualification and later compression
variation are recorded with the method implementation, not inferred here.


The final typed-proof and independent native-witness snapshot `7fd2882af`
measures **811,990 bytes**, including a 59,624-byte image-task chunk, on the
same Node/zlib pair. Against the fresh 800,231-byte baseline this is 11,759
bytes of total growth. The initial 812 kB feature fence leaves only ten bytes,
less than the thirteen-byte variation already observed between baseline
snapshots. Root assigns a finite **813 kB** final ceiling, leaving 1,010 bytes
at this measured snapshot. The witness and typed proof implement visible
correctness demonstrated by the actual trials; no feature category or output
root is exempted. All other byte/privacy/source-shape/WASM ceilings remain
unchanged, and exact-limit/one-byte-over tests now use 813 kB.


The owner-directed recovery, goal-aware retrieval, method-card and exact optional
image-service identity changes measure **813,199 bytes** on the same toolchain,
including a **60,827-byte** image-task chunk. The increment from the prior final
snapshot is **1,209 bytes**, of which 1,203 are in the task chunk. Gemini's Node
transport, inference and credentials remain absent from the browser graph. Root
assigns a finite **815 kB** ceiling for these additional reachable behaviors,
leaving **1,801 bytes**. Exact-limit and one-byte-over tests use the new value;
all other artifact, boot, privacy, WASM and source-shape fences remain binding.


The V9 generative recipe, context-proof, first-action and explicit-fallback
implementation measures **815,126 bytes** on the same Node 24/zlib pair, including
a **62,788-byte** image-task chunk. Compared with the preceding 813,199-byte
snapshot, the family grows **1,927 bytes** and the task chunk grows 1,961 bytes;
other chunk compression accounts for the 34-byte offset. The Node-only JPEG
decoder and package do not enter the browser graph. Root assigns a finite
**817 kB** Agentic Agent ceiling, leaving **1,874 bytes**. Exact-limit and
one-byte-over tests move with it. No entry, boot, precache, non-Agent, source
shape, privacy or WASM allowance changes.


## 13. Explicit image sets and scoped qualification — 2026-11-01

The owner-authorized campaign adds compute-only sets of twelve selected photos,
a reviewed first result, two active items, local recovery and checked new-document
opening. Independent expert qualification now covers a method's first example
and each new set canary, with routine review retained for compatible fresh uses.
These controls and their contracts remain in the existing optional image-task
graph. The tiny eager Library cleanup schema stays outside that heavy graph.

Matched Node 24.20.0 / zlib 1.3.2.1-motley-42c2f19 measurements across the same
eleven Agent chunks are:

| Snapshot | Agent gzip bytes | Image-task gzip bytes |
|---|---:|---:|
| V9 generative methods, b2a1e82ee | 815,126 | 62,788 |
| V10 image sets, a8b7366fb | 833,697 | 81,312 |
| V11 expert qualification integration | 835,957 | 83,527 |

Sets add 18,571 aggregate bytes, with 18,524 in the task chunk. Qualification
adds another 2,260, with 2,215 in that chunk. The total increment over V9 is
20,831. Remaining changes are emitted references and compression in the other
ten chunks. Node transports, the fixed JPEG worker, model weights and durable
broker journal remain outside this browser graph. Splitting the same optional
callers cannot remove their aggregate cost.

Root assigns a finite **838 kB** Agentic Agent ceiling within the requested
implementation, leaving 2,043 bytes at this measured snapshot. This is the
implementation's measured byte decision, not separate owner approval of a
numeric allowance or evidence of a loading-speed improvement. Exact-limit and
one-byte-over tests enforce it. Entry, boot, install-precache, other artifact
Agent, non-Agent, source-shape, privacy and WASM allowances remain unchanged.
Final emitted figures and gate receipts remain required.

## 14. Efficient individual image repair — 2026-11-01

The owner-authorized continuation adds checked failed-item source opening, an
exact permanent-document capture, a fresh individual repair intake, planner
strategy feedback and pre-compute method-review capacity checks. These are
reachable through Repair Individually and ordinary image-task execution.

On Node 24.20.0 with zlib 1.3.2.1-motley-42c2f19, the retained preceding artifact
measures 836.44 kB across the Agent roots and 84,036 bytes in agent-image-task.
The repaired candidate `4263a78d9` measures 839.31 kB and 86,885 bytes respectively:
2,849 bytes of growth are in image-task, with small emitted-reference/compression
changes elsewhere. The only red byte gate is the 838 kB Agentic Agent aggregate,
exceeded by 1.31 kB. All first-use, boot-shape and static-import boundaries pass.

An earlier build accidentally pulled the optional graph into boot through shared
copy imports. That build failed both browser startup and bundle checks; it is not
accepted. Closed result codes remove those eager imports, and a source-boundary
regression test protects both callers. Moving the remaining optional code cannot
shrink its aggregate. Factoring the three short preflight refusal blocks would
not plausibly remove 1.31 kB gzip because their duplicate text already compresses;
no unrelated code or checked behavior is deleted for numeric headroom.

Root assigns a finite **841 kB** Agentic Agent ceiling within the requested
implementation, leaving approximately 1.69 kB at this snapshot. This is the
implementation's measured feature-byte decision, not separate owner approval of
a numeric limit or evidence of faster loading. Exact-limit and one-byte-over
tests enforce it. Entry, boot, install-precache, standalone/hosted Agent,
non-Agent, source-shape, privacy and WASM ceilings remain unchanged.


## 15. Reachable collection and prepared-method workflows — 2026-11-02

The owner-authorized expanded implementation adds reachable collection intake, sample
selection, retained review, checked delivery, fixed references, method learning and
prepared-method controls. Their browser contracts and exact validation remain in the
existing first-use Agent family. Native inference, weights, provider credentials and
Node transports remain outside that browser graph.

Matched measurements use Node **24.20.0** and zlib **1.3.2.1-motley-42c2f19**, with the
same dependencies and checker. The qualified baseline is
`6bf3cdd66eaa9ca1dac8a4585ffd410313bd42b4`; the retained current artifact is
`38f234428`. The source-path correction at `7007cbedf` removes a separate standalone
leak; it changes no Agentic source routing. Exact gzip bytes across all five totals are:

| Charged set | Matched baseline | Current artifact | Delta |
|---|---:|---:|---:|
| Entry | 271,550 | 271,723 | +173 |
| Boot | 635,042 | 637,374 | +2,332 |
| Install precache | 1,439,908 | 1,442,363 | +2,455 |
| Agent family | 839,291 | 957,184 | +117,893 |
| Non-Agent on-demand | 496,621 | 496,693 | +72 |

The same eleven Agent chunks contain **665 → 815** unique sources. The image-task
chunk grows from **86,886 to 204,727 bytes**, an increment of **117,841 bytes**:
**99.956%** of the family's growth. Its source count grows from 56 to 206. The 150
new sources implement the reachable collection and method workflows above. The remaining
52 aggregate bytes are changes in the other Agent chunks and emitted references.
The complete measurements and source comparison are retained in
`/private/tmp/gia-agentic-budget-baseline-20261102/measurement.json`,
`current-measurement.json` and `current-image-task-comparison.json`.

The standalone artifact initially measured **739.79 kB** against its unchanged 735 kB
Agent fence. Source inspection found unavailable General Image dependencies crossing the
source-opener boundary. Removing that actual leak lowers the standalone family to
**722.06 kB**. That correction precedes this Agentic decision; a leak is not priced as
feature cost. Independent source and emitted-graph review found no analogous dormant
Agentic graph to remove from the measured family.

Further splitting this already charged optional graph changes when chunks are fetched but
cannot reduce its aggregate. No credible small deduplication recovers the approximately
117 kB increment, and deleting collection behavior or its validation would discard the
requested implementation. Relocating roots or exempting a feature family would hide its
cost rather than remove it. Broader optimization requires a separately measured change.

Root assigns **960,000 bytes (960 kB)** to the Agentic Agent-family ceiling within the
authorized implementation. The prior **841,000-byte** fence correctly rejects the current
artifact's **116,184-byte** overage. The new finite limit leaves **2,816 bytes** at the
matched snapshot, reserved for emitted-reference and compression variation rather than
future feature work. This is a root implementation policy decision, not separate owner
approval of a numeric limit and not a performance improvement.

Every root and every other ceiling remains unchanged: entry **340 kB**, boot **700 kB**,
install precache **1460 kB**, standalone/hosted Agent **735 kB**, standalone/hosted
non-Agent **510 kB**, and Agentic non-Agent **511 kB**. WASM limits, artifact-mode
classification, routing, precache, privacy, source-shape and authority guards remain
binding. Exact-limit and one-byte-over tests enforce the new Agentic boundary. The
retained-artifact checker result proves this bounded policy check; the combined final
source and release gate remain separate qualification evidence.

## 16. Reachable repair, native staging and quality evidence — 2026-11-02

The owner-authorized continuation adds accepted CURRENT and reviewed unsuccessful
REPAIR inputs, editable native adjustment staging and recovery, reusable support
sets, source-relative quality findings, their planner context and bounded finite
history. These are reachable first-use Agent workflows. Existing-raster replacement
remains internal; it is not advertised as a qualified public tool.

The final agentic artifact at `e3fc8bd7bcd839d97f284cc0084f03fa91fd2ea2`
uses Node 24.20.0 and zlib `1.3.2.1-motley-42c2f19`. The later merge
`377335524` has the identical repository tree. One production build and agentic
privacy check passed. The unchanged 960,000-byte Agent fence correctly failed at
997,108 bytes; every other byte, shape, routing, precache and WASM check passed.

The retained earlier artifact is `8bc50ba97` with the boundary correction later
committed as `32fcd5f20`. Its current remeasurement matches its original receipt
exactly; this is a retained-artifact comparison, not a clean baseline rebuild.

| Charged set | Prior retained artifact | Final artifact | Delta |
|---|---:|---:|---:|
| Entry | 271,755 | 271,743 | -12 |
| Boot | 637,424 | 637,382 | -42 |
| Install precache | 1,443,301 | 1,443,148 | -153 |
| Agent family | 977,816 | 997,108 | +19,292 |
| Non-Agent on-demand | 496,737 | 496,668 | -69 |

The main image-task chunk grows from 221,711 to 241,021 bytes. All nineteen newly
mapped source entries remain solely in that first-use chunk. Source-size rankings
are attribution clues, not independent causal gzip allocations. The separately
observed static precache dependency leak was corrected before this measurement;
the emitted static-boundary check now returns no errors. No eager dependency or
excluded root is being priced as an optional feature.

Splitting already charged code does not shrink the family aggregate. Removing
request binding, History recovery or retained QA to meet the old fence would
remove requested correctness. The finite policy decision therefore sets the
Agentic Agent ceiling to **1,000,000 bytes**, leaving **2,892 bytes** at this
snapshot. The change is **40,000 bytes** over the previous allowance and is a root
implementation decision within the authorized work, not separate owner approval
of a numeric limit, a performance improvement, or a budget for later features.

All other ceilings and every source root, privacy, authority, artifact-mode,
WASM, routing and precache rule remain unchanged. Exact-limit and one-byte-over
tests retain the boundary. The retained evidence lives in
`/private/tmp/gia-final-artifact-evidence-20261102/`: `receipt.md`, `metrics.json`,
`build.log`, `bundle.log`, `runtime.json`, and `artifact-sha256.json`. Its dist
inventory SHA256 is `58cf2dd35250086a0dd41ec75bd39a2a1a78ce1918778b9c0a9f8b9613bf01e2`.
Checker policy acceptance, focused integration tests and actual native WebGL
evidence remain separate from a full gate, deployment and live visual quality.

## 17. Reviewed local repair integration — 2026-11-02

The authorized autonomous-harness work adds a reachable ordinary experiment that
combines a canonically reviewed unsuccessful image proposal with its actual live
input parent. It retains the original permission and alpha, private ancestry,
six-candidate bound and independent expert review. Shared activation and parent
helpers avoid parallel registries; the worker performs most verification outside
the browser bundle. It introduces no new panel or dormant feature graph.

The single matched agentic build at `c102ba261d4e56c0cf9bb70d2fe1d7549bb32239`
uses Node24.20.0 and zlib `1.3.2.1-motley-42c2f19`. It passed build and privacy;
the unchanged Agent allowance correctly failed by 1,971 bytes. Every other byte,
source-shape, static-boundary, routing and WASM check reported no error. The
retained prior artifact at `b896e900d` uses the same runtime.

| Charged set | Prior retained artifact | Final artifact | Delta |
|---|---:|---:|---:|
| Entry | 271,769 | 271,752 | -17 |
| Boot | 637,408 | 637,391 | -17 |
| Install precache | 1,443,238 | 1,443,186 | -52 |
| Agent family | 998,976 | 1,001,971 | +2,995 |
| Non-Agent on-demand | 496,682 | 496,692 | +10 |

The implementation reuses existing typed execution and review paths. Splitting
an already optional graph cannot lower its aggregate; removing exact parent
binding or final expert review would remove the requested useful capability or
its correctness. Root therefore sets a finite **1,005,000-byte** Agentic Agent
allowance, leaving **3,029 bytes** at this snapshot for emitted-reference and
compression variation. This 5,000-byte policy increase prices the observed new
functionality, not future work. It is root's implementation decision within the
authorized work, not separate user approval of a numeric limit or a speed claim.

No other byte ceiling, root, routing, privacy, authority or first-use rule changes.
The exact-limit and one-byte-over regressions retain the new finite boundary.
The retained 350-file artifact has canonical inventory digest
`2bc729b8f1d5d4a617abae7ded7ebf15baba974500a1436d4bfa86aa77f6b3a5`;
evidence lives in
`/private/tmp/gia-local-integration-qualification-20261102/c102ba261-closure/`.
The original failed gate stays recorded. Checker-only policy changes can be
verified against those same bytes without rebuilding. Source qualification and
real provider/tool-chain efficacy remain separate evidence.

## 18. Accepted working-image regions and ordinary review capacity — 2026-11-02

The reachable ordinary task path can localize a newly generated object in an
actually accepted CURRENT raster with the existing fixed SAM worker, then edit
that region in isolated Python while retaining original protection and actual
parent evidence. It reuses the existing region quota owner and execution/review
boundaries. The combined slice also separates ordinary inspection allowance from
legacy wire/evidence limits and lets expert review share the existing total-call
budget. These are usable task behaviors, not dormant infrastructure or a new panel.

The single matched agentic build at frozen `d31252831` uses Node24.20.0 and zlib
`1.3.2.1-motley-42c2f19`. Build, privacy and the complete unchanged checker pass.
The baseline is retained `3b9878757`, with the same runtime and dependencies.

| Charged set | Prior retained artifact | Final artifact | Delta |
|---|---:|---:|---:|
| Entry | 271,763 | 271,761 | -2 |
| Boot | 637,409 | 637,425 | +16 |
| Install precache | 1,443,309 | 1,443,336 | +27 |
| Agent family | 1,002,822 | 1,004,864 | +2,042 |
| Non-Agent on-demand | 496,758 | 496,723 | -35 |

The verifier escalated the 2,042-byte Agent increase because it exceeds the
2,000-byte lane threshold. Root explicitly accepts that measured cost under the
unchanged 1,005,000-byte allowance, with only 136 bytes remaining. This decision
prices the present reachable capability and its preservation/currentness checks;
it does not reserve future feature growth. Most private validation remains Node
code, and shared input/region helpers avoid a duplicate registry. All sixteen
changed browser modules remain in the existing first-use image-task chunk.
Startup remains 45 chunks with identical source inventory; the small other-set
differences are measurements, not individually attributed causal byte claims.

No ceiling, root, privacy, shape, static-boundary, routing, WASM or authority guard
changes. No speed improvement or fit under another compressor is asserted. The
350-file canonical artifact inventory is
`67f998280d33472116e5734dbe6ded0f0538d22da1ee6eefa8606bb984be110e`;
commands, runtime, source hashes and measurements are retained under
`/private/tmp/gia-current-region-qualification-20261102/`. Focused source and
artifact qualification remain separate from actual SAM/provider chaining and
visual success.


## 19. Browser image size packs — 2026-11-06

The requested local bulk workflow adds named white-contain image sizes, exact
subset ZIP or directory delivery, baseline JFIF JPEG and RGB/RGBA PNG admission,
and Full HD landscape and portrait targets. Its UI and shared processing/ZIP
worker load on first use. Consolidating the two worker entry artifacts saved
2,895 gzip bytes in the same-runtime packaging trial before JPEG support.

Independent measurements compare published `a913dd5ccb61fb265aba7dacc78bfb06709a6bdd`
with combined `d5a1c59d6e1d602689bf30596348fb3eb408e9f1`. Both use Node 24.20.0,
zlib 1.3.2.1-motley-42c2f19 and the same installed dependencies. All three combined
ordinary `npm run build` commands passed. The original checkers report only the
numeric overages recorded below. Source-shape, startup, worker routing, WASM and
applicable install-precache checks pass. Hosted emits its cache-clearing service
worker and has an assets-family measurement separate from install precache.

| Mode | Published non-Agent | Combined non-Agent | Increase | Allocated ceiling | Headroom |
| --- | ---: | ---: | ---: | ---: | ---: |
| standalone | 509,576 | 535,677 | 26,101 | 543,000 | 7,323 |
| hosted | 512,956 | 539,101 | 26,145 | 543,000 | 3,899 |
| agentic | 519,184 | 545,222 | 26,038 | 549,000 | 3,778 |

All numbers are gzip bytes. The integration assigns the finite allowance for the
new first-use workflow and emitted-reference variation. The common standalone /
hosted ceiling follows the larger hosted measurement. Published hosted and
agentic non-Agent artifacts already exceeded their earlier limits by 2,956 and
8,184 bytes respectively, which are included explicitly in this allocation.
The size-pack worker measures 17,231 bytes across all modes and the UI measures
8,881 / 8,882 / 8,881 bytes. Their source maps bind the JPEG decoder-only module.

The separate agentic Agent family measures 1,110,105 bytes against its 1,005,000
ceiling. Its published baseline is 1,110,115 bytes. That inherited 105,105-byte
failure stays open for targeted dependency and necessity review. This allocation
changes only the non-Agent ceilings. Every other byte and source boundary retains
its current check.

Raw ordinary build logs, original checker failures, runtime details, complete
artifacts/maps and per-file SHA records are retained locally in
`Photo Editor Research/image-size-pack-20261106/qualification/integration-baseline`
and `qualification/combined-measurement`. The latter includes all five families
and actual artifact-mode classification. These measurements precede the policy
commit and final browser/native publication qualification.


## 20. Agent family and install precache feature reprices — 2026-11-13

### `ON_DEMAND_JS_GZIP_BUDGET_BYTES` 735 → 736 kB (maintenance reprice, superseded the same day)

The argument as it stood on the constant:

> Node 24.20.0 gate, zlib 1.3.2.1-motley-42c2f19. The line was already red before the rounds
> that followed it: the pre-round commit 04cf9a9dc builds to 735.13 kB, 0.13 kB over 735. The
> ASK6 and UX10 presentation rounds then added about 0.8 kB before trimming (735.20 kB on
> e75b09b66 after trimming). Three deletion passes (cc2797fa3, 807e0cde2, e75b09b66: every
> unread copy key that reached the bundle, plus a named shared compositor chunk) and the
> deletion of the never-mounted ContextSharingDisclosure with the CONTEXT_COPY keys only it
> read brought the family back to a measured 735.01 kB. No unread copy or dormant component
> is known to remain in the family; splitting inside it relocates bytes and shrinks nothing
> (bundle-audit § 3). The 1 kB restores headroom lost to that pre-existing overrun; it does
> not pay for a feature, and bundle-audit § 5.2's 2 kB per-lane escalation still applies.
> No other byte ceiling, root, or source-shape guard moves.

### 736 → 760 kB and `PRECACHED_JS_GZIP_BUDGET_BYTES` 1460 → 1466 kB (orchestrator decision)

A Node 24.20.0 full verification pass measured the standalone/hosted Agent family at 735.35 kB
after UX14, 737.77 kB after MAGIC1's speed lane (+2.42: a faster Keep check, background photo
admission) and 743.97 kB after MAGIC1's language lane (+6.21: relative follow-ups, a strength
input, a reply line, a wider on-device assistant vocabulary). The assistant's rebuilt panel
(+3.98 kB by its lane's measurement) and language polish merged after that, with a strength
control, follow-up chips and working on a selection still landing. Install precache measured
1459.68 kB against 1460.00; the Next-strip lane (hover preview, reacting to the last change,
offering the assistant) then added 1.28 kB to the entry chunk (1461.68 kB on its base), with a
Less/More/Undo pill, request-aware command search and the assistant beside the panel dock still
landing.

Three deletion passes had already removed every unread copy key and unreached member they could
prove dead. The remaining growth is features the owner asked for on 2026-11-13, so the
orchestrator repriced both fences deliberately rather than nibbling them: a feature reprice, not
headroom lost to churn. Entry (340), boot (700), non-Agent on-demand (543), the agentic
allowances and the WASM budgets do not move, and bundle-audit § 5.2's 2 kB per-lane escalation
still applies. Section 21 records the later retirement reprice; section 22 retains the superseded
install argument.


## 21. Ask-only retirement reprice — 2026-11-14

[ADR 0101](../adr/0101-ask-only-ai-surface.md) retires the legacy reviewed-run workspace,
Autopilot grants and procedure UI while retaining Ask, the optional image engine and
shared Jobs contracts. The old Agent-family limits no longer bound the remaining graph
closely: standalone has 127.65% headroom and agentic has 54.14%.

Two fresh builds of the application source at `82272e626ac68fea9538bc8ee33fe8dc85342476`
use Node **26.12.1**, zlib **1.2.12**, and the existing installed dependencies:
`npm run build`, then `VITE_AGENTIC_BUILD=true npm run build`. The checker runs after
each build; it classifies the emitted artifact rather than reading the build environment.
`package.json` has no `budget` alias; the gate invokes
`npx vite-node scripts/check-bundle-budget.ts` against `dist/`. The checker-only cleanup at
`62f8334f7` removes the retired Steps attribution without changing these emitted bytes.
These are fresh post-retirement measurements, not a matched build of the old workspace.

| Artifact / charged set | Checker measurement (gzip kB) | Previous cap (kB) | New cap (kB) | New headroom (kB) |
| --- | ---: | ---: | ---: | ---: |
| Standalone entry | 279.96 | 340 | 340 | 60.04 |
| Standalone boot | 641.31 | 700 | 700 | 58.69 |
| Standalone install precache | 1438.39 | 1466 | 1466 | 27.61 |
| Standalone Agent family | 333.85 | 760 | **375** | **41.15** |
| Standalone non-Agent | 532.61 | 543 | 543 | 10.39 |
| Agentic entry | 280.59 | 340 | 340 | 59.41 |
| Agentic boot | 642.43 | 700 | 700 | 57.57 |
| Agentic install precache | 1440.03 | 1466 | 1466 | 25.97 |
| Agentic Agent family | 652.00 | 1005 | **730** | **78.00** |
| Agentic non-Agent | 538.68 | 549 | 549 | 10.32 |

The exact Agent sums are **333,846** and **652,004 bytes**, each across ten emitted
chunks. `round(measured × 1.12 / 5000) × 5000` yields **375,000** and **730,000**.
The remaining **41,154 bytes (12.33%)** and **77,996 bytes (11.96%)** accommodate the
on-device Ask operations and wording already in flight, plus emitted-reference and
compression variation. Keeping the old limits would conceal substantial growth; using
only a hash-churn margin would ignore the requested Ask work. The agentic premium prices
the retained image engine, not the retired workspace. Hosted shares the **375 kB**
Agent-family cap but is not rebuilt in this measurement.

Entry **340 kB** and the explicit owner-chosen boot **700 kB** remain unchanged.
Install, non-Agent and WASM headroom are below 25%; no additional ceiling qualifies for
reduction. No ceiling rises. These policy edits change neither application bytes nor
load timing, source routing, privacy, consent, spending, or document authority.

The source and both emitted JavaScript/sourcemap inventories contain no
`autopilot/steps/` or `ReviewedProcedureWorkspace`. The checker removes that obsolete
satellite prefix and its two-satellite explanation. Shared `autopilot/regions/` code
still emits in `segmentation-lazy` and `project-automation-lazy`, so regional attribution
stays. Every checked source pin remains live. Empty reserved roots (including
`agent-look-lazy`) remain registered in `chunk-policy.ts`; deleting their budget-side
entries alone would weaken the coordinated first-use policy. Provider literal and
source-shape guards still protect Ask and shared consumers and remain intact.

### Superseded Agent-family rationale

The comments replaced by this reprice, retained verbatim apart from comment delimiters:

```text
── ON_DEMAND (standalone/hosted Agent family), 736 -> 760 kB. Feature reprice, orchestrator decision, 2026-11-13. ──

Node 24.20.0 full verification pass: 735.35 kB after round UX14; 737.77 kB after MAGIC1's
speed lane (a faster Keep check and background photo admission, +2.42); 743.97 kB after
MAGIC1's language lane (relative follow-ups, a strength input, a reply line and a wider
vocabulary for the on-device assistant, +6.21) — already 7.97 kB over 736. Since that
measurement the assistant's rebuilt panel (+3.98 kB, measured by its lane) and language polish
have merged, and a strength control, follow-up chips and working on a selection are landing.
Three deletion passes already removed every unread copy key and unreached member they could
prove dead, so the growth is features the owner asked for on 2026-11-13 ("focus on making
experience feel magical… the best feeling editor that integrates AI amazingly"): this is a
feature reprice, not headroom lost to churn. bundle-audit § 5.2's 2 kB per-lane escalation
still applies. No other byte ceiling, root, or source-shape guard moves.
The superseded 735 -> 736 kB argument: docs/plan/18-bundle-fence-history.md § 20.
Reachable local integration combines a reviewed proposal with its exact parent
inside the first-use Agent family. The measured 1001971-byte artifact leaves
3029 bytes for emitted-reference and compression variation at this limit.
Root assigns the finite allowance within the requested implementation, not as
separate owner approval of a numeric limit or a loading-speed improvement.
Source-shape, privacy, routing, authority and every other byte ceiling still apply.
Measurements and alternatives: docs/plan/18-bundle-fence-history.md section 17.
```

### Verification

Both production builds and both final artifact checks pass. Official budget summaries:

```text
Bundle-size budget OK: entry index-Bao_iRUK.js 279.96 kB, boot 641.31 kB, install-precached 1438.39 kB, on-demand Agent Run 333.85 kB [agent-lazy 298.55 kB, agent-brief-lazy 2.08 kB, agent-review-lazy 0.63 kB, agent-project-lazy 29.89 kB, agent-learn-lazy 2.69 kB], non-Agent on-demand 532.61 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1466.00 kB, on-demand Agent Run <= 375.00 kB, non-Agent on-demand <= 543.00 kB gzip); shape guard clean.
Bundle-size budget OK: entry index-D3X8qbmr.js 280.59 kB, boot 642.43 kB, install-precached 1440.03 kB, on-demand Agent Run 652.00 kB [agent-lazy 616.66 kB, agent-brief-lazy 2.10 kB, agent-review-lazy 0.63 kB, agent-project-lazy 29.93 kB, agent-learn-lazy 2.69 kB], non-Agent on-demand 538.68 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1466.00 kB, on-demand Agent Run <= 730.00 kB, non-Agent on-demand <= 549.00 kB gzip); shape guard clean.
```

The same retained artifacts reject deliberately lowered limits: **332,846 bytes** for
standalone and **651,004 bytes** for agentic, exactly **1,000 bytes below** each measured
family. Each checker exits 1 with an Agent-family overage of **1.00 kB**; the literal-pin
test also fails for each mutation. Both constants are restored, and both artifact checks
then exit 0. Reintroducing the retired Steps prefix makes two attribution tests fail;
restoring its removal restores the passing tests. The final focused suite has **93 tests**
across the two `scripts/check-bundle-budget*` test files, including inclusive-limit and
one-byte-over cases for standalone, hosted and agentic. Temporarily changing the Agent
comparison from `>` to `>=` makes all three exact-limit cases fail; restoring it returns
the full focused suite to green.

Typecheck (application and scripts), ESLint, documentation and comment checks pass.
Source/map searches find no remaining retired Steps graph. No `tests/e2e` file pins the
changed budget numbers or satellite report, so no browser assertion needs rewriting.
No hosted build, browser run, complete unit corpus, full gate, deployment or timing claim
is part of this budget-only qualification. Logs are retained locally as
`/tmp/cx-budget-*-build.log`, `*-before.log`, `*-restored.log`, `*-underflow.log`,
`*-pin-mutation.log` and `cx-budget-retired-prefix-mutation.log`; the standalone artifact
is in `dist/`, and the agentic artifact is in `node_modules/.cache/cx-budget/agentic/`.


## 22. On-device capability install and non-Agent reprice — 2026-11-14

This is a **planning-session decision under the owner's delegation**, dated
2026-11-14. Since the preceding install reprice, the requested product gains
retryable surfaces, crop presets, a native Shadows-Highlights effect, shared
subject cutout and canvas fit insets. Their implemented source includes
`src/ui/layout/LazySurfaceBoundary.tsx`, `src/tools/cropPresets.ts`,
`src/engine/ops/shadowsHighlights.ts`,
`src/ui/projects/marketplace-batch-lazy/subjectCutout.ts` and
`src/ui/canvas/hooks/useCanvasFitInsets.ts`. These names identify reachable
capability, not independently measured gzip allocations to each feature.

Fresh `npm run build` and `VITE_AGENTIC_BUILD=true npm run build` artifacts use
application source **a42b824912daadac14d1e76d291be33830369b54**, Node **26.12.1**,
zlib **1.2.12** and the existing installed dependencies. The official checker
classifies each built artifact. The brief's approximate standalone snapshot
(1458.3 install, 537.5 non-Agent, 279.5 entry, 651.7 boot, 348.4 Agent kB)
is not reproduced exactly; the following fresh measurements govern this decision.
These policy-only edits do not change application bytes. All table values are
**gzip bytes**, using decimal kB = 1000 bytes.

| Artifact / charged set | Measured bytes | Previous cap | New cap | New headroom |
| --- | ---: | ---: | ---: | ---: |
| Standalone entry | 278,824 | 340,000 | 340,000 | 61,176 |
| Standalone boot | 650,375 | 700,000 | 700,000 | 49,625 |
| Standalone install precache | 1,456,116 | 1,466,000 | 1,510,000 | 53,884 |
| Standalone Agent family | 347,901 | 375,000 | 375,000 | 27,099 |
| Standalone non-Agent on-demand | 536,971 | 543,000 | 560,000 | 23,029 |
| Agentic entry | 279,474 | 340,000 | 340,000 | 60,526 |
| Agentic boot | 651,477 | 700,000 | 700,000 | 48,523 |
| Agentic install precache | 1,457,739 | 1,466,000 | 1,510,000 | 52,261 |
| Agentic Agent family | 666,298 | 730,000 | 730,000 | 63,702 |
| Agentic non-Agent on-demand | 543,103 | 549,000 | 565,000 | 21,897 |

The shared offline install ceiling uses the **larger** measured artifact:
`ceil(1,457,739 × 1.03 / 10,000) × 10,000 = 1,510,000` bytes. Its remaining
52,261 bytes are **3.59%** of agentic's measured install; standalone retains
53,884 bytes (**3.70%**). Standalone alone would round to 1500 kB, but that
would not apply the requested 3% allowance to the other offline artifact.
The previous shared cap leaves only 8,261 bytes in agentic.

Each non-Agent limit uses its own measurement:
`round(536,971 × 1.04 / 5,000) × 5,000 = 560,000` and
`round(543,103 × 1.04 / 5,000) × 5,000 = 565,000` bytes. Remaining headroom is
23,029 bytes (**4.29%**) and 21,897 bytes (**4.03%**), versus 6,029 and 5,897
under the previous limits. Hosted shares the standalone 560 kB policy; it is
not rebuilt here. Entry **340 kB**, boot **700 kB**, and Agent **375/730 kB**
remain fixed, as do first-use routing, privacy, consent, spending and authority.
The 2 kB per-change escalation rule still applies; a raise still requires a
measured argument on the executable constant.

### Install cost and alternatives

Install precache measures the **total JavaScript download charged to the first
installation**, including deferred editor code. It is not the first-paint set,
and it is not the entire PWA transfer: HTML, CSS, images and other assets sit
outside this JavaScript-only number. Raising the ceiling from 1466 to 1510 kB
permits **44 kB** more installation payload. At **1.5 Mbit/s**, the arithmetic is
`44,000 bytes × 8 bits/byte ÷ 1,500,000 bits/second = 0.2347 seconds`, about
**235 ms**, before latency and protocol overhead. This is permitted headroom,
not 44 kB added by editing a constant; the two retained artifacts are unchanged.

The delegated planning audit reports **no unreachable code worth evicting**.
The brief describes a preceding 15-largest table, but this checkout's history
ends with section 21 and contains no such table. The fresh standalone emitted
inventory below supplies that missing size record; it is not a new claim that
all source-level dead code has been exhaustively disproved.

| Install chunk (content hash omitted) | Gzip bytes | Reachable role |
| --- | ---: | --- |
| `index` | 278,824 | Hub and canvas entry |
| `engine` | 261,509 | Engine and shared editor graph |
| `EditorChrome` | 224,106 | Editor chrome and panels |
| `photoshop-vendor` | 68,724 | PSD codec dependency |
| `vendor` | 65,519 | React and shared vendor code |
| `ProjectDetail` | 40,111 | Library project details |
| `AutomationJobsDialog` | 34,683 | Durable Jobs review |
| `ExportDialog` | 33,274 | Export dialog |
| `database` | 30,493 | Local records and witnesses |
| `radix` | 25,459 | Accessible Radix primitives |
| `menuBarDialogs` | 22,613 | Editor menu dialogs |
| `photoshop-BhU` | 21,239 | PSD import and export |
| `recipe-catalog` | 20,128 | Closed recipe catalog |
| `AutomationRoot` | 17,186 | Automation host and coordinator |
| `runtime-Rw` | 16,282 | Shared automation runtime |

PSD's two chunks total **89,963 bytes (89.963 kB)**. `bulkIngest.ts` statically
imports `parsePhotoshopBuffer` from the PSD module for offline file ingestion;
removing precache coverage would alter cold-offline PSD support. It is a
product trade requiring its own decision, not an unreachable-code deletion.
Moving chunks between install and first-use changes who pays and when; it does
not erase those bytes. Splitting within a charged aggregate only relocates them
and can add framing. Holding the previous caps would leave the small margins
above without removing any demonstrated cost. Removing the requested features
or their retry/validation behavior is not the accepted alternative.

### Superseded executable rationale

The replaced comments are retained below (comment delimiters and constant
assignments omitted); their dates and measurements are historical.

```text
── PRECACHED, 1460 -> 1466 kB. Feature reprice, orchestrator decision, 2026-11-13. ──

Node 24.20.0 full verification pass: 1459.68 kB against 1460.00. The lane that makes the
contextual Next strip preview on hover, react to the last change and offer the assistant then
added 1.28 kB to the entry chunk (1461.68 kB on its base), and more small shell features the
owner asked for are landing: a Less/More/Undo pill after instant operations, command search that
understands requests, the assistant beside the panel dock. Three deletion passes already removed
every unread copy key and unreached member they could prove dead, so this is a feature reprice
following the owner's 2026-11-13 direction ("the best feeling editor that integrates AI
amazingly"), not headroom lost to churn. bundle-audit § 5.2's 2 kB per-lane escalation still
applies. No other byte ceiling, root, or source-shape guard moves.

Optional editor surfaces must remain measured even though they deliberately
avoid the install path. This is an aggregate (rather than a feature-size
exemption): a new first-use root has to be explicitly named below and pays
against the same fence. Raw decoder bytes retain their stricter dedicated
WASM gate.

── NON_AGENT_ON_DEMAND, 351 -> 356 kB. Owner, 2026-09-16 (FIX1 lane BUNDLE's attribution, below). ──

Measured 346.23 kB on the Node 24 gate at 9fe658e5: 4.77 kB of headroom, the tightest of the
five fences. What the bytes buy the user: 132.74 kB is the LiteRT runtime's two JavaScript
loaders (the on-device segmentation model's only entry, SIMD and compat variants so the feature
works on both browser floors); 94.14 kB is the three project-automation workspaces a user
reaches from Jobs; 42.47 kB is Creative Studio's canvas artifact host and council; 12.80 kB is
the whole-layer CPU filter Worker (the 22 Image > Filters kernels); the remaining ~64 kB is
eleven first-use surfaces none of which exceeds 12 kB. Why they cannot be evicted: every byte
is already behind a reviewed first-use root — none is fetched on a cold load, and the
install-precache fence proves it — so the only direction left is back INTO install precache,
which has 15 kB and would make a cold first use of these features mandatory for every visitor;
the four reduction classes the attribution below measured are unavailable, and splitting
inside the aggregate relocates bytes without shrinking them (bundle-audit § 3). By this
constant's own rule (N = ceil(measured + 2.5) for hash churn) the measurement yields 349: the
constant was not under-sized; the aggregate grew into it. 356 = 346.23 + 2.5 churn + ~7 kB of
working room, about one editor-coach-sized root — the headroom the 2026-09-05 reprice had when
it landed. Nothing here relaxes bundle-audit § 5.2: a lane measuring above 2 kB on the shared
parts of this aggregate still stops and escalates, and the fence having room is not permission.
Prior values (201 -> 220 -> 232 -> 240 -> 348 -> 351) and their arguments, including the two
install-precache relocations that produced them: docs/plan/18-bundle-fence-history.md § 4.

── Attribution, FIX1 lane BUNDLE, 2026-09-16 (Node 24.20.0 gate, base 9fe658e5). ──

Measured 346.23 / 351 kB: 4.77 kB of headroom, the tightest of the five fences. Where the
bytes are, by emitted chunk gzip: project-automation-lazy 94.14 (three workspaces —
AiTreatment, FullProjectRequest, LocalRegionCleanup — in one chunk), litert-wasm glue
132.74 (litert_wasm_compat_internal.js 66.40 + litert_wasm_internal.js 66.34, copied
verbatim from @litertjs/core beside the two .wasm binaries the WASM fence prices),
creative-studio-lazy 42.47, worker-lazy 12.80, agent-provider-lazy 11.64,
segmentation-lazy 19.46, editor-coach-lazy 8.19, project-mission-lazy 6.99, then seven
roots under 5 kB each. The lane looked for reductions and found none it could prove; what
it ruled out, so the next lane does not repeat it:

  - No duplicate dependency. Every node_modules package in the emitted sourcemaps resolves
    to exactly one version, and only four sources appear in more than one chunk at all
    (seamCarving, medianCut, color, mathUtils — the Worker build's own copies, which a
    separate rollup pass cannot share with the main graph, and which are why worker-lazy
    costs 12.80 kB rather than the delta over what install precache already holds).
  - Nothing dev-only ships: no test, fixture, cassette or experiment source is in any map.
    `runOpenAiAutomationSmoke` (openaiSmoke.ts, ~2.3 kB source) is reached only by
    scripts/openai-automation-smoke.ts, but openaiSmoke.ts is a dynamic-import entry, so
    splitting the CLI tail out would move well under 0.5 kB gzip while touching a pinned
    routing path — recorded, not taken.
  - Minifier settings are already at their useful setting. terser `compress.ecma`/
    `format.ecma` at 2020 measured within churn of the baseline on every fence (esbuild has
    already emitted modern forms by the time terser runs); `passes: 3` bought entry -0.85,
    boot -0.89 and install -0.67 kB but cost the Agent Run fence +1.32 kB and non-Agent only
    -0.08, so it trades a tight fence's headroom for a loose one's and was reverted.
  - Splitting project-automation-lazy per workspace relocates bytes inside this same
    aggregate and shrinks nothing (bundle-audit § 3), and re-routing agent-provider-lazy
    into the Agent family is the fetcher argument this file already answers above.

Image size preparation and its shared processing/ZIP worker pay this
first-use aggregate. Mode measurements and finite reference-churn headroom
are recorded in docs/plan/18-bundle-fence-history.md section 19.
Agentic optional surfaces use their separately measured aggregate while
retaining every source-shape, startup, worker and privacy fence.
```


### Verification

Both production builds and both official checker runs pass before and after the
policy edit. The retained artifact summaries under the final limits are:

```text
Bundle-size budget OK: entry index-Di1FL9WG.js 278.82 kB, boot 650.38 kB, install-precached 1456.12 kB, on-demand Agent Run 347.90 kB [agent-lazy 312.42 kB, agent-brief-lazy 2.17 kB, agent-review-lazy 0.63 kB, agent-project-lazy 29.99 kB, agent-learn-lazy 2.69 kB], non-Agent on-demand 536.97 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1510.00 kB, on-demand Agent Run <= 375.00 kB, non-Agent on-demand <= 560.00 kB gzip); shape guard clean.
Bundle-size budget OK: entry index-CA77bjbL.js 279.47 kB, boot 651.48 kB, install-precached 1457.74 kB, on-demand Agent Run 666.30 kB [agent-lazy 630.76 kB, agent-brief-lazy 2.18 kB, agent-review-lazy 0.63 kB, agent-project-lazy 30.04 kB, agent-learn-lazy 2.69 kB], non-Agent on-demand 543.10 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1510.00 kB, on-demand Agent Run <= 730.00 kB, non-Agent on-demand <= 565.00 kB gzip); shape guard clean.
```

Each limit is then set independently to exactly **1,000 bytes below** that
artifact's measured total. Every checker exits **1**, naming only the expected
byte overage of **1.00 kB**; restoring the constants returns both artifacts to
exit **0**.

| Artifact | Mutated constant | Temporary limit (bytes) | Exit |
| --- | --- | ---: | ---: |
| Standalone | Install precache | 1,455,116 | 1 |
| Standalone | Non-Agent on-demand | 535,971 | 1 |
| Agentic | Install precache | 1,456,739 | 1 |
| Agentic | Non-Agent on-demand | 542,103 | 1 |

The focused `npx vitest run scripts/check-bundle-budget*` suite passes **99 tests
in 2 files**, including six added cases: exact-limit acceptance and one-byte-over
rejection for non-Agent in all three modes, install in both offline modes, and
hosted's existing install exemption. The literal pins are updated without
relaxing any source, privacy, routing or other budget guard. Before changing
the constants, the updated tests fail against the old values (6 failures),
confirming that they detect the policy change.

Mutation checks independently change each install/non-Agent comparison from
`>` to `>=`; the exact-limit tests fail (2 install cases and 3 non-Agent cases).
Disabling each comparison instead makes its one-byte-over tests fail with the
same counts. Every mutation is restored byte-for-byte, and the full focused
suite then passes again. No mutation is committed.

`npm run typecheck`, `npm run typecheck:scripts`, `npm run lint`,
`npm run docs:check` and `npm run comments:check` pass. Build warnings about
mixed static/dynamic imports and chunks above Vite's 900 kB warning threshold
remain; the executable budget and source-shape checks pass. No `tests/e2e/**`
file pins the changed numbers or reports, so no browser assertion needs repair.
No hosted build, browser/viewport check, full unit corpus, full gate, deployment
or loading-time claim is part of this policy-only qualification.

Raw logs are retained as `/private/tmp/cx-budget2-standalone-build.log`,
`cx-budget2-agentic-build.log`, `cx-budget2-*-before.log`, `cx-budget2-*-final.log`,
`cx-budget2-*-underflow.log`, `cx-budget2-*-mutation.log`,
`cx-budget2-tests*.log`, `cx-budget2-typecheck*.log`, `cx-budget2-lint.log`,
`cx-budget2-docs.log` and `cx-budget2-comments.log`. The final standalone artifact
is in this worktree's `dist/`; agentic, exact byte totals and the fresh largest
chunk inventory are retained in `node_modules/.cache/cx-budget2/`.


## 23. Remove uncalled canvas roots and defer the other-photo review — 2026-11-15

### Attribution of the original Agent Run chunk

The top 25 directories below sum checkout source-file bytes for sources named by
`agent-run-DPYeqFTK.js.map` at `6e4cf755c94a3b1ab483ea09f0e3aca0478a767d`.
This is a pre-minification ranking, not a per-directory gzip allocation: a map can
name a whole source file even when only some exports survive. The original emitted
chunk is 1157.47 kB raw / 322.06 kB gzip. kB means 1000 bytes.

| Rank | Source directory | Source kB |
|---:|---|---:|
| 1 | `src/lib/automation/agent/creativePartner` | 433.866 |
| 2 | `src/ui/canvas/agent` | 250.353 |
| 3 | `src/ui/automation/agentRun/creative/partner/context` | 241.939 |
| 4 | `src/lib/automation/agent/creative` | 215.272 |
| 5 | `src/ui/automation/agentRun/creative/partner` | 201.002 |
| 6 | `src/ui/canvas/agent/partner` | 161.691 |
| 7 | `src/automationRuntime/creativePartner` | 147.008 |
| 8 | `src/lib/automation/agent` | 144.127 |
| 9 | `src/ui/automation/agentRun/creative/partner/host` | 113.684 |
| 10 | `src/ui/automation/agentRun/creative/partner/series` | 104.516 |
| 11 | `src/lib/library` | 90.235 |
| 12 | `src/lib/automation/agent/creativePartner/regions` | 73.670 |
| 13 | `src/ui/automation/agentRun/creative/partner/regions` | 60.130 |
| 14 | `src/automationRuntime` | 54.163 |
| 15 | `src/lib/automation/agent/creative/regions` | 51.604 |
| 16 | `src/ui/automation/agentRun/creative/partner/area` | 45.877 |
| 17 | `src/lib/automation/agent/execution` | 44.263 |
| 18 | `src/ui/automation/agentRun/creative/partner/demonstration` | 41.175 |
| 19 | `src/ui/automation/agentRun/creative/partner/activity` | 37.704 |
| 20 | `src/ui/automation/agentRun/workspace` | 37.362 |
| 21 | `src/lib/automation/agent/delegation` | 36.524 |
| 22 | `src/ui/automation/agentRun` | 33.502 |
| 23 | `src/lib/automation/agent/creativePartner/resources` | 29.518 |
| 24 | `src/lib/automation/agent/layer` | 28.070 |
| 25 | `src/ui/canvas/creativePartner/series` | 27.470 |

### What changed and why the boundary is real

The canvas gateway still exposed the predecessor `createCreativeSession` callback
and the retired `prepareAgentAutopilotOutputV1` publisher. Repository-wide caller
searches found definitions and registration, without a mounted UI caller. Their
dynamic imports nevertheless made the exclusive implementation graphs production
roots; broad manual pins put those bytes in the chunk fetched when Ask opens.
Remove both gateways and their exclusive hosts, coordinators, planner UI and
execution helpers. Keep shared graph/region/project contracts and independent
provider-consent and resource tests. Tests belonging only to the removed runtimes
are removed with them; current Ask guards retain their assertions.

This contradicts the earlier audit's inference in section 22 that there was no
unreachable code to evict: a bundler-reachable callback can be unreachable from the
product. [ADR 0130](../adr/0130-retire-unused-creative-session-gateway.md) records
the retirement. ask-retired-session.contract.test.ts (since removed) fails if either
removed gateway or its runtime returns.

The other-photo review already used a conditional dynamic import, but the broad
`agent-run` source pin absorbed the sheet and recipe saver into the opening chunk.
Exact pins emit them as `agent-ask-set` under the existing `agent-lazy/` root. The
person first keeps a look, then chooses Apply to Other Photos; only that action
mounts the sheet and loads this chunk. Closing and reopening reuse the module.
The new chunk is 8.96 kB raw / 3.60 kB gzip, charged to the same Agent family.
It is not counted as removed bytes. The split alone added about 1.5 kB of aggregate
framing/export overhead; the deletions pay for it. No budget or default upload
policy changes, and no new dependency or on-demand root is introduced.

### Production measurements

Both artifacts use the same dependencies, Node v26.12.1 and zlib 1.2.12. The original
`npm run build` succeeds, while its unmodified checker reports:

```text
On-demand Agent Run JavaScript is 375.56 kB gzip across 11 chunks (agent-lazy 340.07 kB, agent-brief-lazy 2.17 kB, agent-review-lazy 0.63 kB, agent-project-lazy 30.00 kB, agent-learn-lazy 2.69 kB), over the 375.00 kB budget by 0.56 kB.
```

The final `npm run build` and unmodified checker pass:

```text
Bundle-size budget OK: entry index-CyYajMfK.js 281.43 kB, boot 661.64 kB, install-precached 1476.26 kB, on-demand Agent Run 347.57 kB [agent-lazy 312.10 kB, agent-brief-lazy 2.16 kB, agent-review-lazy 0.63 kB, agent-project-lazy 30.00 kB, agent-learn-lazy 2.69 kB], non-Agent on-demand 541.25 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1510.00 kB, on-demand Agent Run <= 375.00 kB, non-Agent on-demand <= 560.00 kB gzip); shape guard clean.
```

All five aggregates, measured on retained artifacts with the checker's gzip method:

| Measurement | Before kB | After kB | Delta kB |
|---|---:|---:|---:|
| Entry | 281.693 | 281.434 | -0.259 |
| Boot | 661.897 | 661.638 | -0.259 |
| Install-precached | 1476.457 | 1476.260 | -0.197 |
| Agent on demand | 375.558 | 347.572 | -27.986 |
| Non-Agent on demand | 541.240 | 541.250 | +0.010 |
| All emitted JavaScript | 2393.255 | 2365.082 | -28.173 |

The unchanged 375 kB Agent ceiling has 27.428 kB headroom. Hash and export-table
variation explains the tiny shared-chunk deltas; the overall reduction is real.
The opening Agent Run chunk falls to 1028.73 kB raw / 290.50 kB gzip.

### Verification and timing

Production previews of the retained before/after artifacts use fresh Chromium
contexts at 1440 × 900, service workers blocked, with an identical 800 × 600
procedural image and automatic Ask opening disabled. Alternating ABBA order limits
time-of-run bias. A capture listener timestamps the real Ask click; a mutation
observer ends the interval when the composer is visible and enabled, followed by
real keyboard text entry to verify usability. Each context starts with a cold
module/cache registry; all requests outside its preview origin are blocked.

| Profile | Contexts per artifact | Before median / p90 | After median / p90 |
|---|---:|---:|---:|
| Unthrottled loopback | 20 | 126.7 / 190.0 ms | 122.4 / 148.4 ms |
| 10 Mbit/s, 40 ms added latency | 12 | 819.4 / 824.4 ms | 776.1 / 784.8 ms |

The network profile is applied immediately before the click, with the editor and
photo already open. No CPU throttle is applied. No open-time regression is observed
in either final profile; loopback timing has substantial shared-machine variation
(before range 110.4–237.1 ms; after 110.4–169.1 ms). These are observed profile results,
not a universal speed guarantee. No page errors occur in the timing samples.

The built-artifact browser probe observes no `agent-ask-set` request through Ask
opening, drafting and Keep, then observes that chunk only after the other-photo
action. The private agentic Vite server on port 20200 independently exercises the
same path. Both show the review at 1440 × 900 and 1280 × 720, close by keyboard, and
accept text in the composer afterward. Preview, recipe controls and Apply fit in
both screenshots. No photo-rendering algorithm changes; this qualification uses
procedural images and makes no photograph-quality claim.

Passing checks:

- `npm run typecheck`, `npm run lint`, `npm run docs:check`, `npm run comments:check`
  and `npm run pins` (menu tree and automation artifacts unchanged; source hashes
  and the reviewed chunk-collision table regenerated).
- Scoped creative/Ask units: 103 files / 810 tests. Final routing, recipe and
  retirement checks: 7 files / 269 tests. Gateway checks: 1 file / 4 tests. These
  are separate runs with some overlapping files, not an additive unique-test count.
- `ask-set-apply.agent-run.browser.spec.ts`: 1 passed, 43.3 s; includes previews,
  selection, matching, recipe saving, Apply, exact Undo and no provider traffic.
- `cp-host-progressive.agent-run.browser.spec.ts`: 1 passed, 46.1 s; draft readiness,
  Keep and Undo.
- `cp-host-load-boundary.agent-run.browser.spec.ts`: 2 passed, 52.4 s; optional chunk
  failure and retry identity. Each file runs separately with `E2E_PORT_BASE=20300`,
  the Agent config, `chromium-agent-run`, and one worker.
- Production build and bundle budget: pass, as quoted above.
- `npx vite-node scripts/check-chunk-evaluation.ts`: pass, 329 fresh-page import
  orders in 64.15 s. Cold imports and entry-first imports both evaluate cleanly.
- The closeout rebuild after comment cleanup emits the same 171 JavaScript files
  with identical SHA-256 hashes as the timed and visually probed artifact.

An intermediate lint invocation scanned the generated retained-baseline output
outside the normal ignored `dist/` directory. That artifact was removed after the
before/after probes; authored source did not require a lint exception. The final
plain `npm run lint` scans the normal checkout.

Raw scripts, build/budget logs, timing JSON, request traces and screenshots remain
in the task's requested scratch directory:

```text
/private/tmp/claude-501/-Users-USER-Projects-Photo-Editor/565283df-20a3-4745-8bf0-bf19691f928c/scratchpad/cx-bundleroom/
```

Full unit and Playwright corpora, gate/census, paid providers, and hosted/agentic
production artifacts are not run. This is standalone production qualification plus
the requested private agentic development-browser look.

## 24. First-use ceilings raised — 2026-12-17

Owner decision (`docs/adr/0293-draft-raise-the-first-use-bundle-ceilings.md`): first-use chunk hard ceiling 425 to 500 kB gzip, closure hard ceiling 1,500 to 1,750 kB gzip. Warn thresholds and every other ceiling unchanged; no baseline or pin regenerated. Derived (not measured) cold Ask open at 500 kB is about 445 ms on Profile (b).
