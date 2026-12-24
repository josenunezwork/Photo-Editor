# ADR 2110 — Draft ADR: The Mac app offers the person's own Antigravity for pictures

- Status: proposed
- Date: 2026-12-24
- Amends: ADR 2082 (one screen says what drives the Mac app) ADR 2084 (image edits through the person's own agy sign-in)
  and ADR 2097 (its words when the plan has reached a limit)

## Decision

- Power's Pictures list offers **Antigravity**. It is off until the person picks it and says yes. With nothing saved, the
  app does not choose it, write it or suggest it, installed or not. What leaves the device by default does not change.
- **One question first.** It says that the photo or parts of it, with an instruction based on the person's words, can go to
  Google through their Antigravity account; that Google may review and use them unless they opt out; and that it uses
  their plan. It also says that the person's own Antigravity rules and hooks apply, and that Antigravity keeps its own copy of
  the conversation on this Mac and, as their settings allow, with Google. It claims no isolation, because there is none. Focus starts on Not Now. A key that stops being used is named. The Send card repeats the terms for this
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
- **Off means off.** The engine is also given the app's preferences file (`agy-image-choice-file`) and reads it before every
  start of agy, a second try included. Unless it still says agy, nothing new is sent, also when the engine is too busy to
  restart or the file cannot be read. A call that has begun may finish. Until the restart Power says that no new pictures
  go to Antigravity and that one already started may finish, and offers Restart Engine.
- **Power says what the running engine says.** The shell asks the engine it started over the private message channel
  between the two processes, so no port, address or token is involved. The engine answers with the services it would use now and those it has had ready, by name and never with a key. It decides that with the
  checks a picture goes through, wherever a key came from, the developer key session included; only agy's sign-in and a
  service's rest after a refusal are left out, and Power shows those beside it. The shell asks at every read of the setup
  and passes the answer on as `picturesInUse`; it works nothing out itself. Until the engine has decided Power says that it is
  checking, and asks again. Whenever the answer differs from the saved choice Power says what still gets photos, with
  Restart Engine. What a restart would bring is the app's own estimate and is never said to be happening now.
- **One wait for agy's version.** The shell and the engine both allow 15 seconds, and both refuse an agy that has not said its
  version by then.
- **Nobody else may change agy.** The engine asks the path rule the shell found agy by again before every start, so a folder
  opened to others while it runs stops agy with nothing sent.
- **Which versions may.** Only builds on which the image gate was really tried: today 1.6.4 (`AGY_IMAGE_VERSIONS`), whichever
  setting named the build. The version is asked of the program that runs, and the same file is checked again before each
  start and run by its real path. A launcher script is refused by name, since its answer is not that of what it starts next.
  Any other version is refused before the sign-in is asked about or a picture is written anywhere. The app says so before it
  can be chosen: the list shows the reason and the next step, and the shell refuses to save the choice, so a working source
  is never swapped for no pictures.
  Asking the build what it can do instead was considered: agy runs its hooks only inside a real model turn, and only such
  a turn shows the image tool, so there is no check without a real call. A version is added by hand after a real try.
- **What Google answered last.** When it had no room or a limit was reached, Power's Pictures card shows Ask's sentence for as
  long as the engine rests the service. This is kept in the window's memory only.

| Version | Which bytes | Image gate tried on it |
|---|---|---|
| 1.6.4 | Those found at the start, held for the run and refused if they change | Yes, ADR 2084 |
| Any other, the once pinned 1.5.15 included | Refused | No record |

  It keeps ADR 2084's protections: a private folder, session rules that refuse agy's other tools, the gate that allows one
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
- An engine older than this change refuses a settings file that names `agy-image-executable` or `agy-image-choice-file`.
- A compiled program that only starts another one, and prints 1.6.4 itself, cannot be told from agy.
- An older app reads the saved `agy` as Off.
