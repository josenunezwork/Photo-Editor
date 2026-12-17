# ADR 0275 — Draft ADR: a recorded automation may ask the person's own model to decide its undecided steps

Status: draft (lane rec-compile, 2026-12-12; decided under the owner's delegation of design choices; the integrator numbers it).
Amends: ADR 0267 (the person's own AI command-line tools as an Ask source), its caller pin.
Builds on: draft ADR rec-automate, decisions 5, 6, 7, 13 and 14.

## Context

A recorded automation repeats a person's edit on other photos. Most steps bind to their place on the next photo
by on-device rules. Some steps have more than one sensible binding ("the product" or "the top third of the
canvas"). Those steps stay `literal` (same place every time) unless the person picks one, or asks a model to pick.
ADR 0267 lets exactly one renderer module call the desktop shell's `ai.run`: the Ask turn. This draft adds a
second caller, the recording compile, so it is a consent-model change (kept rule 3) and writes its ADR here.

## Decision

The recording compile (`src/lib/automation/recorded/recordedModelCompile.ts`) may call `ai.run` under the
existing desktop CLI grant (`desktop-cli-provider-grant-v1`). It does not get a new or borrowed grant.

**What now leaves the device, and only from the compile card's click:**

- A text description of the recorded steps: each step's plain description (for a text step this includes the
  words it adds), its kind, its recorded values as numbers and enum words, and for steps that need a decision the
  numbered candidate bindings and the selection's box and overlap figures.
- A summary of the layer stack: at most 12 layers under opaque handles (`L1..Ln`) with type, visibility, opacity,
  blend mode and box as canvas fractions; the roles found (box, area, confidence); backdrop, person and
  brand-mark-corner facts.
- The person's steering text, if they typed any and have not cleared it, with the rules it already mapped to and
  the numbered rule templates offered for phrases not understood.
- Optionally, only when the person ticks "include one marked-up picture" (off by default): ONE JPEG of the edited
  area, at most 768 px on its long edge (512 px normally) and at most 60 KB, with the person's actions drawn on it.

**To whom:** the person's own command-line tool (under the sign-in they set up in it, billed to their own
account if at all) or the local model they picked (`free`: stays on this Mac). The card names the recipient.

**When:** once per compile, from one click. The grant is minted only during a live user activation, bound to
one run, document and source, and buys at most 2 turns (one answer, one repair after a malformed answer). Each
turn is spent before dispatch and never handed back. A recompile of the same recording, steering text and
picture is answered from the stored result with 0 turns.

**What the model may do:** pick one numbered candidate per undecided step, optionally give a short noun for a
find query (`[a-z][a-z -]{0,30}`, up to 3 words) and a plain description (up to 80 characters), and map an
unmapped steering phrase to one of that phrase's numbered templates with values inside the template's ranges. Any
other key, an out-of-range choice, an unknown step, or a bad noun is refused; after one repair turn every
undecided step stays `literal`. The model never authors parameters, steps, step order, commands or code.

**What still never leaves:** photos at full size, any second image, screen frames or video, file names, paths,
layer names, font names, local ids, History, and anything at replay: replaying an automation on one photo or
on hundreds calls no model and sends nothing.

**What still may not happen:** a compile without the person's click; an MCP, agent or bridge path starting a
compile (the importer pin refuses any `mcp`/`tool` importer and any third importer of the turn module); a
browser BYO-key provider (ADR 0046) receiving the packet. That route is a follow-up with its own grant and ADR.

## Consequences

- `desktopCliProviderTurn.test.ts` pins `ai.run` callers to the Ask turn and `recordedModelCompile.ts`, and the
  turn module's importers to exactly `recordedModelCompile.ts`.
- The default does not change: on-device compile with `literal` fallback stays complete without any model.
