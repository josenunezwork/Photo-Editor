# ADR 2054 — Draft ADR mb-er-service-settings: saving one engine setting keeps the others

Status: draft (lane mb-er-service-settings, 2026-12-23), decided by the engine round's manager under the owner's delegation.

## Context

`npm run engine -- --save-settings` replaced the whole settings file with what one command named. Saving the critic lost
the planner and the sandbox choice. A misspelled option was ignored: the command said "Saved 0 settings", ended with 0
and left an empty file. The file was written in place, so a crash could also leave half of one.

## Decision

- **A save changes only the settings it names.** `--unset NAME` takes one out. There is no way left to replace the whole
  file: a script that relied on that names what it wants gone.
- **A save that cannot be understood changes nothing** and ends with 64: a name the engine cannot save (`--port` too, which
  was silently left out before), a missing value, a provider that does not exist, a setting named twice, or nothing named.
  The message names the option and never repeats a value, because someone may have typed a key there. A settings file that
  cannot be read or is not valid ends with 1 and stays as it is; before, a save wrote over it.
- **A new provider does not inherit the old one's settings.** When the planner or critic a start would use changes, its
  program, model and effort settings go, unless the same command sets them. A critic that follows the planner changes with
  it. The lists are the ones a start already uses when the command line names another provider
  (`PLANNER_OWN_SETTINGS`, `CRITIC_OWN_SETTINGS`). The command prints each setting it removed and its value.
- **A save is stricter than a start in three places**, because its result stays: it also removes a fixed program version
  (a start keeps it and is refused), a critic model whose critic followed the old planner, and settings saved without
  naming a provider, which were for the usual one. `installed` accepts any build, so it stays for another program.
- **Two spellings of one choice replace each other**: `planner-model` and `routine-model`, `image-provider` and
  `image-providers`. The engine refuses to start with both.
- **Saving `image-provider none` keeps the spending ceiling.** Dropping it would bring back the usual, often higher, ceiling
  when images are turned on again. A start now leaves a saved ceiling out while the saved choice is `none`, as it already
  did when `none` was typed. Before, a file with both did not start.
- **The new file replaces the old one whole**, readable by this account only, and the file before it stays as
  `engine.json.previous`. A save that changes nothing writes nothing, so that copy is not lost to a repeat.

## What stays the same

What a start does with the saved settings is unchanged, except for the ceiling beside a saved `none`. Checked on 200,000
random pairs of saved settings and typed flags against the code before this change.

## Known gaps

- Two saves at the same moment: the later one wins. Neither can leave a broken file.
- The desktop app writes its own settings file and does not use this command.
