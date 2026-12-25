# Documentation

What do you want to do?

## Use the app

| Page | What is in it |
| --- | --- |
| [`manual/`](manual/README.md) | The manual: one page for each kind of work, from the first photo to a finished shop catalog |
| [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md) | "Can it…?", answered yes, in part or no |
| [BATCH_TOOLS.md](BATCH_TOOLS.md) | The command-line tools for many pictures: what you have, what you get, the command |
| [GRAPHICS_PACK.md](GRAPHICS_PACK.md) | One of them in detail: every picture at every size |

Not sure how to get a change made?

- **Say it** and look at the draft before you keep it: [Ask](manual/ask.md).
- **Repeat an edit you made** on other photos: [record it](manual/automations.md).
- **Write the steps yourself** in a file: [recipes](manual/automation-recipes.md).
- **Work through a folder without the editor**: [batch tools](BATCH_TOOLS.md).

## Let a program use it

| Page | What is in it |
| --- | --- |
| [AUTOMATION.md](AUTOMATION.md) | How a script, a coding agent or another app drives the editor, and what it may not do |
| [run-contract.md](run-contract.md) | What the batch tools write about each photo, for a program that reads it |
| [`generated/`](generated/) | The lists of commands and tools for machines. Commands write them; do not edit them by hand |

## Change the code

| Page | What is in it |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the app is built, in fifteen minutes. Read it before your first change |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Which color, button, icon, motion and word to take, and why |
| [`design/`](design/) | Dialogs and controls in more detail |
| [DIRECTORY_LAYOUT.md](DIRECTORY_LAYOUT.md) | Every folder of `src/` with one line about it |
| [GLOSSARY.md](GLOSSARY.md) | What the words in the code mean |
| [`adr/`](adr/README.md) | Decisions and their reasons, one page each |
| [`agents/`](agents/README.md) | How to drive the app, check your work and land a branch |
| [`bench/`](bench/) | Measurements to compare with: speed and file formats |
| [`screenshots/`](screenshots/README.md) | The pictures of the manual, and the command that takes them again |
| [`readme/`](readme/) | The pictures and films of the README; `npm run readme:film` makes them again |

The rules for every change are in [AGENTS.md](../AGENTS.md), and every script is listed in
[scripts/README.md](../scripts/README.md).

## Run a model on your Mac, or work on the image engine

| Page | What is in it |
| --- | --- |
| [SAM_LOCAL_SETUP.md](SAM_LOCAL_SETUP.md) | A stronger model for finding things in a photo |
| [OUTLINE_LOCAL_SETUP.md](OUTLINE_LOCAL_SETUP.md) | A second outline for photos that a batch could not cut out |
| [`engine-loop/`](engine-loop/README.md) | How the image engine is scored, and what earlier attempts taught |

## Put it on a server

| Page | What is in it |
| --- | --- |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Start here: which version to publish, and how |
| [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md) | The version with a sign-in and payments, step by step |
| [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md) | What its database holds, who may read it, and how it is deleted |
| [HOSTED_COSTS.md](HOSTED_COSTS.md) | What it may cost to run. Check the dated prices before you decide |

## What is kept here, and what is in git

These pages describe the app as it is today. Check them against the app and the source when you edit them, and run
`npm run docs:check` afterward. Each new page needs a line in this file (`README.md`).

Finished plans, work orders, reports and their evidence are not kept in the repo. The last commit that has them
all is `b97b12a577` (25 December 2026): `git ls-tree -r --name-only b97b12a577 .codex docs/plan` lists folders of it and
`git show b97b12a577:<path>` shows one file. A decision record or a comment that names a missing page means that commit.

- **[PLAN.md](../PLAN.md)** lists what is still open.
- **[Specifications](../.codex/README.md)** are the few that a comment in today's code names.
- **[Decision records](adr/README.md)** keep their own status. A change of wording does not
  approve a draft or widen what a decision allows.
