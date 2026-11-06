# Bulk Data Merge — frozen prospective design, 2026-11-06

Read first: AGENTS.md, CLAUDE.md, PLAN.md and docs/agents/spec-authoring.md.

## Baseline and route decision (before implementation)

Start: acda64a609c362ff0a0e3c5819718aeb7a43bb28, clean worktree
`codex/bulk-data-merge-20261106`. Owner reports 401 non-Agent and about 1965
Agent bytes of remaining true Node24 bundle capacity, existing app TS 37 /
scripts TS 43 errors, old service SECTION MAP docs failure, 175/164 chunk oracle.
These are supplied baseline facts, not newly rerun gates.

Use the explicitly authorized independently useful local production CLI. Abort
the editor route now: recipe/runtime.ts runVariants accepts recipes and reports
export names; text/text.ts permits clipping and auto-fit and has no font identity
or coverage proof. Fitting CSV UI, slot authority, immutable production and review
inside the remaining budget cannot be credibly qualified here. No browser app,
bundle configuration, dynamic import or external asset changes. The CLI uses the
already installed Playwright Chromium and pngjs; no new runtime/build dependency.
No production font is bundled. An operator supplies a licensed local static
TrueType font; approval freezes its bytes and SHA256. Missing fonts fail closed.

## Scope and ownership

