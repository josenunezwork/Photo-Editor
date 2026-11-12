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
