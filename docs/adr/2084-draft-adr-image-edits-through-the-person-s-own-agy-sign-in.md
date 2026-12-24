# ADR 2084 — Draft ADR: Image edits through the person's own agy sign-in

- Status: proposed
- Date: 2026-12-23

## Context

The Gemini image service bills every edit to an API key. The Antigravity CLI (`agy`), signed in on the person's own
Google plan, can make the same kind of edit at no API cost. Its main agent has no image tool; its `image-generator`
subagent does.

## Decision

- `--image-provider agy` or an order such as `--image-providers agy,gemini` turns it on. Nothing chooses it by itself, no
  default changes, and the Mac app does not offer it. agy alone needs no key and no `--image-cost-micros`.
- **What leaves the device.** The same part of the photo as the Gemini route sends, to the same company, but through the
  person's agy sign-in and its terms instead of an API key. The crop, the paste zone, the drift correction and the
  collateral check are the Gemini service's own code; agy takes the place of its network call. agy takes no mask, so the
  mask is applied on the device, and every pixel outside the edit area is put back from the source. Where the Gemini
  route sends a black and white guide picture, agy gets that too. An approved reference picture is not sent this way.
- **Credentials.** The engine reads none. It asks `agy login --status` and looks at the exit code. The build of agy must
  be the one approved for the run's agy planner or critic; without one, the reviewed pin applies.
- **What agy can reach.** The call runs in a fresh private folder that is deleted afterwards, in agy's sandbox, and never
  with `--dangerously-skip-permissions`. The sandbox alone was not enough: with it, agy read and wrote a file outside the
  folder. Three things hold it:
  1. Rules for that session only refuse agy's shell, file, web and MCP tools, for its subagents too. Shell, file read and
     file write were seen refused; web and MCP were not tried. These rules do not bind the image tool.
  2. **Refused before the image tool opens a picture.** agy asks a small program of ours before every tool call, its
     subagents' calls too (hooks in the private folder). It checks the whole call: one `image-generator` subagent and one
     image call, on exactly the pictures and the words of this edit, with no argument it does not know and no path in the
     others. Everything else is refused. Told to use a synthetic picture outside the folder, real agy 1.6.4 was stopped here.
  3. **Checked afterwards, from that program's own record.** agy goes ahead when a hook cannot run. The record shows that
     the hook ran, what it let through and what agy finished. If it is missing, shows more than one image call let through,
     or does not account for a picture or a finished call, the result is thrown away and the person is told "A picture may
     have been sent without the usual check", whether agy gave back none, one or several. That request makes no more image
     calls and no other service is offered in its place. By then a picture may already have left, so this is the second
     line, not the first.
  An instruction that names a file (`/a/b.jpg`, `../b`, `~/b`, `$HOME/b`, `file:/b`, a backslash) is also refused unsent,
  with its own sentence, and is not tried again. It is a cheap first check for paths, not for signs: "50/50", "w/ shadow"
  and "1/2 inch" pass. None of this is an operating-system boundary; a packaged app should have one.
- **What agy adds by itself.** agy has no switch we found to leave out the person's own global rules, skills and hooks, so
  these may go to Google with the call. The Send card says so for this service, and so does the engine's start-up check:
  "Your own Antigravity rules and hooks apply to these calls".
- **The words are not in the process list.** They go in on stdin (`--input-format stream-json`). The folder's path and the
  session rules are in the arguments.
- **If the engine dies.** A small guard process sees its pipe close, kills agy's group and removes the folder. Each run of
  agy has its own folder, gone before the pause that comes before a second try. Folders left by a power cut are removed
  the next time an engine starts with agy as an image provider.
- **The question about the whole photo.** The Gemini route asks beside an area because a whole photo holds $1.50. agy holds
  next to nothing, so it asks outright: beside any area, marked or found by the engine, everything but a crop waits for
  the person's click, and so does a crop that shows 90% of the photo. As on the Gemini route, only the first image call of
  a turn can be a whole photo. The one difference left is stricter: Gemini does not ask about a 90% crop of an area the
  engine found.
- **What the person is told.** The Send card names the service "Google, through your Antigravity sign-in", and the result
  says the same and "not billed".
- **What comes back.** One new plain image file, of limited size, directly in the folder of that call's own conversation.
  A path in agy's reply is never followed.
- **Money.** Nothing is billed, so no API money is held. The ledger and the wire need a hold above zero, so a call holds
  one millionth of a dollar and settles at zero, whatever its outcome. Moving on to a billed service is a new request
  under that service's own identity, consent and ceiling.
- **What happened is never read from agy's words.** They can repeat the instruction or a sign in the photo. Whether a
  picture was sent comes from the record above, and "used up", "no capacity" and "signed out" only from the status and
  error code in agy's `AGY_ERROR` line or its result envelope.
- **Refusals.** A capacity refusal is tried once more in the same 180 seconds, only when the record shows that no picture
  was sent. A second one, or a used-up limit, counts as a quota refusal: the next service in the order is offered and agy
  rests for 15 minutes. Stop kills the whole process group.
- **A missing key for the next service** takes out only that service; agy stays, and the start-up check says what was left out.

## Open question

Whether Google's terms for agy allow another program to drive its image tool for this use is **not settled**. Google can
change or withdraw the tool, or limit an account, without notice. That is a reason for this to stay a choice the person
makes by name, and it must be answered before any packaged app offers it.

## Consequences

- When agy's image tool itself has no capacity, agy 1.6.4 reports it only in its reply (seen on 3 of 6 calls in one test).
  That edit then ends as "no image", with no second try and no move to the next service: a retry would send the picture again.
- A call takes about 30 to 45 seconds, and the picture is about one megapixel, so a large edit area comes back soft.
- The number of images a plan allows per window is not published and is not known here.
- agy keeps its own copy of the conversation and the result under `~/.gemini`; the engine does not delete it.
- agy does not report which image model it used. The receipt names the one its own capacity errors name.
- An engine from before this change cannot read a spend record that holds an agy disclosure.
