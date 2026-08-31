# IMP31RC — wire the admission descriptor into the billed live-eval path

Status: ⬜ blocked on IMP31R merging to main (see `.codex/imp31r-merge-plan.md`). Do not start
before that lands: this spec's ownership overlaps files IMP31R pins by hash in `check-docs.ts`.

## 1. The gap this closes

IMP31R landed `scripts/agent-run-live-admission.ts` (one-use, title-bound, fd-passed admission)
and the hardened evidence publisher — **tested but wired to nothing**. The billed live path
still trusts the ambient marker: `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL=1` in the environment is the
only thing standing between "someone exported a variable once" and a real provider-billed
browser run. `scripts/agent-run-live-browser-eval.ts` contains no admission, symlink, or
realpath code. This was a scoping error in the IMP31R spec (the wiring files were left off its
ownership list), honestly reported by that lane;
`docs/agents/agent-run-live-gemini-evaluation.md` currently tells operators not to run live
until this lane exists.

**Capability to preserve:** a deliberate, human-initiated live Gemini evaluation must still be
one command. The admission must make *accidental and ambient* invocation impossible without
making *intentional* invocation harder than: run the wrapper, watch it go.

## 2. Ownership (binding)

- `scripts/agent-run-live-browser-eval.ts` — becomes the admission-creating wrapper
- `scripts/agent-run-live-browser-eval.test.ts` — EXISTING (12 tests); must be rewritten:
  its line-335 source-grep currently asserts the env-var check is PRESENT in the wrapper — the
  exact opposite of this lane's goal — and must be inverted to assert the admission wiring
- `scripts/agent-run-live-admission.ts` + `.test.ts` — consumption-side adjustments + the
  missing unlink-property test (§4)
- `playwright.agent-live.config.ts` — consumes the descriptor once, before workers collect
- `package.json` — ONLY the `test:e2e:agent-run:live` script line (invoke the wrapper)
- `tests/e2e/agent-run.live-gemini.spec.ts` — replace the env-var suite gate with the
  admission-derived gate
- `tests/e2e/live-gemini-evidence-publication.ts` — only if the publisher's entry point needs
  the admitted title threaded through; no guard changes
- `scripts/check-docs.ts` — update the pinned evaluator-source hashes (the seven-entry
  attestation map) to the new bytes; pin the new test file too
- `docs/agents/agent-run-live-gemini-evaluation.md` — lift the do-not-run-live warning,
  document the real flow
- `docs/evidence/agent-run-live-gemini-ledger.md` — ONLY the forward-looking wording that the
  re-audit already flagged as overclaiming; the dated 2026-08-12 records themselves are
  immutable
- `.codex/imp31rc-live-path-admission-wiring.md` (deviations), `PLAN.md`, `CHANGELOG.md` (none
  expected — internal tooling)

Everything else out of bounds, including all of `src/**` and the evidence JPEG/manifest tree.

## 3. Design (the shape round 1 already proved offline)

1. **Wrapper** (`agent-run-live-browser-eval.ts`): validates preconditions, calls
   `createLiveBrowserEvaluationAdmission(title)`, spawns the Playwright child with the admission
   descriptor as **fd 3** (`stdio: ['inherit','inherit','inherit', admission.fileDescriptor]`),
   disposes on exit. The wrapper is the ONLY place an admission is created.
2. **Config** (`playwright.agent-live.config.ts`): calls
   `consumeLiveBrowserEvaluationAdmissionTitle(3)` exactly once at config-load; a null result
   means the whole project resolves to zero tests (fail-closed, with a one-line stderr
   explanation naming the wrapper). The consumed title travels to the spec via config metadata —
   never via env.
3. **Spec gate** (`agent-run.live-gemini.spec.ts`): the suite-wide
   `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL` skip is REPLACED by the metadata-title check. The env var
   is retired FROM THE LIVE-EVAL PATH (wrapper, config, spec, and the `test:e2e:agent-run:live`
   script in package.json, which must invoke the wrapper instead of exporting the variable).
   Out of scope, deliberately: `scripts/local-ai-companion-plugin.ts:1753` and its test use the
   same variable as a separate runtime fuse for a different mechanism — leave them; renaming
   that fuse is its own decision. Grep-gate the retirement in the rewritten wrapper test.
4. **Ordering trap to test explicitly**: Playwright loads the config more than once (workers,
   reporters). Consumption must happen only in the top-level load path that runs before worker
   collection, and a second load must not crash — it must see the already-consumed descriptor
   (EOF ⇒ null) and produce the zero-test resolution, never a duplicate run.

## 4. The missing mutation-audit test (from round 1's audit)

Round 1's audit proved 5 of 6 guard families; the sixth is undefended: with **both** the
`unlink(filePath)` and the `rm(directory, …)` removed, all 21 admission tests stay green — the
admission file remains on disk at a real path, falsifying the module's own docblock ("unlinked
read-only file … no path enters the child environment"). Add a test that captures the temp path
at creation time (inject `mkdtemp` or observe via the injectable fs seam) and asserts **ENOENT
on `stat` of both the file and its directory** while the descriptor is still open and readable.
Acceptance: removing the `unlink`+`rm` pair turns exactly this test red; removing either alone
may stay green (they are mutually covering — that is fine and expected).

## 5. Acceptance

1. Offline-only: `npx vitest run` green with **no network**; the live spec resolves to zero
   tests under vitest/CI and under a bare `npx playwright test --config=playwright.agent-live.config.ts`
   with no wrapper.
2. Mutation audit (orchestrator will re-run all of these): the six round-1 guard families stay
   proven; the new ENOENT test goes red under the `unlink`+`rm` pair mutation; removing the
   config's consume call or the spec's metadata gate each turns a wrapper/config test red;
   restoring is byte-identical each time.
3. `git grep GIMPSHOP_AGENT_LIVE_BROWSER_EVAL` — zero hits outside (a) dated evidence records
   and historical spec/deviation text, and (b) the companion-plugin fuse
   (`scripts/local-ai-companion-plugin.ts` + its test), which is explicitly out of scope.
4. Lint 0 errors · typecheck · build (bundle untouched — scripts/tests only) · `docs:check`
   green with the updated hash pins.
5. One live end-to-end run is explicitly **NOT** in this lane's acceptance: proving the wrapper
   against real Gemini is a billed, human-attended action the owner performs after merge, per
   the evaluation playbook. The lane must leave the playbook accurate about that.
