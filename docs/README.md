# Documentation

Start with the [user manual](manual/README.md) for editor tasks,
[architecture](ARCHITECTURE.md) for implementation, and the [live plan](../PLAN.md)
for current work. The tables below identify each document's purpose and audience.

## Top-level documents

| Document | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [README.md](README.md) | This routing index for the `docs/` tree | Anyone entering the documentation without a known destination | First, when you need to choose the authoritative document for a task |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Contributor map of the model, state, rendering, automation, UI, and file-I/O flows | Contributors and technical reviewers | Before changing a subsystem or tracing how an action becomes rendered pixels |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Design tokens, how to use them, and the product voice for user-facing strings | Anyone writing UI or copy | Before adding a colour, a surface, a shadow, or a sentence a person will read |
| [design/](design/) | Target visual language for dialogs, sheets and form controls, extending the design system | Anyone building or restyling a dialog or control | Before changing a dialog, sheet or shared form control |
| [DIRECTORY_LAYOUT.md](DIRECTORY_LAYOUT.md) | The full documented `src/` tree, checked against the real one | Contributors adding, moving or looking for source | When adding a `src/` directory, or when the short map in AGENTS.md is not enough |
| [AUTOMATION.md](AUTOMATION.md) | Detailed contract and integration reference for recipes, projects, agents, providers, review gates, and automation authority | Automation implementers, integrators, and safety reviewers | Before changing an automation grammar, transport, execution boundary, or agent-facing contract |
| [RETIRE1_IMPORT_MAP.md](RETIRE1_IMPORT_MAP.md) | Agent Run retirement map and shared persistence boundaries | Retirement implementers and integrators | For retirement integration and retained dependencies |
| [DATA_MERGE.md](DATA_MERGE.md) | Local checked CSV graphics production | Designers and operators | When producing literal text variants from a frozen PNG design |
| [CATALOG_CARDS.md](CATALOG_CARDS.md) | Local audited product-photo composition into CSV master cards | Designers and operators | When binding exact product SKUs to white-well retail cards |
| [CAMPAIGN_EDITIONS.md](CAMPAIGN_EDITIONS.md) | Channel-specific product graphics, a buyer line sheet and revision delivery | Designers and catalog operators | When publishing a verified catalog or sending a campaign update |
| [BUYER_LINE_SHEETS.md](BUYER_LINE_SHEETS.md) | Buyer-facing PDF generation from verified campaign promotions | Campaign integrators and print operators | When preparing or checking a multi-product buyer sheet |
| [CAMPAIGN_LAYOUTS.md](CAMPAIGN_LAYOUTS.md) | Channel layout inputs, artboards and rendering constraints | Campaign integrators and designers | When composing square, portrait and banner campaign artwork |
| [CAMPAIGN_CHANGES.md](CAMPAIGN_CHANGES.md) | Changed-only deliveries between two verified campaign releases | Designers and catalog operators | When delivering a revised campaign with withdrawal instructions |
| [CAMPAIGN_REVIEW_CHANGES.md](CAMPAIGN_REVIEW_CHANGES.md) | Private comparison of a prepared campaign with its previous release | Designers and campaign reviewers | Before approving changed graphics, prices and buyer-sheet positions |
| [FEATURE_ANNOTATION.md](FEATURE_ANNOTATION.md) | Offline authoring of photo feature regions, anchors and labels | Product designers | When preparing marked details from a folder and a list of product titles |
| [PRODUCT_FEATURES.md](PRODUCT_FEATURES.md) | Square and landscape product cards with two marked photo details | Designers and catalog operators | When building secondary images for a set of product listings |
| [CAMPAIGN_LOCATIONS.md](CAMPAIGN_LOCATIONS.md) | Store-specific proofs and ZIPs from approved channel graphics | Designers and retail operators | When stores carry different offers or prices from one campaign |
| [RETAIL_TICKETS.md](RETAIL_TICKETS.md) | Printable shelf tickets with literal prices and Code 128 internal SKUs | Retail operators | When reprinting prices or labelling inventory from an approved CSV |
| [RETAIL_REPRINTS.md](RETAIL_REPRINTS.md) | Replacement cards and a separate list of old cards to pull | Store managers and print operators | When a price or assortment changes between two approved editions |
| [run-contract.md](run-contract.md) | The files, verdicts, reason codes and exit codes that every batch tool shares (`run-v1`) | Programs that call the tools, and tool authors | Before reading a run from another program or adding an outcome to a tool |
| [PHOTO_CROPS.md](PHOTO_CROPS.md) | Marked-content crops, exact framing corrections and reusable starting drafts | Designers and operators | When photos need several aspect ratios while preserving subjects or lettering |
| [FEATURE_PROJECTS.md](FEATURE_PROJECTS.md) | Editable native working files for selected approved feature cards | Designers and local operators | When labels, details and markers need further native editing after batch creation |
| [WEB_DELIVERY.md](WEB_DELIVERY.md) | Native-size photo JPEG trials, byte caps, offline review and selected delivery | Designers and operators | When approved photos need smaller web files or lossless artwork needs exact retention |
| [CAMERA_INTAKE.md](CAMERA_INTAKE.md) | Exact JPEG orientation or reviewed native sRGB appearance capture | Photographers and operators | When a camera JPEG needs local preparation before marking, proofing or delivery |
| [STUDIO_ASSETS.md](STUDIO_ASSETS.md) · [CLIENT_SELECTS.md](CLIENT_SELECTS.md) | Transparent asset preparation, logo placement and offline photo selection | Designers, photographers and clients | When preparing a folder of artwork or returning choices on a proof |
| [STUDIO_MARK_VISIBILITY.md](STUDIO_MARK_VISIBILITY.md) | Visibility checks for supplied dark and light logo variants | Designers and studio operators | When choosing a readable supplied mark for each photograph |
| [STUDIO_PIXEL_RULES.md](STUDIO_PIXEL_RULES.md) | Deterministic pixel transforms for local studio batches | Studio workflow implementers and reviewers | When changing trimming, placement or straight-alpha pixel processing |
| [CLIENT_RETOUCH.md](CLIENT_RETOUCH.md) | Offline photo markup and a private worklist with original-image coordinates | Clients and retouchers | When a client needs to show exactly where a photograph needs work |
| [BULK_GRAPHICS.md](BULK_GRAPHICS.md) | Prepare a folder or verified CSV batch for delivery at named sizes | Designers and operators | When preparing a campaign across several sizes |
| [IMAGE_SIZE_PACK.md](IMAGE_SIZE_PACK.md) | Local browser file-to-size preparation, review and selected delivery | Designers and small businesses | When preparing exact named PNG sizes through File or Project Hub |
| [GRAPHICS_PACK.md](GRAPHICS_PACK.md) | Local rendering, verification and proof for exact-size PNG packs | Operators and integrators | When rendering a prepared manifest or checking a delivery |
| [SAM_LOCAL_SETUP.md](SAM_LOCAL_SETUP.md) | Optional local SAM 3.1 installation and reviewed object-selection workflow | Mac users and local worker operators | When connecting native SAM inference to the agentic editor |
| [OUTLINE_LOCAL_SETUP.md](OUTLINE_LOCAL_SETUP.md) | Optional second outline model for command-line batches, and its licence | People who run batches | When a batch holds photos because it could not outline the product |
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
| [agents/](agents/) | Shared, tool-neutral playbooks for recurring implementation and verification work | Coding agents, contributors, and reviewers | Before starting a branch or landing one ([lanes and landing](agents/lanes-and-landing.md)), and when a task touches headless batch proof or the optional image runtime and its tools |
| [bench/](bench/) | Committed numeric receipts of wall-clock benchmarks (`bench/speed/` for `npm run bench:speed`), no images or file names | Contributors claiming a speed change, and reviewers checking it | Before and after a change that claims to make a step a person waits through faster; method in [speed benchmark](agents/speed-benchmark.md) |
| [benchmarks/](benchmarks/) | Deterministic benchmark definitions, schemas, and supporting benchmark documentation | Benchmark authors, automation evaluators, and reviewers | When running, extending, or interpreting task-success measurement |
| [bench/](bench/) | Committed baseline receipts for measurement benches, such as the [file compatibility bench](agents/compat-corpus.md) | Contributors and reviewers comparing a change with main | When a bench asks for its baseline or a change moves a bench score |
| [comments/](comments/) | Point-in-time persona and product-review commentary | Product designers, reviewers, and future auditors | When reconstructing the context behind a review; do not treat it as current product proof |
| [evidence/](evidence/) | Dated evaluation ledgers and pinned evidence manifests | Verifiers, auditors, and maintainers of evaluated automation paths | When checking the provenance and limits of a historical or live-provider claim |
| [generated/](generated/) | Machine-generated automation manifests, tool catalogs, commands, and sample reports | Automation integrators and maintainers | After regenerating automation artifacts or when inspecting the exact generated contract; never hand-edit these files |
| [manual/](manual/) | Current user guidance organized by task | End users, support, product reviewers, and documentation writers | For how the shipped application behaves and how to complete a user task |
| [plan/](plan/) | Edited historical milestone plans, acceptance criteria, and dated outcomes | Contributors and auditors researching earlier work | For historical context; use [the live plan](../PLAN.md) for current work |
| [readme/](readme/) | Front-page product screenshots and the showcase video (`showcase.mp4`, with its GIF teaser) for the root README, captured at 1440 × 900 with the app's built-in samples or generated, unbranded demo photos; `npm run readme:film` re-films the clips and retakes the stills | Documentation authors and release maintainers | When refreshing the root README's images; the manual's images stay in screenshots/ |
| [screenshots/](screenshots/) | Canonical documentation images plus their capture and naming contract | Documentation authors and visual verifiers | When adding, refreshing, or citing a product screenshot |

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

