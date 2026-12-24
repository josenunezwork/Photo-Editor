# ADR 2082 — Draft ADR: One screen says what drives the Mac app

- Status: proposed
- Date: 2026-12-23
- Changes the layout and the key switch of ADR 0277 (the desktop Accounts dialog); its key-handling rules stay.

## Context

The Accounts dialog listed settings: a planner menu, a "let the image engine use this key" switch per key, and a note
telling the person to restart the engine. Nothing said what makes pictures. That followed from which switches were on, and
with both on the engine tried one provider and then the other. A switch belongs to a provider, not to a job, so allowing a
key for planning also allowed it for paid pictures.

## Decision

- The screen is called Power. Two cards, Thinking and Pictures, name what is used now and change it in place. The accounts
  behind them are tiles below.
- `engine-preferences.json` gains an optional `pictures`: `gemini`, `openai` or `none`. It never holds a key. The bridge
  reply carries `pictures: { chosen, choices, saved }`, and the page lists what `choices` says, so a new source is one
  entry in the contract and one in `PICTURE_SOURCES`.
- **Until a choice is saved, nothing changes.** Without `pictures` in the file, the key switches decide as before: the
  settings file and the engine's environment are byte for byte what they were, and nothing writes the field by itself.
- With a saved choice, the settings file names it as `image-provider`, and only the keys that Thinking or Pictures uses
  reach the engine. A saved key that is forgotten, switched off or unreadable means no pictures, never the other key. A
  value this build does not know also means no pictures.
- **One click chooses a key and allows its spending, after one question.** The question says what the key will pay for, and
  focus starts on the answer that spends nothing. The choice and the switch are saved in one write. In the suggested
  setup the same sentence stands beside the button, and that button is the yes. The suggestion never offers a key for
  Thinking.
- **A yes for one job is not a yes for the other.** Paying for Thinking saves what makes pictures now, or Off. Turning a
  provider on for one job clears the other job's old, switched-off choice of it. A key that neither job uses is switched
  off.
- **The engine restarts by itself only when it says nothing is open.** If what it runs with changed, the same click asks the
  engine (`POST /v1/restart-hold`, `restartHold.ts`). It says yes only with no request being served (a Method being written
  is one), no live task (one waiting for an answer is live), no open set, no paid call still settling, and no request in the
  last five minutes, since a batch works on the device between two requests. A yes also makes it refuse new work for 15
  seconds, so nothing can be sent between the answer and the stop. Asking again does not lengthen that, and the next yes
  comes five minutes later at the earliest, so no page can keep an idle engine refusing work. A no, an engine too old for the question, silence, or a
  window that is not connected all mean no restart: the choice is used at the next start and the screen says so.
- **A Method run is open work for as long as it runs.** It may work on the device for longer than five minutes between two
  requests, which the engine cannot see. Every such run already takes the shell's `awake` hold, so the page asks the shell
  (`awake.status`) before it asks the engine. An export takes the same hold and counts too.
- Ask hands the host the restart (`engine.windowRestart`), because the screen may not import Ask. Until Ask has loaded
  nothing restarts.
- **A forgotten key stays with the engine until it restarts, and the screen says so.** The shell reports which providers'
  keys the running engine was started with (`keysInUse`, never a key). Forgetting one offers a restart under the same
  rule; it does not take one.
- Picking the source an older setup already used saves it. If that stops another key, the question before spending says so.
- With a saved choice the settings file also names `credential-source: environment`, so an engine that finds keys of its own
  on this computer still uses only the ones this app hands it.

## Consequences

- An older app reading a newer preferences file ignores `pictures` and goes back to the switches. Those are on only for
  keys the person allowed, but such an app could use a key allowed for Thinking to make pictures.
- Stopping the engine is not a safe way to wait for it: its drain covers paid picture calls that were already sent, and
  everything else, a Method being written included, is aborted. That is why the restart asks first.
- A set that was never stopped or cleared keeps the engine in use, so after one the choice waits for the next start.
- After a choice waits, nothing restarts the engine when the work ends.
- Ask's own "Allow paid images" and the spending limits still apply on top of this choice. While that switch is off, the
  Pictures card says so.
