# ADR 2230 — Ask: a wish of one step comes out right more often, by better tools

Status: draft. Lane onestep, 30 December 2026. Off: only in the Mac app started with `--program-box`.

## What was wrong
Of 20 practice wishes of one step 12 came out right. Six of the eight misses had their cause in three tools, not in the program:
`shadow` left gray wings beside a round foot and a pale gap under it, `recolor` colored the leather on a navy bag and lit a new
color too much, and `turn {level: true}` took the leaning side of a lampshade for upright.

## What holds now
1. **`shadow` on a floor** fades where the thing hangs above the floor beside its feet (`LIFTED`), and some of it lies in front.
   It starts at strength 0.72 and 0.12 to the right; on a wall it is as before.
2. **`recolor`** leaves what lies on the other side of gray from a dark or pale thing (`TINGED`, `OTHER`, `SAME`), and lifts the
   lit side less; only a gleam goes on to white.
3. **`level` in a whole photo** looks for the middle between lines that lean both ways, near the angle that was named, and reads
   faint edges too. For a thing that was cut out nothing changed.
4. **`runRoad.ts` writes as the app does.** `--writer turns` is the old way, for answers that were saved with it.

## What it does not do
A dark thing on a crumpled dark cloth, a sofa behind a table, and a cord that touches its lamp still need a paid outline or
picture. The eye sometimes calls a soft shadow missing that is there, and the program then draws a worse one.
