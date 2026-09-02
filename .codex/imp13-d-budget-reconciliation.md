# IMP13 Lane D — Bundle-budget reconciliation and closeout

READ FIRST: `AGENTS.md`, `PLAN.md` (IMP12 bundle-budget paragraph), and the reports from
`.codex/imp13-a-automation-unpin.md`, `-b-editor-behind-hub.md`, `-c-retinex-surround.md`.

**This lane is serial and runs last.** It consumes A's and B's measured results. Starting it early
produces a justification written against numbers that no longer exist. Do not begin until A and B
are merged to `main` (C may still be in flight — it is engine-side and does not move the bundle
meaningfully; if it has landed, include it in the measurement).

## Why this lane exists

`scripts/check-bundle-budget.ts` has been red on `main` since well before IMP11. PLAN.md records
it as an explicit **owner call**: raise the constants with justification, or split chunks. Lanes A
and B are the split. This lane closes the loop honestly — whatever the split actually achieved
becomes the new budget, and the gate goes green for a stated reason rather than by moving the
goalposts.

Baseline to measure against (`main` before IMP13):

```
entry  463.67 kB gzip   (budget 420.00, over by 43.66)
total  942.99 kB gzip across 20 chunks   (budget 720.00, over by 222.99)
```

Historical context worth preserving in the write-up: at `6b087f7` entry was already 457.87 and
total 937.02, so the overage predates IMP11/IMP12 — it accumulated in the `4a7e6ec`-era feature
commits. IMP11 added ~1.0 kB and the inherited `0524193` ~1.4 kB. Neither is the driver.

## Work

1. **Measure.** Run a clean `npm run build` and `npx tsx scripts/check-bundle-budget.ts`. Record
   entry, total, and chunk count. Also record the boot-critical figure that actually matters to a
   user — entry + whatever chunks `index.html` references eagerly — because "total JavaScript" now
   includes chunks that a hub-only session never executes.

2. **Decide the constants, and be honest about which kind of decision each one is.**
   - If entry is under 420 kB: leave the entry constant alone. Do **not** lower it to a
     just-barely-passing value; leave the headroom Lane A bought.
   - Total is the real judgement call. If A + B brought it under 720, leave it. If not, raising it
     is legitimate **only** with a written justification that says what the bytes buy and why the
     split did not reach further. "It is what the code weighs" is not a justification.
   - Consider whether "total JavaScript" is still the right metric at all now that the app has a
     genuine boot boundary. If a boot-weight budget plus a looser total budget describes the app
     more truthfully, propose that — but implement it as a real gate, not a comment.

3. **Update `scripts/check-bundle-budget.ts`.** Any constant you change carries an inline comment
   naming the date, the lane, and the reason. The existing failure message already tells a future
   reader to justify a raise; honour that.

4. **Write the PLAN.md IMP13 section.** Cover: the sourcemap finding that redirected this round
   away from the IMP5 op-registry split, what each lane did, the before/after numbers, and the
   budget decision with its reasoning. Amend the IMP12 "⚠️ Open owner calls" bundle paragraph to
   point at IMP13 as its resolution — the same way IMP12.1 closed the previous three.

5. **Check `AGENTS.md`.** If Lanes A and B established a boundary that future work must not
   re-cross — "the entry chunk must not reach `src/lib/automation`", "the editor loads behind the
   hub" — that is a guardrail, and guardrails live in `AGENTS.md`, not only in a plan entry. A
   rule nobody can find is a rule that gets broken next round.

6. **Consider a regression guard.** The budget script catches size drift but not *shape* drift: a
   single careless `import` can pull `src/lib/automation` back into entry while staying under the
   byte budget. A cheap sourcemap assertion ("no `src/lib/automation` source in the entry chunk")
   in the existing check script would make Lane A's win durable. Recommend it if you judge the
   maintenance cost worth it; implement it if so.

## Acceptance

- `npx tsx scripts/check-bundle-budget.ts` **green** on `main`.
- Every changed constant has an inline justification comment.
- `PLAN.md` has an IMP13 section; the IMP12 owner-call paragraph points to it.
- `npm run typecheck`, `npm run build`, full `npx vitest run`, both Playwright projects,
  `automation:check`, `automation:artifacts:check`, `docs:check` — all green.

## Report

The final numbers, the constants you changed and why, and — stated plainly — whether the round
solved the problem or relocated it.
