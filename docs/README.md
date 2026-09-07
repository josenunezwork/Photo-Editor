# Documentation

This is the routing index for GIMPshop Web's documentation. Start with the table that matches
what you are trying to do; user-facing behavior lives in the task-shaped manual, contributor
contracts live in the architecture and automation references, and historical records stay in
their dated directories.

## Top-level documents

| Document | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [README.md](README.md) | This routing index for the `docs/` tree | Anyone entering the documentation without a known destination | First, when you need to choose the authoritative document for a task |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Contributor map of the model, state, rendering, automation, UI, and file-I/O flows | Contributors and technical reviewers | Before changing a subsystem or tracing how an action becomes rendered pixels |
| [AUTOMATION.md](AUTOMATION.md) | Detailed contract and integration reference for recipes, projects, agents, providers, review gates, and automation authority | Automation implementers, integrators, and safety reviewers | Before changing an automation grammar, transport, execution boundary, or agent-facing contract |
| [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md) | Current-use boundary separating what ships, what is gated, and what is not promised | Users, operators, reviewers, and planners | When deciding whether a workflow is available and what authority it has now |
| [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md) | Implemented hosted-control-plane schema, RLS, lifecycle, and opt-in project-backup boundary | Database, hosted-service, security, and operations contributors | Before changing hosted data, migrations, policies, deletion, backup, or admission behavior |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Entry point for choosing and publishing the static, hosted, or agentic artifact | Maintainers and deployment operators | First, when choosing a deployment track; continue there for static or agentic publishing |
| [GLOSSARY.md](GLOSSARY.md) | Side-by-side definitions and owners for the project's automation vocabulary | Users, contributors, reviewers, and documentation writers | When two automation terms sound similar or a contract name needs an owner |
| [HOSTED_COSTS.md](HOSTED_COSTS.md) | Dated operating-cost model and cost-control assumptions for the optional hosted control plane | Owners, operators, and budget reviewers | During hosted planning and quarterly cost review; re-check linked vendor pricing before relying on figures |
| [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md) | Production runbook for the Cloudflare Pages, Supabase, Stripe, SMTP, and hosted-monitoring stack | Hosted release and operations owners | After choosing the hosted track, from prerequisite setup through launch, monitoring, backup, and rollback |
| [USER_GUIDE.md](USER_GUIDE.md) | Compatibility redirect from the retired monolithic guide to current manual chapters | Readers following an old link or bookmark | Only to find the new chapter for an old section; use `manual/` for current user guidance |

## Directories

| Directory | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [adr/](adr/) | Indexed architecture decision records, including declined-number gaps and decision status | Contributors, reviewers, and owners of affected boundaries | Before changing behavior governed by a decision, especially automation authority or hosted privacy |
| [agents/](agents/) | Shared, tool-neutral playbooks for recurring implementation and verification work | Coding agents, contributors, and reviewers | When a task matches a playbook such as baseline triage, bundle audit, E2E discipline, spec authoring, or automation contracts |
| [benchmarks/](benchmarks/) | Deterministic benchmark definitions, schemas, and supporting benchmark documentation | Benchmark authors, automation evaluators, and reviewers | When running, extending, or interpreting task-success measurement |
| [comments/](comments/) | Point-in-time persona and product-review commentary | Product designers, reviewers, and future auditors | When reconstructing the context behind a review; do not treat it as current product proof |
| [evidence/](evidence/) | Dated evaluation ledgers and pinned evidence manifests | Verifiers, auditors, and maintainers of evaluated automation paths | When checking the provenance and limits of a historical or live-provider claim |
| [generated/](generated/) | Machine-generated automation manifests, tool catalogs, commands, and sample reports | Automation integrators and maintainers | After regenerating automation artifacts or when inspecting the exact generated contract; never hand-edit these files |
| [manual/](manual/) | The current 27-chapter, task-shaped user manual and its start-here route | End users, support, product reviewers, and documentation writers | For how the shipped application behaves and how to complete a user task |
| [plan/](plan/) | Verbatim archives of closed milestone plans and acceptance criteria | Contributors and auditors researching earlier work | Only for historical context; use the root `PLAN.md` for current work |
| [screenshots/](screenshots/) | Canonical documentation images plus their capture and naming contract | Documentation authors and visual verifiers | When adding, refreshing, or citing a product screenshot |

## Which automation document do I read?

- To decide **what ships and what authority it has**, read [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md).
- To understand **automation contracts, grammars, provider boundaries, and execution gates**, read
  [AUTOMATION.md](AUTOMATION.md).
- To trace **module ownership and runtime flow**, read
  [ARCHITECTURE.md § Automation Architecture](ARCHITECTURE.md#automation-architecture).
- To use the **project-first AI Treatment and Local Region Treatment lanes**, read
  [manual/ai-and-automation.md](manual/ai-and-automation.md).
- To **describe a change in plain words and review the draft before keeping it**, read
  [manual/ask.md](manual/ask.md).
- To use the **Ask / Watch / Decide Agent Run workspace**, read
  [manual/agent-run.md](manual/agent-run.md).

The neighboring recipe and reviewed-procedure workflows have their own manual chapters:
[manual/automation-recipes.md](manual/automation-recipes.md) and
[manual/reviewed-procedures.md](manual/reviewed-procedures.md).

## Which hosting document do I read?

- To choose among **static, hosted, and agentic deployment tracks**, or to publish a static or
  agentic build, read [DEPLOYMENT.md](DEPLOYMENT.md).
- To deploy and operate the **hosted production stack**, read
  [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md).
- To understand the hosted **schema, RLS, admission, retention, deletion, and backup boundary**,
  read [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md).
- To estimate and control hosted **vendor costs**, read [HOSTED_COSTS.md](HOSTED_COSTS.md) and
  re-check its dated prices before making a budget decision.
