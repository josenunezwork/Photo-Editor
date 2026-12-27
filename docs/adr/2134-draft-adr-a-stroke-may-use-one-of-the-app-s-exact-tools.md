# ADR 2134 — Draft ADR: a stroke may use one of the app's exact tools

Date: 2026-12-26. Status: accepted; decided on the owner's word that what can be done exactly shall be done exactly.
Adds to ADR 2131.

## Decision

- A program that works by hand may send a stroke `{"tool": "exact", "use": "specks", "box": [x, y, width, height]}`. The
  app then runs its own finder and its own repair, as its window does, and answers like any other stroke: one patch, one
  sentence, how many it found. The strokes after it start from what it left.
- **The list is closed** (`src/lib/hand/exactUses.ts`): `specks` (Find Specks), `folds` (the scratches and folds of
  Restore Old Photo) and `skin` (the red spots of Touch Up Portrait). A stroke says which one, where, and for specks how
  readily a mark counts. Every other field is refused.
- **Nothing found means nothing changed.** The stroke says so, and the program goes on with strokes.
- On the card and among the layers it stands under the tool's own name, with a strength, on and off like the others.

## What was measured, and what stays out

On scenes with a known truth, with strokes where a model had placed them, or its points with a small shake (mean error where
the thing was, in levels, unless it says otherwise):

| Job | Strokes | Exact |
|---|---|---|
| Dust on a 4500 by 3000 print, marks gone | 21 of 60, 13.6 s | 52 of 60, 6.5 s |
| Dust on carpet, 6000 by 4000, marks gone | 13 of 60 | 10 of 60, 2.4 s |
| Two folds on a print | 12.4 and 13.0 | 9.1 and 12.3 |
| Red spots on three faces, gone of 8 each | 8, 3, 5; about 1 s | 8, 3, 7; 2 to 3 s |
| Cable, four scenes | 1.2, 5.4, 7.4, 5.7 | 1.1, 8.3, 12.0, not found |
| Five wires, 3600 by 2400 | 1.8 | 2.7 |
| Stains, four scenes | 7.6, 9.6, 3.1, 2.4 | 8.2, 15.8, not found twice |

So cables and stains are not in the list: strokes do them as well or better. Dust is in it for prints and plain backgrounds;
on carpet it is no better than strokes, and the guide says so. Of the specks a stroke takes only round marks:
the finder also took the lit rim of a shoe for a hair, and a program sees the difference.

## What this does not allow

- No other command, window or setting of the app can be named, and nothing that sends, downloads, crops, or changes layers
  or the light of the whole photo. Every find is a draft until the person keeps it; one Keep is one step in History.
- The skin spots need the people model that comes with the app. Where it is not at hand, as on the command line, the stroke
  says so and changes nothing. Nothing is fetched from anyone else for it.
