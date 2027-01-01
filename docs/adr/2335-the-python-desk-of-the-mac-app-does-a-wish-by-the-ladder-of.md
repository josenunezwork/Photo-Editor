# ADR 2335 — The Python desk of the Mac app does a wish, by the ladder of the command line

Status: draft
Date: 2027-01-01

## Context

The desk host ran programs that were there already. A wish needs a model that writes one, looks at the result, and a stronger one where that is not enough. The command line has all of this (`desktop/scripts/pydesk/ladder.ts`).

## Decision

- **One way for both.** The host calls the command's own ladder (`scripts/deskHost/wishJob.ts`) and has no runner of its own. Sonnet writes and looks. Opus goes on where Sonnet does not get there, and only on a Claude plan; over a key or another sign-in that step is not begun at all.
- **What the person reads** are rows of plain values. The sentences are the app's; titles and reasons of a program or a model are told as theirs.
- **Each try is kept at once.** As soon as it has its files they are written anew into `tries` of the job. At the end one row says which try stands, and each doubt names its place in that one.
- **Stop hands over what is finished,** as in the command: the ladder is told to end, says which result stands and what is known of it, and the last row comes after that. Where a tool holds it up for four seconds, the last row comes without it. Nothing lies on the photo by itself: the card offers it.
- **Only what the program handed over goes to the photo.** What else it saved is not shown: one photo is open, and it gets one result.
- **Questions of one wish with a key go one after the other.** What is set aside for the next one goes by what the earlier ones came to, so one dollar is the most.
- **Twenty minutes** are the most for a wish, as in the command.

## Consequences

- With a key a wish takes some seconds longer, for the two looks at its end no longer go side by side.
- A second try needs room of its own on the disk: half a gigabyte and 28 bytes for each pixel are asked for before Send.
- A wish that is taken up again after the host died begins anew with its first step. Its finished tries stay, and the slow tools answer from what they kept.
- A question that a program asks ends the wish: the answer has no way back yet.
- The setting that sends Ask to the desk stays off.
