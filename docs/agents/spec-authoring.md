# Playbook: authoring `.codex/` handoff specs

For the planning agent writing an implementation spec, and for the implementing agent deciding how
much to trust one. Specs live as committed files in `.codex/<id>-<slug>.md` (milestones
`m0-scaffold.md`…, improvement lanes `imp13-a-….md`…). Handoffs are **serial** — verify lane N
before handing off N+1; never run two agents against one checkout (AGENTS.md session hygiene).

## 1. Anatomy of a spec that works

1. **READ FIRST header** — always `AGENTS.md` then `PLAN.md`, plus any sibling spec the lane
   depends on, with merge-order stated explicitly ("Lane A merges before this lane starts —
   rebase onto post-A `main`").
2. **Why this lane exists** — the *measured* evidence (numbers, file:line), not vibes. If the
   motivation can't cite a measurement, it isn't ready to hand off.
3. **Goal** — with an honest escape hatch: "or as close as the graph honestly allows; report the
   number you actually reach". A goal stated as unconditional invites silent budget-tuning.
4. **Constraints, numbered** — each one a behavior the implementer could plausibly break without
   noticing (lifecycle semantics, second entry paths, fallback flash, spec assumptions).
5. **Suggested design** — explicitly labeled *suggested*, with "deviate with justification,
   recorded in the report". The spec author has not read every line; the implementer has.
6. **File ownership** — which paths this lane owns, which belong to siblings, and what it
   inherits vs. must not revert.
7. **Acceptance** — exact commands and expected outcomes, including the full gate sweep
   (`typecheck`, `build`, vitest, both Playwright suites, `automation:check`,
   `automation:artifacts:check`, `docs:check`), plus any manual check that only a human/browser
   run can make (GL lifecycle, real-click paths).
8. **Report** — what numbers and evidence the closing summary must contain.

## 2. Spec-then-falsify (the load-bearing rule)

**Treat every factual claim in a spec as a hypothesis the implementation must test before
building on it.** In IMP13, three spec claims died on first contact with the code — an "unpolled
call sites" premise whose sites didn't exist, an eager-shim design impossible against a
synchronous API, and a suggested boundary that would have hidden the very surface it was meant to
serve. The specs were written carefully; the codebase simply knew better.

When a claim falsifies:

- **Record the deviation in the spec file itself**, as a dated blockquote
  (`> **DEVIATION (implementation, YYYY-MM-DD): …**`) explaining what was assumed, what is
  actually true (with file:line), and what was built instead. The spec is a historical document —
  future rounds read it to learn what the last round *actually* found.
- Do not silently build the specced design anyway, and do not silently substitute your own
  without the record.

## 3. Closing a lane

- The **orchestrator** (not the lane) writes the PLAN.md status entry
  (⬜ / 🔵 / ✅ / ⚠️) after verifying — lanes editing PLAN.md is the one reliable source of merge
  conflicts.
- If the lane surfaced work it deliberately did not do (an owner-level call, a follow-up
  boundary), the report must say so; a spec's "treat X as follow-up only if needed — and say so
  rather than half-landing it" clause is binding.
