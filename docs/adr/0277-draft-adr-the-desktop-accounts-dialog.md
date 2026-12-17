# ADR 0277 — Draft ADR: the desktop Accounts dialog

Status: draft. Builds on `draft-desk-oneapp-contract.md` and `draft-desk-accounts-shell.md`. Keeps ADR 0046 (Ask's
provider control, arming and consent) and ADR 0265 (provider keys live in the shell) as they are.

## Decision

1. **One lazy dialog, desktop only.** `DesktopAccountsDialog` loads with a dynamic import from Preferences
   ("Accounts…") and from the engine panel ("Set up accounts…"), and renders only when the shell reports `keys` or
   `accounts`. The web build never loads it, and no menu, command palette or agent catalogue entry changes.
2. **API keys are write-only.** A saved key shows "Saved · ends in abcd" (`keys.describe`) with Test and Forget; an
   empty one shows a password field and Save, through `providerKeyStore` (`setProviderKey`, `forgetProviderKey`,
   `readStoredProviderListing`). There is no edit: Forget, then Save. The field holds only what the person types and
   empties on every Save, whatever the outcome; no reply carries a key. "Forget" stays the verb (ADR 0265).
3. **Spending stays off unless the person turns it on.** The switch "The image engine may use this key (it can then
   spend on image generation)" shows the shell's `keyUse` value (default off in the shell) and writes it only on a
   person's click. With the engine running, the row says "Restart the engine to use it."
4. **One file acts for the person.** `desktopAccountsActions.ts` is the only renderer caller of `keys.test`,
   `accounts.signIn`, `engine.configure` and `engine.startSandbox`. Each takes the person's own event and refuses a
   missing one, another event type, or one a script made (`isTrusted` false); `engine.configure` also takes a
   select's or switch's `change`. A source-pin test (`git grep` over `src/`, tests excluded) keeps the calls in that
   file and out of `src/lib/automation/**`. This is stricter than `desktopEngineStart.ts`, which checks the type only.
5. **AI command-line tools** (Claude Code, Codex, Gemini CLI, Antigravity) show "Installed · v… · Signed in",
   "Not signed in" with Sign in… (opens the tool's own login in Terminal), "Can't tell" with Check again, or "Not
   installed" with one plain-text line on where to get it (no link, nothing the app runs). Rows follow
   `accounts.changed` and check again when the window regains focus.
6. **Image engine block** (when `engine.setup` answers): the "Ask plans with" choice (a key choice says "costs per
   request"), the sandbox line from ADR 0270's list (ready / stopped with Start sandbox / image missing / not
   installed), and the Mac GPU models line.
7. **Engine panel copy.** `not-configured` now says "This app's image engine is missing. Reinstall GIMPshop." The
   desktop.json help stays only for a development build (`engine.setup` runtime `repo`). A start that failed with no
   planner chosen, and a sandbox that is not ready, show their line and Set up accounts….

## Not changed

Ask's provider control and its arming and consent; `providerKeyStore.ts`; menus and the command palette; the web
build's boot chunk.
