# Documentation

Start with the [user manual](manual/README.md) for editor tasks,
[architecture](ARCHITECTURE.md) for implementation, and [PLAN.md](../PLAN.md)
for what is still open. The tables below identify each document's purpose and audience.

## Top-level documents

| Document | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [README.md](README.md) | This routing index for the `docs/` tree | Anyone entering the documentation without a known destination | First, when you need to choose the authoritative document for a task |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Contributor map of the model, state, rendering, automation, UI, and file-I/O flows | Contributors and technical reviewers | Before changing a subsystem or tracing how an action becomes rendered pixels |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Design tokens, how to use them, and the product voice for user-facing strings | Anyone writing UI or copy | Before adding a colour, a surface, a shadow, or a sentence a person will read |
| [design/](design/) | Target visual language for dialogs, sheets and form controls, extending the design system | Anyone building or restyling a dialog or control | Before changing a dialog, sheet or shared form control |
| [DIRECTORY_LAYOUT.md](DIRECTORY_LAYOUT.md) | The full documented `src/` tree, checked against the real one | Contributors adding, moving or looking for source | When adding a `src/` directory, or when the short map in AGENTS.md is not enough |
| [AUTOMATION.md](AUTOMATION.md) | Detailed contract and integration reference for recipes, projects, agents, providers, review gates, and automation authority | Automation implementers, integrators, and safety reviewers | Before changing an automation grammar, transport, execution boundary, or agent-facing contract |
| [run-contract.md](run-contract.md) | The files, verdicts, reason codes and exit codes that every batch tool shares (`run-v1`) | Programs that call the tools, and tool authors | Before reading a run from another program or adding an outcome to a tool |
| [BATCH_TOOLS.md](BATCH_TOOLS.md) | Every command-line tool for many pictures: what you have, what you get, the command, and one worked example | Anyone with a folder of pictures or a price list | When a job repeats over many photos, sizes, stores or rows |
| [GRAPHICS_PACK.md](GRAPHICS_PACK.md) | The list `graphics:pack` reads, and its limits | People and programs that write that list | When pictures must come out at several exact sizes |
| [SAM_LOCAL_SETUP.md](SAM_LOCAL_SETUP.md) | Optional local SAM 3.1 installation and reviewed object-selection workflow | Mac users and local worker operators | When connecting native SAM inference to the agentic editor |
| [OUTLINE_LOCAL_SETUP.md](OUTLINE_LOCAL_SETUP.md) | Optional second outline model for command-line batches, and its licence | People who run batches | When a batch holds photos because it could not outline the product |
| [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md) | Current-use boundary separating what ships, what is gated, and what is not promised | Users, operators, reviewers, and planners | When deciding whether a workflow is available and what authority it has now |
| [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md) | Implemented hosted-control-plane schema, RLS, lifecycle, and opt-in project-backup boundary | Database, hosted-service, security, and operations contributors | Before changing hosted data, migrations, policies, deletion, backup, or admission behavior |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Entry point for choosing and publishing the static, hosted, or agentic artifact | Maintainers and deployment operators | First, when choosing a deployment track; continue there for static or agentic publishing |
| [GLOSSARY.md](GLOSSARY.md) | Side-by-side definitions and owners for the project's automation vocabulary | Users, contributors, reviewers, and documentation writers | When two automation terms sound similar or a contract name needs an owner |
| [HOSTED_COSTS.md](HOSTED_COSTS.md) | Dated operating-cost model and cost-control assumptions for the optional hosted control plane | Owners, operators, and budget reviewers | During hosted planning and quarterly cost review; re-check linked vendor pricing before relying on figures |
| [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md) | Production runbook for the Cloudflare Pages, Supabase, Stripe, SMTP, and hosted-monitoring stack | Hosted release and operations owners | After choosing the hosted track, from prerequisite setup through launch, monitoring, backup, and rollback |

## Directories

