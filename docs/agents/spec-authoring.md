# Playbook: authoring `.codex/` handoff specs

For the planning agent writing an implementation spec, and for the implementing agent deciding how
much to trust one. Specs are committed `.codex/<id>-<slug>.md` records and are indexed by series in
`.codex/README.md`; `npm run docs:check` enforces the index. State the checkout, ownership, and
verification sequence explicitly, then verify one lane before handing off the next.

**Not every change needs a spec.** A spec is required for a milestone, a multi-lane round, new
agent authority, a new subsystem, or a source move. A bounded fix — a handful of files, a covering
test, no new authority or contract — is recorded by its commit and its test;
[`CLAUDE.md`](../../CLAUDE.md) carries the threshold.

## 1. Anatomy of a spec that works

1. **READ FIRST header** — always `AGENTS.md` then `PLAN.md`. `PLAN.md` is short by design; if the
   lane needs a closed milestone's acceptance criteria, name the specific `docs/plan/NN-*.md`
   archive file. Add any sibling spec the lane depends on, with merge-order stated explicitly
   ("Lane A merges before this lane starts — rebase onto post-A `main`").
2. **Why this lane exists** — the *measured* evidence (numbers, file:line), not vibes. If the
   motivation can't cite a measurement, it isn't ready to hand off.
3. **Goal** — with an honest escape hatch: "or as close as the graph honestly allows; report the
   number you actually reach". A goal stated as unconditional invites silent budget-tuning.
4. **Constraints, numbered** — each one a behavior the implementer could plausibly break without
   noticing (lifecycle semantics, second entry paths, fallback flash, spec assumptions).
5. **Suggested design** — explicitly labeled *suggested*, with "deviate with justification,
   recorded in the report". The spec author has not read every line; the implementer has.
6. **File ownership** — which paths this lane owns, which belong to siblings, and what it
   inherits vs. must not revert. Any lane that moves or renames source must first follow the
   [moving-files playbook](moving-files.md) and name its source-text readers and pins.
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
  (⬜ / 🔵 / ✅ / ⚠️ / ⚪) after verifying — lanes editing PLAN.md is the one reliable source
  of merge conflicts. It appends a new entry at the bottom of PLAN.md "Recent rounds"; when
  closing an earlier entry, it changes that entry's marker and adds a dated *Status note*
  instead of leaving it 🔵.
- If the lane surfaced work it deliberately did not do (an owner-level call, a follow-up
  boundary), the report must say so; a spec's "treat X as follow-up only if needed — and say so
  rather than half-landing it" clause is binding.

## 4. Agent parity

Every spec that **adds, removes, or re-keys an editor command** must name the parity tier for
each affected id and cite
[`src/lib/automation/agent/agentCommandParityDecisions.ts`](../../src/lib/automation/agent/agentCommandParityDecisions.ts).
A tier is one of `agent-run`, `reviewed-local`, or `manual-only` — the capability catalog's
`availability` vocabulary verbatim — and each id carries a one-line rationale.

**"The harness cannot reach it" is a decision that gets written down, never a default.** IMP16
shipped eleven pinned commands: ten were unreachable and nobody decided that, while the eleventh
became provider-callable the moment it was registered. Exposure-by-omission and
reachability-by-accident are the same bug, and a blank entry is how both hide.

The rules a spec author should assume:

- **Reachability means the Agent Run typed tool surface can cause the command's effect** —
  `AGENT_TOOL_NAMES` in `agentRunProtocol.ts`. The Automation panel's generic
  `run-editor-command` bridge does not count; it is a human-visible inbox, and counting it would
  make every pinned id "reachable".
- **Never derive reachability from id spelling.** The op `noise-rgb` is `editor.filter.rgb-noise`,
  `polar-coords` is `editor.filter.polar-coordinates`, `invert-perceptual` is
  `editor.image.invert`, and the selection op `clear` is `editor.select.none`. Claims are
  hand-audited rows naming the surface and the exact registry member.
- **A new agent op cannot land unclaimed.** The gate sweeps every agent registry: each member is
  either claimed by a reachability row or excused with a reason, and each claim must name a member
  the surface actually exposes.
- **The tier is a decision record, not an authority grant.** Nothing on an execution path may
  import the decisions module.

`npm run agent:parity:check` is the gate ([`scripts/check-agent-parity.ts`](../../scripts/check-agent-parity.ts)),
wired into CI beside the UI copy/token contract. When a decision and the code disagree, the
decision is wrong until an owner says otherwise — fix the data, never the rules. A promotion is a
one-line change to the decisions table plus, where the command becomes reachable, one line in the
reachability table.
