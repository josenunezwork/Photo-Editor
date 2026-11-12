# ASK2 — one box: Ask sends to the image engine

Owner direction, 2026-11-12: starting an engine task takes a terminal command, a pasted pairing address and a
six-section form every time. Remove the repetition without removing any consent.

## Rule

*Superseded in part by [ADR 0097](../docs/adr/0097-engine-connection-for-the-tab.md): the setup is now kept in tab
storage, so a reload keeps it; closing the tab forgets it.*

The engine is used from Ask's own text box once the person has started one engine task by hand in this page
session. That first task is where they pair the worker and choose what is shared and how much may be spent. Those
choices — pairing address, visual-evidence sharing, model allowance and pace — are held in memory for the page
session only (never in storage; a reload forgets them, as the pairing address always has). No new authority: an
express task sends exactly what the person's own manual Start sent, to the same worker.

## Behaviour

- `generalImageSessionSetup` (memory only) is written after a plain single task is admitted, and cleared when a
  later pairing fails or the person chooses **Disconnect**.
- While it holds a setup and Ask has no request yet, **Show Me** (and so every starting point) opens the task panel
  in express mode instead of the on-device route: it pairs with the remembered address, captures the current photo
  (inside the current selection when there is one), and starts — one step each, once. The setup form is replaced
  by one status line while this runs.
- Any failure (worker gone, no photo, a start refusal) drops express mode and shows the ordinary setup form with
  the ordinary error, goal intact.
- The Ask entry says which state it is in: not connected (the existing launch button) or connected, with
  **Engine Options** (the ordinary panel) and **Disconnect**.
- Image services, intermediate tasks, methods, collections, repair and revision handoffs are untouched and never
  started by express mode.

## Not in this slice

Remembering the pairing across reloads (needs an ADR), the result on the canvas, Try Again reasons, and the
progress strip.

## Proof

Unit tests: the session store; express pair → capture → start with the remembered choices; fallback to the form on
a failed pairing; Ask's first submit routed to the engine only when a setup is held; Disconnect. The browser suites
are not run in this slice.
