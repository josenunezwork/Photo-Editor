# Playbook: failure triage & baseline reproduction

For any contributor confronted with a failing test, a "known flake" claim, or a regression of
unclear origin. The one rule everything below serves:

> **Never attribute a failure — to yourself, to `main`, or to "flakiness" — without reproducing
> it at a known baseline.** A flake claim without a baseline reproduction is an unverified
> hypothesis.

## 1. Baseline procedure

1. Record the exact failing command and its full output first.
2. Take your changes out of the picture:
   - Uncommitted work: reproduce the baseline in a separate throwaway worktree without changing
     the working tree containing your edits.
   - A claim about some commit: check that SHA out in a **throwaway worktree**
     (`git worktree add /tmp/repro <sha>`) and rerun there — never trust the claim's own words.
3. Compare like with like: same command, same config, same port, same worker count.
4. Verdict must state: *reproduces at baseline — yes/no*, the exact commands, pass/fail counts,
   and wall-clock time for both runs.

**Timing is behavior.** Record suite duration in both runs. A change that turns a 1.4 m spec file
into 3.3 m is a regression even when everything passes (IMP13: one readiness poll inserted after a
main-thread-saturating click did exactly that, and flaked a drift-sensitive spec).

## 2. Attributing a regression between co-resident changes

When two changes share the tree and something broke, do a **three-way A/B**:

1. clean baseline in a throwaway worktree — run twice if timing matters;
2. change 1 only;
3. change 1 + change 2.

Whichever step first shows the failure owns it. This is mechanical and beats reasoning about
which change "couldn't possibly" matter.

## 3. Diagnosing "passes alone, fails in suite" (vitest)

The vitest pool isolates files, so this pattern is almost never shared state — it is
**worker-contention timing** hitting actionability windows. The failure's DOM dump usually names
the mechanism directly (an open dialog, a disabled control):

- **Disabled-click swallow** — `findBy*` proves presence, not actionability; `userEvent` silently
  no-ops on a `disabled` control. Wait for `disabled === false` before every busy-gated click.
  Watch for labels that flip one commit before the enabling flag does.
- **Radix aria-hidden** — open dialogs aria-hide the background, so `queryByRole(...) → null` can
  pass *spuriously* while async work is still pending. Wait on `ByText` (ignores aria-hidden)
  terminal copy instead.
- **Too-short async timeouts under contention** — the project raises testing-library's
  `asyncUtilTimeout` in `src/test/setup.ts`; don't reintroduce per-test 1 s waits.

The scoped landing gate (`npm run gate`) runs Vitest-related units plus fixed guards on the parallel runner;
`npm run gate:full` runs the complete corpus and is required before a release tag. Infrastructure changes fall back to all units
in the scoped gate. Nightly covers all groups. An unknown merge base or changed
shared test infrastructure selects every group. A test that passes serially and fails in the
selected gate is a finding about the test or shared state, never a reason to drop it. The
serial command `npx vitest run --no-file-parallelism` stays available for exactly this: reproducing
an order-dependent failure with one file at a time, then the seeded shuffle below.

**Repro tool:** a seeded shuffle turns a rotating flake into a per-seed deterministic battery:

```
npx vitest run <path> --sequence.shuffle --sequence.seed=<N>
```

Run several seeds red before the fix and the same seeds green after.

## 4. Playwright-specific ground rules

- The default and Agent Run suites start their own Vite dev servers from `globalSetup`
  (`playwright.default.servers.mjs` / `playwright.agent.servers.mjs`), and `npm run docs:screenshots`
  uses a `webServer` of `npm run dev` — **editing the tree while one of those runs lets HMR
  reload the app mid-suite and manufactures phantom failures.** Hold all edits until the run
  finishes; discard any baseline captured while the tree was being edited. The built-preview
  suites (`:shipped`, `:agentic`, colocation) serve `dist/` and do not hot-reload.
- A failure that reproduces on clean `main` under *new timing* is a **latent prior bug
  surfacing**, not noise — fix it at its root (IMP13: a spec booting outside the shared bridge
  gate failed only once a lazy chunk changed arrival timing).
- See [e2e-discipline.md](e2e-discipline.md) for suite names, ports, and wait rules.

## 5. Reporting

State plainly: what failed, whether it reproduces at baseline (with the commands), which A/B step
owns it, the mechanism if diagnosed, and what you did about it. If you *didn't* fix something you
found (a misclassification, an owner-level call), say so explicitly rather than silently skipping
it — surfacing unfixed findings is part of the job.


## Landing scope and mechanical pins