| Directory | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [adr/](adr/) | Indexed architecture decision records, including declined-number gaps and decision status | Contributors, reviewers, and owners of affected boundaries | Before changing behavior governed by a decision, especially automation authority or hosted privacy |
| [agents/](agents/) | Shared, tool-neutral playbooks for recurring implementation and verification work | Coding agents, contributors, and reviewers | Before starting a branch or landing one ([lanes and landing](agents/lanes-and-landing.md)), and when a task touches headless batch proof or the optional image runtime and its tools |
| [bench/](bench/) | Committed numeric receipts of wall-clock benchmarks (`bench/speed/` for `npm run bench:speed`), no images or file names | Contributors claiming a speed change, and reviewers checking it | Before and after a change that claims to make a step a person waits through faster; method in [speed benchmark](agents/speed-benchmark.md) |
| [bench/](bench/) | Committed baseline receipts for measurement benches, such as the [file compatibility bench](agents/compat-corpus.md) | Contributors and reviewers comparing a change with main | When a bench asks for its baseline or a change moves a bench score |
| [engine-loop/](engine-loop/) | How the image engine is scored, the rules of a score, and what earlier attempts taught | People who work on the image engine | Before starting or scoring a change to the engine |
| [generated/](generated/) | Machine-generated automation manifests, tool catalogs, commands, and sample reports | Automation integrators and maintainers | After regenerating automation artifacts or when inspecting the exact generated contract; never hand-edit these files |
| [manual/](manual/) | Current user guidance organized by task | End users, support, product reviewers, and documentation writers | For how the shipped application behaves and how to complete a user task |
| [readme/](readme/) | The root README's pictures: the opening (`intro.svg`, and a still of it for readers who switched moving pictures off), short clips (animated WebP), the clip at the top (`hero.webp`), the long video it leads to (`showcase.mp4`) and the stills, filmed in the real app at 1280 × 800 with made-up, unbranded photos; `npm run readme:film` films, cuts and retakes them | Documentation authors and release maintainers | When refreshing the root README's images; the manual's images stay in screenshots/ |
| [screenshots/](screenshots/) | The manual's pictures and how to take them again; `npm run docs:pictures` takes all of them | Documentation authors and release maintainers | When a picture is out of date, or a page needs a new one |

## Which automation document do I read?

- To decide **what ships and what authority it has**, read [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md).
- To understand **automation contracts, grammars, provider boundaries, and execution gates**, read
  [AUTOMATION.md](AUTOMATION.md).
- To trace **module ownership and runtime flow**, read
  [ARCHITECTURE.md § Automation Architecture](ARCHITECTURE.md#automation-architecture).
- To **describe a change in plain words and review the draft before keeping it**, read
  [manual/ask.md](manual/ask.md).
- To **run a recipe from a project and track it in Jobs**, read
  [manual/automation-recipes.md](manual/automation-recipes.md).

## Which hosting document do I read?

- To choose among **static, hosted, and agentic deployment tracks**, or to publish a static or
  agentic build, read [DEPLOYMENT.md](DEPLOYMENT.md).
- To deploy and operate the **hosted production stack**, read
  [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md).
- To understand the hosted **schema, RLS, admission, retention, deletion, and backup boundary**,
  read [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md).
- To estimate and control hosted **vendor costs**, read [HOSTED_COSTS.md](HOSTED_COSTS.md) and
  re-check its dated prices before making a budget decision.

## What is kept here, and what is in git

The manual and the pages for contributors describe the app as it is today. Check them
against the source and the tests when you edit them. The
[capability matrix](CAPABILITY_MATRIX.md) separates what ships from what is only proposed.

Finished plans, work orders, reports and their evidence are not kept in the repo. The last commit that has them
all is `b97b12a577` (25 December 2026): `git ls-tree -r --name-only b97b12a577 .codex docs/plan` lists folders of it and
`git show b97b12a577:<path>` shows one file. A decision record or a comment that names a missing page means that commit.

- **[PLAN.md](../PLAN.md)** lists what is still open.
- **[Specifications](../.codex/README.md)** are the few that a comment in today's code names.
- **[Decision records](adr/README.md)** keep their own status. A change of wording does not
  approve a draft or widen what a decision allows.

The files under `generated/` are written by their own commands; do not edit them by hand.
Run `npm run docs:check` after changing a page.
