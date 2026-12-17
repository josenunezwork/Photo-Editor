# ADR 0272 — Draft ADR: bridge channels for accounts, key hint and test, and engine setup

Status: draft. Amends the wave 3 bridge ADR (0263) and the platform seam ADR (0255) by adding closed, typed channels.

## What may now happen

- **Account state probes** (`accounts.list`, `accounts.refresh`, event `accounts.changed`): the shell reports, for each of four known CLIs, whether it is installed, its version string and whether it is signed in (`yes`, `no`, `unknown`).
- **Opening a CLI's own login** (`accounts.signIn`): the shell opens that CLI's login flow in Terminal. The person completes it there.
- **A $0 key test** (`keys.test`): the shell checks a stored provider key against a free endpoint and answers one of five closed results. `keys.describe` answers the last four characters of each stored key so the person can tell keys apart.
- **Engine setup** (`engine.setup`, `engine.configure`, `engine.startSandbox`): the shell reports runtime, sandbox, planner choices and native-model state, and applies a planner choice and a per-provider switch that lets a stored key reach the engine.

## What still may not

- No CLI credential is read or sent. `accounts.*` carries state only; replies refuse any extra key, so no token, path or key field can be added silently.
- No key appears in any reply other than `keys.get`. `keys.describe` is four characters of `[A-Za-z0-9_-]`; `keys.test` and `engine.*` replies carry no `value` or `key` field.
- No channel is reachable without the person's click: `accounts.signIn`, `keys.test`, `engine.configure` and `engine.startSandbox` answer a click only, and no automation, agent or MCP tool may call them. The renderer-side pin for this is in desk-accounts-ui.
- Keys reach the engine only for a provider whose switch the person turned on. The switch defaults to off.

## Contract notes

- `DESKTOP_BRIDGE_VERSION` stays 1; wave 3 added sections without a bump. A shell without a section answers `unavailable` on its channels and does not list it in `capabilities`; the host then exposes `accounts: null`.
- `DESKTOP_KEY_PROVIDERS` and the error codes are unchanged. `accounts.signIn` uses `not-found` and `unavailable`.
- `planner.chosen: null` means needs-account.
