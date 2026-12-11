# ADR 0265 — Draft ADR: provider keys on desktop live in the shell, encrypted with the system Keychain

Status: draft (security-boundary, credentials, stored data). Builds on ADR 0046 (BYO keys) and ADR 0263 (the
`keys` bridge section).

## Context

On the web, a BYO provider key is a row in the page's IndexedDB (`gimpshop-library` / `providerKeys`). On the desktop
app the same row sits in the profile folder in the clear: copying that folder copies the key. macOS has a place for
secrets that is encrypted at rest under the login keychain.

## Decision

- **Where keys live on desktop.** The shell's `keys` section (`desktop/src/sections/keys.ts`) encrypts each key with
  Electron `safeStorage`, whose encryption key is the "<app> Safe Storage" item in the macOS login Keychain, and
  writes only the ciphertext to `<userData>/provider-keys.json` (mode 0600, temp file + fsync + rename). A file that
  does not parse fails closed (no keys) and is moved aside, never deleted. An entry for a provider this build does not
  know (written by a newer build) is ignored on read and written back unchanged, so the format stays additive.
- **No plaintext fallback.** `safeStorage.isEncryptionAvailable()` false answers `unavailable` for `set`, `get` and
  `list`. A `set` whose ciphertext does not decrypt back to the same value is refused.
- **Identity change.** A ciphertext that no longer decrypts (an ad-hoc rebuild, a removed Keychain item, a refused
  Keychain prompt) answers `unavailable` on `get` and is left out of `list`; the person enters the key again and
  `set` overwrites it. Main never crashes on it.
- **Direct Keychain items were not chosen.** `/usr/bin/security add-generic-password` takes the secret in argv
  (`-w <secret>`, visible to `ps`) or from an interactive tty prompt; the native API needs a native module (a new
  dependency). `safeStorage` needs neither.
- **The renderer.** `providerKeyStore.ts` routes `set/get/forget/list/clear` to `getPlatformHost().keys` when it
  exists. On desktop a key is never written to IndexedDB, even when the shell answers `unavailable`. A key reaches
  the renderer only in a `keys.get` reply to the app window's main frame; the router refuses subframes and the
  capability `srcdoc` iframe. Callers are unchanged: the settings controls (`set`, `forget`), the account erase
  (`clear`) and the existing provider turn's read (`get`).
- **The move.** The first store call of each desktop page load first moves any key still in the page's IndexedDB:
  `keys.set`, read back with `keys.get` and compare in memory, then delete the IndexedDB row. Any failure keeps the
  row and the next load retries; a crash between the set and the delete leaves two equal copies and the next load
  finishes. A different key already in the shell (saved on desktop after a failed move) is never overwritten.
  While a row is unmoved it is still read from IndexedDB, so a failed move never takes a working key away. Forget
  and a new save on desktop delete the page copy too, so a later move cannot bring an old key back. Values are never
  logged, compared in test output or put in an error.
- **The web keeps IndexedDB.** With no `keys` section the store is the IndexedDB code, unchanged.

## Consequences

- Nothing new leaves the device; the provider still receives the key only on a person's provider turn.
- An ad-hoc-signed rebuild can change the app's code identity; the Keychain then asks (or refuses) before releasing
  the safe-storage key, and keys saved by the previous build may answer `unavailable` until re-entered.
- Measured on a packaged ad-hoc build (synthetic key): a rebuild with changed content changes the CDHash, and the
  next safe-storage access holds main on the Keychain's "allow access" dialog (the app froze until stopped). So a
  `--smoke` run switches to Chromium's mock keychain (`use-mock-keychain`): unattended smokes never touch the login
  Keychain, and the keys smoke checks the section's round trip, file mode and decrypt-failure answer, not the real
  Keychain.
- Follow-up: start the move at desktop boot instead of on the first key call.
