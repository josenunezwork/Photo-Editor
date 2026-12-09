# ADR 0247 — ADR — Draft: The paid graphic print is on by default; only a turn that can send a graphic declares its retry

Decided by the owner, 2026-12-08 ("turn it on by default and film it", about the paid print of a placed graphic).
Written by the graphicon lane (Claude Fable 5.2). Amends ADR 0237 (the switch) and builds on ADRs 0239, 0240 and
0242 (call slots and the "tries" wording). No cap, hold, price row or consent text changes.

## Context

ADR 0237 put the paid print behind `paidGraphicPrint`, off unless a task set it, and nothing set it. With the
switch on, every turn of that controller declared the print's retry slot, so every paid control would have read
"Up to 2 tries · never more than $1.70", also for a request that has nothing to do with a graphic. Turning the
switch on for everyone in that form would have changed the paid line of every request.

## Decision

- **Default.** The print is on for every task controller: Ask in the app, the live-task command and the engine
  evaluation tools. `paidGraphicPrint: false` switches it off for a controller; the live-task command takes
  `--no-paid-graphic-print` (the older `--paid-graphic-print` is accepted and changes nothing). There is one
  default, at the option: absent means on.
- **What a person must still do.** Nothing more leaves the device by default. The graphic is sent only when the
  person attached it and ticked that attachment for sending to the image service (ADR 0164, ADR 0237), and only
  while paid image editing is on. An attachment that is not ticked is placed on the device and nothing about it is
  sent or charged, exactly as before.
- **Which turns declare the retry.** Only a turn whose input carries an attachment approved for sending
  (`turnMaySendGraphicPrint`). That is the one condition every print needs and the only one known before the
  person agrees; whether the planner then asks for a print is not known until the turn runs. Every other turn is a
  one-call turn: no declared slot, no new view field, and a paid line that is byte for byte the line it was.
- **What the person is shown.** The line beside Start and on the Send card asks the same function of the input
  Start would send. With a ticked graphic it reads "Up to 2 tries · never more than $1.70" at the defaults ($1.50
  per image, $2.00 allowance; with a typical cost known, "Up to 2 tries · about … · never more than $1.70"). When
  the allowance covers one call only it reads "1 try · never more than $1.50". Unticking the graphic returns the
  one-call line. The controller declares the slot from the input it was started with, so it never plans a call
  the line did not count.
- **Lines that begin a turn from an existing task** (Start Again, Continue, Try Again) show the longer of what the
  form now declares and what that task declared. A continuation does not carry the approval forward, so it makes
  one call; after a graphic turn these lines can therefore show a second try the turn will not use. They never
  show fewer.

## What may now happen, and what still may not

- May: with paid image editing on and a graphic ticked for sending, "put this logo on the mug" makes up to two
  regional paid calls in one turn without any further switch. A rejected print is charged and discarded and the
  activity line says so (ADR 0237).
- May not: a graphic that is not ticked is never sent. A turn without a ticked graphic never gets a second call.
  A call that fits no shown slot is refused unsent at the reservation point (ADR 0240). Photos above the soft
  zone's bound (about 2.79 MP working size) still place on the device only.

## Limits

- The retry is declared for any turn with a ticked attachment, also when the request turns out not to place it
  (for example an attachment used as a style reference). Such a turn is shown "up to 2 tries" and normally makes
  one call; the slot is a count and an amount, so another regional call of that turn may take it (ADR 0240).
- A placement that straddles a break in the surface (a logo across a jar's shoulder) can still pass: the print
  matches the graphic at that outline, and the on-device placement has the same fault. No guard was added; see
  the lane report for why.
- The paid control assumes the default: a controller created with `paidGraphicPrint: false` and shown in the
  panel would be shown a second try it never makes. Nothing in the app creates one.
