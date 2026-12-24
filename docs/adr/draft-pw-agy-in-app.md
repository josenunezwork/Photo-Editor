# Draft ADR: The Mac app offers the person's own Antigravity for pictures

- Status: proposed
- Date: 2026-12-24
- Amends: ADR 2082 (one screen says what drives the Mac app) ADR 2084 (image edits through the person's own agy sign-in)
  and ADR 2097 (its words when the plan has reached a limit)

## Decision

- Power's Pictures list offers **Antigravity**. It is off until the person picks it and says yes. With nothing saved, the
  app does not choose it, write it or suggest it, installed or not. What leaves the device by default does not change.
- **One question first.** It says that the photo or parts of it, with an instruction based on the person's words, can go to
  Google through their Antigravity account; that Google may review and use them unless they opt out; and that it uses
  their plan. It claims no isolation, because there is none. Focus starts on Not Now. A key that stops being used is named. The Send card repeats the terms for this
  service only.
- **What is written.** `image-provider: agy` alone, never an order, with `credential-source: environment`. No key is
  switched on, and one that neither job uses is switched off, so nothing can move to a billed service by itself. If agy is
  gone, pictures are off. An unknown saved value still reads as Off.
- **Credentials.** The app neither reads nor stores agy's sign-in. It cannot confirm it, says so, and still allows the choice.
- **Money.** The app charges nothing for these pictures and cannot see the person's account, so it cannot say whether Google
  counts one as plan usage or AI credits. Every sentence says that and no more: no amount, no "free", no "not billed". This
  covers the question, the Send card, the line beside Send, the result, receipts, a stopped or unconfirmed request, and
  the engine's own start check. The ledger still settles these calls at $0; that is the app's own count, not Google's.
- **Which agy runs.** ADR 2084 took the build from the run's agy planner or critic, else the reviewed pin. With Claude or
  Codex thinking, that refused every newer agy. A new engine setting, `agy-image-executable`, names the program, found by
  the shell's own path rule. The app writes it only when agy makes pictures and another tool thinks.
- **Which versions may.** Only 1.5.15 and 1.6.4 make pictures, whichever setting named the build (`AGY_IMAGE_VERSIONS`).
  The service checks the build's own `--version` line before it asks about the sign-in or writes a picture anywhere. Any
  other version is refused with a sentence that names it, in the engine's start notes and on the Power screen.
  Asking the build what it can do instead was considered: agy runs its hooks only inside a real model turn, and only such
  a turn shows the image tool, so there is no check without a real call. A version is added by hand after a real try.

| Version | Which bytes | Image gate tried on it |
|---|---|---|
| 1.5.15 | Exactly the reviewed ones (size and SHA-256) | No record of a try; it was already accepted before this change |
| 1.6.4 | Those found at the start, held for the run and refused if they change | Yes, ADR 2084 |
| Any other | Refused | |

  Both keep ADR 2084's protections: a private folder, session rules that refuse agy's other tools, the gate that allows one
  image call on exactly the given pictures, and sent or not sent decided from the gate's record, never from agy's words.

## Google's terms, read 2026-12-24

- [Terms](https://antigravity.google/terms), sections 3 and 5: Google may use what is sent to improve its products, and staff
  may review it, unless the person opts out in settings.
- Section 6 allows the unmodified CLI to be used headless and called as a tool from another program. It forbids using its
  credentials elsewhere and using it as a raw model proxy for an outside agent loop.
- [Plans](https://antigravity.google/docs/plans): past the plan's quota, use is charged to AI credits only while credit
  overages are switched on. The page does not say what the switch starts as, and does not mention pictures.

Our reading is that one whole image edit is on the permitted side. That is not legal advice. ADR 2084 asked for this answer,
and for an operating-system boundary around agy, before a packaged app offers the choice. **The boundary does not exist yet**, and
both remain release decisions for the owner.

## Consequences

- When agy updates itself to a new version, pictures through it stop until that version is tried and added here.
- There is no operating-system sandbox around agy. The gate depends on agy honouring its hooks, and the version list is
  what stands for that.
- An engine older than this change refuses a settings file that names `agy-image-executable`.
- An older app reads the saved `agy` as Off.
