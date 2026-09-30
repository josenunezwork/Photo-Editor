# UX52 — Stored Replay Retirement

Read AGENTS.md, PLAN.md and UX49–UX51. Reuse the attached agent-engine-ux
worktree at clean local 3f4bfc59. Root is the sole writer; independent GPT-6.1
Sol design, product and adversarial specialists are read-only. The owner
continues tasteful UI/UX until Stop and says not to test until the end. Defer
all tests, quick/type/lint/docs checks, builds, browsers, servers, smoke,
installs and gates. Keep qualified main b2ddd3c1 unchanged; this slice is local.

## Source evidence and accepted scope

AgentRunHistoryPanel keeps replayEntryId when Back hides the detail. Its lazy
Replay fallback leaves native navigation available. Open A's Replay while
loading, go Back, visit B, and return to A: the retained id again satisfies
the mount condition and opens the old request without a fresh Replay gesture.
Refresh and store replacement can also hide the detail temporarily while
preserving selectedId. Replay's mounted dialog takes initial focus, so revival
can interrupt the operator's current navigation. This is a supported source
scenario; rendered reproduction is deferred by the owner.

Clear the existing replay id at load, openDetail and closeDetail, alongside
the existing feedback retirement. Clear before starting the list read, so
retirement survives Refresh failure and a later same-id result. Preserve
openReplay as the fresh explicit opening gesture, the lazy import, loading
status, dialog dismissal and native focus scheduling. Do not cancel module
loading or add state, refs, hooks, timers or focus calls. Preserve Copy's
pending lock, exact receipts, Downloads, goal handoff, comparisons, storage,
confirmation, History, Undo, consent, Stop, provider and resource boundaries.
The panel is outside ADR 0068's large-file set.

## Ownership and deferred acceptance

Root owns the three state retirement sites, the adjacent replay-state comment,
the existing replay fixture, a sibling constant for the unchanged loading copy,
changelog, this spec/index and PLAN. Fixtures import that copy constant rather
than duplicate its sentence. Independent
architecture and product source design agree on the three entry boundaries.
Adversarial source review follows the actual diff.

Prepare held replayGate assertions for A → Back → B → Back → A. Loading and
the dialog must stay absent both before and after the old hold settles; a
fresh Replay must still open. Prepare Refresh and store replacement with a
same-id entry and a visible returned-entry witness, retaining receipt validity.
Preserve ordinary loading, Replay, Escape, refusal and lazy-import fixtures.

At the authorized end, run the prepared fixture and existing History seams,
inspect native Back/detail focus, fresh Replay/Escape and loading announcements,
then use the shared frozen-tree gate with unchanged budgets. All acceptance
is unrun. Last qualified Agent Run headroom was only 0.29 kB; current emitted
fit and runtime qualification are unknown.

## Local candidate and source reviews

The existing replay id clears at all three boundaries. The loading sentence
is unchanged in a sibling copy constant used by the renderer and fixtures.
Prepared assertions hold Replay through A → B → A navigation, Refresh and
store replacement, with a held list read and a visible same-id reconstruction
witness. Each path still requires fresh Replay after retirement. All fixtures
are unrun.

Independent product and adversarial source reviews are CLEAR. They traced the
sole fresh opening assignment, late lazy completion, preserved loading status,
load/action fences, native focus scheduling and meaningful fixture witnesses.
No tests, checks, builds, browsers, servers, installs or gates ran. Native
behavior and emitted bundle fit remain deferred; this candidate is unqualified.

Product, fixture, copy constant and changelog staged diff SHA-256:
74402234da73fbf9691407e63792f35992ac07705331d3c51081940910a06e8a.
