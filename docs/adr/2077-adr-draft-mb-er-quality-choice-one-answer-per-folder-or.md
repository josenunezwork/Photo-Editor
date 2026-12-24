# ADR 2077 — ADR draft (mb-er-quality-choice): one answer per folder or project says whether its photos may be sent

- Status: draft. The owner decided the choice itself (23 December 2026, "Yes, build it") and that runs without a person may use a
  saved yes (the same day, "Yes, use it"); the lane decided how. Built and switched off (`QUALITY_CHOICE_ON` in
  `src/lib/run/quality/choice.ts`) until its reviews and the owner's word
- Amends, once switched on: [ADR 0241](0241-catalogue-release-a-last-on-device-outline-and-an-opt-in.md) decision 2 and
  [ADR 0196](0196-hydrogen-is-the-engine-s-default-planner-and-critic-and.md) decision 3. Keeps
  [ADR 2052](2052-an-unconfirmed-charge-stops-a-spending-limit-and-the-person.md) point 7

## Context

Photos of a batch that this computer cannot finish stay held. A paid service finishes some of them, but only for a person who
knows a flag and types a cap for every run. The owner asked for one clear choice per folder or project: **Best quality**
(suggested, confirmed once) or **On this Mac only**. Ask is not covered: a paid picture there is still confirmed each time.

## Decision

1. **One answer, kept on this computer only.** One private file per place beside the spending records, never in a photo
   folder, project, backup or Look. A folder is its real path, inode and creation time. A copied, moved, renamed, restored or
   remade folder has no answer.
2. **A yes is a yes to what was shown:** the place, the service, the kinds of thing sent, the limit and the words. When the
   service, a kind or the words change, or the limit rises, the person is asked again. A no holds whatever the words become.
   A file that cannot be read may have been a no, so nothing is sent from that folder until somebody answers again.
3. **One list of questions for everything a batch sends**, `askBeforeSending`. It checks the photo's bytes against their hash,
   reads the answer, looks for people in those same bytes, reads the answer again, notes that the photo leaves, and only then
   is the money held. One photo at a time. Whole photos go through `openPaidDoor`, which holds the only sender. The clean
   plates of `catalogue:fix` (one or two crops and a mask, for `--class-cascade` and `--generated-clean-plate`) go through
   `openCropDoor`: with the choice on, their spending record refuses a call that did not come that way.
4. **People.** Any skin the bundled model sees, any answer from SAM 3.1 to person, hand, face or animal, any error, and any
   photo another stage called a person or a scene stay on this Mac. A crop is judged by its whole photo. SAM 3.1 drops what it
   scores under 0.5 for these words, so a doubt of its own never reaches this rule. Without SAM 3.1 nothing is sent and nobody
   is asked. The words say that the check can miss a person.
5. **Money.** $2.00 for each output folder unless the person sets another limit. A call starts only if its hold still fits.
   Google takes no output limit for this model, so the hold is a careful quote and not a ceiling; the words say that one photo
   can cost more. For whole photos and crops alike, sending stops after a call that cost more than its hold, whose cost cannot
   be read, that Google refused (401, 402, 403) or was too busy for (429), or that got no clear answer. A lost spending record stops sending. A run that was stopped between writing its own record and the shared one is
   not a lost record: the next one closes the open hold with the charge in the folder's record. The clean plates keep their
   own ceiling of $3 below any saved limit.
6. **A photo without a clear answer** may have been paid for. It is noted before it leaves, beside the spending records and
   not in the output folder, so no other output folder and no killed run makes it new again. It is sent again only after the
   person answers the question again; the words say that it may then be paid for twice. Another output folder uses the clear
   answers already paid for on this computer.
7. **What is sent.** Only a photo no stage of this computer made a usable picture of. So a second outline model that the person
   set up ([ADR 2075](2075-adr-draft-mb-er-second-outline-a-second-outline-is-a-draft.md)) goes first here; it is not asked about
   a photo whose paid picture is in the folder. A photo whose draft a person accepted is not sent. Its cut-out is a draft that a person must
   look at; a clean plate is judged by the checks it always had. No product name is sent: a batch has no safe source for one.
