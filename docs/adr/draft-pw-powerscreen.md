# Draft ADR: One screen says what drives the Mac app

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
- **The engine restarts by itself only when nothing can be lost.** The same click restarts it if what it runs with
  changed, this window is connected to it, and no task runs. Otherwise the choice waits for the next start and the screen
  says so. Ask hands the host the restart (`engine.windowRestart`), because only Ask knows whether a task runs. If Ask has
  not loaded, for example after a reload, nobody can say, so nothing restarts.
- Forgetting a key that was in use restarts the engine under the same rule, since the running engine still holds it.

## Consequences

- An older app reading a newer preferences file ignores `pictures` and goes back to the switches. Those are on only for
  keys the person allowed, but such an app could use a key allowed for Thinking to make pictures.
- "A task runs" means a task in Ask's task panel, the signal the Restart button already uses. Work the engine does for a
  project's Method does not count yet; the engine's own drain on stop is what protects it.
- After a choice waits for a task, nothing restarts the engine when the task ends. It is used at the next start.
- Ask's own "Allow paid images" and the spending limits still apply on top of this choice.
