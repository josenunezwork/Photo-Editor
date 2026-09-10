# RH1 dotfiles and historical-spec consumer audit

Audit date: 2026-09-09. Scope: root/tooling dotfiles, `.gitignore`, and historical `.codex/*.md`
(excluding the binding RH1 spec and the new `rh1-consumer-audit` packet). Auditor: `audit_dotfiles`.

## Dotfiles and ignore surface

| File:line | Exact literal / path expression | Role | Old -> new / recommendation pending root verdict | Found by |
|---|---|---|---|---|
| `.gitignore:1` | `node_modules` | dependency tree ignore | retain exactly; clean must never target it | found-by audit_dotfiles |
| `.gitignore:2` | `dist` | standalone deploy artifact ignore | retain if `dist` remains; if relocated, replace with the exact destination and retain deploy-root ignore | found-by audit_dotfiles |
| `.gitignore:3` | `coverage` | Vitest report ignore | `coverage` -> `.artifacts/coverage` if relocated; otherwise retain | found-by audit_dotfiles |
| `.gitignore:4` | `playwright-report` | Playwright HTML report ignore | `playwright-report` -> `.artifacts/playwright-report` if relocated; otherwise retain | found-by audit_dotfiles |
| `.gitignore:5` | `test-results` | Playwright result tree ignore | `test-results` -> `.artifacts/test-results` if relocated; otherwise retain | found-by audit_dotfiles |
| `.gitignore:6` | `ai-treatment-runs/` | AI treatment run output ignore | `ai-treatment-runs/` -> `.artifacts/ai-treatment-runs/` if relocated; otherwise retain | found-by audit_dotfiles |
| `.gitignore:22` | `dist-agentic` | agentic artifact ignore | `dist-agentic` -> `.artifacts/dist-agentic` if relocated; otherwise retain | found-by audit_dotfiles |

The remaining root dotfiles (`.env.hosted.example`, `.gitattributes`, `.editorconfig` absent from the
file list, and the nested Supabase `.env.example`/`.gitignore`) contain no references to these generated
roots. `.tmp/`, `.codex/*.tmp.*`, `*.local`, `*.tsbuildinfo`, `.DS_Store`, `.env*`, and
`supabase/.temp/` are separate ignore surfaces and must remain unchanged. No generated artifact path is
currently tracked: `git ls-files -- coverage/** dist/** dist-agentic/** test-results/**
ai-treatment-runs/** playwright-report/**` returned no rows. `git check-ignore -v` confirms each of the
six named roots is ignored by the corresponding rule above. `git ls-files experiments | wc -l` reports 46
tracked files, so `experiments/**` is source and remains out of scope.

## Historical `.codex` references

Historical specs contain path examples and immutable evidence references, but no live producer or deploy
entry point. Representative exact readers/examples are listed below; they should not be rewritten merely
to make historical evidence appear current.

| File:line | Exact literal / path expression | Role | Old -> new / recommendation pending root verdict | Found by |
|---|---|---|---|---|
| `.codex/ax18-review-inbox.md:738-745` | `dist/agent-lazy/`, `dist/assets/`, `dist/precache-manifest.json` | historical artifact inspection evidence | retain as historical evidence; no relocation edit | found-by audit_dotfiles |
| `.codex/imp13-a-automation-unpin.md:18,142` | `dist/assets/index-*.js.map` | historical bundle evidence/check instruction | retain as historical evidence; no relocation edit | found-by audit_dotfiles |
| `.codex/cr5-the-fan.md:728,757,794,808,839` | `dist/agent-lazy/` and `dist/precache-manifest.json` | historical bundle acceptance/evidence | retain as historical evidence; no relocation edit | found-by audit_dotfiles |
| `.codex/ax8-cost-disclosure.md:752` | `dist-agentic/` | historical agentic preview evidence | retain as historical evidence; no relocation edit | found-by audit_dotfiles |
| `.codex/cp-claude-handoff.md:172` | `GIMPSHOP_BUILD_OUT_DIR=dist-agentic` | historical handoff command | retain as historical record; live config is audited elsewhere | found-by audit_dotfiles |
| `.codex/br1-agent-suite-sharding.md:61` | `test-results/` | benchmark/run-output note | retain as historical record; no source consumer | found-by audit_dotfiles |
| `.codex/cc8-experience-and-release-evidence.md:205-207` | `dist/`, `/private/tmp/.../test-results/...` | historical shipped evidence and external archive | retain; external `/private/tmp` paths are outside repo relocation | found-by audit_dotfiles |
| `.codex/ax3-bundle-runway.md:86-88` | stale `dist/` measurement note | dated historical measurement | retain; it explicitly records stale evidence | found-by audit_dotfiles |

Other matches for `coverage` in historical specs describe test coverage concepts, not the `coverage/`
directory. The broad `dist/` matches are likewise historical bundle prose, expected-output examples, or
dated evidence. The live consumers are already captured by the category audits; no additional dotfile or
historical-spec consumer requiring a path rewrite was found.

## Evidence and limits

Commands run (read-only, except this report creation):

```sh
rg --files -g '.*' -g '!node_modules' -g '!dist/**' | sort
nl -ba .gitignore
rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' '(coverage|dist-agentic|test-results|ai-treatment-runs|playwright-report|(^|[^[:alnum:]_-])dist([^[:alnum:]_-]|$))' .gitignore .github scripts vite.config.ts vitest*.config.ts playwright*.config.ts package.json
rg -n --hidden --glob '*.md' --glob '!rh1-repo-root-hygiene.md' --glob '!rh1-consumer-audit/**' '(dist-agentic|test-results/|playwright-report|ai-treatment-runs|coverage/|dist/)' .codex
git ls-files -- 'coverage/**' 'dist/**' 'dist-agentic/**' 'test-results/**' 'ai-treatment-runs/**' 'playwright-report/**'
git ls-files experiments | wc -l
git check-ignore -v coverage dist dist-agentic test-results ai-treatment-runs playwright-report
```

No build, test, typecheck, docs check, deploy, or artifact comparison was run. This lane did not edit
`.gitignore`; the parent must reconcile the exact ignore changes with any relocation decision.
