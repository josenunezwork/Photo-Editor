# Decision history behind `AGENTS.md` rules

> Moved out of `AGENTS.md` on 2026-09-15. `AGENTS.md` states each rule in one or two sentences
> and links here; this file keeps the dated measurements, the rounds that produced them, and the
> reasoning a future contributor may need before arguing a rule should change. The rules
> themselves live only in [`AGENTS.md`](../../AGENTS.md); if this file and that one disagree,
> `AGENTS.md` wins and this file is stale.

## 1. The lint tier: small, not type-aware, and no Prettier reflow

`npm run lint` (IMP56) proves code is written the way the rest of the repo is written; the tier is
deliberately small and deliberately not type-aware, and `eslint.config.js` carries the reasoning
in its comments.

**A full Prettier reflow was considered and rejected.** Reformatting ~311k lines would destroy
`git blame` repo-wide and put the byte-exact surface pins (SHA-pinned live-evaluator sources,
chunk pins, source-reader pins) at risk for no behavioural gain. It is not forbidden forever; it
is its own milestone with its own pin evidence, never a casual addition.

**Local record guards (IMP56).** The `no-restricted-syntax` ban on local `isRecord` /
`isPlainRecord` / `isExactDataRecord` / `isPlainObject` / `isPlainRecordContainer` / `ownRecord`
exists because IMP56 found about 29 copies that had drifted into six different semantics,
including three functions *named* `isPlainRecord` that performed no prototype check at all. The
shared vocabulary (`@/lib/guards`, `@/lib/automation/guards`) plus the rule is what stops copy 30.
`src/lib/automation/guards.lint.test.ts` proves the rule fails closed.

## 2. `react-hooks/exhaustive-deps`: from 134 warnings to an error

The repo reached **0 warnings / 0 errors on 2026-09-01** (QR1a + QR1a-b; down from 134 → 33 → 0).
The backlog was retired honestly, not silenced. Every one of the final 33 was classified and
handled individually:

- identity-stable dependencies were **added**, with an adjacent comment naming why the identity
  is stable;
- behaviour-bearing ones got a **mutation-proven pin first**, then either a restructure or a
  retained omission carrying a hand-written justification;
- dependencies ESLint called "unnecessary" that were actually load-bearing (lazy remint tokens,
  telemetry refresh tokens) were **consumed explicitly** rather than deleted — deleting them would
  have broken bounded retry and refresh;
- deliberately narrowed dependency arrays (a fingerprint instead of a whole object, an id instead
  of an identity) were kept and pinned, because widening them resets user state.

The QR1a/QR1a-b DEVIATION records in `.codex/qr1-quality-round.md` hold the full classification
and the pin inventory.

**Why it became an error (GR1, 2026-09-10).** While the backlog was being retired the rule was a
warning, and `AGENTS.md` told contributors a new warning was a build break — but nothing enforced
that. `npm run lint` is plain `eslint .` with no `--max-warnings`, so a new hook-dependency
warning left `lint`, `npm run verify`, and CI's lint step all green. Raising the severity in
`eslint.config.js` closed the gap without adding a command anyone has to remember: the documented
gate and the applied gate became the same thing. Flipping it surfaced **zero** pre-existing
violations, so nothing was silenced to get there, and the five hand-written
`eslint-disable-next-line react-hooks/exhaustive-deps` justifications were untouched.
`src/ui/hooksDependencyGate.lint.test.ts` proves the severity.

## 3. On-demand residency: the precedents

The rule that a new heavy or optional surface ships on-demand rather than eager rests on these
measurements:

- The app carries roughly **5.7 MB gzip** of reachable LiteRT WASM plus a **16.4 MB** segmentation
  model, and Agent Run's roughly **225 kB**, at **zero** install-time cost — more weight than every
  precached chunk combined.
- A graph already behind an `await import()` still lands in `assets/` — and so in every install —
  unless a reserved root routes it out. That is how the whole-layer filters (2026-09-03), and the
  project automation workspace and the OpenAI provider seat (2026-09-05, about 103 kB gzip), were
  evicted. The price each time is that a cold *first* use with no network degrades until the
  browser has been online once.

## 4. Boot bytes for dormant code: the AX15a reprice

The rule that dormant code does not get boot bytes exists because the AX program broke it. On
2026-08-28 boot was repriced 522 → 524 kB, and **about 85% of that day's boot growth (+0.77 of
+0.90 kB) was AX15a**, a brief-persistence layer whose only consumer, AX15b, was deferred. The
reprice one turn earlier was defensible — install-precache had eroded to 0.03 kB of headroom
through pure chunk-hash churn across 25 merges, which is maintenance. Raising a second fence so
unreachable code could land was the thing the neighbouring rule already warned against, done
anyway.

The bar for a warranted reprice is the last boot raise before that, on 2026-08-20: it bought undo
accounting that stopped a 512 MB budget under-counting a 96 MB array, and an exact PNG writer that
stopped `.gimpshop` saves quantizing alpha. User-visible correctness, not scheduling convenience.

## 5. Verification in two tiers (2026-09-15)

Until this date the "Session hygiene" section required every session to end with the complete
unit corpus green (`npx vitest run --no-file-parallelism`, about 6,000 tests and five to six
minutes serial) while the owner's 2026-09-05 landing-discipline decision already said lanes prove
their own slice and only the landing gate runs full suites. The two texts had not been reconciled,
so every session paid for the full corpus that the landing gate was going to run again.

The measurements that settled it, taken on a warm tree on 2026-09-15: `npm run verify` completes
in about 48 s (`typecheck` 2 s incremental, `lint` 16 s, `build` 16 s, and the eight contract
checks 1–3 s each). The gate itself was never the heavy part; the per-session corpus and the
ceremony around small changes were. The resolution:

- `npm run verify:quick` (`typecheck` + `lint:cached` + `test:fast`) is the per-commit tier.
  `test:fast` (`vitest run --changed`) already existed but was documented nowhere.
- The complete corpus and both browser suites run once, at the landing gate, on the combined
  frozen tree, exactly as the 2026-09-05 decision said.
- A `.codex/` spec is required for a milestone, a multi-lane round, new agent authority, a new
  subsystem, or a source move — not for a bounded fix. The threshold lives in `CLAUDE.md`.
- The narrative paragraphs above left `AGENTS.md` so that the rules file carries rules.
