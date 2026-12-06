# ADR draft — Hydrogen is the engine's default planner and critic, and image generation is on by default

- Status: Draft (hydrodefault lane; the lander numbers it)
- Date: 2026-12-05
- Decided by the owner on 2026-12-05: "target Hydrogen being our main model in the engine. We want image gen
  automatically on." The owner authorised the change to what leaves the device by default.

## Context

The engine ran with Hydrogen only because each run passed it. The saved engine settings named agy
`gemini-4-hydrogen-low`, and every lane brief said to pass `--planner-provider agy-cli --planner-model
gemini-4-hydrogen-low`. The code defaults still pointed elsewhere:

- The worker launcher and `npm run engine` defaulted to OpenAI.
- `engine-eval` development runs inherited that default.
- The live A/B runner and the planner matrix led with Codex Sol.
- An agy planner without a model got `gemini-4-neon-low`, with a `gemini-4-neon-medium` expert critic.

Without those flags, runs used a planner the owner had retired.

[ADR 0181](0181-paid-image-generation-default.md) already turned paid image generation on by default for
Ask and `npm run engine`. Two places still started with it off:

- A request handed from a project collection to the engine (develop a method, edit individually, revise a
  version).
- The catalogue removal cascade (`catalogue:fix --class-cascade`), which needed `--paid` and `--spend-cap`.

## Decision

1. **Planner and critic.** When no planner is given or saved, the engine uses `agy-cli`
   (`GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER`). Every route defaults to `gemini-4-hydrogen-low` at low effort:
   routine, repair, critic and expert-critic (`AGY_CLI_DEFAULT_MODEL`, `AGY_CLI_ROUTE_DEFAULTS`). This applies to:
   - the raw worker and `npm run engine`, including the doctor and installed-profile resolution;
   - capability authoring, which follows the planner;
   - `engine-eval` development runs, which now pass `--planner-provider agy-cli` with the installed agy build;
   - the live A/B runner;
   - the first arm of the planner matrix.

   OpenAI, Gemini API, Codex and Claude stay selectable with the same flags and saved settings. A saved
   planner still wins over the default.
2. **What stays pinned.** Registered scoring keeps its pinned planners:
   - the Codex Sol protocol;
   - Protocol 5-neon, now pinned to the literal `gemini-4-neon-low`.

   Their archived baselines and the judge they select were measured with those planners. A Hydrogen
   registered protocol needs freshly registered baselines. Judges, calibration and judge agreement are
   unchanged.
3. **Image generation.**
   - A project-seeded engine request now offers the paired image service by default, as Ask has since ADR
     0181. A saved Off preference still turns it off, and the Send card still names the recipient and the
     allowance before anything is sent.
   - `--class-cascade` now runs its Gemini clean-plate stage by default. Its run cap defaults to the ledger's
     own $3 maximum. `--spend-cap` lowers it, `--no-paid` keeps the run local, and `--paid` is accepted but
     redundant. The paid options are still refused without `--class-cascade`.

## Unchanged

- Per-call quotes and reservations ([ADR 0150](0150-paid-images-reserve-the-cap.md)).
- Task, assignment, session and rolling 24-hour limits.
- The clean-plate spend ledger and its receipts.
- The `cleanPlateSpendCap` validation ($3 hard cap).
- Retry rules, and the first-use preference migration that keeps an old saved Off.
- The raw image worker's image service: it still needs explicit `--image-cost-micros` (and, with a non-OpenAI
  planner, an explicit `--image-provider`). `npm run engine` supplies both, as ADR 0181 describes.
- `scripts/method.ts run --escalate`: escalation to the engine is its own choice and keeps its explicit cap.

## Supersedes

- The planner-default sentences in [ADR 0093](0093-general-image-task-loop.md): "OpenAI remains the planner
  and critic" and "OpenAI remains the default".
- [ADR 0156](0156-every-provider-call-on-the-latest-model.md), for the engine's default provider and its agy
  route defaults.
- [ADR 0181](0181-paid-image-generation-default.md), where it left project-seeded requests off.
- The "batch CLI catalogues run at $0.00 unless the operator opts in" rule in
  `docs/engine-loop/plans/imggen-in-core-flow.md`, for the class cascade.

## Consequences

- A default run needs the agy CLI signed in, and it draws on the "Gemini Models" quota.
- The raw worker checks the reviewed agy build pin unless `--planner-executable-profile installed` is given,
  either in saved settings or by `engine-eval`, which adds it.
- A class-cascade run can now spend up to $3 without any paid flag.