Run `npm run pins` when the first gate check reports mechanical drift; inspect the unified diff
for each pin. This regenerates source hashes, menu structure, chunk collisions and automation
artifacts. Provider wire snapshots encode behavior and are excluded; review then use
`npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts -u` when appropriate.
The source refresh records HEAD in both revision fields. Check mode tolerates a later commit
with identical source bytes, because a pin cannot contain the hash of its own committing change.

`gate` continues after failures and prints their reasons together; `--fail-fast` restores early
exit. Only bundle consumers are skipped after a failed build. `--check-jobs` performs the same
foreign-process check without starting work. The final scope line identifies selected unit
counts and successful browser/census/bundle steps. The released source assertion runs in
full/nightly proof; all other native-entry admission tests remain mandatory in scoped proof.

Owner-supplied pre-change observations: static 80 s; units 520–550 s; default browser 250 s;
Ask/engine 115–200 s; census 103 s; bundle 1 s. These are contextual observations, not a matched
benchmark. Do not claim a measured improvement without fresh complete-command evidence.


Collection measurements on Darwin arm64, Node 24.20.0 (1,977 total / 1,778 editor files):

| Distributed source changes | Related plus guards | Discovery seconds |
| ---: | ---: | ---: |
| 1 | 22 | 20.56 |
| 10 | 689 | 20.85 |
| 50 | 838 | 20.62 |
| 100 | 1,098 | 21.18 |
| 200 | 1,195 | 19.93 |
| 400 | 1,376 | 19.95 |
| 800 | 1,488 | 19.97 |
| 1,200 | 1,552 | 19.69 |
| 1,800 | 1,635 | 19.69 |

These deterministic samples use a private Git index; source bytes and the normal index stay
unchanged. They measure collection cost and file counts, not execution savings. The count
cutoff is 1,200; selection covering at least 90% also falls back to all units. This avoids paying
roughly 20 seconds to omit only a small tail. Infrastructure and non-module assets use all units.


Quiet-machine scheduling trials (Node 24.20.0, fixed source workers, two browser workers):

| Workload | Wall seconds | Result |
| --- | ---: | --- |
| Unit alongside default browser | 635.44 pair; browser 380.81 | 237 browser passes; units 24,427 passes, one comment-rule failure |
| Ask alongside census, trial 1 | 215.59 pair; census 108.59 | 62 Ask passes; census no differences |
| Ask alongside census, trial 2 | 215.25 pair; census 107.15 | 62 Ask passes; census no differences |
| Ask alongside census, trial 3 | 215.06 pair; census 107.14 | 62 Ask passes; census no differences |
| Serial Ask control | 207.64 | 62 passes |
| Serial census control | 103.36 | No differences |

The accepted Ask/census pair saves about 95.6 seconds against the 311.00-second serial control.
It uses two Ask workers and the existing two-at-a-time census, with separate ports. Unit/default
overlap is not accepted: its single trial was red on an adjacent documentation comment and is
not three passing trials. That comment is corrected separately. `--fail-fast` runs everything
serially so its early-exit contract remains literal.


Final scoped landing run against `gate-green`, commit `7fdd7a103`, Node 24.20.0:

| Step | Wall seconds |
| --- | ---: |
| Pin check | 3.75 |
| Unit inventory | 0.99 |
| Typecheck / scripts typecheck | 2.90 / 1.70 |
| Lint / import rules | 24.63 / 4.76 |
| Docs / UI contract | 3.26 / 4.43 |
| Agent parity / automation / artifacts / hosted | 0.82 / 0.65 / 1.83 / 1.46 |
| Build / comments | 18.52 / 0.61 |
| Units | 562.98 |
| Default browser | 250.91 |
| Ask / census (overlap) | 215.06 / 109.38 |
| Bundle | 1.13 |
| Complete gate | 1,100.39 (18m20s) |

Result: `GATE_RESULT=GREEN scope=scoped skipped=none`. Infrastructure changes correctly selected
all 1,977 unit files: 1,967 passed and 10 skipped; 24,429 tests passed and 106 skipped. Default
browser passed 237 tests; Ask passed 62; census had no differences; bundle passed. No full gate
was run. The final line was `scope=scoped unit=all(1977/1977 files) browser=default,ask census bundle`.

This infrastructure-change run is not faster overall than the owner-provided 15–18 minute
range; those earlier observations are not a matched checkout comparison. Full units at 562.98 s
are slower than the supplied 520–550 s range, and default browser at 250.91 s is essentially
unchanged. The measured improvement is about 96 s from Ask/census overlap versus the matched
serial control. Ordinary source edits can omit unrelated units; their complete gate savings
are not asserted from these collection-only samples.