Root is sole implementation writer. Own scripts/dataMerge/**, tests therein,
docs/DATA_MERGE.md and additive data:merge package script. Minimal required index
rows only in scripts/README.md, docs/README.md and .codex/README.md. No central
PLAN, CHANGELOG, root README, graphicsPack, graphics:pack, cutouts, main, push,
rebase or merge. Specialists are read-only reviewers/verifiers. No providers,
keys, image generation, network requests or expense.

## Frozen production contract

One opaque 8-bit RGB/RGBA sRGB PNG background plus bounded rectangular single-line
text slots. User-authored text, geometry, colors and local font paths are template
inputs; CSV may bind only required literal content and row IDs. No interpolation,
recipes, expressions, HTML/SVG, command or path execution. A starter generates an
original store-like design and sample CSV with store/offer/price slots; it is not
an already approved customer design. Operator visually reviews before approval.
Approval snapshots exact template/art/font; run snapshots exact CSV and verifies
approval hashes, refusing edited/tampered inputs rather than using stale proofs.

Font support is deliberately narrow: static TrueType outline fonts, explicit
Latin repertoire, mapped nonempty glyphs, no fallback. Use one loaded FontFace,
wait for readiness, measure and paint at identical size/baseline; check full
advance, font line bounds, actual ink and scratch raster border. No wrapping,
shrink, truncation or clipping to pass. Unsupported scripts are row exceptions.
Slots must have padding, remain in frame, avoid prohibited areas and one another.
Opaque raster composition preserves every pixel outside approved slots exactly.
Decode emitted PNG before publication; compare complete expected raster and
background, retain field strings, glyph IDs, ink bounds and file hashes.

Rows/fields/files/pixels/font/input bytes/scratch buffers are capped. Rows run
serially. Safe portable filenames include ordinal and admitted ASCII ID;
case-insensitive duplicate IDs and unsafe/reserved names are held. Never overwrite:
new run directory only, atomic exclusive publication of verified files. Persist
row receipts/progress; graceful SIGINT/SIGTERM leaves completed/held/unfinished
counts and no unverified deliverables. Recovery audits immutable completed row
receipts; rerun in a new directory. All source files and editor state untouched.

## Prospective qualification

Use focused Node tests and one serial Chromium only, no full gate, broad test,
census or bundle build while unrelated heavy work runs. Exercise actual documented
commands and independently decode all 100 controlled rows, including currencies,
quotes/commas/accents/leading zeroes, wide/long values, blank required, unsupported
script/font, filename duplicates/paths, overlap, overflow and stale-input refusal.
Require exact ID/text binding, unchanged nonvariable bytes, no cross-row carryover,
repeat byte identity, fail-safe cancellation and overwrite refusal. Deliberately
mutate critical guards and require tests to catch them, then restore exact source.
Inspect native-size best/worst emitted graphics; hierarchy remains a human review.

All generated fixtures, outputs and receipts go under
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/data-merge`.
Report actual wall seconds/output, zero provider spend, output/exception counts,
commands, tests, source hash preservation, limitations and local commit SHA with
Astra coauthor. Broad baseline gate failures stay distinct from this qualification.

## Implementation and qualification — 2026-11-06

The prospective CLI route shipped as `npm run data:merge -- example|prepare|run|audit`.
The sole package change is that additive command. Production is seven local MJS
modules under scripts/dataMerge; no src, public, Vite/chunk/budget, dependency or
lockfile change. Required index rows were added; central planning/changelog/root
README, graphics-pack and cutout lanes remain untouched.

> **DEVIATION (implementation, 2026-11-06):** A general font-shaped text line
> cannot prove which cmap or ligature Chromium selected from a nominal coverage
> check. The supported renderer draws admitted Latin codepoints individually,
> with kerning/ligatures disabled by construction, and rejects competing Unicode
> cmap formats/mappings. Full font line bounds and actual ink include a 2 px
> conservative raster fringe; initial accented-letter inspection demonstrated
> that outline bounds alone were too tight. No wrapping or native editor text
> style parity is claimed. The operator supplies a licensed static TrueType file;
> none is bundled or downloaded. The example is original local artwork, not
> externally generated or a redistributed brand asset.

### Frozen-tree evidence

Final production source digest:
`ac93e1aab4e09d3932c318d137ceba0da549ebe7ff9eb403f4e577d747a327e3`.
Node 24.20.0, Playwright Chromium 149.0.7827.55, macOS. Evidence root:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/data-merge`.
Final 100-row qualification: `qualification-fop7MV/qualification.json`.
The retained exploratory qualifier runs failed in the harness (empty refusal
stdout parsing, then an intentionally blocked local report navigation), after
production; they are not the final acceptance receipt. The corrected final
qualifier completed every assertion.

- `node --test --test-concurrency=1 scripts/dataMerge/core.checks.mjs scripts/dataMerge/production.checks.mjs`:
  **18/18 passed**, including a real spawned CLI SIGTERM, control-character ID
  escaping, overflow/line-height/script/font refusal, source/receipt tampering,
  portable IDs, repeated outputs, interrupted/failed publication and overwrite
  refusal. Log: `final-focused-checks.log`. These dedicated Node checks require
  the guide's evidence-root and font environment variables.
- `node scripts/dataMerge/qualify.mjs` with the same variables: **100 rows,
  90 completed, 10 held, 0 unfinished**. All 90 outputs equal the independently
  implemented full text raster oracle, independently decode with Pillow, and
  preserve every protected background pixel. All 100 ID/content bindings checked.
  A second run is byte-identical; all captured source hashes remain unchanged.
- Held rows 91–100: long price, wide store, wide offer, blank price, path-like ID,
  reserved ID, both members of a case-duplicate pair, CJK and a combining accent.
  Each records its row and field; no held row has a delivered PNG.
- Actual supported entry executed:
  `npm run data:merge -- run --design <qualification-fop7MV/design> --approve fbfc586ea52a5018fae4caa19d82195e668ea85c8bd55b73049023bbc1c50e59 --csv <qualification-fop7MV/production.csv> --out <qualification-fop7MV/run-normal-npm>`.
  Exit 2 correctly reports held rows. `npm run data:merge -- audit --out <that-run>`
  independently replays and verifies all 90 deliveries, with 0 orphans.
  Logs: `normal-npm.log`, `normal-npm-time.log`, `normal-npm-audit.log`.
- Measured normal command: **6.11 s external wall**, **5.857 s producer wall**,
  90 outputs / 6,666,856 encoded bytes. About **0.068 s per output** including
  npm startup; producer metric **0.0651 s/output**. The two direct CLI production
  repetitions took 5.702 and 5.778 s. `/usr/bin/time -l` reports maximum resident
  set 347,389,952 bytes; this is an observed run metric, not a universal/browser-
  process aggregate bound. Static row/pixel/mask/input/output caps remain enforced.
- Provider calls **0**, provider spend **0**. Production and verification used
  only local files and offline browser contexts. Python/Pillow is an optional
  independent qualification decoder, not a production dependency.
- Nine deliberate mutations were caught: slot overlap, duplicate IDs, protected
  pixels, intended full raster, competing cmap, duplicate PNG header, full-line
  fit, frozen-template binding and exclusive publication. All source bytes were
  restored exactly. Receipt: `mutations/receipt.json`; individual failing logs
  are retained beside it. Later report-only refinement did not alter these guards.
- Scoped ESLint, Node syntax checks, changed documentation indexes/package alias
  checks and `git diff --check` passed. No broad tests, census, full TS sweep or
  Vite bundle build ran, per the owner's heavy-suite restriction. Supplied app
  TS/scripts/docs/chunk baseline issues were not changed or claimed green.

### Independent review and visual proof

Read-only Sol review identified and verified fixes for duplicate IHDR admission,
competing Unicode cmap coverage, root-directory creation and terminal ID escaping;
its final source pass found no residual blocker. Native-size visual review of the
ordinary, wide-price, accented and literal-markup 1200 × 800 outputs found no
clipping, lost accents, changed artwork or hierarchy blocker. The UX finding that
exceptions were buried below successes was fixed: exceptions now lead the report,
and links identify their row. The final report was actually opened in Chromium;
its counts, exception text and all 90 output links were checked. `review.png`
retains that first screen. Root also inspected final wide-price output at native
resolution. This is bounded sample visual review, not blanket aesthetic approval.

### Handoff limits

Only the local CLI is qualified. No editor entry, app bundle, deployment or push
is claimed. Single-line Latin typography, local licensed static TTF, opaque plain
sRGB PNG, local hard-link filesystem and same-version/platform audit are deliberate
supported bounds. Unsupported content is held; no fallback, shrinking, clipping
or hidden quality tradeoff is used to increase completion counts. Human design
approval and visual hierarchy review remain necessary. Strong process kill can
leave an orphan; audit never counts it as delivered and reruns use new folders.
The root source, pixels and history are not accessed by this standalone path.

## Renderer repair and superseding qualification — 2026-11-06

The first implementation/qualification above is historical. Root withheld its
acceptance after independent renderer counterexamples. This repair supersedes
its isolated-character typography, perceptual antialias composition and v1
approval claims; it does not retroactively qualify the earlier outputs.

Work remains on `codex/bulk-data-merge-20261106`, starting clean at `3b587d228`.
Root is the sole product writer. Read-only Sol font review and Luna verification
used the current catalog's latest family routes. No rebase, merge, push, provider
call, font/image Git asset, editor/UI/bundle change or sibling graphics-pack/
manifest-intake work occurred. The owner restricted verification to focused
checks; combined app gates remain integration-owner work.

### Repair contract and frozen-review disposition

- Native `measureText` and a single `fillText` now render complete supported
  strings with normal kerning and English/LTR language. No isolated-character
  reconstruction or kerning-off approximation remains. CDP reports the actual
  custom platform face for each complete field and each distinct nonspace
  character. Raster probes require real nonspace ink, not merely nonzero metrics.
- Conflicting Unicode maps remain refused. A bounded GSUB admission parser
  proves no Latin/default substitution can apply to the actual glyph set; a
  potentially applicable substitution is explicitly unsupported. Independent
  review constructed a custom-font contextual Euro-to-space counterexample and
  a lowercase `dflt` variant. The latter exposed a real parser gap during this
  repair; both are now held. `morx`/`mort` are conservatively unsupported, without
  claiming that an AAT bypass was reproduced on this Chromium build.
- RGB antialias composition uses the canonical GIMP/babl sRGB transfer functions.
  The direct 128/255 white-over-black check requires byte 188. Variable slots
  require uniform opaque backing and foreground contrast at least 4.5:1, at all
  admitted sizes. Hidden single-digit patches, invisible fields and low contrast
  refuse; unrelated varying/muted art outside slots is accepted and protected.
  Mechanical coverage/fit/contrast remains separate from creative approval.
- Design v2 binds template/art/font, exact reviewed proof PNG and sample JSON,
  named-module source digests, browser, OS release, architecture, launch flags and
  a renderer behavior fingerprint. Run/audit replay the actual sample before
  admitting outputs. A different valid PNG, edited sample, changed source or
  renderer environment fails closed. Old packages instruct the operator to
  re-prepare and review; there is no silent approval migration.
- Frozen Claude finding 1 is fixed: only typed `DataHold` errors become content
  holds. Browser/transport/JS failures stop production with unfinished rows.
  Actual browser death on Node24 also exposed a pending CDP promise; disconnect
  and bounded-operation races now preserve the summary and healthy audit.
- Frozen Claude finding 2 is fixed by v2 binding/replay. Finding 3 is fixed by
  ignoring trailing physically empty lines while preserving interior, quoted
  empty and comma-only records. Finding 4 is fixed by CRC-checking/preserving
  accepted `sRGB`, `gAMA` and `pHYs` metadata; its slot-art concern is covered by
  the narrow uniform-slot rule. The earlier padded-slot fringe failure is fixed
  by checking actual ink against the approved outer padded slot.

### Final evidence

All repair receipts live below the NEW external folder:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/data-merge/repair-20261106`.
Production source digest:
`941db75fd4ea60c86831ab6278cf99d90f73703e198cdf478a2da028c6a2e0bf`.
Environment: Node 24.22.1, Playwright Chromium 149.0.7827.55, macOS arm64.

- `final-restored-focused.log`: **32/32 passed, no skips**, serial focused Node
  core/production/renderer checks with licensed local Arial Bold and four private
  adversarial font paths. Includes native whole-string comparison, valid proof
  PNG replacement, stale sample/environment/source, true Chromium process death,
  SIGTERM, partial publication/recovery, bounds, no overwrite, literal text,
  metadata/CRC and slot legibility. Node26 exploratory passes and the failing
  Node24 disconnect attempt are retained separately; neither is final evidence.
- `mutations/receipt.json`: **10/10 mutations caught; all source bytes restored**.
  Mutations cover linear composition, contrast, uniform backing, native kerning,
  invisible glyphs, lowercase default substitution, infrastructure classification,
  proof PNG binding, source binding and metadata preservation. Individual failing
  logs and before/mutated SHA256 values are retained.
- `final-font-review-ZfJRxe/final-font-review.json`: independent final review on
  unchanged production source; nine actual CLI commands, positive Latin rows,
  CJK refusal and all four font counterexamples. Actual custom `Arial-BoldMT`
  evidence is retained. At 48 px, AVATAR native advance is 185.7421875 versus
  isolated 199.9921875; 3,823 alpha pixels differ, and producer mask/advance equal
  the independent native whole-string render exactly. Reviewer visually inspected
  final AVATAR and Euro price PNGs. A bounded synthetic GSUB expansion test refuses
  over four billion potential repeated entries in 16.3 ms; its valid control passes.
- `qualification-vQWEKw/qualification.json`: the original starter's separate
  100-row corpus rerun with the corrected whole-string/linear oracle: **90 complete,
  10 intentionally held**, all 90 native pixel comparisons and Pillow decodes
  pass, all 100 bindings checked, repeated output bytes identical. Producer times
  6.571 and 6.623 s, about 0.0730 s/output. These counts belong to the starter
  corpus, not the independent retail corpus's required 92/8 expectation.

The final independent retail receipt, measured normal CLI cost and handoff are
recorded below after its full independent image audit completes.

- `independent-review/retail-oracle-receipt.json`: the owner's frozen
  `independent/data-merge/runner-input` corpus completed through normal
  `npm run data:merge -- prepare|run|audit`: **92 legitimate outputs, all 8
  intentionally bad rows held, zero unfinished and zero audit orphans**. All
  100 exact IDs and literal field sets match frozen expectations. All 92 full
  PNG rasters / 460 fields equal an independently implemented native whole-string
  Chromium/linear-light oracle. Pillow independently verifies every delivery and
  110,326,952 protected pixels. The first verifier attempt failed in its own
  ArrayBuffer serialization after successful CLI production/audit; it is retained
  as `execution.stderr.txt`. The corrected oracle uses PNG data URLs and fresh
  output folders; no product source or fixture was changed to pass.
- Final retail command: **9.909 s external npm wall**, **9.687 s producer wall**,
  **7,377,284 output bytes**, **0.1053 s/output** producer time. Normal CLI audit
  took 10.375 s. `/usr/bin/time -l` reports 454,934,528 maximum resident bytes for
  the complete independent orchestrator/oracle workflow; this is an observation,
  not a universal or summed multi-process memory bound. Provider calls/spend:
  **0 / $0**. The separate Node24 focused checks took 13.377 s.
- Root inspected the retail proof, accented row 89 and final literal-formula row
  99 at native size. Complete glyphs, accents, currency, fixed art and literal
  formula-like content are present, with no observed clipping. This is bounded
  visual inspection, not blanket creative approval of every output.
- Scoped ESLint, Node syntax and `git diff --check` passed. No broad app suite,
  Vite build, bundle gate, paid service or deployment was run.

### Required integration notes and remaining limits

Keep this commit with its new `shaping.mjs` module and focused checks. It has no
app, bundle, dependency, package-lock or central-plan change and no overlap with
sibling pack/intake code. All v1 design approvals are intentionally incompatible;
operators must prepare and inspect new proofs. Future production-source or
renderer-environment changes likewise require re-preparation. Preserve the
qualified source/runtime alongside archived outputs for audit.

Potential GSUB substitutions/ligatures and competing Unicode map formats are
explicitly unsupported even when visually valid. Mixed slot backgrounds are
unsupported; the narrow contract is uniform opaque backing plus 4.5:1 contrast.
Unsupported scripts, arbitrary custom glyph artwork semantics, rich editor
styles, print color certification and cross-platform pixel identity remain
outside this qualification. Exact file authority, literal CSV content,
no-overwrite behavior and interrupted-run recovery remain intact. Fonts and
research images stay in external evidence storage with source hashes/credits.
The integration owner still owns combined landing gates, acceptance, PLAN and
CHANGELOG updates; no merge or publication is implied by this local commit.

The v2 run directory now retains `proof.png` and `proof.json` alongside its
frozen design. Pack/manifest intake owners must consume only completed
receipt-backed row PNGs as deliveries; the sample proof is not an extra output.
`run.json` remains version 1, while `design.json` is version 2 and row proofs gain
font/visibility/contrast evidence. No sibling intake behavior was changed here.
