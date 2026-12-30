# ADR 2193 — Draft ADR: on macOS every Claude that Anthropic signed is approved

Status: accepted. Decided by the owner on 2026-12-29 ("Yes, signed ones").

## Context
The engine started one reviewed build of the Claude CLI, by size and checksum. Claude updates itself, so each update
switched Ask off until the pin was reviewed or the engine was started again.

## Decision
- On macOS the approval is Anthropic's signature. `/usr/bin/codesign --verify --strict` checks the file behind the link
  against Apple's root, the identifier `com.anthropic.claude-code` and Anthropic's team `Q6L2SF6YDW`. Any other outcome refuses.
- Only after that the file is run once with `--version`; below 2.1.340, or with no readable version, it is refused.
- A changed file is checked again before the next request, in the same turn.
- An answer in an unknown form from a version newer than the last one tried ends the request with that reason. It is never
  repaired, because a repair is a second question.

## What may now happen
A Claude nobody here reviewed may receive a request the person sent, if Anthropic signed it.

## What still may not
- Start a file that is not the checked one: its identity is compared again right before each start.
- Get tools, other arguments, provider keys in the environment, or more output or time than before.
- Pass by signature on other systems, or replace a build approved by checksum at launch. There the checksum alone decides.
- With `installed` (the desktop app), a copy without a signature, such as one from npm, stays approved only as the exact
  bytes found at launch, as before.
- Codex and Antigravity keep their own checks.
