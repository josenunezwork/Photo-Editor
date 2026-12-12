# ADR 0276 — Draft ADR: what the bundled image engine is set up with (planner, keys, sandbox, native models)

Status: draft (desk-engine-setup). Owner-visible item: D4's default (keys to the engine default off).

## Context

The packaged app starts its own copy of the image engine (ADR 0273 draft). That engine starts with an empty
settings file, so without setup it would plan with agy at a default path, look for Docker only at
`/var/run/docker.sock`, require the sandbox, and have no key. The shell now prepares it before every start
(`desktop/src/engineSetup.ts`), and answers `engine.setup`, `engine.configure` and `engine.startSandbox`.
Repo mode (`desktop.json`, a developer override) is unchanged: it keeps its own settings and key wrapper.

## D4: keys reach the engine only by a per-provider switch, default off

- Each provider (openai, gemini) has a switch, "The image engine may use this key", saved in
  `<userData>/engine-preferences.json` (`{ planner, keyUse }`, 0600, atomic, never a key). Both default off.
- At each bundled start, the key of a provider whose switch is on is read from the shell's key store and put in
  the engine's environment only (`OPENAI_API_KEY`, `GEMINI_API_KEY`). Never in argv, the settings file, the log or
  an IPC reply. The supervisor accepts only those two names from the setup step.
- A change applies at the next engine start; nothing restarts the engine by itself.
- Why off: keys saved for Ask's browser provider must not silently turn on paid engine image generation or paid
  planner turns. Turning a switch on is the person's explicit act. **Whether to default on is the owner's call**;
  this change lands it off.

## D5: the planner is the person's choice, defaulting to an installed CLI

- Choices are the installed CLIs (claude, codex, agy at the catalogue's fixed paths, never PATH) plus `openai` /
  `gemini` when a key is stored. The chosen planner is the saved choice while still available (a key provider
  only while its switch is on), else the first installed CLI in the order claude, codex, agy, else none.
- A key provider is never the default: each planner turn would cost money.
- With no planner, Start does not start the engine (`failed`) and `engine.setup` says `chosen: null`, which the
  UI shows as "Add an account".
- The bundled engine runs a CLI planner with `planner-executable-profile installed`: it trusts the person's own
  installed build (the same trust `ai.run` gives it), not the owner's reviewed pin.
- Settings file written before each bundled start: `planner-provider`, `planner-executable` (CLI only),
  `planner-executable-profile: installed` (CLI only), `sandbox: optional`, `docker-socket` (when one answered),
  `qualified-python-tools: installed` (only when the sandbox is ready). Nothing else.

## D2 (shell half): start what is installed, never create it

- Detection uses docker and colima only from `/opt/homebrew/bin` or `/usr/local/bin`, and Docker Desktop at
  `/Applications/Docker.app`. Sockets are tried in a fixed order (colima `gimpshop-image-agent`, colima
  `default`, Docker Desktop, OrbStack, `/var/run/docker.sock`), 5 s each, scrubbed environment.
- One click starts `colima start --profile gimpshop-image-agent` if that profile exists, else `colima start` if
  the `default` profile exists, else opens Docker Desktop. Nothing runs when a socket already answers.
- It never creates a colima profile (that downloads a VM image), never installs colima or Docker, and never
  builds or pulls the worker image: each downloads hundreds of MB, which is owner-visible.
- At quit, after the engine has drained, colima is stopped only if this app started it.

## D3: native models stay a developer override

IS-Net native, SAM 3.1, LaMa and the embedder are not shipped. The IS-Net tflite alone is 168 MiB (+46% of a
361 MiB app), plus a Python and torch runtime (gigabytes) and the SAM 3.1 checkpoint. A first-use download would
change what the device fetches (owner-visible). `desktop.json` `modelsPython` stays the switch, read only;
`engine.setup` reports `nativeModels: configured` only when it is valid.
