# Draft ADR: The Mac app offers the person's own Antigravity for pictures

- Status: proposed
- Date: 2026-12-24
- Amends: ADR 2082 (one screen says what drives the Mac app) and ADR 2084 (image edits through the person's own agy sign-in)

## Decision

- Power's Pictures list offers **Antigravity**. It is off until the person picks it and says yes. With nothing saved, the
  app does not choose it, write it or suggest it, installed or not. What leaves the device by default does not change.
- **One question first.** It says that the photo or parts of it, with an instruction based on the person's words, can go to
  Google through their Antigravity account; that Google may review and use them unless they opt out; and that it uses
  their plan. Focus starts on Not Now. A key that stops being used is named. The Send card repeats the terms for this
  service only.
- **What is written.** `image-provider: agy` alone, never an order, with `credential-source: environment`. No key is
  switched on, and one that neither job uses is switched off, so nothing can move to a billed service by itself. If agy is
  gone, pictures are off. An unknown saved value still reads as Off.
- **Credentials.** The app neither reads nor stores agy's sign-in. It cannot confirm it, says so, and still allows the choice.
- **Which agy runs.** ADR 2084 took the build from the run's agy planner or critic, else the reviewed pin. With Claude or
  Codex thinking, that refused every newer agy. A new engine setting, `agy-image-executable`, names the program. The
  engine records the build it finds there at the start and holds the run to it, as it already does for an installed
  planner. The app writes it only when agy makes pictures and another tool thinks. An agy that cannot be read stays on the
  reviewed pin, and the engine still starts.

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

- The build that runs may be newer than the one whose tool rules were tested. The gate and its record (ADR 2084) still
  decide whether a picture is accepted.
- An engine older than this change refuses a settings file that names `agy-image-executable`.
- An older app reads the saved `agy` as Off.
