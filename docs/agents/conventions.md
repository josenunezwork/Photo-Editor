# Code, Comment and Test Conventions

The detail behind the short rules in [AGENTS.md](../../AGENTS.md). Binding for every change.

## Code and test conventions
- TypeScript strict; no `any` in committed code (use precise types/`unknown`+narrowing).
- **Imports.** Keep sibling-local `./` specifiers. Within `src/`, use the `@/` alias for any import
  or export that leaves the current directory; from `scripts/` and `tests/`, use `@/` for every
  import into `src/`. Parent-relative `../` specifiers into `src/` are forbidden everywhere
  (`npm run lint:imports` and ESLint enforce it). Parent-relative non-`src` imports stay valid. Two
  documented exceptions keep `../src`: the SHA-pinned live-evaluator sources, and the three modules
  `vite.config.ts` loads before the alias exists (`local-ai-companion-plugin.ts`,
  `local-planning-harness-contract.ts`, `mcp-companion.ts`).
- **Test file naming.**
  - Co-located `<module>.test.ts(x)` is the default.
  - `<module>.<topic>.test.ts(x)` splits a large test by subject; the topic is free-form except
    for the reserved infixes below.
  - `.browser` — launches a Vite-served runtime through `src/test/moduleBrowser.ts`, defaulting to native Chromium, with `backend: 'shell'` only as a documented exception recorded in the governing spec; see [tests/runner/README.md](../../tests/runner/README.md).
  - `.process` — requires a fresh OS process for native addons, exit/signals, working-directory
    changes, process-wide resources, or real build/browser tooling. Qualified serial runs use
    fresh isolated threads for ordinary source tests and retain these files as forks; see
    [tests/runner/README.md](../../tests/runner/README.md) for admission and qualification.
  - `.lint` — exercises ESLint rules or configuration through the ESLint API.
  - `.contract` — reads source statically to enforce structural invariants.
  - `.policy` — enforces user-facing status and copy-table policy.
  - `.parity` — pins reference behavior against an alternate implementation or its source;
    real-GPU proof uses the paired `.parity.browser` spec.
  - `.authority` — reads source statically to enforce authority or capability boundaries.
  - `tests/e2e/*.spec.ts` files are Playwright specs; their routing suffixes are defined in
    [`docs/agents/e2e-discipline.md`](e2e-discipline.md#1b-spec-suffixes).
- **Growth in an ADR 0068 §2 file.** A new feature in one of the seven deliberately large files
  lands as a satellite — a hook, region component or slice whose closure reads ≤ 12 identifiers by
  `npx vite-node --script scripts/measure-closure-ports.ts <file> <closure-start> <closure-end>
  name=lo-hi` — or the lane records the seam's price in that file's ADR 0068 §2 addendum before it
  lands (ADR 0068 §4.6). Line count is never the measure; the ports number is.
- Pure functions for math/color; keep GL side-effects in `engine/`.
- Name shaders and ops after their GIMP/GEGL counterparts where applicable.
- Performance: never allocate per-pixel in JS hot paths; reuse FBOs via a pool; throttle live
  re-renders to rAF; debounce expensive recompiles.
- Accessibility: every interactive control reachable by keyboard; aria via Radix.
- Changelog: any user-visible change (new op/tool, workflow/shortcut change, file-format change,
  behavior-altering fix) gets an entry under `[Unreleased]` in `CHANGELOG.md` (Keep a Changelog
  format). This is a documented policy, **not** a hard CI gate — the mixed historical commit style
  (`feat:`/`M5:`/`R3:`/`PT41:`) makes automated generation and diff-enforcement too noisy to trust.
- Releases: production deploys are cut by `.github/workflows/deploy.yml`, which stamps a
  `release-YYYYMMDD-<sha>` git tag on each verified deploy (rollback = redeploy an earlier such tag).

## Comment conventions (binding for every source comment; TRIM1's `comments:check` gates the mechanical rules once its wave 3 lands)
Comments explain mechanism; git, PLAN.md and the `.codex/` specs hold history. The seven rules, each
proven by a pair from the tree in `docs/plan/17-comment-audit-2026-09-16.md` § 3:

1. Say what a reader cannot infer: the mechanism, and the wrong edit it prevents.
2. Present tense, present code. Never narrate the defect the code already fixes.
3. Name the module, the ADR or the doc — never the lane, the round or a date.
4. Cite by symbol or by quoted phrase, never by line number.
5. State a contract once, at its declaration. A sibling gets one sentence and a pointer — and never a
   restatement in front of a pointer that is already there.
6. A house term is either a row in `docs/GLOSSARY.md` (§ Mechanical vocabulary) or spelled out on
   first use in the file.
7. Open work lives in PLAN.md. A comment states what is true now, and what fails if it stops being true.

A module header says what the module is, the one contract a reader cannot infer, the fail direction,
and one pointer — about 24 lines. A measurement lives in the spec or the e2e file that re-measures it,
not beside the constant it produced. A negative ban over a whole module reads `codeOnly(source)` (`src/test/sourceText.ts`), so comments
are exempt from it. Comments some tests read as text, `SECTION MAP` banners,
`eslint-disable … -- reason` lines and the `pixelOps` algorithm headers are load-bearing: see
`docs/plan/17-comment-audit-2026-09-16.md` § 4 before editing one.

## Lint rules

The lint tier is deliberately small and deliberately **not** type-aware — see `eslint.config.js`,
whose comments carry the reasoning. These rules are binding; the dated evidence behind each one is
in [`docs/plan/16-agents-md-decision-history.md`](../plan/16-agents-md-decision-history.md):

- **No repo-wide Prettier reflow.** It is its own milestone with its own pin evidence, never a
  casual addition.
- **Never delete an `eslint-disable` comment to make a run clean.** Several carry hand-written
  justifications and are load-bearing documentation. `reportUnusedDisableDirectives` is explicitly
  set to `'off'` for this reason — ESLint 9 defaults it *on*, and `--fix` then deletes the
  directive and its reason. Omitting the setting re-enables that.
- **A new `eslint-disable` must carry a reason**: `// eslint-disable-next-line <rule> -- <why>`.
  A silenced rule with no stated reason is worse than the violation it hides.
- **Never declare a local record guard.** `no-restricted-syntax` bans local `isRecord` /
  `isPlainRecord` / `isExactDataRecord` / `isPlainObject` / `isPlainRecordContainer` / `ownRecord`
  across `src/**` and `scripts/**`. Import `isRecord` from `@/lib/guards`, or `isPlainRecord` /
  `isExactDataRecord` from `@/lib/automation/guards`. If yours is deliberately **stricter** than
  the shared tier, keep it and disable-with-reason stating exactly how it differs — a stricter
  guard must never be folded into a weaker one. `src/lib/automation/guards.lint.test.ts` proves
  the rule fails closed.
- **`react-hooks/exhaustive-deps` is an error.** If you must leave a dependency out, write the
  justification: an unexplained warning is not acceptable; a justified
  `eslint-disable-next-line` is. Deliberately narrowed dependency arrays (a fingerprint instead
  of a whole object, an id instead of an identity) are legitimate and are protected by pins —
  widening them resets user state.

## Session hygiene, in full

- **Never end a session with `main` red.** `npm run verify:quick` must be green before you
  stop — typecheck, lint, and the unit tests Vitest attributes to your uncommitted changes. The
  scoped landing gate (`npm run gate`) runs once on the combined frozen tree, not per session
  or per lane. Nightly and `npm run gate:full` run the full unit corpus. Use
  `npm run gate -- --browser` to opt in to the browser groups and the UI census.
  Run the full corpus earlier when your change touches shared state, a test runner, a store, or a contract
  that other tests read. If you cannot get green, say so explicitly in your final message —
  do not leave it silently broken.
- **Commit early, in coherent chunks.** Do not accumulate hundreds of uncommitted files;
  land each verified slice. The last known-good state is tagged (`baseline-green-*`,
  `release-*`) — never rewrite or delete those tags.
- **npm scripts are additive-only.** Never wrap, rename, or re-plumb an existing script:
  fail-closed guard tests assert exact credential-absence behavior, and Playwright configs
  pass `--port`/`--strictPort` through `npm run` argument forwarding. Both break silently
  when a script becomes an indirection. Add a new `:live`/`:x` sibling instead. A new script
  file also needs a row in `scripts/README.md` (`docs:check` gates it); the three duplicate
  aliases documented there are deliberate.
- **Never weaken a fail-closed test to make it pass.** Tests asserting
  `provider-unavailable`, consent, budget, witness, or quarantine behavior are the safety
  contract; if one blocks you, the fix is in your change, or you must stop and flag it.
- **New authority is recorded in an ADR in the same change** (export, network, filesystem, spatial,
  cross-document, or any consent-model change): what may now happen, what still may not, and how it is
  bounded. Take the next free number in `docs/adr/`, say in Status who decided, and add its row to
  `docs/adr/README.md` (`docs:check` gates it); numbering gaps listed there are declined numbers and are
  never reused. Changing what leaves the device by default, or what is spent, is the owner's decision.
- **A `.codex/` spec is for work that needs one** — a source move, a new subsystem, or a round whose lanes must
  agree on a contract. A lane's brief, its commits and its tests are otherwise the record. A spec that is written
  needs a row in `.codex/README.md` under its series (`docs:check` gates it). `I<N>` improvement items and
  `IMP<N>`/`imp<N>-*` rounds are different series.
- **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`
  (`npm run automation:manifest && npm run automation:agent-kit`).
- **One writer per checkout.** Parallel work uses separate git worktrees; never run two
  agents against the same working tree. Worktrees must **not** share `node_modules` by
  symlink when any of them runs a dev server: concurrent servers share
  `node_modules/.vite/deps`, and one server re-optimizing hands the others' in-flight
  pages a second React instance, killing the app at boot. Clone instead
  (`cp -Rc node_modules <worktree>/` — APFS copy-on-write, ~2 s).

## Hosted control plane checks

Hosted-control-plane changes additionally require:
```
npm run hosted:check          # already run inside `npm run verify`; standalone only if you skipped the landing gate
npm run hosted:functions:verify
npm run hosted:test:db    # pinned supabase CLI (2.109.1); needs a running local stack
```
