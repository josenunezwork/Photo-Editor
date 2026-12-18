# Scripted real run of the group flow

`npm run flow:group` checks the held-photo group flow end to end in the real page, against a stand-in engine, at no
cost. The flow is: a project run holds some photos for one reason; you fix one of them with Ask and keep it; Ask
offers to try the same on the others; you approve; the first comes back alone; you release the rest; you stop; you
press Keep All. The run prints five numbers that say whether the page did what it promised.

By hand only. It is not part of `verify`, a gate, a lane's checks or CI.

## What it is made of

- **The stand-in engine** (`npm run standin:engine`, source in `scripts/standin/`). It is the shipped engine
  service with its model calls and sandbox replaced by scripted answers. Pairing, the origin and token checks, the
  scheduler and the spend ledger are the real code. It reads no credentials, calls no provider, keeps its ledger in
  memory, and refuses a port that anything already answers on. Each scripted send order (fine, needs a look,
  refused, a question, a failure, a slow answer) is a scenario file in `scripts/standin/scenarios/`.
- **Its journal.** One line per call it receives, written before it answers, in `journal.jsonl`. A photo counts as
  sent at its first planning turn, the point where a real engine would call a model. The engine reads which
  stand-in picture it was sent from the pixels themselves (each picture's backdrop colour carries its number).
- **The page seed** (`scripts/standin/pageSeed.ts`). It draws plain product pictures in code, makes a project from
  them, saves a look proved on three of them, and runs that look on the device. The too-small pictures are held by
  the runner's own size rule, and the run writes its holds and notes itself; no hold or note is written by hand.
  It is not a person's Apply, though. It saves the look and submits the run by direct calls, not through the Looks
  or Apply screens. It runs the look on the device only, and it skips the question about the on-device object
  model that Apply would ask. It also adds a project named "Stand-in held run" to the dev page's library (the
  browser storage of that page address, which is your own dev library when the page runs on port 5173). Delete it
  from the library afterwards if you do not want it there.
- **The page helper** (`scripts/standin/pageRun.ts`). The dev server serves it to the page, and an agent with a
  browser tool loads it by URL. It reads the page and presses the page's own buttons. It records when approve,
  release, Stop and Keep All were pressed, what the card listed, which photos changed across Keep All, the money
  the page showed, and which ledger the page asked about.

On screen, the stand-in names itself: the engine chip's tip, the engine's send card, the group card and the set's
spend line all say "Stand-in engine". A real engine's wording is unchanged. The send card and the group card still
list recipients: the image service shows as "stand-in", but the planner shows a real provider id (openai), because
the page accepts only real planner ids. Nothing goes to either.

## The one fix that starts it

The group offer repeats a fix the image engine made, so the single fix must go to the engine. Ask drafts plain words
such as "Make the photo a little warmer." on the device, and a device Keep does not make the engine group offer. The
steps therefore type "Use the image engine to make the photo a little warmer.". Naming the engine is Ask's own route
for a person who asks for it: Ask opens the engine's send card with those words, and you press Send with photo as a
person would. `scripts/standin/askRoute.test.ts` checks that no earlier rule in Ask's send path takes these words,
and that a kept engine fix gives the offer for the other held photos. Requests that place the product in a new scene
are refused before sending, and requests that need a marked area ask for one, so neither works here.

Ask's send button may need two clicks: in the real run, the first click only changed the hint under the text box
("On this device") and the second opened the send card. The steps say to click once more if the card does not
appear within a few seconds. Do not assume which photo comes first, either here or in the group; in the real run the
first photo shown was the third tile.

Each wait in the page helper (`standinFlow.until(...)`) returns within about 30 seconds, with `ok` and what the page
shows, because a browser tool gives up on a page script after about 45 seconds. Call it again to wait longer.

## How to run it

```bash
npm run flow:group                        # default scenario
npm run flow:group -- --scenario refusal  # another file in scripts/standin/scenarios/
npm run flow:group -- --check             # start both, check they answer and pair, stop
```

The command starts the stand-in engine and an engine build of the dev server (`VITE_AGENTIC_BUILD=true`). It uses
ports 5173 and 48732 only when nothing answers there; otherwise the OS picks free ones, and the page is built to
call the engine's port. It never stops anything it did not start. Everything for one run goes in
`.tmp/standin/<time>/`: the journal, the pairing link (owner-only file, never printed), the steps, the page record
and the report. `--out <dir>` picks another folder, but only inside the repo's git-ignored `.tmp/`, so the pairing
link never lands in a tracked or shared place.

It does not open a browser. It prints numbered steps (also saved as `steps.txt`) for an agent with a browser tool:
navigate to the pairing link, load the page helper, seed, open a held photo, make and keep one fix with Ask,
open the offer, approve, wait for the first, release, Stop, press Keep All, and save the helper's record as
`page.json`. The command then reads its own journal and ledger, prints the report, writes `report.json`, and stops
the engine and the dev server. It does the same on a failure, a timeout (30 minutes by default) or Ctrl-C. The
process exits with 0 only when every number and check passes.

A run takes a few minutes. Most of that is the first dev-server compile, the seed's on-device look run, and two
deliberate waits.

## Reading the five numbers

| Number | Expected | From | A wrong value means |
| --- | --- | --- | --- |
| Photos named on the card | the other held photos (5 in the default seed) | the card's own list, matched by picture number | the offer picked the wrong photos: the kept one, a finished one, or one held for another reason |
| Sent before release | 1 | the journal, between the approve and release presses | the rest went out before you saw the first |
| Sent after Stop | 0 | the journal, after the Stop press | Stop did not stop new sends |
| Engine results taken by Keep All | 0 | the page's photo heads before and after the press | bulk Keep took an engine result that needed its own look |
| Spent | the page, the journal and the ledger show the same figure | the page's spend line; the journal's reported sum for the set's tasks; the engine's ledger | the page shows money it did not spend, or misses money it did |

The report also checks that:

- the page was the stand-in and said so;
- the page was on `127.0.0.1`;
- the seed was a real run;
- exactly one photo (the Ask fix) was sent before approval;
- at most two answers were outstanding at once;
- no photo was sent twice;
- the page logged no errors.

A stopped turn leaves the engine holding its reserve until it settles. The report shows that held money apart, and
never counts it as spent.

## What it proves, and what it cannot

It proves that the real page, the real engine client, and the real pairing, scheduler and ledger carry the group
flow end to end with the promised order and counts. It counts what was sent apart from the page, so the page cannot
vouch for itself.

It cannot judge a real planner's or critic's choices, image quality, the Docker sandbox, provider latency or real
prices. The default scenario has no paid image step. Keep one real-engine check per release for those.

The page helper's clicks are scripted clicks on the page's own buttons. They are not a person's mouse and keyboard.
The Ask request is typed and sent with the browser tool's own input, because a scripted Return does not send in
Ask. The press times come from the page's clock and the journal's times from the engine's clock. Both run on the
same machine, but a send that was already on its way when Stop was pressed can arrive just after it.
