# Agent playbooks

These maintained, tool-neutral playbooks explain repository-specific checks that recur in
implementation and review work. Read the relevant playbook before changing its boundary; source
and ADRs remain the contract.

See [AGENTS.md § Agent playbooks](../../AGENTS.md#agent-playbooks-shared-method-written-once) for how they fit into lane work.

| File | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [agent-cli-batch-proof.md](agent-cli-batch-proof.md) | Measured Codex and Antigravity headless batch commands, timings, hashes and limits | Batch automation operators and kit maintainers | When reproducing the shared local image job or assessing CLI support |
| [agent-run-live-gemini-evaluation.md](agent-run-live-gemini-evaluation.md) | Procedure for producing current, optional billed Gemini evidence through the local Agent Run path | Operators and evaluators collecting live-provider evidence | Only when current billed Gemini evidence is required, after reading the E2E discipline playbook |
| [agent-ux-a11y-audit.md](agent-ux-a11y-audit.md) | Accessibility audit of the automation UI with mechanism-based remediation guidance | Automation UI contributors and accessibility reviewers | When auditing or repairing automation UI accessibility |
| [automation-contracts.md](automation-contracts.md) | Change recipes and a review checklist for automation commands, manifests, authority, and generated artifacts | Automation implementers and safety reviewers | Before changing or reviewing `src/lib/automation`, editor commands, or generated automation contracts |
| [boundaries.md](boundaries.md) | Stack, engine, automation, upload and bundle boundaries in full, with reasons | Any contributor about to cross one | Before changing the stack, the rendering pipeline, the command surface, what leaves the device, or the entry chunk |
| [bundle-audit.md](bundle-audit.md) | Production-bundle measurement, source attribution, budget, and shape-guard method | Contributors and maintainers investigating bundle size | Before measuring, attributing, or repricing production bundle bytes |
| [compat-corpus.md](compat-corpus.md) | File-format compatibility corpus and the open/export bench over the real project import path | Contributors changing import, decode, or export | Before changing which files a project imports or how they decode, and when reading the compatibility score |
| [conventions.md](conventions.md) | Code, test-naming, comment and lint conventions, and session hygiene in full | Every contributor | When the short rules in AGENTS.md leave a question open |
| [e2e-discipline.md](e2e-discipline.md) | Manual browser verification and suite retirement | Contributors checking user-visible changes | Before verifying an interaction or layout |
| [general-image-runtime-tools.md](general-image-runtime-tools.md) | Operating guidance for the optional image runtime and its qualified local tools | Image-task operators and evaluators | When choosing or qualifying native, segmentation, Python and image-service operations |
| [general-image-tool-discovery.md](general-image-tool-discovery.md) | Request-bound discovery, prerequisites and composition limits for image tools | Automation implementers and reviewers | Before changing planner tool descriptions or interpreting advertised capabilities |
| [moving-files.md](moving-files.md) | Checklist and source-pin inventory method for moving or renaming source safely | Contributors and reviewers planning structural moves | Before moving or renaming any source file |
| [notification-lifetimes-audit.md](notification-lifetimes-audit.md) | Every notice call site classified by what it is about and how it ends | Contributors adding or changing an editor notice | Before publishing a new notification or changing how one is withdrawn |
| [gpu-op-recipe.md](gpu-op-recipe.md) | End-to-end recipe for adding a non-destructive GPU adjustment or filter operation | Engine and operation implementers | Before adding or materially changing a GPU operation |
| [speed-benchmark.md](speed-benchmark.md) | `npm run bench:speed`: seven wall-clock steps from cold start to CLI batch, their start and end events, the baseline and its noise floor | Contributors and reviewers of speed work | Before claiming or reviewing a speed change |
| [ui-census.md](ui-census.md) | Historical entry for the retired UI census | Readers of earlier verification records | For post-retirement recovery context |
| [spec-authoring.md](spec-authoring.md) | Method for writing, falsifying, and closing committed `.codex/` handoff specs | Planning agents, implementing agents, and reviewers | When authoring or consuming a lane or milestone spec |
| [verify-baseline.md](verify-baseline.md) | Baseline reproduction, three-way attribution, and flake-diagnosis method | Any contributor or reviewer triaging a failure | Before blaming a change for a regression or declaring a failure flaky |
