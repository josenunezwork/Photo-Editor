# 0131 — System appearance and neutral light chrome

Status: Accepted, amended 2027-01-01 (the ground round the photo is light in Light; see the end)

Decided by the planning session under the owner's delegation.

New installations follow the system appearance. View → Appearance offers System, Light and Dark;
the existing on-device appearance record preserves explicit choices. The existing toggle command
keeps its id and behavior for saved recipes and command search. The three preference choices are
human UI commands; they do not expand the closed automation surface. System changes update chrome and
the compositor surround without document changes or History entries.

Light chrome uses untinted greys: app #e6e6e6, panel #f2f2f2, raised #fafafa, input #ffffff,
hover #e4e4e4 and active #d8d8d8. Primary #1c1c1c, secondary #4a4a4a and muted #555555
carry prose. The #707070 control boundary clears 3:1 on the control surfaces. Every colour role
has a light override, including control fills, graphs, states and Ask. Coral #ff7a50 remains the
Ask action with dark #2a160e labels; light frames and text use deeper coral #a63811. Floating
light material is opaque so photographs underneath cannot wash out labels.

The light canvas surround is neutral #404040. It separates a photograph from bright chrome
without putting the photograph on white or adding a coloured cast. Dark retains #121212 and
its existing controls, including the ADR 0112 increased-contrast outlines. The transparency
checker and image compositing do not change. Preview status messages use a separate on-canvas
text role, because dark text from the surrounding light chrome cannot be read on this surround. Coral stays off the photograph's edge.

This supersedes ADR 0112's deferral of light palette work. The full palette lives in tokens.css
and its design-system mirror. Token tests measure body text at 4.5:1 and control boundaries at
3:1 in both appearances, with primary text required on dark active rows. No dependency, provider,
spending, document format or upload behavior changes.


Measured WCAG contrast (primary / secondary / muted text, then control boundary):

| Surface | Dark text | Dark outline | Light text | Light outline |
| --- | --- | ---: | --- | ---: |
| App | 15.63 / 7.70 / 7.61 | 5.78 | 13.66 / 6.46 / 5.20 | 3.97 |
| Panel | 12.80 / 6.30 / 6.23 | 4.73 | 15.22 / 7.20 / 5.79 | 4.42 |
| Raised | 10.42 / 5.13 / 5.07 | 3.85 | 16.33 / 7.73 / 6.21 | 4.74 |
| Input | 16.75 / 8.25 / 8.15 | 6.19 | 17.04 / 8.06 / 6.48 | 4.95 |
| Hover | 10.42 / 5.13 / 5.07 | 3.85 | 13.40 / 6.34 / 5.10 | 3.90 |
| Active | 8.38 / primary only / primary only | 3.10 | 11.96 / 5.66 / 4.55 | 3.47 |

Dark outlines are the increased-contrast option from ADR 0112; ordinary dark controls retain
fill separation. Light controls retain ordinary outlines. Ask action labels measure 6.68:1
and hover labels 8.09:1 in both appearances. Ask primary prose on its tint measures 11.14:1 dark
and 14.16:1 light; the light signature measures 5.27:1 on app, 5.87:1 on panel, 6.30:1 on raised
and 5.46:1 on its tint. On-canvas status ink measures 8.38:1 dark and 9.51:1 light.

## Amendment: a light ground round the photo in Light (2027-01-01)

The #404040 surround read as a dark hole in an otherwise light window. In Light the surround is now neutral
#c4c4c4. The rule it served stays: a photo never sits on white. Dark keeps #121212.

Three greys were compared in the app with a product on pure white, a pale, a dark and a colorful photo and a
cut-out. White measures 1.73:1 against #c4c4c4, 1.55:1 against #cfcfcf and 1.41:1 against #d9d9d9. On the lighter
two the edge of the pale photo was lost; on #c4c4c4 it still shows, and the area stays quiet beside the panels.

What was made for dark ground changes with it, in Light only:

- Words on the surround are #2c2c2c (8.0:1).
- The canvas's transparency squares are #a2a2a2 and #aeaeae. Left at #2e2e2e and #3a3a3a, a cut-out became the hole.
  Dark keeps those. The shader takes the two greys from the page.
- Crop's shade fades what is dropped toward the surround instead of toward black.
- Ask's light round a whole photo has a dark line and a deep coral head. A white head vanished.
  Ask's box and a project's tiles use the same light, so in Light they get it too. A marked area on the photo keeps
  its light track.
- Coral marks on the surround use `--ask` (3:1 and more), not the small door's lighter coral.
- Brush pictures, words tiles and layer style wells that borrowed the surround as "something dark" have
  `--brush-ground-dark`.

Marks on the photo keep white in a dark casing. This replaces the surround, checker and on-canvas figures above.
