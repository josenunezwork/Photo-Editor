# IMP31 — The detail pass

Everything here is **measured**, not suspected. Each item cites how it was found. Items discovered
by the IMP30 lanes were deliberately left unfixed because they crossed a lane's ownership boundary;
they are not new work, they are deferred work coming due.

The historical section below records the original 19-agent discovery pass plus a 20-agent SOL
review across the user-facing workflows. It is retained as a dated method record, not as current
runtime proof; IMP31R rechecked the manual and recaptured the atlas against the 2026-08-31 product.
Its unverified claims and source/runtime disagreements form a defect catalog rather than being
smoothed over as documentation assumptions.

---

## Manual truth and workflow pass — 2026-08-12 (historical method record)

The documentation workflow slice now makes the current boundaries actionable through
`docs/manual/common-workflows.md` and cross-linked chapter corrections. It warns about the following
verified product behaviour without representing any of it as fixed:

- Dismissing **Restore previous tabs?** through **Discard**, Escape, the close control, or outside
  click deletes the listed recovery checkpoints; Restore is the safer first choice.
- Project batch delivery can assign planned `.png` names to original handle-backed JPEG or WebP
  bytes. Use **Export for Web…** or verify the downloaded type when output type matters.
- The Editor Handoff Pack payload can represent no document, but the Project Hub currently gates
  the command until a document is opened or continued.
- Exported diagnostics are local until shared, but are not pre-sanitized: page URL, raw browser
  errors and stacks, module filenames, build identity, and user agent may be present.
- **Done** is the reliable Preferences close route; when its initial close-control tooltip is open,
  the first Escape can dismiss only that tooltip.
- Accessibility documentation was revalidated against the merged sources. The old Jobs narration,
  Agent Run arrival, budget narration, replay target, preview-revoke target, and goal-description
  gaps are not retained as current defects; remaining gaps stay in the accessibility chapter.
- Agent Run's stale consolidated references now match the shipped split: the deterministic local
  planner ships in every build; only the optional loopback Gemini companion is local-development-only.
- Perspective quads are not yet consistently remapped by document crop/resize/flip/quarter-turn and
  several layer geometry paths; the manual no longer implies those combinations are reliable.
- Recent Notifications does not move focus inside when opened, and the narrow Agent Run sheet does
  not yet satisfy the modal semantics it declares.

These are product-fix candidates, not documentation fixes. No product source, authority, provider,
or hosted-upload behaviour changed in this pass. The screenshot harness now also requires byte-stable
whole-window frames, rejects stray raster assets, and restores the prior atlas if promotion fails.
The workflow documentation slice is complete:
`git diff --check`, `npm run docs:check`, and `npm run typecheck` passed on 2026-08-12. The
documented product fixes remain separately planned.

---

## P0 — Wrong, and visible to users

### 1. ~340 dead CSS classes app-wide
`border-accent/40`, `bg-danger/10`, `text-accent/70` and every other opacity modifier on a
**semantic token** emits **no CSS at all**. Tailwind 3 cannot apply a modifier to a bare
`var(--token)` colour. Verified against `dist/assets/*.css`: only the plain `.bg-accent`,
`.border-accent`, `.text-accent`, `.bg-danger`, `.border-danger`, `.text-danger` exist — no `/n`
variant of any of them. The element falls back to Preflight's `#e5e7eb`.

Three separate user-visible defects this session traced to this one cause: the milestone review's
"waiting on you" accent border, both rollback danger cards, and failed-run rows in history — all
rendering as plain grey with no state signal. Literal palette colours (`bg-yellow-400/10`) *do*
take modifiers, which is exactly why it went unnoticed for so long.

**Fix:** sweep every `-accent/`, `-danger/`, and any other token-with-modifier across `src/`, not
just the agent surface. Then add a build-time guard so the class cannot be reintroduced — a lint
rule or a `check-ui-contract` extension that fails on `(border|bg|text|ring)-(accent|danger|…)\/`.
The guard matters more than the sweep: without it this returns.

### 2. No `success` / `warn` tokens
~150 hard-coded palette classes exist because the token set has no semantic slot for them. Several
measure **1.03:1 on the light theme** — invisible. Add the tokens, with both theme values chosen
against measured contrast, then migrate the hard-coded classes.

### 3. `--danger` and `--accent` fail AA as text
Measured on the surfaces they actually sit on: `--danger` 4.00 / 3.59 / 3.28 and `--accent`
4.09 / 3.67 / 3.35 on panel / raised / hover. All below 4.5:1 for text; all above 3:1 for borders
and glyphs. ADR-worthy rule already recorded in the IMP30 contract: these tokens carry state as a
**border, icon or fill**, never as label text. Enforce it beyond the agent surface.