8. **Who is asked.** A person at a terminal, by typing `yes` or `mac`. Return alone, a number or an amount is no answer. A
   shell with a coding agent's or build server's variable counts as nobody. There is no flag for a yes. `--quality mac` holds
   for one run and is not saved.
9. **Runs without a person** (a schedule, a watched folder, a batch an agent starts) use a saved yes as it is, within its
   limit. The words say so, so a yes to older words does not count. Such a run never shows the question and never makes,
   changes or widens a yes. Since a new output folder starts a new limit, it sends only photos that never left this computer
   before, whole or as a crop, in any output folder and whatever came back; of two runs at the same moment at most one gets the photo. If that note cannot
   be read or written, it sends nothing. The lock of an output folder keeps two runs on one limit. The report says that the
   run was unattended and names the saved yes, the photos sent and the cost. `--recursive` stays on the Mac.
10. **Typed flags of today** (`--paid-outline --spend-cap`, and `--paid` or `--spend-cap` with a clean plate) still count for
    their own run where nobody has chosen. This is an exception to "nothing before the first yes", kept so that existing
    commands work. The run and its report name the flag that allowed it, and points 3 to 7 apply. Where a person has chosen,
    a cap can only lower their limit. `--paid-batch` is refused with the choice on: a job leaves whole, so nothing can be
    asked before each photo.
11. **True counts.** A photo counts as sent only when the process that holds the key said that the request leaves. A key
    wrapper that cannot start or finds no key, or a request that failed before it left, is "Google is not set up here, or its
    key could not be used", costs nothing and leaves no note. A refused account
    and a busy service are said with what to do. Held photos that were never offered are named, with why.
12. **Projects.** The project page has the same choice and record, and words of its own. The image engine keeps it, on its
    computer, and refuses a yes to other words than its own. The card shows only when the connected engine says that a run of
    a project can send photos. None can today (`PROJECT_RUNS_CAN_SEND`), so it never shows, also with the switch on. The lane
    that builds the sender sends through `openPaidDoor`. Without an engine a project sends nothing by this route, and the page
    is silent.

## What may now happen, and what still may not

With the switch on, a run nobody watches may send photos, but only where a person saved a yes to words that say so. An agent
may start such a run. It may not answer the question, and the words and the agent rules say so. Nothing is sent before a yes
or a typed flag. No photo leaves for a reason the words did not name.

With the switch off, both clean-plate commands do what they did. `catalogue:release --paid-outline` keeps its flag, its cap and
what it sends, and changes in these ways, because it was wrong before:

- A key wrapper that ends without sending is a missing key at no cost. It counted as an unknown outcome with the full hold.
- A wrapper that ends at once, before it takes the request, no longer crashes the release.
- With a missing key the report says 0 sent and `providerRequests` 0. It said up to 3, one for each call that started.
- A reply whose cost cannot be read ends the sending of that run, and that photo's row under `paidOutline` has `"costUnread": true`.
- Each photo that left in this run has `"left": true` in its row under `paidOutline`.
- The log line about photos without a clear answer says that a new output folder sends them again and may pay for them a second
  time. It said that only a new folder sends them again and that it pays for every outline again.
- A picture cut out with the service's outline is a held draft and never a release. This landed first, as
  [ADR 2071](2071-adr-draft-mb-er-paid-outline-look-a-picture-with-a-paid.md).
- While the saved paid answers cannot be read, the second outline model tries nothing, and the release does not count as finished.
- A raised cap or changed photos go on in the same output folder, and a run that sends nothing keeps the paid drafts.

## Not decided

- A limit over all batches of a day. A schedule that finds new photos every day spends up to its limit every day.

## Limits

- An agent on the same account can type into a person's terminal or write the file. Point 8 makes that a deliberate act.
- Two people who share one Mac account share one answer. A whole external disk cloned block by block, mounted under the same
  name, would carry it.
- The people check has only been tried on a small set of catalogue photos with few people in it. That cannot show how many
  people it misses. Nothing here may be read as a measured rate.

## Before it is switched on

Two independent reviews; the people check measured on many more photos of people; one paid run on allowed photos; `docs/manual/catalogue.md`,
`docs/manual/catalogue-consistency.md` and `docs/SAM_LOCAL_SETUP.md` say what the command then does.
