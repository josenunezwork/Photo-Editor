# ADR 0274 — Draft ADR: the desktop shell's accounts section, key hint and $0 key test

Status: draft. Implements the channels added in `draft-desk-oneapp-contract.md`. Amends ADR 0267 ("listing never
runs codex in the person's own codex home") for one offline status probe, and ADR 0265 (provider keys live in the
shell) for two read-only uses of a stored key.

## Decision

1. **`keys.describe`** answers, per stored key that decrypts, its last four characters when they match
   `[A-Za-z0-9_-]{4}`. Any other entry (undecryptable, or an odd tail) is left out. `keys.get` stays the only channel
   that carries a key.
2. **`keys.test`** (a person's click only) sends one request from main (Electron `net.fetch`) to the provider's free
   model listing and answers one of `ok`, `rejected`, `rate-limited`, `unreachable`, `failed`:
   - OpenAI `GET https://api.openai.com/v1/models`, key only in `Authorization: Bearer`.
   - Gemini `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1`, key only in `x-goog-api-key`
     (never in the URL).
   - `redirect: 'error'`, `credentials: 'omit'`, no custom User-Agent, 10 s `AbortSignal` timeout. Only the status is
     read; the body is cancelled. One test per provider per 5 s; a click inside that window sends nothing.
   - Price: both are model-listing calls, which no provider bills (no tokens). Checked 2026-12-12: the OpenAI pricing
     page (openai.com/api/pricing) lists no charge for model listing; the Gemini pricing page
     (ai.google.dev/gemini-api/docs/pricing) could not be fetched from this session, so the Gemini claim rests on
     `models.list` producing no tokens. Follow-up: confirm on that page.
3. **Account state** (`accounts.list`, `accounts.refresh`, `accounts.changed`) comes only from a CLI's own offline
   status subcommand, and only the enum crosses IPC:
   - claude: `claude auth status` (JSON `loggedIn`), only on a claude whose `claude auth --help` is the auth
     command's own help listing `status` and `login`. On an older claude (2.1.37 here) `auth status` is not a command:
     it is taken as a prompt and sent to the model. Such a claude is listed with state `unknown`, and the first
     candidate that has the commands is used instead.
   - codex: `codex login status` (exit 0 yes, exit 1 no, anything else unknown). This runs in the person's own codex
     home, which ADR 0267 kept listing out of; it is allowed here because the command is offline (evidence below) and
     only its exit code is used.
   - gemini, agy: no offline status command (`--help` read only), so `unknown`.
   - Every status probe runs under `sandbox-exec` with `(deny network*)` and `(deny file-read* (subpath <app data>))`,
     from an empty working folder, with the scrubbed environment and a 5 s timeout, so a future CLI version that
     reaches out or reads our data fails closed to `unknown` instead.
4. **Terminal sign-in** (`accounts.signIn {id}`, a person's click only): a fresh 0700 folder holds a 0700
   `signin.command` whose text is exactly `#!/bin/zsh -f`, `export PATH=<scrubbed PATH>`,
   `exec '<catalogued path>' <fixed argv>`. The argv is fixed per enum id (claude `auth login`, codex `login`, agy
   `login`, gemini none: its first interactive start asks to sign in). The path must match `^[A-Za-z0-9/._ -]+$`, else
   `unavailable`. It is opened with `execFile('/usr/bin/open', ['-a', 'Terminal', file])` (no shell, no osascript).
   The folder is removed after 10 minutes or at quit. The app never reads a credential; it re-probes on app focus
   within 15 minutes of the click and emits `accounts.changed` if the state changed.

## No-network evidence (this Mac, 2026-12-12)

Each run with the scrubbed environment and stdin closed, once plain and once under
`sandbox-exec -p '(version 1)(allow default)(deny network*)'`:

| CLI, version | command | exit plain | exit, network denied |
|---|---|---|---|
| claude 2.1.340 | `auth status` | 0 (`loggedIn: true`) | 0 (`loggedIn: true`) |
| claude 2.1.340, empty config dir | `auth status` | 1 (`loggedIn: false`) | 1 (`loggedIn: false`) |
| claude 2.1.37 and 2.1.340 | `auth --help` | 0 | 0 |
| claude 2.1.37 | `auth status` | hung with an open HTTPS socket; killed | hung; killed (never used) |
| codex-cli 0.174.0 | `login status` | 0 | 0 |
| codex-cli 0.174.0, empty `CODEX_HOME` | `login status` | 1 | 1 |
| gemini 0.65.0, agy 1.5.29 | `--help` only | 0 | not run |

The generated profile was also checked: reading a file under the denied folder exits 1, an HTTPS request exits 6,
reading elsewhere succeeds.

## What still may not happen

- No key, header, status text or body in any reply, error or log; no key in a URL.
- No CLI stdout or stderr crosses IPC; no CLI credential file is opened by the app.
- No sign-in without a click; no argv other than the fixed one per id; no shell between the app and the CLI.
