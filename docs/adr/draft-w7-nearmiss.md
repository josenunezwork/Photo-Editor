# ADR draft (w7-nearmiss): a near-miss paid removal may get one focused second regional call

Status: draft, proposed by lane w7-nearmiss under the owner's 2026-12-07 approval of paid spend this week. The
integrator numbers it. It amends the one-regional-call-per-removal-layer rule (the flow's `spentRemovalLayers`
guard, "This removal already used its regional image call.") for one narrow case. Nothing changes until the flow
wiring below lands.

## Context

A paid regional removal is reviewed once and the flow stops (`layerProgramFlow.ts`, `if (candidateWasPaid) return`).
When the paid result is clean except for one small leftover, the task ends PARTIAL. Live check 15 (watch photo): the
cable was removed cleanly but a soft lighter blur stayed where the USB-C plug was, about 1.5% of the frame. The w6-watch
runs showed the same plug blur on 2 of 6 paid results, and it was in the raw provider reply, not in our compositing.

Two steps can rescue that result. The first costs $0: a local fill of the leftover, with the paid composite as the base
and the original photo as the protect map. When that fails, the second is one more paid regional call on just the
leftover. That spends money at a new point, so it needs this record.

## Decision

- After a reviewed paid candidate, the flow may refine a near-miss leftover. A **near-miss** means every major review
  finding on the paid layer is a localized surface, seam or leftover finding with a box (`edit-effect`, `surface` or
  `seam`, severity major, actionable). A minor finding alone is not enough; a protected-detail, composition, intent or
  critical finding rules it out. The finding boxes, grown by 8 px and intersected with the first call's admitted write
  zone, must cover at most **20% of that zone** and at most **3% of the frame**, and at least 64 px
  (`locateNearMissResidual`, `src/lib/automation/generalImage/sources/nearMissRefinement.ts`).
- First the $0 local refinement on that residual. Only if it does not clear the residual may the flow make **one**
  focused second regional call (`planNearMissSecondPaidCall`):
  - The setting `nearMissSecondPaid` takes `'auto'` (the default) or `'off'`. `'auto'` only ever acts on a residual
    under the bounds above. There is no "always".
  - At most one such call per removal layer per task, and only after a first paid candidate that passed its hard
    checks.
  - The call is refused when the task's own image-call capacity says no (`hasImageServiceCapacity`). The per-task
    spend ceiling, the per-call reservation (`maxCostMicros`), consent defaults and the ledger are unchanged: the second
    call reserves exactly like the first and is refused when it cannot.
- The second call goes through the same paid path as the first (`registerPaidRemovalZone` → `generativeSourcePlugin` →
  the program task → the worker's Gemini service). It sends the original photo cropped around the residual, with the
  same brief rules (`regionalRepairDetail` / `paidRemovalBrief`), and its mask and soft-zone core are the residual only.
  There is no halo or relight growth: the first call already relit the zone. The worker's pixel lock admits only the
  residual.
- Choosing: `composeNearMissResult` replaces only the residual in the paid composite, so every other pixel stays
  byte-identical. `chooseNearMissResult` keeps the refinement only when (1) no pixel outside the residual changed, (2)
  the removal witness on the layer matte names no defect kind the paid composite did not have, and (3) the residual's
  departure from its surrounding ring drops by at least 25% and at least 1 level. Otherwise the reviewed paid composite
  stands as it is today.

## Cost

Worst case is one more regional call (about $0.04 at today's price) on a removal whose paid result had a localized
major finding. Only near-miss PARTIALs qualify; clean paid results and large misses never do. The task's spend ceiling
still bounds the total.

## Not decided here

- Adaptive N=2 (two parallel paid draws on high-risk zones, Neon Big Bet 3B(i)) is not adopted. It needs the
  calibrated selector (Big Bet 2) first.
- Whether to send the paid composite rather than the original as the second call's source. The worker service is bound
  to the task photo (`regionalRepairRefusal`: "The layer depends on an earlier pixel edit."), so the residual crop of
  the original is sent instead.

## Wiring (lane g-nearmiss, 2026-12-08)

The flow wiring landed in `layerProgramFlow.ts` (`startNearMissPaid`). Three choices differ from the plan above:

- **Crop.** The second call keeps the first call's crop; only the mask and soft-zone core shrink to the residual. The
  call is an `over` layer on the paid layer's own grounded matte, and the runner admits a paid layer only when its
  matte lies inside the registered zone's roi. Same context for the provider, same reservation as the first call.
- **Order.** The $0 local touch-up (`postPaidRefinementFinding`) still goes first when it applies. The paid call runs
  when no touch-up applies, or after the touch-up was rolled back. A touch-up that was accepted ends the turn.
- **Judging.** The pass runs as the post-paid touch-up pass: the same containment checks (inside the defect box and
  the paid zone, no flatter fill), then the critic comparison, then `chooseNearMissResult` on the removal witness.
  Any other exit delivers the reviewed paid draft. Accepting it also accepts the source into the paid-patch cache.
- **Consent.** The host admits the call through `maySendAnotherPaidCall`, which asks the spend ledger for a free
  call slot in the turn. A Start turn now declares one regional near-miss slot (`declaredExtraPaidSlots`,
  `nearMissRefine`). The paid control shows it before the person agrees ("up to 2 tries", and the sum of the holds).
  With `nearMissSecondPaid: 'off'` (task option) no slot is declared and the flow never sends the call. Any paid call
  that fits the hold may use a declared slot, so the existing second-draft route (`sendSecondPaidDraft`) can also use
  it in a turn where it was eligible.

- **Found by the $0 real-flow replay** (`layerProgramFlow.nearMissReplay.test.ts`, synthetic, plus a saved live
  watch response through `NEAR_MISS_REPLAY_DIR`). Each was proven by break-and-restore.
  1. The fence is the registered paid zone, not the first patch's written alpha. Where the provider returned the
     photo's own pixels (the leftover), the first patch wrote nothing, so a written-alpha fence refused every fix.
  2. The "flatter fill" check is skipped for this pass. Replacing a leftover object with surface always reads
     flatter; texture is judged by the witness ring instead.
  3. The witness tone term is the larger of the median step and the mean absolute departure from the ring's median.
     The finding boxes are grown by 8 px, so a leftover often covers under half of the residual, and the median
     alone missed it ("no-measurable-gain").

Default: `'auto'`. The owner's dated words: "refine near-miss results" (2026-11-20) and "one image gen per turn isn't
needed" (2026-12-08).