The retired treatment screens and reviewed-run workspace have historical references in
[manual/ai-and-automation.md](manual/ai-and-automation.md) and [manual/agent-run.md](manual/agent-run.md).

## Which hosting document do I read?

- To choose among **static, hosted, and agentic deployment tracks**, or to publish a static or
  agentic build, read [DEPLOYMENT.md](DEPLOYMENT.md).
- To deploy and operate the **hosted production stack**, read
  [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md).
- To understand the hosted **schema, RLS, admission, retention, deletion, and backup boundary**,
  read [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md).
- To estimate and control hosted **vendor costs**, read [HOSTED_COSTS.md](HOSTED_COSTS.md) and
  re-check its dated prices before making a budget decision.

## Current guidance and historical evidence

The manual and contributor references describe intended current behavior. Check
implementation claims against the relevant source, configuration, and tests when
editing them. The [capability matrix](CAPABILITY_MATRIX.md) distinguishes available
workflows from proposals and records their authority boundaries.
The [image engine benchmark loop](engine-loop/) records qualification procedures
and results.

Finished plans, work orders, reports and their evidence are not kept in the repo. The last commit that has them
all is `b97b12a577` (25 December 2026): `git ls-tree -r --name-only b97b12a577 .artifacts` lists a folder of it and
`git show b97b12a577:<path>` shows one file. A decision record or a comment that names a missing page means that commit.

Plans, decision records, specifications, and evaluation reports serve different
purposes:

- **[PLAN.md](../PLAN.md)** lists active work and recent outcomes; its archive index
  links every earlier plan file.
- **[Plan archives](plan/)** preserve milestone headings, requirements, results,
  deviations, and qualification limits. Their wording was edited on 2026-09-12;
  the earlier text remains available in Git at `ecf9920c`.
- **[Specifications](../.codex/README.md)** retain the original assignment and later
  implementation notes. A proposed task or acceptance criterion is not evidence
  that it shipped or passed.
- **[ADRs](adr/README.md)** retain their own decision status. Editorial changes do
  not approve a draft or expand an existing authority boundary.
- **[Evidence](evidence/)** records what was observed at a named revision and date.
  An old passing run does not qualify today's tree, a deployment, or an external
  service. Preserve raw receipts and pinned ledgers.

When rewriting a historical account, keep the original dates and outcomes. Add a
clearly dated correction when later evidence changes the interpretation. Do not
replace old measurements with current ones or silently close deferred work.
Regenerate files under `generated/` through their owning commands; do not hand-edit
them. Run `npm run docs:check` after documentation changes.
