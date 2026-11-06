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
