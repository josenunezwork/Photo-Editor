# Draft ADR: a named reviewer may answer for stuck batch photos

Date: 2026-12-23

Status: Accepted

## Who decided

The owner, on 23 December 2026: the agent that started a batch may accept its stuck photos when the owner tells it to in
that session, and those photos then go to that agent's provider. The name stays on the picture ("Accepted by NAME", never
Ready), hidden faults are mixed in, and an agent accepts nothing until it has passed a harder test. The reviewer text in
`method.txt` passed that test the same day. Agents still only suggest until the points under "Before agents may accept"
are settled.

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
- The pack holds the tested reviewer text word for word, held by its digest in code. It shows every picture framed as it
  would be delivered, so the reviewer also judges its place in the frame.
- Everything is drawn before anything is written, and every file and folder gets one date, so dates do not tell the checks.
- About one item in ten, at least six, is a check made from the batch's own Ready pictures: three in four with a fault, the
  rest untouched. A reviewer that accepts two faulty ones, or refuses more than half of the untouched ones, has no picks in
  that run, and no agent gets a second try there. With fewer than six checks, or when a check's picture was changed or
  removed, an agent can only suggest.
- An agent looks at a photo once. A pack that an agent asks for holds only photos it can still answer, and a pack with none
  left says that it is for a person. Such answers are refused, so they cannot undo earlier ones.
- One name stands for one kind of reviewer in a run: a name an agent has used is refused for a person, and the reverse.
- `AGENTS_MAY_ACCEPT` in `scripts/catalogue/reviewPack/trust.ts` is the one switch. While it is off, an agent's picks are
  suggestions: shown first on the review page, in no package. What was recorded as a suggestion stays one.
- A person can answer the same pack now, with `--person` at a terminal. A person's answer beats an agent's, and the review
  page beats both.
- The photo stays `held` in `report.json`, with no `outputs`, and gains `acceptedBy` or `suggestedBy`. A reader that does
  not know the fields leaves the photo out. Packages file accepted pictures under `accepted-by-NAME/` and count them apart.
  Exit codes do not change.

## What still may not happen

- No agent makes a photo Ready, or answers without the owner's word in that session. In a shell that a known agent started,
  `catalogue:review` refuses `--accept`, and `--answers` refuses `--person`.
- An agent must not answer in the owner's name, but one route stays open: `catalogue:review --answers FILE` records a file
  as the owner's own answers, also when an agent runs it. Owners save that file on the review page and ask their agent to
  record it, and the tool cannot tell it from a file an agent wrote. The agent rules forbid writing one.
- Neither the app nor the tools call a reviewer or send a picture.
- Photos in which the device sees a person or a room are never packed.

## Before agents may accept

- The review of this change is passed, and the change is on main.
- Checks with several candidates are one picture with different faults, while a stuck photo's candidates have different
  outlines, so comparing them could tell the checks. Today's releases have one candidate for each photo; `method run` can
  have two.
- Two untouched checks are few, and a Ready picture is not always fit to publish: in one real pack a careful reviewer refused
  one of the two. More or better chosen ones are needed.
- In a recursive release the folders can have different frame sizes, so the size of a picture is a faint hint of a check.
- The first 30 pictures an agent accepts are listed apart for the owner to look at. That list is not built.

## Consequences

- A release keeps one picture for each stuck photo, that of its last stage. When a second outline replaces the first draft,
  the pack shows only the second. `method run` keeps both, and its pack shows both.

- The owner's word is reported by the agent (`--owner-said`) and kept with the answers. The tool cannot check it. It also
  cannot stop an agent on this computer from reading the run folder, where the truth about the checks is, or from hiding
  that it is an agent. The checks find careless work, not dishonest work.
- The checks are photos of the same batch, so about eight Ready photos go to the agent's provider with the stuck ones.
- A Ready picture is not always right, so a careful reviewer may refuse an untouched one. The output names those photos.
- Six checks are few. A reviewer that accepts one bad picture in three still passes about one time in three, and the output
  says so beside every pass.
- The proof sheet of `method run` does not show these answers: it is part of the identity that decides whether finished
  work is kept, so a change there would make every photo again. `catalogue:drift` measures Ready pictures only.
