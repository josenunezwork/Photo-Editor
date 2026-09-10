# RH1 second-wave verification: package, dotfiles, and historical specs

Verifier: verify_package_dotfiles
Baseline: ff15e7f8 (codex/rh1)
Date: 2026-09-09

This is an independent challenge of package.md and dotfiles.md. Scope is package.json, the
maintained script index, root/tooling dotfiles, tracked editor settings, ignore rules, and tracked
historical .codex/*.md artifact-path references. The binding RH1 spec and the new
.codex/rh1-consumer-audit/** packet are excluded from historical scans.

This packet is read-only verification. The only files created by this verifier are this report and
dotfiles-baseline.txt. No package-lock, product source, build, test, typecheck, docs check, artifact
comparison, or deploy was run.

## Finding

The first-wave package and dotfiles notes are incomplete. package.md omitted three package aliases
that route to real Playwright output roots, and dotfiles.md omitted two tracked tooling surfaces.
The first-wave Playwright and Vite/Vitest packets contain some of these paths, but they were absent
from the challenged package/dotfiles notes and were unsafe to call complete at reconciliation.

The current root direction is to keep deploy-sensitive dist and agentic dist-agentic at their
existing paths and relocate the other four generated roots under .artifacts:

| Old root | New root | Status | Found by |
|---|---|---|---|
| coverage | .artifacts/coverage | relocate | audit_package and verify_package_dotfiles |
| test-results | .artifacts/test-results | relocate | audit_package, audit_playwright, audit_vite, audit_tests, verify_package_dotfiles |
| ai-treatment-runs | .artifacts/ai-treatment-runs | relocate | audit_package, audit_scripts, verify_package_dotfiles |
| playwright-report | .artifacts/playwright-report | relocate | audit_package, audit_playwright, verify_package_dotfiles |
| dist | dist | retain; deploy contract | audit_package, audit_root_config, audit_workflows, verify_package_dotfiles |
| dist-agentic | dist-agentic | retain; agentic artifact contract | audit_package, audit_playwright, audit_vite, verify_package_dotfiles |

## Package scripts and script index

The baseline package inventory is below. An alias is listed when it produces or inspects an
artifact; output directories are resolved by the named config or script.

| Baseline location | Exact alias or literal | Old -> new | Found by |
|---|---|---|---|
| package.json:16 | verify:full runs test:coverage, test:e2e, test:e2e:agent-run, privacy:inspect:dist | coverage -> .artifacts/coverage; Playwright roots -> .artifacts/...; dist -> dist | audit_package and verify_package_dotfiles |
| package.json:21 | test:coverage: vitest run --coverage --no-file-parallelism | coverage -> .artifacts/coverage through vitest.config.ts:55 | audit_package and verify_package_dotfiles |
| package.json:24 | test:e2e: playwright test | test-results -> .artifacts/test-results; playwright-report -> .artifacts/playwright-report through playwright.config.ts:12,38 | audit_package and verify_package_dotfiles |
| package.json:25 | test:e2e:agent-run | test-results/agent-run -> .artifacts/test-results/agent-run through playwright.agent.config.ts:8 | audit_package and verify_package_dotfiles |
| package.json:26 | test:e2e:agent-run:shipped | test-results/shipped-agent-run -> .artifacts/test-results/shipped-agent-run through playwright.shipped-agent-run.config.ts:10 | verify_package_dotfiles; absent from audit_package |
| package.json:27 | test:e2e:agent-run:live | test-results/agent-run-live -> .artifacts/test-results/agent-run-live through playwright.agent-live.config.ts:44; config invoked by scripts/agent-run-live-browser-eval.ts:113,180 | verify_package_dotfiles; absent from audit_package |
| package.json:28 | test:e2e:agent-run:agentic | dist-agentic -> dist-agentic; test-results/agentic -> .artifacts/test-results/agentic through playwright.agentic.config.ts:13,18 | audit_package and verify_package_dotfiles |
| package.json:37 | docs:screenshots: playwright test --config=playwright.docs.config.ts | test-results/docs-screenshots -> .artifacts/test-results/docs-screenshots through playwright.docs.config.ts:10 | verify_package_dotfiles; absent from audit_package |
| package.json:40-44 | hosted/privacy inspectors and hosted/agentic build compositions | dist -> dist; dist-agentic -> dist-agentic | audit_package and verify_package_dotfiles |
| package.json:58 | automation:ai-treatment-run invokes scripts/ai-treatment-run.ts | ai-treatment-runs -> .artifacts/ai-treatment-runs at the script default | audit_package and verify_package_dotfiles |
| package.json:96 | test:fast: vitest run --changed | no direct path; inherits coverage config only when coverage is requested | audit_package and verify_package_dotfiles |
| package.json:130 | @vitest/coverage-v8 | no root artifact path; dependency metadata only | audit_package and verify_package_dotfiles |

scripts/README.md already lists the shipped, live, agentic, and docs-screenshot aliases at
:30-31, so the package omission is an audit omission rather than a missing index row. The current
branch also contains another agent's additive package.json clean entry and scripts/clean.mjs; this
verifier did not edit or evaluate them.

## Tooling and dotfile inventory

These are direct path consumers or ignore/search surfaces. dist and dist-agentic retain their
literal paths under the current direction.

| File:line | Exact literal | Old -> new | Found by |
|---|---|---|---|
| .gitignore:2 | dist | dist -> dist | audit_dotfiles and verify_package_dotfiles |
| .gitignore:3 | coverage | retain old rule; add .artifacts/coverage ignore | audit_dotfiles and verify_package_dotfiles |
| .gitignore:4 | playwright-report | retain old rule; add .artifacts/playwright-report ignore | audit_dotfiles and verify_package_dotfiles |
| .gitignore:5 | test-results | retain old rule; add .artifacts/test-results ignore | audit_dotfiles and verify_package_dotfiles |
| .gitignore:6 | ai-treatment-runs/ | retain old rule; add .artifacts/ai-treatment-runs/ ignore | audit_dotfiles and verify_package_dotfiles |
| .gitignore:22 | dist-agentic | dist-agentic -> dist-agentic | audit_dotfiles and verify_package_dotfiles |
| .vscode/settings.json:4-5 | dist/**, dist-agentic/** in search.exclude | retain literal paths | verify_package_dotfiles; omitted from dotfiles.md |
| .vscode/settings.json:7-9 | coverage/**, test-results/**, playwright-report/** | retain old globs and add .artifacts/coverage/**, .artifacts/test-results/**, .artifacts/playwright-report/** | verify_package_dotfiles; omitted from dotfiles.md |
| eslint.config.js:25,27-29,31-32 | dist/**, dist-agentic/**, coverage/**, playwright-report/**, test-results/** | retain old globs and add .artifacts/ equivalents; dist paths stay literal | audit_root_config, verify_workflows_root, verify_package_dotfiles; omitted from dotfiles.md |
| vitest.config.ts:55 | reportsDirectory: ./coverage | ./coverage -> ./.artifacts/coverage | audit_package, audit_vite, verify_package_dotfiles |
| vite.config.ts:70 | GIMPSHOP_BUILD_OUT_DIR ?? dist | retain dist default | audit_package, audit_vite, verify_package_dotfiles |
| vite.config.ts:108-194 | emitted files resolved under selected dist root | retain dist and environment override contract | audit_package, audit_vite, verify_package_dotfiles |
| playwright.config.ts:12,38 | test-results, playwright-report | relocate both under .artifacts/ | audit_package, audit_playwright, audit_vite, verify_package_dotfiles |
| playwright.agent.config.ts:8 | test-results/agent-run | .artifacts/test-results/agent-run | audit_package, audit_playwright, audit_vite, verify_package_dotfiles |
| playwright.agentic.config.ts:13,18 | dist-agentic, test-results/agentic | retain dist-agentic; .artifacts/test-results/agentic | audit_package, audit_playwright, audit_vite, verify_package_dotfiles |
| playwright.agent-live.config.ts:44 | test-results/agent-run-live | .artifacts/test-results/agent-run-live | audit_playwright, audit_tests, audit_vite, verify_package_dotfiles |
| playwright.agent-colocation.config.ts:10 | test-results/agent-colocation | .artifacts/test-results/agent-colocation | audit_playwright, audit_tests, audit_vite, verify_package_dotfiles |
| playwright.docs.config.ts:10 | test-results/docs-screenshots | .artifacts/test-results/docs-screenshots | audit_playwright, audit_tests, audit_vite, verify_package_dotfiles |
| playwright.shipped-agent-run.config.ts:10 | test-results/shipped-agent-run | .artifacts/test-results/shipped-agent-run | audit_playwright, audit_tests, audit_vite, verify_package_dotfiles |
| netlify.toml:14,19 | publish comments and publish = dist | retain dist; deploy surface separately checked | verify_package_dotfiles and deploy_surface |

No artifact-root literal was found in .gitattributes, .env.hosted.example,
supabase/functions/.env.example, supabase/functions/.gitignore, .claude/settings.json, or
.claude/launch.json. These files were inspected as tracked dotfiles/tooling metadata. The
dependency lockfile was not edited or treated as a relocation consumer.

## Ignore and tracked-file checks

Commands and observed results:

    git check-ignore -v coverage dist dist-agentic test-results ai-treatment-runs/ playwright-report
    .gitignore:3:coverage coverage
    .gitignore:2:dist dist
    .gitignore:28:dist-agentic dist-agentic
    .gitignore:5:test-results test-results
    .gitignore:6:ai-treatment-runs/ ai-treatment-runs/
    .gitignore:4:playwright-report playwright-report

The trailing slash is material for the directory-scoped ai-treatment-runs rule. The baseline source
rule is .gitignore:6; the current worktree has concurrent ignore edits, so check-ignore line numbers
may differ while the literal rule remains the same. The relocation should preserve directory-scoped
intent at .artifacts/ai-treatment-runs/.

    git ls-files -- coverage/** dist/** dist-agentic/** test-results/** ai-treatment-runs/** playwright-report/**
    (no rows)

    git ls-files experiments | wc -l
    46

The six artifact roots contain zero tracked files at baseline. experiments/** remains source and is
out of scope; the 46-file count falsifies any claim that it is an ignored generated-output tree.

## Historical .codex references

The first-wave dotfiles note listed representative historical lines. That is insufficient for a
complete inventory. dotfiles-baseline.txt contains the raw baseline git grep -n -I result for every
tracked historical .codex/*.md line containing a path-shaped dist/, dist-agentic, or test-results
reference, excluding the binding RH1 spec, this packet, dependency node_modules references, and
prose-only coverage matches.

The authoritative baseline path-shaped result has 83 historical lines: 79 dist/ occurrences, 2 dist-agentic occurrences, and
2 test-results occurrences. It has no historical path-shaped reference to the root coverage/,
ai-treatment-runs, or playwright-report directories. The two historical test-results lines include
the external /private/tmp/creative-continuity/test-results/... archive; that is outside the repository
and remains historical evidence. Historical references are immutable records, so each old literal
maps to itself and must not be rewritten during live relocation.

| Historical root | Old -> new | Handling | Found by |
|---|---|---|---|
| dist/ | dist/ -> dist/ | retain exact historical evidence | verify_package_dotfiles; first-wave note had representative subset only |
| dist-agentic/ | dist-agentic/ -> dist-agentic/ | retain exact historical evidence | audit_dotfiles and verify_package_dotfiles |
| test-results/ | historical literal -> same historical literal | retain; external archive is outside repo | audit_dotfiles and verify_package_dotfiles |
| coverage/, ai-treatment-runs, playwright-report | no historical path-shaped match | no rewrite needed | verify_package_dotfiles |

The intersection with the first-wave representative historical rows is explicit: ax18-review-inbox.md
:738-745; imp13-a-automation-unpin.md:18,142; cr5-the-fan.md:728,757,794,808,839;
ax8-cost-disclosure.md:752; cp-claude-handoff.md:172; br1-agent-suite-sharding.md:61;
cc8-experience-and-release-evidence.md:205,207; and ax3-bundle-runway.md:86-88. Those rows are
found by both audit_dotfiles and verify_package_dotfiles. The remaining path-shaped raw lines in
dotfiles-baseline.txt are verifier-only historical findings; they are not silently attributed to
the first-wave auditor.

The truly verify-only live tooling surface in this category is .vscode/settings.json:4-5,7-9.
The eslint config was independently found by audit_root_config and verify_workflows_root, and is
marked that way in the inventory above. The Playwright config omissions are package.md/dotfiles.md
omissions, but the same paths were independently found by audit_playwright, audit_tests, or
audit_vite and are marked that way in the inventory above.

For completeness, dotfiles-baseline.txt also contains the broad baseline query requested for
reconciliation: 153 tracked .codex lines matching the bare words dist, dist-agentic, test-results,
ai-treatment-runs, or playwright-report. Bare command IDs such as privacy:inspect:dist, generic
prose, and historical measurements are classification-only matches; they do not add live path
consumers. Two broad-query rows are dependency paths under node_modules and are excluded from the
artifact inventory. The path-shaped 83-line result is the live/historical path inventory.

## Verification limits and handoff

No build, test suite, npm run verify, typecheck, docs:check, SHA-256 artifact manifest, clean
round-trip, or deploy was executed. Benchmark and test-performance lanes own the active machine
slots. The root agent must reconcile this packet with the other category packets, add the
.artifacts variants to .gitignore/.vscode/ESLint while preserving the old ignore rules, and run permitted checks in the
quiet window. Deploy workflows remain owner-gated and were not executed or verified here.
