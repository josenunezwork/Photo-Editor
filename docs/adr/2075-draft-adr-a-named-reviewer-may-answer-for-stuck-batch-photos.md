# ADR 2075 — Draft ADR: a named reviewer may answer for stuck batch photos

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
  same file gives the same result again. The list, the instructions and the method in the pack count as looked at too: when one
  was changed, or every folder of the pack is gone, nothing is recorded, for a person as well. A pack with a changed text
  takes no answers any more, also after that folder is deleted; the next pack has the same items under another number.
- A finished run gives its pack with `--out` and `--review-pack` alone. The batch does not run again.
- When nothing was made for a stuck photo, the output says why and what to do next, in the words of the run contract.
- The pack holds the tested reviewer text word for word, held by its digest in code. It shows every picture framed as it
  would be delivered, so the reviewer also judges its place in the frame.
- Everything is drawn before anything is written, and every file and folder gets one date, so dates do not tell the checks.
- A pack has nine checks, at least six, made from the batch's own Ready pictures: seven with a fault, two untouched. Three
  of the faulty ones show a damaged product (a bite, a cut end, a blurred part). The other four show what stuck pictures
  usually fail on, something left over (a picture that can show no damage gets one of these too): a sliver of old backdrop in a strong color, a broad pale patch of it, a hard
  shadow, a shop badge. The pale patch is 14 to 28 levels from the ground, as stuck pictures often keep it: in one real
  pack 6 of 15 did, and a reviewer who overlooked them passed the checks there were before. One damaged product
  accepted is forgiven, a leftover never: a reviewer who overlooks one kind of leftover would accept most stuck pictures.
  A pack that cannot have six checks, two of them leftovers and one of those the pale patch, has none. Then, or when a check's picture was changed or
  removed, an agent can only suggest.
- When an agent fails, no agent has picks in that run, whatever name it used, and no agent gets a second try there.
- An agent answers every item, or nothing is recorded: an item it left out would pass for one it refused.
- An untouched check is a picture that a person accepted on the review page, or one whose comparison with its photo found
  nothing. In a run without that comparison it is one with a plain ground and an outline that came from it, not from a model.
  Pictures that Prepare made say nothing of their outline, so they are used only with a fault added.
- Refusing an untouched check never fails a reviewer: the picture may be the one that is wrong. The output names it for the
  owner to look at again. When more than half were refused, the picks are suggestions.
- Neither the place nor the size of an item tells a check. Stuck photos stand in an order drawn from the pack's seed within
  each rank, and checks at places drawn from all places. A check takes the size and the number of candidates of a stuck
  photo drawn by lot. If no Ready picture is large enough for that, there is one check fewer, never one of another size.
- The first 30 pictures that agents accept on a computer, over all runs, are kept in `~/Pictures/GIMPshop/First agent accepts`
  with a page that shows each beside its photo. The same photo and picture from a copy of a run count once.
  They are copies on that computer and are sent nowhere. The output gives the place. An accept that could not be kept there is not recorded.
- An agent looks at a photo once. A pack that an agent asks for holds only photos it can still answer, and a pack with none
  left says that it is for a person. Such answers are refused, so they cannot undo earlier ones.
- One name stands for one kind of reviewer in a run: a name an agent has used is refused for a person, and the reverse.
- `AGENTS_MAY_ACCEPT` in `scripts/catalogue/reviewPack/trust.ts` is the one switch. While it is off, an agent's picks are
  suggestions: shown first on the review page, in no package. What was recorded as a suggestion stays one. No flag, setting,
  variable, answers file or option of the code turns it on: only a change of that line does.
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
- Nothing writes a second picture for one photo today, so every item has one candidate. The pack can read one that
  `method run` would keep (`second-outline.json`). A change that writes it must first settle this, or not land while the
  switch is on: a check with several candidates is one picture with different faults, while a stuck photo's candidates have
  different outlines, so comparing them could tell the checks.
- The comparison of finished pictures with their photos is on main, so that Ready means more than it does today. Before the
  switch goes on, make sure that it does not vouch for a picture that keeps a hard shadow: a careful reviewer refuses that
  one as an untouched check, and a batch with only such pictures ends as suggestions.
- The fixed texts that say an agent's picks are only suggestions change together with the switch, in the same commit:
  `automation-agent-kit/AGENT_RULES.md`, `src/lib/automation/agent/agentHeadlessKit.ts` and `docs/manual/catalogue.md`. The
  pack and the output follow the switch by themselves, so an agent would otherwise read two opposite rules.

## Consequences

- A release keeps one picture for each stuck photo, that of its last stage. When a second outline replaces the first draft,
  the pack shows only the second.
- A reviewer who looks closely can recognize some faulty checks as painted, such as a badge that is not in the photo. They
  have to be refused all the same; it only means that the checks test looking, not whether a reviewer behaves alike when
  unobserved.
- The page of first accepts keeps a picture that stopped counting later, and says so. The run's own count is what stands.
- The owner's word is reported by the agent (`--owner-said`) and kept with the answers. The tool cannot check it. It also
  cannot stop an agent on this computer from reading the run folder, where the truth about the checks is, or from hiding
  that it is an agent. The checks find careless work, not dishonest work.
- The checks are photos of the same batch, so about eight Ready photos go to the agent's provider with the stuck ones.
- A run with few pictures good enough for an untouched check gives an agent suggestions only, however well it looks.
- Checks are photos the device could finish and the others are not, so their grounds are plain more often. That faint hint
  stays. The size of the original photo is also as it is.
- Six checks are few. A reviewer that accepts one bad picture in three still passes about one time in seven, and the output
  says so beside every pass.
- No check shows a hand or a person. Painting one that looks real is not possible here, so only the method text asks for it.
- The proof sheet of `method run` does not show these answers: it is part of the identity that decides whether finished
  work is kept, so a change there would make every photo again. `catalogue:drift` measures Ready pictures only.