### 4. `text-muted` fails on raised and hover surfaces
4.27:1 on `panel-raised`, 3.91:1 on `hover`. Any explanatory line inside a card or a hoverable row
is sub-threshold. Audit every `text-muted` on a non-base surface; most want `text-secondary`.

---

## P1 — Correctness and leaks

### 5. `AgentExportRequestCard` leaks `pending` on unmount
Only `preparedRef.current` is released in the effect cleanup. Closing the card mid-review leaks
whatever resource a pending review holds. *(Found by Lane D, out of its scope.)*

### 6. `looksLikeOpaqueReceipt` proves almost nothing
It checks only that `version` is a non-empty string, yet `AgentRunHistoryPanel` dereferences
`receipt.counts.*` and `receipt.budget.*`. A malformed persisted receipt throws during render.
*(Found by Lane E.)*

### 7. `provenMutations` counts reverted attempts and their reverts
A three-attempt repair reports 5 "proven edits" where 1 survives. ADR 0026 says a receipt should
read "3 attempts, 2 reverted, 1 committed", but **no committed count is derived anywhere**. Lane E
correctly refused to synthesise one (`provenMutations − 2 × attemptsReverted` is unsound for
resource-restore reverts). Needs a real derivation in the receipt builder, not a view-side guess.

### 8. `agentRetryRegistry.ts` is dead code
Zero importers; the behaviour it declares is hardcoded at `agentProviderTurn.ts:167`. Two sources
of truth, one of which never runs. Wire it up or delete it.

### 9. `ReviewedProcedureWorkspace` lease test fails only under file parallelism
Passes alone, passes serially, fails in a parallel suite run. Cross-file state pollution — a shared
lease/permit singleton or a pending timer from another file's teardown. The suite is currently only
trustworthy with `--no-file-parallelism`, which is a bad property for a 645-file suite.

### 10. ~~`PanelDockResizeHandle` arrow-key gap~~ — FIXED, and it was live

Recorded here as "latent, not live" on Lane G's assessment. That was wrong, and the correction is
worth keeping because the reasoning error is repeatable.

Lane G searched `keymap.ts` and the `src/ui` panels **by key name**, found only element-scoped
Arrow handlers, and downgraded the finding. The actual consumer is
`useCanvasInteraction.ts:4737`, registered on `window`, with its key check ~200 lines above its
registration and nothing in either name suggesting "shortcut".

Lane A then measured it, and **both agents were wrong in different directions**. The owned axis is
already safe: a handle `preventDefault()`s the keys it handles, React's root-delegated listener
runs first, and the guard at `:4528` bails on `event.defaultPrevented`. The defect is the axis
neither had pressed — **ArrowUp on the dock width handle moved the active layer y 0 → −1, and
ArrowLeft on the pro split handle moved it x 0 → −1.** Live, in the shipping editor, unrelated to
the agent surface.

Fixed by giving both handles the boundary attribute rather than adding key cases, so it keeps
covering whatever keys those controls gain later.

**The transferable lesson, now in the a11y audit:** search for the *registration*, not the key —
`grep -rn "addEventListener('keydown'" src` returns 8 non-test hits and finds it in one step.
And a synthetic-event no-op proves nothing: a dispatched event does reach a plain window listener
(that is how Lane A reproduced this), so it is a usable positive result and a worthless negative
one. Never infer safety from a synthetic no-op.

**The refined rule** (Lane A, after measuring the narrow sheet with a positive control): the gap is
not "any focusable control that owns some keys" but "any focusable control **whose role is not in
`EDITABLE_SHORTCUT_BOUNDARY_SELECTOR`**". `role="dialog"` is in that list, which is why the sheet
was already safe and why `role="separator"` was the only real gap.

### 10a. `ScrubValue` and `Slider` — CHECKED, not affected

Lane A handed these off as *unmeasured* candidates rather than asserting them. Measured:

- Both carry `role="slider"` with `tabIndex={0}`, and `role="slider"` is **not** in
  `LOCAL_SHORTCUT_BOUNDARY_SELECTOR` (`keymap.ts:427`) — so they have the same shape as the bug.
- But `ScrubValue` handles **all four arrows plus Home/End** and calls `event.preventDefault()`
  on every one of them (`ScrubValue.tsx:133-147`). There is no unowned axis to leak, which is
  exactly what made the dock handles vulnerable — they owned one axis and leaked the other.
