# ADR 2122 — Content-Aware Fill keeps enough of the photo to choose from

Status: proposed, 25 December 2026, decided by the fixfill lane on the owner's instruction that whatever is taken out
leaves a believable ground. Amends "Find the structure small" and the lighting step of
[ADR 0282](0282-content-aware-fill-and-smooth-fill-finish-at-full-size.md). The method, the native loops of
[ADR 0321](0321-content-aware-fill-runs-its-long-loops-natively-and-searches.md) and their byte-for-byte match stay.

The fill first completes the hole on a small copy of the photo, and later steps only adjust what was chosen there. That
copy shrank until the hole was 5 px deep, as long as 64 places to copy from were left. At about 30 x 30 px there was
next to nothing to choose from and joints and edges had vanished: a rock behind a person came back as a flat stair of
one repeated piece.

- **Where shrinking stops.** A smaller copy is made only while it still offers 1,500 places to copy from. A hole deeper
  than 14 px is the exception, because no patch sees out of its middle: it goes on shrinking down to 64 places.
- **The opening search tries one place in eight**, from 500 up to 4,000. The rounds after it find the ones between. This
  pays for the larger first copy.
- **A steep ramp is not light.** Lighting is left in when it would change by more than 40 levels between the hole's edge
  and its middle. That is an edge hidden in the hole, such as a horizon, and taking it for light blurred it.

Measured on holes cut into photos whose real content is known: the mean error fell from 19.1 to 16.1 over 65 small holes
and from 33.0 to 28.9 over 39 large ones. Ten small and six large ones came out worse. At 24 MP the time did not change:
1.5 s of processor time for a person, 5.9 s for half of the photo.

Find Specks and the heal tool's repairs use the same core and get the same change. On regions of the shape the heal tool
hands over, scratches stay level and large clicks come closer to the real content (mean error 20.9 to 19.2 for a ring of
40 px, 27.2 to 25.4 for 70 px). Left as before: a loop that cuts into a second object can still leave a scrap of it, and
the result varies with the exact loop.
