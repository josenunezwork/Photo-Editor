# Draft ADR: the person's own AI command-line tools as an Ask planner/critic source on the desktop

Status: draft (lane desk-localai, 2026-12-11). Builds on ADR 0263 (the `ai` bridge section) and ADR 0046 (consent
for a BYO-key browser provider). Keeps ADR 0255's Kept rule 3 and its error rule.

## Context

The installed AI CLIs (codex, claude, agy) and local models already serve the image engine as planner and critic,
but only inside the engine process. In the app, the planner/critic turn reaches only BYO-key HTTP providers, so a
desktop person without the engine running, or without a pasted key, cannot use the CLIs they already signed in to.

## Decision

1. **Catalogue** (`desktop/src/aiCliCatalog.ts`). The shell looks for codex, claude and agy, and the local runner
   ollama, at fixed locations only (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, `~/.npm-global/bin`, plus
   the Ollama app bundle), never on the inherited PATH. A candidate must be a regular file, executable, and not
   group- or world-writable. Each is probed once with `--version` (ollama with `list`), an argument array, no shell,
   a 5 s timeout. Nothing in a CLI's config or credential folders is opened.
2. **Run** (`desktop/src/sections/ai.ts`). `ai.run` starts only a runner the catalogue found, by id; paths never
   cross IPC. `spawn(path, args, { shell: false, detached: true })` with a fixed argument array per runner; the
   prompt goes on stdin, never argv. The environment is an allowlist (HOME, USER, LOGNAME, LANG, LC_ALL, TMPDIR,
   SSL_CERT_FILE, NODE_EXTRA_CA_CERTS) plus a fixed PATH: no provider key variable is inherited, so each CLI uses
   its own login. Images are 0600 files in a private `mkdtemp` folder that is the run's working directory and is
   removed on every outcome. The timeout and `ai.cancel` send SIGTERM to the run's own process group, SIGKILL after
   2 s; nothing else is signalled. stdout is capped at 4 MB (`too-large`), stderr is dropped, every failure is a
   contract code. At most two runs at once.
3. **Renderer turn** (`src/lib/automation/provider/desktopCliProviderTurn.ts`). A creative planning/critique port
   that calls `host.ai.run`, parsing the reply with the same parsers as the browser path. Sources are listed only
   where `host.ai` exists (none on the web).
4. **Consent and ceiling.** A CLI is a different recipient from the browser providers, so it never borrows their
   grant: it has its own `desktop-cli-provider-grant-v1`, bound to one run, one document and one source id, with
   ADR 0046's semantics. It is minted only during a live user activation (the person's click on the arming card),
   buys at most `maxTurns` (1-32) outbound turns, and spends one turn before dispatch that is never handed back.
   That allowance is the ceiling, as on the HTTP path, which also books planner turns as a turn allowance and not
   as money. A CLI reports no price for a turn, so each turn books the whole unit (the upper bound), never zero.
   CLI sources are `own-account` (they may bill the person's subscription); local models are `free`. A grant
   armed for a free source never admits a paid one.
5. **Kept rule 3.** Only a person's Ask turn reaches `ai.run`: the turn module is the only renderer caller (pinned
   by a test over `src/`), and its grant needs a user activation, which no MCP tool, agent step or timer has.

## What leaves the device

The request text (goal, allowed templates, clauses; no document, session or file identifiers) and the preview
images, sent by the chosen CLI to its own provider (OpenAI for codex, Anthropic for claude, Google for agy) under
the person's own sign-in. A local model sends nothing off the Mac. Nothing is sent by default: this change wires no
source into the selector, so nothing is selectable until a follow-up adds the source behind its own consent card.

## Consequences

- Defaults changed: none.
- Live behaviour of each CLI's flags (agy reading the prompt from stdin in `-p` mode in particular) is unproven here:
  tests use stub CLIs only. A live check per CLI is pending.
- If the money ledger later prices text planner turns, CLI turns must book the upper-bound quote there too.
