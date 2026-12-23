# ADR 2034 — Draft ADR: raising a spending limit needs a person's confirmation

Date: 2026-12-22

Status: Draft. Approved by the owner on 2026-12-22.

## Context

The local image engine keeps two spending limits, one for the session and one for the last 24 hours. Each is $5 unless
changed and can be set up to $100. `POST /v1/spend/caps` raised either at once. In the app, one press of Save was enough, so
a slip of the keyboard could allow twenty times the spending.

## Decision

- **A raise takes two requests.** A request that puts either limit above its current value changes nothing. The engine
  answers `409 confirmation-required` with the old amounts, the new amounts and a random 256-bit confirmation. It applies the
  raise only when the same amounts come back with that confirmation.
- **A confirmation is narrow.** It works once, for 120 seconds, for exactly those old and new amounts. One is open at a time.
  A newer request, any applied change to the limits, or an engine restart ends it. Sending it with other amounts uses it up.
  It is kept in memory only and never written down.
- **The ledger decides.** The check is inside `setSpendCaps`, the only code that sets the limits, in the same serialized step
  as the write. A command or route added later cannot raise a limit without it.
- **Lowering a limit applies at once.** A request that raises one limit and lowers the other waits as a whole, and the
  question names both changes.
- **The app asks in plain words**, using the amounts the engine returned: "Raise the daily limit for paid image work from $5
  to $20?" Cancel has the focus, Escape cancels, and cancelling sends nothing.
- **An engine from before this change** would raise at once. The app therefore sends `confirmation: null` with a raise; the old
  engine refuses the unknown key and the app says that the engine needs an update. An older app with a new engine cannot raise
  a limit and reports that the change was not confirmed.
- **Every raise is recorded** in the spend ledger as `capRaises`: `requested`, `confirmed`, `refused` or `expired`, with the
  old and new amounts and the time. An expiry is written when the engine next handles a limits change, so a last `requested`
  entry with nothing after it was never confirmed. The record keeps 512 entries and drops unconfirmed ones first.

No command, flag, environment variable or settings file sets these limits, so there is no command-line confirmation to add.
One added later must ask at a terminal, or require the new amount to be repeated in a flag.

## What this stops, and what it does not

It stops an accidental raise: a mistyped amount, a single stray or repeated request, an old request replayed, or a raise built on
limits that have since changed.

It does not stop a program on the same computer that means to raise the limit. The engine cannot see a person. A process that
holds the pairing token can send the app's Origin, ask for the raise, read the confirmation and send it back; the raise is then
recorded as `confirmed`. A process running as the same user can also:

- edit or delete the ledger file, including this record, while the engine is stopped;
- start another engine on another port, which has its own ledger and its own limits;
- use provider keys it can read without the engine at all.

Limits set at the provider are the protection against such a program.

## Consequences

- Defaults, the $100 maximum, prices, reservations, consent and what is sent are unchanged. A limit already above $5 stays and
  is not asked about again.
- Resetting an unreadable ledger sets each limit to $5, or keeps a lower one if the damaged file or the running engine still
  has it. Only when neither does, such as a ledger deleted while the engine was stopped, can a lower limit return to $5
  without this question. The app says so beside the reset button.
- An engine from before this change can open the ledger, but drops `capRaises` when it next writes the file.