- `Slider` wraps Radix `SliderPrimitive`. My first pass relied on Radix's *documentation*; Lane G
  then read the **shipped handler** (`index.mjs:319-330`) and confirmed `preventDefault()` on
  `Home`, `End`, and `PAGE_KEYS.concat(ARROW_KEYS)`. Documentation describes intent; the shipped
  file is what runs. That closes the uncertainty I had flagged here.

**Strength of this claim, stated explicitly.** This is an argument from shipped implementations plus
an enumeration of consumers — Lane G enumerated all **8** non-test `window` keydown registrations
and found exactly one arrow consumer on the editor route. It is *not* a live measurement, unlike
the separator table in item 10. It is decisive for the arrow/nudge collision and claims nothing
about non-arrow keys reaching `useGlobalKeymap`, which by Lane A's finding cannot be probed
synthetically anyway.

**It expires if** either slider drops a key from its handler — that would satisfy the "owns some
keys but not others" clause and put it back in the affected population.

**The sharpened predicate** (why this matters beyond these two files): the gap requires all three
of — *focusable*, *role not on the boundary list*, and *owns some keys but not others*. A loose
version of this rule would send someone adding the attribute to dialogs, menus, listboxes and
comboboxes that `isEditableTarget` already covers by role (`keymap.ts:427-428, 475`). That is why
`role="separator"` and bare `div[tabindex]` were the entire gap.

Handing off an unmeasured candidate instead of asserting it is what made this cheap to resolve, and
labelling a construction argument as one rather than quietly upgrading it to a measurement is the
habit worth keeping.

---

## P2 — Consistency and duplication

### 11. Two near-duplicate `ReviewedProcedureWorkspace` versions
`ReviewedProcedureWorkspace.tsx` (2,688 lines) and `ReviewedProcedureWorkspaceV3.tsx` (2,309)
coexist. Decide which is authoritative and retire the other, or document why both must live.

### 12. ~24 user-visible status sentences hardcoded in `AgentRunWorkspace.tsx`
Not in any copy table, so no copy owner can reach them. After Lane F rewrote 132 strings around
them they are now the worst-written copy on the surface. Each needs a `STATUS_COPY` key; the codes
are load-bearing for the timeline table and its parity tests, so this is careful work, not a
find-and-replace.

### 13. Four unharmonized control idioms in the agent pre-run header
"Explore Local Planner", "Agent Operation Policy", the on-device status dot, and the
"Gemini Run | Reviewed Procedure" tab pair — four different control languages stacked in one
column. The last unfinished corner of IMP30.

### 14. Two motion curves on adjacent elements
The IMP30 contract specified `150ms ease-out`; the house curve everywhere else in `src/ui` is
`ease-pro` (`cubic-bezier(0.2, 0, 0, 1)`). Lanes followed the contract literally, so the agent
surface now mixes both. My error in the contract. Pick `ease-pro` and sweep.

### 15. `AgentConversationThread` duplicates `AgentSaysLiveStream` styling
A byte-identical "Agent says" block. Lane C improved only the one it owned, so the
live → finalized transition now shifts typography mid-run.

### 16. Duplicate `usePrefersReducedMotion`
`AgentRunBudgetHud` carries a verbatim copy of `src/ui/hooks/usePrefersReducedMotion.ts`. Lane C
left it deliberately — importing the shared one risked moving bytes onto a shared chunk while
precache had ~2 kB of headroom. Fix the headroom first, then dedupe.

---

## P3 — Accessibility (from `docs/agents/agent-ux-a11y-audit.md`)

17. **Live-region flood** — `AutomationJobsDialog` announces every completed target, per job card,
    in parallel. A screen-reader user gets an unusable stream.
18. **Silent arrivals** — plan consent, milestone review and the repair offer arrive with no
    announcement; narration covers proposals only.
19. **`budgetPressure` never passed** to the one narration channel, while the HUD runs a competing
    one.
20. **Replay filmstrip** — 24×12px targets 2px apart (fails WCAG 2.5.8), and "this step changed the
    image" is carried by yellow alone.
21. **Consent revocation is 36px**; five authority-bearing buttons are 40px. The floor is 44.
22. **Errors and preflight verdicts rendered beside their control**, not programmatically
    associated with it.

---

## Constraints on all of the above

- **Install-precache is at 1078.16 of 1080 kB — 1.84 kB of headroom.** Several items above add
  bytes. A `bundle-auditor` pass comes *first*, or the gate breaks on the first fix.
- **The suite is only fully green serially.** Item 9 blocks trustworthy parallel verification.
- No behaviour changes, no authority-gate changes, no ADR-governed semantics touched without an ADR.
- Every fix that removes a visible signal must replace it with a better one — several items above
  exist because a state was signalled by colour alone and the colour never rendered.
