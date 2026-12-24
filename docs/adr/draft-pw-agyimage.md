# Draft ADR: Image edits through the person's own agy sign-in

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
  with `--dangerously-skip-permissions`. Rules for that session only refuse agy's shell, file, web and MCP tools, for its
  subagents too. The sandbox alone was not enough: with it, and without the rules, agy read and wrote a file outside the
  folder. **The rules do not bind the image tool itself, which opened a picture outside the folder when it was told
  to.** So an edit whose words name a file on this device is refused before it is sent, and the words travel as quoted
  text. That lowers the risk that text in a photo or a plan makes agy send another picture; it does not remove it.
- **What comes back.** One new plain image file, of limited size, directly in the folder of that call's own conversation.
  A path in agy's reply is never followed.
- **Money.** Nothing is billed, so no API money is held. The ledger and the wire need a hold above zero, so a call holds
  one millionth of a dollar and settles at zero, whatever its outcome. Moving on to a billed service is a new request
  under that service's own identity, consent and ceiling.
- **Refusals.** A 503 is tried once more in the same 180 seconds. A second 503, or a 429, counts as a quota refusal: the
  next service in the order is offered and agy rests for 15 minutes. Stop kills the whole process group.

## Open question

Whether Google's terms for agy allow another program to drive its image tool for this use is **not settled**. Google can
change or withdraw the tool, or limit an account, without notice. That is a reason for this to stay a choice the person
makes by name, and it must be answered before any packaged app offers it.

## Consequences

- A call takes about 30 to 45 seconds, and the picture is about one megapixel, so a large edit area comes back soft.
- The number of images a plan allows per window is not published and is not known here.
- agy keeps its own copy of the conversation and the result under `~/.gemini`; the engine does not delete it.
- agy does not report which image model it used. The receipt names the one its own capacity errors name.
- The whole-photo question is unchanged for an area the person marked. For an area the engine found it depends on the
  hold, which is nearly nothing here, so such a call goes without the extra question, as with any low ceiling.
- An engine from before this change cannot read a spend record that holds an agy disclosure.
