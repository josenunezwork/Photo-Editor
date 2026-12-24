# ADR 2094 — Draft ADR: dialogs move, and never blur the photo

Status: accepted, 24 December 2026, decided by the dialog shell lane of UI round 2 under the owner's delegation.

Amends `docs/design/dialog-language.md` (Surfaces: scrim; Motion: open; Header).

- The shared backdrop dims the page and no longer blurs it. A dialog opened over a photo is usually about that photo.
- A `Dialog` or `ConfirmDialog` is dragged by its header. It stays at least 8 px inside the window, also when the window
  or the dialog changes size. A double-click on the header puts it back in its seat.
- A dialog reopens where it was left until the page is reloaded. The place is kept in memory only. Confirmations
  (`alertdialog`) always open in their seat, because they must be seen.
- While a dialog stands away from its seat most of the dimming lifts. It is still modal: a press outside closes it or is
  refused exactly as before.
- Dialogs arrive in `--mo-enter` (was `--motion-base`) with a scale of 0.985 (was 0.96), and leave in `--motion-fast`.
- Every header is 56 px high, with or without a tile. A hairline appears under it only while content has scrolled beneath.
- A confirmation reads as one block beside its tile: the title, then the consequence.

Dialogs that build their own Radix content (Export Image, Guides and about fifteen review sheets) take the new backdrop,
timing and header height, but are not draggable until they move onto `Dialog` or call `useDialogPlace`.
