# Agent playbooks

These maintained, tool-neutral playbooks explain repository-specific checks that recur in
implementation and review work. Read the relevant playbook before changing its boundary; source
and ADRs remain the contract.

[AGENTS.md](../../AGENTS.md) is the whole rule set; these notes are reference, not required reading. Dated audits and
evaluation procedures live in [docs/evidence/](../evidence/).

| File | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [agent-cli-batch-proof.md](agent-cli-batch-proof.md) | Measured Codex and Antigravity headless batch commands, timings, hashes and limits | Batch automation operators and kit maintainers | When reproducing the shared local image job or assessing CLI support |
| [general-image-runtime-tools.md](general-image-runtime-tools.md) | Operating guidance for the optional image runtime and its qualified local tools | Image-task operators and evaluators | When choosing or qualifying native, segmentation, Python and image-service operations |
| [general-image-tool-discovery.md](general-image-tool-discovery.md) | Request-bound discovery, prerequisites and composition limits for image tools | Automation implementers and reviewers | Before changing planner tool descriptions or interpreting advertised capabilities |
| [compat-corpus.md](compat-corpus.md) | File-format compatibility corpus and the open/export bench over the real project import path | Contributors changing import, decode, or export | Before changing which files a project imports or how they decode, and when reading the compatibility score |
| [speed-benchmark.md](speed-benchmark.md) | `npm run bench:speed`: seven wall-clock steps from cold start to CLI batch, their start and end events, the baseline and its noise floor | Contributors and reviewers of speed work | Before claiming or reviewing a speed change |
