# ADR 0235 — Draft ADR — Energy: light only where Ask is working, in the photo's own colours

Status: draft (lane askenergy), 2026-12-08. Decided under the owner's delegation; the owner's direction was to take
the idea of a calm base with colour only at AI moments and improve on it for a photo editor.

Amends: ADR 0112 (Graphite; the Ask signature and "the signature stays off the photo's edge"), ADR 0221
(`--ask-glow` and the composer).

Amended 2026-12-09 (lane energy-light-and-material): the whole-photo light is neutral and thin, and photo tones
are used only on the composer. See "Amendment: a neutral comet" below; it replaces decisions 2 and 3 for a whole
photo and restores ADR 0112's rule that no colour sits on the photo's edge.

## Context

While Ask worked on a photo, the editor showed three moving indicators for one fact: a coral sheen swept across the
photo, a pulsing coral dot in the pill on the photo, and a spinner in the panel. The sheen laid a 6% coral wash over
the very pixels the person was about to judge. At rest the top-bar Ask button was permanently coral-tinted, and
while a draft waited the focused composer glowed coral beside the coral Keep.

## Decisions

1. **One language, called energy.** Light appears only while Ask is doing something and is not mounted at all at
   rest. States: `rest`, `listening`, `reading`, `planning`, `working`, `proving`, `keeping`, `drained`. `rest` and
   `drained` draw nothing.
2. **The light belongs to the photo.** Its two tones are the dominant hue and a second, clearly different hue of the
   capture Ask already holds, read from 144 sampled pixels once per request. A grey or empty photo falls back to the
   theme's `--energy-a` / `--energy-b`.
3. **It sits where the answer will land and covers none of it.** For a whole photo the light and its halo are
   drawn outside the photo, on the canvas surround. For a marked area there is no halo (it would haze the pixels
   beside the area): a white hairline and a dark track carry the light. No colour is laid over the photo while Ask
   works. A marked shape is shown as a still, neutral veil.
4. **Visibility is measured.** Tones are stepped lighter or darker until they clear 3:1 against what they are drawn
   on; when they cannot, a neutral line is added. Inside a photo the hairline-and-track pair is always present.
5. **It is honest.** How much of the edge is lit, and how strong the halo is, follow the step the engine reports
   (reading < planning < working < proving), never a clock. Unknown progress is a soft-tailed light that travels;
   known progress (Keep reports a measured fraction) is a still, hard-ended line that fills clockwise over a faint
   track. A paused or held request shows a still grey mark. A refusal, a stop or a failure leaves no light.
6. **The reveal is the result.** A draft's own pixels open from the middle of the place that changed, out to that
   place's corners, in one 520 ms pass. Nothing loops while a draft waits. This replaces the left-to-right wipe and
   is a CSS clip on the existing overlay: the compositor, the presentation hold, History and every readback are
   untouched.
7. **A draft on the photo keeps ADR 0112's rule.** Once a draft shows, the photo's edge is neutral again: the
   energy exists only before there is anything to judge, and it is the photo's own colour, not the brand's.
8. **Less at rest.** The top-bar Ask button is grey with the Ask hue on its glyph only; its edge is lit, and still,
   while Ask works or a draft waits. While a request runs the composer's line is the Ask hue and its glow takes the
   photo's tone (the link between where it was asked and where it lands). While a draft waits a focused composer
   steps back to a neutral line, so Keep is the one lit control. The pill dots no longer pulse; the two panel
   spinners are one energy mark.

## Amendment: a neutral comet (2026-12-09)

On a warm photo the photo-toned halo read as a gold or brown picture frame around the work, which is the colour
cast ADR 0112 kept off the photo's edge. For a whole photo:

- **No coloured halo.** A 1px white hairline only; the light is a 3px core and a 12px bloom at half opacity, heavy enough to read on a light photo where the hairline is lost.
- **A comet, not a frame.** A white head with an Ask-hue tail (`--ask-action`, light on both themes' canvas),
  about a fifth of a turn long, turning once every 2400 ms. Its length still follows the step (0.18 of a turn
  while reading, 0.23 while proving), so decision 5 holds, but it never reads as a frame.
- **Steps glide, ends fade.** `--energy-arc` is a registered property and changes over `--energy-step` (600 ms);
  when work ends the edge stays mounted for `--energy-settle` as a no-longer-live copy and fades in 160 ms.
- **Photo tones only on the composer.** The composer keeps its 1px Ask line and a still glow in the photo's tone;
  that is now the only place the photo's tone is used. Nothing pulses.
- **Reduced motion** shows a still, even ring.

A marked area and a marked shape keep their own rules above; a photo tile takes the same neutral comet. The same lane added named AI motion
(`--motion-ai-enter|reveal|region`, `--ease-ai`, `--ease-ai-settle`) and state tokens (`--ai-working`,
`--ai-ready`, `--ai-advisory` on `--ai-advisory-surface`, `--ai-error`, `--ai-error-raised`) and a stronger
floating glass (saturate and blur, lower fill, inner highlight, two-layer shadow). Callers keep the edge mounted
and pass a rest view when work ends, so the fade runs on the photo, Keep and the catalogue's trying sample.

## What does not change

Document pixels, History, proofs and readbacks; the Ask coordinator and every automation module (state is read
only, from values Ask already shows in words); existing tokens; copy. Reduced motion keeps every state and removes
travel and the reveal. Forced colours replaces the light with a system outline.

## Considered and left out

- **A drawn line from the composer to the photo.** It would cross the panel boundary and other chrome; a shared
  tone does the same job without a new object on screen.
- **A different character for on-device versus a paid service.** A motion difference cannot be read without a
  legend; the words beside the work already say where it runs.
- **Light draining toward the new History step after Keep.** Worth doing, but it needs the History panel's
  position and a Keep-committed signal in one place; left as a follow-up rather than guessed at.

## Cost

Transform and opacity only, on overlay elements; no backdrop filter, no per-frame React render, no script. In
headless Chromium a running light added no layouts and no script time; the style pass that any running CSS
animation incurs there was the only main-thread work, the same order as the spinner it replaces. Nothing animates
at rest or while a draft waits.
