# 0097 — Engine Connection Kept for the Tab and Offered by Link

## Status

Accepted under the owner's 2026-11-12 instruction to make starting the image engine a one-time step. It extends
the pairing rule of [0090](0090-general-image-compute-worker.md) without widening what a paired worker may do.
It **amends two clauses of 0090**: the token was "memory-only" and "never enters history". It is now also held in
tab storage, and the worker's link carries it in a URL fragment that the browser may record in its own history
list before the editor removes it from the address bar.

## Context

The optional image engine pairs with a loopback worker through an address carrying the worker's one-run token.
The address lived only in component state, so every reload — and every reopening of the task panel — asked the
person to paste it again and to repeat their sharing and allowance choices.

## Decision

1. **Tab storage.** After a person starts a plain engine task by hand, the pairing address and the choices they
   made for it (visual-evidence sharing, model allowance, pace) are kept in `sessionStorage` under
   `gimpshop.generalImage.engine`. A reload in the same tab keeps them; closing the tab, **Disconnect**, or a
   failed pairing removes them. Nothing is written to `localStorage`, IndexedDB, a project or a server.
2. **Link offer.** The worker prints `<editor origin>/#engine=<token>`. On load the editor takes a fragment of
   exactly that shape (64 lowercase hex), removes it from the address bar with `history.replaceState`, and keeps
   the token as an *offer*. An offer only prefills the pairing address and checks the worker once when the person
   opens setup. It starts nothing, shares nothing, and chooses nothing.
3. **Unchanged.** The worker origin stays fixed and loopback; the token stays the worker's own and dies with its
   process; the worker still admits one editor origin; the first task still shows the sharing disclosure and needs
   the person's own **Start Task**. Express starts repeat only what that Start sent.

## Consequences

- The token is readable by same-origin script for the life of the tab instead of the life of one component. The
  editor already runs no third-party script, and the token grants only what the paired worker already grants.
- A fragment is never sent to a server, and it is removed from the address bar as the page starts
  (`src/lib/shell/engineOffer.ts`, called from `main.tsx` before the app mounts). The browser's history list
  may still hold the link; the token in it stops working when that worker process stops. Pasting the address into
  the setup form remains available for anyone who does not want the link.
- A stale token fails pairing, clears the stored setup and shows the ordinary form.

## Note — 2026-11-12: the image-service choice and its limit

The tab-kept setup now also holds the image-service choice from that first task (GIA-ASK,
[`.codex/gia-ask-image-services.md`](../../.codex/gia-ask-image-services.md)): whether the person let the image service
edit the photo, the per-task image limit they set, and the service the worker named when they agreed (`provider /
model`). It is saved for a plain hand-started task whether the choice was on or off; handoffs and repairs are still
never remembered. A value stored before these fields existed reads as off, and a partial or malformed choice discards
the whole stored setup. An express start uses the image service only while the paired worker names that same service;
otherwise it returns the person to the form with the choice cleared. Storage is unchanged: `sessionStorage` for the
tab only, nothing in `localStorage`, IndexedDB, a project or a server.

## Note — 2026-12-22: an automatic open never starts

When Ask's own reply is that it cannot make the change on this device, Ask still opens the engine with the person's
words, once per send. That open now always stops at the Send card, also when the tab remembers a setup. Before, a
remembered setup let it start at once and send the words, and the previews if they had been shared earlier, although
the line under the box could have said the request stays on this device. An express start now needs the person's own press:
Send while the line names the engine, or an engine button. A press that leaves out an older mark, because the click
replacing it is still being found, also stops at the Send card: without the mark the words can mean another request.
A Send card Ask opened by itself says that Ask can't do the request on this device. That line says nothing about sending:
with a remembered setup that shares previews, the open card already gives the photo to the engine on this computer.
Decided under the owner's delegation by the lane that built it.
