# Draft ADR: a named reviewer may answer for stuck batch photos

Date: 2026-12-23

Status: Accepted

## Who decided

The owner, on 23 December 2026: the agent that started a batch may accept its stuck photos when the owner tells it to in
that session, and those photos then go to that agent's provider. The name stays on the picture ("Accepted by NAME", never
Ready), hidden faults are mixed in, and an agent accepts nothing until it has passed a harder test. That test has not been
passed, so agents only suggest for now.

## Context

A stuck photo often has a finished picture that is fine, but the device could not prove it. Until now a person had to open
the review page for each one. A coding agent that runs the batch can look at pictures, but an earlier test showed that a
model's yes is not proof.

## Decision

- `--review-pack DIR` on `catalogue:release` and `method run` writes each stuck photo beside its finished pictures, at most
  1,200 px on the long side. Without the flag nothing is written. The tool sends nothing; an agent that opens the folder
  does. The first line of the pack and of the output says so, and that the owner must have asked for it.
- `--answers FILE --reviewer NAME` records closed answers in the run (`accepted-by.json`). An answer counts only while the
  original, the picture and the delivered files are byte for byte the ones that were looked at. No model is asked, so the
  same file gives the same result again.
- About one item in ten, at least six, is a check made from the batch's own Ready pictures: three in four with a fault, the
  rest untouched. A reviewer that accepts two faulty ones, or refuses more than half of the untouched ones, has no picks in
  that run, and no agent gets a second try there. With fewer than six checks an agent can only suggest.
- `AGENTS_MAY_ACCEPT` in `scripts/catalogue/reviewPack/trust.ts` is the one switch. While it is off, an agent's picks are
  suggestions: shown first on the review page, in no package. What was recorded as a suggestion stays one.
- A person can answer the same pack now, with `--person` at a terminal. A person's answer beats an agent's, and the review
  page beats both.
- The photo stays `held` in `report.json`, with no `outputs`, and gains `acceptedBy` or `suggestedBy`. A reader that does
  not know the fields leaves the photo out. Packages file accepted pictures under `accepted-by-NAME/` and count them apart.
  Exit codes do not change.

## What still may not happen

- No agent makes a photo Ready, answers without the owner's word in that session, or answers in the owner's name: the
  review command refuses `--accept`, and `--answers` refuses `--person`, in a shell that a known agent started.
- Neither the app nor the tools call a reviewer or send a picture.
- Photos in which the device sees a person or a room are never packed.

## Consequences

- The owner's word is reported by the agent (`--owner-said`) and kept with the answers. The tool cannot check it. It also
  cannot stop an agent on this computer from reading the run folder, where the truth about the checks is, or from hiding
  that it is an agent. The checks find careless work, not dishonest work.
- The checks are photos of the same batch, so about eight Ready photos go to the agent's provider with the stuck ones.
- A Ready picture is not always right, so a careful reviewer may refuse an untouched one. The output names those photos.
- Six checks are few. A reviewer that accepts one bad picture in three still passes about one time in three, and the output
  says so beside every pass.
- The proof sheet of `method run` does not show these answers: it is part of the identity that decides whether finished
  work is kept, so a change there would make every photo again. `catalogue:drift` measures Ready pictures only.
