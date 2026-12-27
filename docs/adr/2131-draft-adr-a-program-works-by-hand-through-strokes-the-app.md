# ADR 2131 — Draft ADR: a program works by hand through strokes the app plays

Date: 2026-12-26. Status: accepted; decided on the owner's request that AI should be able to use the freehand tools.

## Context

A program can give the app commands. It could not brush, heal, dodge, clone or draw: those tools need a pointer that is
corrected many times a second, and a model answers every few seconds. We measured what models can do. On a picture 1536
pixels wide they place points 1 to 4 pixels off, which is near, but not on the edge. They cannot feel their way along it.

## Decision

- A program sends **strokes, not pointer events**: which tool, a few points, how wide, how strong. The list is closed
  (`src/lib/hand/contract.ts`). Anything else is refused with a sentence that says what to change.
- **The app does the fine work.** It moves the points onto the real edge or thin line beside them, plays the stroke at
  full size with the same code as the brushes, stops by itself where a place matches what lies beside it, and measures.
- **It writes and draws signs itself.** A model names the words or the sign and the line they stand on. The app's own pen
  strokes make the letters, with four pens to choose from. A model that had to spell letters out in points would need
  hundreds of them and still get a shaky line.
- **A thing can be touched instead of drawn around** (`thing`, and `not` for what stays as it is). A stroke without a path
  works on all of the thing; one with a path stays on it, or goes on behind what `not` touches. The object finder that
  already serves Ask's Point finds it on this device, and the hand then works out the exact share of every pixel along its
  edge, strand by strand where the stroke says that there is `hair`. Nothing is downloaded for this: where the finder is
  not installed, or cannot tell the thing apart, the stroke does nothing and asks for an outline.
- **What the hand covers can become the selection** (`select`), so that every command of the app works in a place that a
  program could not name before. A layer's mask needs no tool of its own: the app makes one from the selection.
- **An edge can be moved** (`push`): the photo's own pixels go along, fully at the edge and less and less away from it,
  and straight lines beside it stay straight where there is room. Where the photo would tear, the edge goes only a part
  of the way, and the report says so. Its line on a card is on or off: at half strength the edge would stand there twice.
- **It works beside the page.** Strokes and close-ups are made in a worker, and the photo is read without waiting for the
  graphics card, so that a 24-megapixel photo does not stop the app while the hand works. The app builds that worker as
  one file; it is loaded with the first close-up or stroke, and its size limit covers all the tools of the hand.
- **Light that washed a window out can be taken back** (`keep: "white"` with `darken`): white stays white, and what lies
  under the pale light gets darker. Darkening alone made such a window a gray slab. Ask may say it too: it is `darken`
  that takes away less, and reaches nothing new.
- **A thing gets the shadow it lacks** (`lightFrom` with `darken`): the path is the line on which the thing rests. The app
  finds the thing's edge and the ground beside it, and darkens only the ground. Models drew a pale oval beside the foot
  instead. Ask may say it too: it adds to the same draft, and one Undo takes it back.
- **Every stroke answers.** The report says what happened, where the stroke really ran, and what is left. A close-up of
  any place can be asked for; it carries the numbers that belong to the next points.
- **Strokes stay inside the active selection**, as the brushes do. One that lies wholly outside it changes nothing and says
  so. A selection that the hand makes itself replaces the one before it.
- **Strokes arrive as a draft** over the photo, each one a small layer in one group. One can be weakened or left out.
  Nothing is written before Keep, and Keep is one step in History. New strokes go onto the photo one after the other,
  a line from its first point to its last, in under two seconds for all. Nobody waits for that: a look, Keep or a new
  strength meanwhile takes all of them, and with reduced motion they are there at once.

## What Ask gets of it

Ask's own list (`handAnswer.ts`) gives a model every tool so far: heal, light, color, drawing, writing and signs, copying,
softening, touching a thing (`thing`, `not`, `hair`), and `push` with `to` and `grow`. Each of them only adds to the draft
that the person sees. `select` is held back, and so is whatever hides, erases, changes a layer that exists or reads a file,
until it has a decision of its own.

Ask's model may also point at a place that already looks right (`like`) instead of guessing a number. The app measures
there, in the picture that the model was shown, and keeps only plain numbers in the plan. Nothing more is sent for it, and
nothing is asked more often.

## What this does not allow

- The strokes change what is on the photo and nothing else. A plan holds numbers and colors: no code, files, addresses,
  layer names or settings.
- Nothing leaves the device through this. Showing a close-up to a model that runs elsewhere needs its own yes, and the
  door that does so writes its own record.
- Inside the app only Ask can use this, through its own list above. On the command line it works on files a person names.
