# ADR draft — A look is authored by the engine's own planner, Antigravity and Codex included

- Status: Draft (pn2-hydrogen-author lane; the lander numbers it)
- Date: 2026-12-05
- Decided by the lane under the owner's 2026-12-05 direction: Gemini 4 Hydrogen through the Antigravity CLI is the
  engine's main model. That direction, and the owner's authority for the change in what leaves the device by
  default, are recorded in the hydrodefault ADR draft. This ADR applies it to one more route.

## Context

"Set up a look from samples" (`POST /v1/method/author`) existed only when the engine's planner was OpenAI with
an API key. The route was ready for the recipient `openai` and nothing else, the worker built a look author
only for that planner, and the sharing sentence said "with OpenAI". An engine run on its default planner,
agy-cli, could plan and review edits and author a capability, but showed "Setting up your look with the image
engine requires OpenAI".

## Decision

1. **Recipients.** A look may be authored by `openai`, `codex-cli` or `agy-cli`
   (`PROJECT_METHOD_AUTHORING.recipients`). The names shown are the ones capability authoring uses: OpenAI,
   OpenAI via Codex, Google via Antigravity. Gemini API and Claude CLI planners have no look author, and an engine
   on one of them still reports authoring unavailable.
2. **The author follows the planner.** The worker builds the look author from the configured planner provider,
   executable, executable profile and model, exactly as it builds the capability author
   (`createConfiguredMethodAuthor`). No model id is fixed here: an agy planner with no model uses the agy default.
3. **What is sent, and to whom.** Unchanged in content: the 3–5 sample previews the person reviewed, each at
   most 1024 px on its long edge and 2 MiB, the description they typed, and the installed catalogue of helpers and
   checks. Originals, other photos, file names and project data are not sent. The recipient is the engine's
   planner: with agy-cli the previews go to Google through the signed-in Antigravity CLI, with codex-cli to
   OpenAI through the signed-in Codex CLI.
4. **Consent names the recipient.** The engine reports its recipient in the authoring status. The card names
   that recipient in the sharing sentence before the previews are shown and again on confirmation, and the
   confirmed request carries it. The worker refuses a request whose recipient is not its own author's
   (`unavailable`), before the run is claimed and before anything is read or sent. Consent given for one
   recipient is never used for another. Each adapter checks the same thing again before it starts its CLI.
5. **Caps.** The limits are the same for every recipient: at most 4 calls, 20 minutes, the confirmed cap, 3–5
   samples, the preview edge and byte limits, and the 11 MiB request. OpenAI keeps its $0.50 reservation per
   call and its token-count preflight. A signed-in CLI is not metered by the engine: each call holds a nominal
   1,000 micro-dollar reservation, settles at zero, and is recorded in the ledger with its recipient. It still
   counts against the 4 calls. A turn that fails after it was sent stays unsettled and ends the run; it is not
   sent again. One turn may run for 5 minutes at most and never past the run's 20 minutes.
6. **A CLI answer is only an answer.** The Antigravity turn runs in the existing closed ACP runner (empty
   read-only workspace, tool permissions denied). Its transcript is admitted only if the turn ended normally with
   no tool call, permission request or protocol error. The Codex turn forces the ChatGPT sign-in, so an API key in
   the environment is never billed. The authored recipe passes the same validation as before.

## Compatibility

- The OpenAI status keeps its two fields, `{ version, ready }`. A status without a recipient means OpenAI, so
  an older engine reads correctly in a newer editor. An older editor reads a CLI engine's three-field status as
  unavailable and offers the on-device steps.
- OpenAI ledger records keep their shape. Only other authors add `recipient` to a call record.
- A saved "last engine run" pointer without a recipient is read as an OpenAI run.

## Consequences

- With the default engine (agy-cli, Gemini 4 Hydrogen low), "Set up a look" shares sample previews with Google
  through Antigravity once the person reviews and confirms them. Nothing is sent before that confirmation.
- Authoring draws on the Antigravity or Codex subscription allowance. The card says so and shows no price.
- The receipt for an interrupted CLI run no longer shows an OpenAI reservation.

## Not changed

- The authored-recipe validation rules, the browser proof limits, and what a sample preview contains.
- The OpenAI path: transport, price reservation, preflight and copy.
- The command-line authoring tool (`methodAuthoringCli.ts`) still defaults to OpenAI. It accepts another
  recipient only with an injected transport for exactly that recipient.
- The catalogue pipeline's own planner calls.
